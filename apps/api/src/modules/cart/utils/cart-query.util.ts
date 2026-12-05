import { Prisma } from '@prisma/client';

/*
 * Keep the product query focused on fields actually required by the cart.
 * Large `include` trees increase database work and network payload size.
 */
export const CART_PRODUCT_SELECT = {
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

export const CART_ITEM_INCLUDE = {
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

export const CART_INCLUDE = {
  cartItems: {
    include: CART_ITEM_INCLUDE,
  },
} satisfies Prisma.CartInclude;

export type CartWithItems = Prisma.CartGetPayload<{
  include: typeof CART_INCLUDE;
}>;
