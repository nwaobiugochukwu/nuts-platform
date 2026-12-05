import { CheckoutView } from "@/components/domain/checkout/CheckoutView";
import {
  serverGetAccount,
  serverGetCart,
  serverPreviewAutomaticDiscounts,
} from "@/api/server";

export default async function CheckoutPage() {
  // Everything the first paint needs, read together on the server: the cart lines, the saved address
  // and the offers that apply without a code. The browser then has nothing left to wait for.
  const [cart, account, preview] = await Promise.all([
    serverGetCart(),
    serverGetAccount(),
    serverPreviewAutomaticDiscounts(),
  ]);

  return (
    <CheckoutView
      initialCart={cart}
      initialProfile={account}
      initialPreview={cart && cart.cartItems.length > 0 ? preview : null}
    />
  );
}
