import { Prisma } from '@prisma/client';

export type TransactionClient = Prisma.TransactionClient;

/** What checkout reads of the cart: its items, with the product and variant each was added as. */
export const checkoutCartInclude = {
  cartItems: {
    include: {
      product: {
        select: {
          id: true,
          name: true,
          sku: true,
          price: true,
          isActive: true,
          isDeleted: true,
          vendorId: true,
          categoryId: true,
          category: { select: { parentId: true } },
          images: {
            select: {
              url: true,
            },
            orderBy: {
              position: 'asc',
            },
          },
        },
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
    },
  },
} satisfies Prisma.CartInclude;

export type CheckoutCart = Prisma.CartGetPayload<{
  include: typeof checkoutCartInclude;
}>;
