import type { CartResponseDto } from '../dto/cart-response.dto';
import type { CartWithItems } from './cart-query.util';

// ---------------------------------------------------------------------------
// RESPONSE MAPPING
// ---------------------------------------------------------------------------

export function toCartResponse(cart: CartWithItems): CartResponseDto {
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

      if (item.variant && (item.variant.isDeleted || !item.variant.isActive)) {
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

              options: transformOptions(item.variant.options),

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

export function transformOptions(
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

export function variantLabel(options: unknown): string | null {
  const list = transformOptions(options);
  if (!list.length) return null;
  return list.map((o) => `${o.name}: ${o.value}`).join(', ');
}
