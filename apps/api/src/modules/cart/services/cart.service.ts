import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';

import { Prisma } from '@prisma/client';

import { CacheService } from '@api/infrastructure/cache/cache.service';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { TransactionRunnerService } from '@api/infrastructure/database/transaction-runner.service';
import { DiscountCodeService } from '@api/modules/discounts/services/discount-code.service';
import type { DiscountLineItem } from '@api/modules/discounts/utils/discount-eligibility.util';
import { UsersService } from '@api/modules/users/services/users.service';
import { InsufficientStockException } from '@api/common/errors/insufficient-stock.exception';
import {
  TrackingService,
  type CartItemChange,
} from '@api/modules/tracking/services/tracking.service';
import { WorkflowClientService } from '@api/infrastructure/workflows/workflow-client.service';
import { TASK_QUEUES } from '@api/infrastructure/workflows/workflow.config';
import { ABANDONED_CART } from '@api/common/constants';

import { UpdateCartItemDto } from '../dto/update-cart-item.dto';

import { CartResponseDto } from '../dto/cart-response.dto';
import { AddToCartResponseDto } from '../dto/responses/add-to-cart.dto';
import { ClearCartResponseDto } from '../dto/responses/clear-cart.dto';
import { GetCartResponseDto } from '../dto/responses/get-cart.dto';
import { RemoveCartItemResponseDto } from '../dto/responses/remove-cart-item.dto';
import { UpdateCartItemResponseDto } from '../dto/responses/update-cart-item.dto';
import type { CartRecommendationContextDto } from '../dto/add-to-cart-quantity.dto';

export const CART_CACHE_PREFIX = 'user:cart:v3:';

/*
 * Cart data is user-specific, so the cache key MUST contain the user ID.
 *
 * 60 seconds is deliberately short because product price/stock can change
 * independently of a cart mutation.
 */
const CART_CACHE_TTL = 60;

/*
 * Keep the product query focused on fields actually required by the cart.
 * Large `include` trees increase database work and network payload size.
 */
const CART_PRODUCT_SELECT = {
  id: true,
  vendorId: true,
  categoryId: true,
  name: true,
  slug: true,
  sku: true,
  price: true,
  stock: true,
  lowStockThreshold: true,
  hasVariants: true,
  description: true,
  isActive: true,
  isDeleted: true,

  images: {
    select: {
      url: true,
      isPrimary: true,
    },
    orderBy: {
      position: 'asc' as const,
    },
  },

  category: {
    select: {
      id: true,
      name: true,
      slug: true,
      parentId: true,

      parent: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
    },
  },

  vendor: {
    select: {
      id: true,
      storeName: true,
    },
  },
} satisfies Prisma.ProductSelect;

const CART_ITEM_INCLUDE = {
  product: {
    select: CART_PRODUCT_SELECT,
  },

  variant: {
    select: {
      id: true,
      options: true,
      stock: true,
      isActive: true,
      isDeleted: true,
    },
  },
} satisfies Prisma.CartItemInclude;

const CART_INCLUDE = {
  cartItems: {
    include: CART_ITEM_INCLUDE,
  },
} satisfies Prisma.CartInclude;

type CartWithItems = Prisma.CartGetPayload<{
  include: typeof CART_INCLUDE;
}>;

@Injectable()
export class CartService {
  private readonly logger = new Logger(CartService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly discountCodeService: DiscountCodeService,
    private readonly cacheService: CacheService,
    private readonly transactions: TransactionRunnerService,
    @Optional() private readonly tracking?: TrackingService,
    @Optional() private readonly temporal?: WorkflowClientService,
  ) {}

  // ---------------------------------------------------------------------------
  // GET CART
  // ---------------------------------------------------------------------------

  async getCart(userId: string): Promise<GetCartResponseDto> {
    await this.usersService.assertActiveAccount(userId);

    const cacheKey = this.getCacheKey(userId);

    /*
     * Cart reads are cached because every request otherwise requires
     * multiple relational database reads.
     *
     * Mutations explicitly invalidate this key.
     */
    return this.cacheService.wrap(cacheKey, CART_CACHE_TTL, async () => {
      const cart = await this.getOrCreateActiveCart(userId);

      return this.toResponse(cart);
    });
  }

  // ---------------------------------------------------------------------------
  // DISCOUNT PREVIEW
  // ---------------------------------------------------------------------------

  /**
   * Previews one or two vouchers against the live cart.
   *
   * One code: behaves exactly as before (a rejection is thrown). Several: every
   * valid, combinable voucher is applied and the rest come back in `rejected`
   * with the reason and whether it can ever work (`permanent`), so the UI can
   * tell the shopper which voucher was dropped without losing the others.
   */
  async previewDiscount(
    userId: string,
    codeOrCodes: string | string[],
    { automatic = false }: { automatic?: boolean } = {},
  ) {
    await this.usersService.assertActiveAccount(userId);
    const codes = (Array.isArray(codeOrCodes) ? codeOrCodes : [codeOrCodes])
      .map((c) => c.trim())
      .filter(Boolean);
    if (codes.length === 0 && !automatic) {
      throw new BadRequestException('A discount code is required');
    }

    /*
     * We intentionally don't call getCart() here because that would introduce
     * another cache layer and potentially use a stale cart representation.
     *
     * We need the current database cart for discount validation.
     */
    const cart = await this.getOrCreateActiveCart(userId);

    const response = this.toResponse(cart);

    if (response.cartItems.length === 0) {
      throw new BadRequestException('Your cart is empty');
    }

    // Eligibility, minimum spend, stacking and every amount are computed by the
    // same engine checkout uses, so the previewed saving is exactly what will
    // be charged.
    const lines: DiscountLineItem[] = cart.cartItems.map((item) => ({
      productId: item.productId,
      vendorId: item.product.vendorId,
      categoryIds: [
        item.product.categoryId,
        ...(item.product.category?.parentId
          ? [item.product.category.parentId]
          : []),
      ],
      lineTotal: new Prisma.Decimal(item.unitPrice).mul(item.quantity),
      quantity: item.quantity,
    }));

    // `automatic`: the cart's own sync (never throws for a single bad voucher,
    // and includes no-code offers). Without it: validating one typed code.
    const resolved = await this.discountCodeService.resolveVoucherStack(
      codes,
      userId,
      lines,
      { strict: !automatic && codes.length === 1, includeAutomatic: automatic },
    );

    const discountAmount = Number(resolved.totalDiscount);
    const deliveryCharge = response.cart.deliveryCharge;
    const serviceCharge = response.cart.serviceCharge;
    const totalAmount = Math.max(
      0,
      response.cart.subtotal - discountAmount + deliveryCharge + serviceCharge,
    );

    // Say WHAT a rejected voucher covers, so the cart can point the shopper at
    // the eligible items instead of leaving a claimed code that does nothing.
    const targets = await this.discountCodeService.describeTargetsByCode(
      resolved.rejected.map(({ code }) => code),
    );

    const isPermanent = (error: Error) =>
      error instanceof NotFoundException ||
      error instanceof ConflictException ||
      /expired|no longer active|invalid or inactive/i.test(error.message);

    return {
      // Kept for single-code clients.
      code: resolved.applied[0]?.discount.code ?? codes[0],
      subtotal: response.cart.subtotal,
      discountAmount,
      deliveryCharge,
      serviceCharge,
      totalAmount,
      discounts: resolved.applied.map(
        ({ discount, discountAmount: amount }) => ({
          code: discount.code,
          amount: Number(amount),
          scope: discount.scope,
          stackable: discount.stackable,
          automatic: discount.autoApply,
          label: discount.description?.trim() || discount.code,
        }),
      ),
      rejected: resolved.rejected.map(({ code, error }) => ({
        code,
        reason: error.message,
        permanent: isPermanent(error),
        appliesTo: targets.get(code.trim().toUpperCase()) ?? null,
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // ADD TO CART
  // ---------------------------------------------------------------------------

  async addToCart(
    userId: string,
    productId: string,
    quantity: number,
    variantId?: string,
    recommendationContext?: CartRecommendationContextDto,
  ): Promise<AddToCartResponseDto> {
    await this.usersService.assertActiveAccount(userId);

    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new BadRequestException('Quantity must be a positive integer');
    }

    let normalizedVariantId = this.normalizeVariantId(variantId);
    let addedCartId = '';
    let vendorId = '';
    let categoryId = '';

    /*
     * Serializable transactions protect the read -> calculate -> update
     * sequence when two requests modify the same cart simultaneously.
     *
     * Example:
     *
     * Request A: quantity 2 -> wants +1
     * Request B: quantity 2 -> wants +1
     *
     * Without transaction isolation both could read 2 and incorrectly
     * produce 3 instead of 4.
     */
    await this.runSerializableTransaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: {
          id: productId,
          isActive: true,
          isDeleted: false,
        },
        select: {
          id: true,
          name: true,
          price: true,
          stock: true,
          hasVariants: true,
          vendorId: true,
          categoryId: true,
        },
      });

      if (!product) {
        throw new NotFoundException('Product not available');
      }

      const variant = normalizedVariantId
        ? await tx.productVariant.findFirst({
            where: {
              id: normalizedVariantId,
              productId,
              isActive: true,
              isDeleted: false,
            },
            select: {
              id: true,
              stock: true,
              options: true,
            },
          })
        : null;

      if (product.hasVariants && !normalizedVariantId) {
        throw new BadRequestException('Please select a product variant');
      }

      if (!product.hasVariants && normalizedVariantId) {
        normalizedVariantId = null;
      }

      if (normalizedVariantId && !variant) {
        throw new NotFoundException('Product variant not found or unavailable');
      }

      /*
       * Variant stock is authoritative for variant products.
       * Otherwise product-level stock is used.
       */
      const availableStock = variant?.stock ?? product.stock;

      const cart = await this.getOrCreateActiveCart(userId, tx);
      addedCartId = cart.id;
      vendorId = product.vendorId;
      categoryId = product.categoryId;

      const existingItem = await tx.cartItem.findFirst({
        where: {
          cartId: cart.id,
          productId,
          variantId: normalizedVariantId,
        },
        select: {
          id: true,
          quantity: true,
        },
      });

      const newQuantity = (existingItem?.quantity ?? 0) + quantity;

      if (newQuantity > availableStock) {
        throw new InsufficientStockException([
          {
            productId,
            variantId: normalizedVariantId,
            name: product.name,
            variantLabel: variant ? this.variantLabel(variant.options) : null,
            requested: newQuantity,
            available: Math.max(0, availableStock),
          },
        ]);
      }

      /*
       * Store the current product price as the cart line price.
       *
       * IMPORTANT:
       * This is not trusted for final payment. Checkout must revalidate
       * price and stock again before creating the order.
       */
      const unitPrice = product.price;

      if (existingItem) {
        await tx.cartItem.update({
          where: {
            id: existingItem.id,
          },
          data: {
            quantity: newQuantity,
            unitPrice,
            totalPrice: unitPrice.mul(newQuantity),
            recommendationContext: recommendationContext
              ? (JSON.parse(
                  JSON.stringify(recommendationContext),
                ) as Prisma.InputJsonValue)
              : Prisma.DbNull,
          },
        });
      } else {
        await tx.cartItem.create({
          data: {
            cartId: cart.id,
            productId,
            variantId: normalizedVariantId,
            quantity,
            unitPrice,
            totalPrice: unitPrice.mul(quantity),
            recommendationContext: recommendationContext
              ? (JSON.parse(
                  JSON.stringify(recommendationContext),
                ) as Prisma.InputJsonValue)
              : Prisma.DbNull,
          },
        });
      }

      if (recommendationContext) {
        await tx.recommendationEvent.create({
          data: {
            eventType: 'CART_ADD',
            surface: recommendationContext.surface,
            requestId: recommendationContext.requestId,
            rankerVersion: recommendationContext.rankerVersion,
            position: recommendationContext.position,
            productId,
            vendorId: product.vendorId,
            userId,
            sessionId: recommendationContext.sessionId,
          },
        });
      }
    });

    await this.tracking?.cartItemAdded({
      vendorId,
      productId,
      variantId: normalizedVariantId,
      categoryId,
      userId,
      cartId: addedCartId,
      quantity,
      surface: recommendationContext?.surface ?? 'CART',
    });

    await this.invalidateCartCache(userId);

    const cart = await this.getOrCreateActiveCart(userId);

    const response = this.toResponse(cart);

    const addedItem = response.cartItems.find(
      (item) =>
        item.productId === productId &&
        (item.variant?.id ?? null) === normalizedVariantId,
    );

    if (!addedItem) {
      /*
       * This should never happen unless the database state changed
       * unexpectedly between the mutation and read.
       */
      throw new NotFoundException(
        'Cart item could not be loaded after being added',
      );
    }

    this.signalCartActivity(addedCartId, userId);

    return {
      cart: response.cart,
      addedItem,
    };
  }

  // ---------------------------------------------------------------------------
  // UPDATE CART ITEM
  // ---------------------------------------------------------------------------

  async updateItem(
    userId: string,
    productId: string,
    variantId: string | undefined,
    dto: UpdateCartItemDto,
  ): Promise<UpdateCartItemResponseDto> {
    await this.usersService.assertActiveAccount(userId);

    if (!Number.isInteger(dto.quantity) || dto.quantity === 0) {
      throw new BadRequestException(
        'Quantity change must be a non-zero integer',
      );
    }

    const normalizedVariantId = this.normalizeVariantId(variantId);
    let quantityChange: { added: boolean; change: CartItemChange } | null =
      null;
    let updatedCartId = '';

    await this.runSerializableTransaction(async (tx) => {
      let cartItem = await tx.cartItem.findFirst({
        where: {
          productId,
          variantId: normalizedVariantId,

          cart: {
            userId,
            checkedOut: false,
          },
        },

        select: {
          id: true,
          quantity: true,
          variantId: true,
          cart: { select: { id: true } },

          variant: {
            select: {
              stock: true,
              options: true,
              isActive: true,
              isDeleted: true,
            },
          },

          product: {
            select: {
              name: true,
              stock: true,
              isActive: true,
              isDeleted: true,
              vendorId: true,
              categoryId: true,
            },
          },
        },
      });

      if (!cartItem) {
        const candidates = await tx.cartItem.findMany({
          where: {
            productId,
            cart: {
              userId,
              checkedOut: false,
            },
          },
          select: {
            id: true,
            quantity: true,
            variantId: true,
            cart: { select: { id: true } },
            variant: {
              select: {
                stock: true,
                options: true,
                isActive: true,
                isDeleted: true,
              },
            },
            product: {
              select: {
                name: true,
                stock: true,
                isActive: true,
                isDeleted: true,
                vendorId: true,
                categoryId: true,
              },
            },
          },
        });

        if (candidates.length === 1) {
          cartItem = candidates[0];
        }
      }

      if (!cartItem) {
        throw new NotFoundException('Cart item not found');
      }

      if (
        !cartItem.product.isActive ||
        cartItem.product.isDeleted ||
        (cartItem.variant &&
          (!cartItem.variant.isActive || cartItem.variant.isDeleted))
      ) {
        /*
         * Don't allow users to keep increasing an item that is
         * no longer purchasable.
         */
        await tx.cartItem.delete({
          where: {
            id: cartItem.id,
          },
        });

        throw new BadRequestException('This product is no longer available');
      }

      const newQuantity = cartItem.quantity + dto.quantity;
      quantityChange = {
        added: !(newQuantity <= 0 || dto.quantity < 0),
        change: {
          vendorId: cartItem.product.vendorId,
          productId,
          variantId: cartItem.variantId,
          categoryId: cartItem.product.categoryId,
          userId,
          cartId: cartItem.cart.id,
          quantity:
            newQuantity <= 0 ? cartItem.quantity : Math.abs(dto.quantity),
          surface: 'CART',
        },
      };
      updatedCartId = cartItem.cart.id;

      /*
       * Quantity <= 0 means remove.
       */
      if (newQuantity <= 0) {
        await tx.cartItem.delete({
          where: {
            id: cartItem.id,
          },
        });

        return;
      }

      const availableStock = cartItem.variant?.stock ?? cartItem.product.stock;

      if (newQuantity > availableStock) {
        throw new InsufficientStockException([
          {
            productId,
            variantId: normalizedVariantId,
            name: cartItem.product.name,
            variantLabel: cartItem.variant
              ? this.variantLabel(cartItem.variant.options)
              : null,
            requested: newQuantity,
            available: Math.max(0, availableStock),
          },
        ]);
      }

      /*
       * Re-read the live product price.
       *
       * A price may have changed since the item was originally
       * added to the cart.
       */
      const product = await tx.product.findFirst({
        where: {
          id: productId,
          isActive: true,
          isDeleted: false,
        },
        select: {
          price: true,
        },
      });

      if (!product) {
        throw new NotFoundException('Product is no longer available');
      }

      await tx.cartItem.update({
        where: {
          id: cartItem.id,
        },
        data: {
          quantity: newQuantity,
          unitPrice: product.price,
          totalPrice: product.price.mul(newQuantity),
        },
      });
    });

    if (quantityChange) {
      const { added, change } = quantityChange;
      if (added) await this.tracking?.cartItemAdded(change);
      else await this.tracking?.cartItemRemoved(change);
    }

    await this.invalidateCartCache(userId);

    if (updatedCartId) this.signalCartActivity(updatedCartId, userId);

    const cart = await this.getOrCreateActiveCart(userId);

    return this.toResponse(cart);
  }

  // ---------------------------------------------------------------------------
  // REMOVE ITEM
  // ---------------------------------------------------------------------------

  async removeItem(
    userId: string,
    productId: string,
    variantId?: string,
  ): Promise<RemoveCartItemResponseDto> {
    await this.usersService.assertActiveAccount(userId);

    const normalizedVariantId = this.normalizeVariantId(variantId);
    let removedItems = await this.prisma.cartItem.findMany({
      where: {
        productId,
        ...(normalizedVariantId ? { variantId: normalizedVariantId } : {}),
        cart: { userId, checkedOut: false },
      },
      select: {
        cartId: true,
        productId: true,
        variantId: true,
        quantity: true,
        product: { select: { vendorId: true, categoryId: true } },
      },
    });

    let result = await this.prisma.cartItem.deleteMany({
      where: {
        productId,
        ...(normalizedVariantId ? { variantId: normalizedVariantId } : {}),

        cart: {
          userId,
          checkedOut: false,
        },
      },
    });

    if (result.count === 0 && normalizedVariantId) {
      removedItems = await this.prisma.cartItem.findMany({
        where: {
          productId,
          cart: { userId, checkedOut: false },
        },
        select: {
          cartId: true,
          productId: true,
          variantId: true,
          quantity: true,
          product: { select: { vendorId: true, categoryId: true } },
        },
      });
      result = await this.prisma.cartItem.deleteMany({
        where: {
          productId,
          cart: {
            userId,
            checkedOut: false,
          },
        },
      });
    }

    if (result.count > 0) {
      await this.invalidateCartCache(userId);
      const tracking = this.tracking;
      if (tracking) {
        await Promise.all(
          removedItems.map((item) =>
            tracking.cartItemRemoved({
              vendorId: item.product.vendorId,
              productId: item.productId,
              variantId: item.variantId,
              categoryId: item.product.categoryId,
              userId,
              cartId: item.cartId,
              quantity: item.quantity,
              surface: 'CART',
            }),
          ),
        );
      }
    }

    const cart = await this.getOrCreateActiveCart(userId);

    // W7: signal the cart-recovery workflow that there's been activity (item removed).
    const cartId = removedItems[0]?.cartId;
    if (cartId) this.signalCartActivity(cartId, userId);

    return {
      cart: this.toResponse(cart),
    };
  }

  // ---------------------------------------------------------------------------
  // CLEAR CART
  // ---------------------------------------------------------------------------

  async clearCart(userId: string): Promise<ClearCartResponseDto> {
    await this.usersService.assertActiveAccount(userId);

    const removedItems = await this.prisma.cartItem.findMany({
      where: { cart: { userId, checkedOut: false } },
      select: {
        cartId: true,
        productId: true,
        variantId: true,
        quantity: true,
        product: { select: { vendorId: true, categoryId: true } },
      },
    });

    const result = await this.prisma.cartItem.deleteMany({
      where: {
        cart: {
          userId,
          checkedOut: false,
        },
      },
    });

    if (result.count > 0) {
      const tracking = this.tracking;
      if (tracking) {
        await Promise.all(
          removedItems.map((item) =>
            tracking.cartItemRemoved({
              vendorId: item.product.vendorId,
              productId: item.productId,
              variantId: item.variantId,
              categoryId: item.product.categoryId,
              userId,
              cartId: item.cartId,
              quantity: item.quantity,
              surface: 'CART',
            }),
          ),
        );
      }
    }

    await this.invalidateCartCache(userId);

    // W7: tell the cart-recovery workflow the cart was cleared (no need to remind).
    const cartId = removedItems[0]?.cartId;
    if (cartId) this.signalCartClosed(cartId);

    const cart = await this.getOrCreateActiveCart(userId);

    return this.toResponse(cart);
  }

  // ---------------------------------------------------------------------------
  // ACTIVE CART
  // ---------------------------------------------------------------------------

  private async getOrCreateActiveCart(
    userId: string,
    prisma: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<CartWithItems> {
    // 1. Prioritize active cart that contains items, ordered by latest update
    let cart = await prisma.cart.findFirst({
      where: {
        userId,
        checkedOut: false,
        cartItems: { some: {} },
      },
      include: CART_INCLUDE,
      orderBy: {
        updatedAt: 'desc',
      },
    });

    // 2. If no cart with items exists, find any unchecked-out cart
    if (!cart) {
      cart = await prisma.cart.findFirst({
        where: {
          userId,
          checkedOut: false,
        },
        include: CART_INCLUDE,
        orderBy: {
          updatedAt: 'desc',
        },
      });
    }

    if (!cart) {
      /*
       * The transaction isolation protects this creation when this method
       * is called as part of a serializable cart mutation.
       *
       * For the strongest guarantee, the database should also enforce
       * one active cart per user.
       */
      cart = await prisma.cart.create({
        data: {
          userId,
        },
        include: CART_INCLUDE,
      });
    } else if (cart.cartItems.length > 0 && prisma === this.prisma) {
      // Opportunistically purge duplicate empty active carts for this user
      void this.prisma.cart
        .deleteMany({
          where: {
            userId,
            checkedOut: false,
            id: { not: cart.id },
            cartItems: { none: {} },
          },
        })
        .catch((error: unknown) => {
          this.logger.debug('Failed to purge duplicate empty carts', error);
        });
    }

    return cart;
  }

  // ---------------------------------------------------------------------------
  // RESPONSE MAPPING
  // ---------------------------------------------------------------------------

  private toResponse(cart: CartWithItems): CartResponseDto {
    const cartItems = cart.cartItems
      .filter((item) => {
        /*
         * Invalid items are not returned to the client.
         *
         * They should normally be cleaned up by checkout/cart maintenance,
         * but filtering here prevents broken products from appearing.
         */
        if (!item.product || item.product.isDeleted || !item.product.isActive) {
          return false;
        }

        if (
          item.variant &&
          (item.variant.isDeleted || !item.variant.isActive)
        ) {
          return false;
        }

        if (item.variantId && !item.variant) {
          return false;
        }

        return true;
      })
      .map((item) => {
        const product = item.product;

        /*
         * Product price is the live price.
         *
         * This means a cached cart doesn't permanently display an old
         * price after a product price change. The cache TTL is still kept
         * short because stock and pricing are dynamic.
         */
        const price = Number(product.price);

        const inStockQuantity = item.variantId
          ? (item.variant?.stock ?? 0)
          : product.stock;

        const isVariant = Boolean(item.variantId);

        const lowStockQuantity = product.lowStockThreshold;

        const lowStockAlert = inStockQuantity <= lowStockQuantity;

        const directCategory = product.category
          ? {
              id: product.category.id,
              name: product.category.name,
              slug: product.category.slug,
            }
          : undefined;

        const parentCategory = product.category?.parent
          ? {
              id: product.category.parent.id,
              name: product.category.parent.name,
              slug: product.category.parent.slug,
            }
          : undefined;

        const category = product.category?.parentId
          ? parentCategory
          : directCategory;

        const subcategory = product.category?.parentId
          ? directCategory
          : undefined;

        return {
          id: item.id,
          cartId: item.cartId,
          productId: item.productId,

          product: {
            id: product.id,
            name: product.name,
            slug: product.slug,
            sku: product.sku,

            price,

            inStockQuantity,

            hasVariants: product.hasVariants,

            description: product.description ?? undefined,

            isActive: product.isActive,

            isVariant,

            lowStockAlert,
            lowStockQuantity,

            hasDiscount: false,
            discountDetails: null,

            imageUrl: product.images[0]?.url ?? null,

            images: product.images.map((image) => ({
              url: image.url,
            })),

            category,
            subcategory,

            vendor: product.vendor
              ? {
                  id: product.vendor.id,
                  name: product.vendor.storeName,
                }
              : undefined,

            productAvailability: {
              canAddToCart:
                product.isActive && !product.isDeleted && inStockQuantity > 0,

              isAvailable: product.isActive && !product.isDeleted,

              sku: product.sku,
            },
          },

          variant: item.variant
            ? {
                id: item.variant.id,

                options: this.transformOptions(item.variant.options),

                isActive: item.variant.isActive,

                isDeleted: item.variant.isDeleted,
              }
            : null,

          quantity: item.quantity,

          /*
           * Use the live price rather than trusting the persisted
           * cartItem.unitPrice for presentation.
           */
          price,

          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
        };
      });

    const subtotal = cartItems.reduce(
      (sum, item) => sum + item.price * item.quantity,
      0,
    );

    const discountAmount = Number(cart.discountAmount);

    const deliveryCharge = Number(cart.deliveryCharge);

    const serviceCharge = Number(cart.serviceCharge);

    const totalAmount = Math.max(
      0,
      subtotal - discountAmount + deliveryCharge + serviceCharge,
    );

    const totalItemCount = cartItems.reduce(
      (sum, item) => sum + item.quantity,
      0,
    );

    return {
      cart: {
        id: cart.id,
        userId: cart.userId,

        subtotal,

        discountAmount,

        deliveryCharge,

        serviceCharge,

        totalAmount,

        totalItemCount,

        abandonedCartAlerted: cart.abandonedCartAlerted ?? false,

        createdAt: cart.createdAt,

        updatedAt: cart.updatedAt,

        checkedOut: cart.checkedOut,
      },

      cartItems,
    };
  }

  // ---------------------------------------------------------------------------
  // OPTION NORMALIZATION
  // ---------------------------------------------------------------------------

  private transformOptions(
    options: unknown,
  ): { name: string; value: string }[] {
    if (!options) {
      return [];
    }

    /*
     * Current format:
     *
     * [
     *   { name: "Color", value: "Black" },
     *   { name: "Size", value: "M" }
     * ]
     */
    if (Array.isArray(options)) {
      return options
        .filter(
          (
            option,
          ): option is {
            name: string;
            value: string;
          } =>
            typeof option === 'object' &&
            option !== null &&
            'name' in option &&
            'value' in option,
        )
        .map((option) => ({
          name: String(option.name),
          value: String(option.value),
        }));
    }

    /*
     * Legacy format:
     *
     * {
     *   Color: "Black",
     *   Size: "M"
     * }
     */
    if (typeof options === 'object') {
      return Object.entries(options as Record<string, unknown>).map(
        ([name, value]) => ({
          name,
          value: String(value),
        }),
      );
    }

    return [];
  }

  private variantLabel(options: unknown): string | null {
    const list = this.transformOptions(options);
    if (!list.length) return null;
    return list.map((o) => `${o.name}: ${o.value}`).join(', ');
  }

  // ---------------------------------------------------------------------------
  // CACHE
  // ---------------------------------------------------------------------------

  private getCacheKey(userId: string): string {
    return `${CART_CACHE_PREFIX}${userId}`;
  }

  private async invalidateCartCache(userId: string): Promise<void> {
    await this.cacheService.del(this.getCacheKey(userId));
    await this.cacheService.invalidateRecommendations(userId);
  }

  /** W7: reset the abandoned-cart recovery timer when the cart changes. */
  private signalCartActivity(cartId: string, userId: string): void {
    const updatedAtMs = Date.now();
    void this.temporal
      ?.signalWithStart({
        workflowType: 'cartRecoveryWorkflow',
        workflowId: `cart-recovery:${cartId}`,
        taskQueue: TASK_QUEUES.lifecycle,
        args: [
          {
            cartId,
            userId,
            reminderDelayMs:
              ABANDONED_CART.FIRST_REMINDER_HOURS * 60 * 60 * 1000,
          },
        ],
        signal: 'cartActivity',
        signalArgs: [{ updatedAtMs }],
      })
      .catch(() => undefined);
  }

  /** W7: tell the workflow the cart is done so it exits without sending a reminder. */
  private signalCartClosed(cartId: string): void {
    void this.temporal
      ?.signal(`cart-recovery:${cartId}`, 'cartClosed')
      .catch(() => undefined);
  }

  // ---------------------------------------------------------------------------
  // SERIALIZABLE TRANSACTION HELPER
  // ---------------------------------------------------------------------------

  private async runSerializableTransaction<T>(
    callback: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    // Serializable transactions can be aborted by a concurrent writer; the
    // runner re-runs the callback with backoff (3 attempts in total).
    return this.transactions.run((ctx) => callback(ctx.tx), {
      name: 'cart.mutate',
      preset: 'critical',
      retries: 2,
      timeoutMs: 10_000,
    });
  }

  // ---------------------------------------------------------------------------
  // NORMALIZATION
  // ---------------------------------------------------------------------------

  private normalizeVariantId(
    variantId: string | null | undefined,
  ): string | null {
    const normalized = variantId?.trim();

    return normalized || null;
  }

  // ---------------------------------------------------------------------------
  // ABANDONED CART CLEANUP
  // ---------------------------------------------------------------------------
}
