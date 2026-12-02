import type { CheckoutPayload } from "@/api/services/order";

/** The parts of a cart line that decide what is being bought. */
export interface CheckoutIntentItem {
  id: string;
  quantity: number;
  price: number;
}

/**
 * What the shopper is asking to buy: the same cart, address and vouchers always give the same text, in any
 * order. Used as the intent for the checkout Idempotency-Key, so a double click or a retry after a lost
 * response reuses one key (the server then returns the order it already created), while a changed cart,
 * address or voucher is a new request with a new key.
 */
export function checkoutIntentKey(
  payload: CheckoutPayload,
  items: readonly CheckoutIntentItem[],
): string {
  const codes = [...(payload.discountCodes ?? []), ...(payload.discountCode ? [payload.discountCode] : [])]
    .map((code) => code.trim().toUpperCase())
    .filter(Boolean);
  return JSON.stringify({
    addressId: payload.addressId ?? null,
    shippingAddress: payload.shippingAddress ?? null,
    codes: [...new Set(codes)].sort(),
    items: items.map((item) => `${item.id}:${item.quantity}:${item.price}`).sort(),
  });
}
