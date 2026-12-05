"use client";

import { cartService, orderService, paymentService, userService } from "@/api";
import type { CartResponseDto, DiscountPreviewDto } from "@/api/dto/cart";
import type { UserResponseDto } from "@/api/dto/user";
import { getApiErrorMessage } from "@/api/core/error";
import type { CheckoutPayload } from "@/api/services/order";
import { CustomerLayout } from "@/components/layout/CustomerLayout";
import { Button } from "@/components/ui/button";
import { queryKey } from "@/lib/query-key";
import { safePaystackCheckoutUrl } from "@/lib/safe-paystack-url";
import { clearClientCart } from "@/lib/cart-cleanup";
import { checkoutIntentKey } from "@/lib/checkout-intent";
import { createIntentIds } from "@/lib/intent-id";
import { useAuthStore } from "@/zustand/auth";
import { MAX_CLAIMED_VOUCHERS, useDiscountStore } from "@/zustand/discount";
import { useClaimVoucher } from "@/hooks/use-claim-voucher";
import { useClaimedVoucherSync } from "@/hooks/use-claimed-voucher";
import { CheckoutAddressStep } from "@/components/domain/checkout/CheckoutAddressStep";
import { CheckoutDeliveryStep } from "@/components/domain/checkout/CheckoutDeliveryStep";
import { CheckoutDesktopSummary } from "@/components/domain/checkout/CheckoutDesktopSummary";
import { CheckoutMobilePayBar } from "@/components/domain/checkout/CheckoutMobilePayBar";
import { CheckoutMobileSummary } from "@/components/domain/checkout/CheckoutMobileSummary";
import { CheckoutPaymentStep } from "@/components/domain/checkout/CheckoutPaymentStep";
import { addressSchema, type AddressForm } from "@/components/domain/checkout/checkout.model";
import { zodResolver } from "@/lib/zod-resolver";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2, ShoppingBag } from "lucide-react";
import Link from "@/components/navigation/AppLink";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { toast } from "sonner";

interface CheckoutViewProps {
  /** Loaded on the server, so the first paint already has the lines, the address and the offers. */
  initialCart: CartResponseDto | null;
  initialProfile: UserResponseDto | null;
  /** The automatic offers for this cart (no codes), so the total is final on first paint unless a voucher is held. */
  initialPreview: DiscountPreviewDto | null;
}

export function CheckoutView({ initialCart, initialProfile, initialPreview }: CheckoutViewProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const storedDiscounts = useDiscountStore((state) => state.appliedDiscounts);
  const initialDiscounts = useMemo(
    () =>
      (initialPreview?.discounts ?? []).map((d) => ({
        code: d.code,
        amount: d.amount,
        scope: d.scope,
        automatic: d.automatic,
        label: d.label,
      })),
    [initialPreview],
  );
  // Until the browser has worked out its own list, show the one the server worked out.
  const appliedDiscounts = storedDiscounts.length > 0 ? storedDiscounts : initialDiscounts;
  const claimedCodes = useDiscountStore((state) => state.claimedCodes);
  const setAppliedDiscounts = useDiscountStore((state) => state.setAppliedDiscounts);
  const { claim, release } = useClaimVoucher();
  const [discountCode, setDiscountCode] = useState("");
  // Room for one store voucher + one platform voucher.
  const canAddVoucher = claimedCodes.length < MAX_CLAIMED_VOUCHERS;
  const [isApplyingDiscount, setIsApplyingDiscount] = useState(false);
  const [addressMode, setAddressMode] = useState<"default" | "new">("default");
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [isMobileSummaryOpen, setIsMobileSummaryOpen] = useState(false);

  const authUser = useAuthStore((state) => state.user);

  // Fetch fresh user profile to read default shipping address
  const { data: userProfile } = useQuery({
    queryKey: ["user", "profile"],
    queryFn: async () => (await userService.me()).data,
    initialData: initialProfile ?? undefined,
    enabled: Boolean(authUser) || Boolean(initialProfile),
    staleTime: 1000 * 60 * 10,
    gcTime: 1000 * 60 * 15,
  });

  const defaultAddress = userProfile?.shippingInformation ?? authUser?.shippingInformation;
  const hasDefaultAddress = Boolean(defaultAddress?.street && defaultAddress?.city);

  // If user doesn't have a default address, stay in "new" address mode
  const effectiveAddressMode = hasDefaultAddress ? addressMode : "new";

  const {
    data: cartData,
    isLoading: cartLoading,
    isError: cartError,
    refetch: refetchCart,
  } = useQuery({
    queryKey: queryKey.cart,
    queryFn: async () => (await cartService.get()).data,
    initialData: initialCart ?? undefined,
    staleTime: 1000 * 30,
    gcTime: 1000 * 60 * 20,
  });

  const form = useForm<AddressForm>({
    resolver: zodResolver(addressSchema),
    defaultValues: {
      fullName: defaultAddress?.fullName || "",
      phone: defaultAddress?.phone || "",
      street: defaultAddress?.street || "",
      city: defaultAddress?.city || "",
      state: defaultAddress?.state || "",
      country: defaultAddress?.country || "Nigeria",
    },
  });

  // Pre-fill form if user wants to edit or start from default
  useEffect(() => {
    if (defaultAddress && !form.getValues("street")) {
      form.reset({
        fullName: defaultAddress.fullName || "",
        phone: defaultAddress.phone || "",
        street: defaultAddress.street || "",
        city: defaultAddress.city || "",
        state: defaultAddress.state || "",
        country: defaultAddress.country || "Nigeria",
      });
    }
  }, [defaultAddress, form]);

  // A voucher arriving via ?code=... is treated exactly like a claim, so there
  // is a single path (useClaimedVoucherSync) that validates and applies it.
  const codeFromUrl = searchParams.get("code");
  useEffect(() => {
    if (codeFromUrl) void claim(codeFromUrl, { silent: true, copy: false });
  }, [codeFromUrl, claim]);

  // Keeps the applied voucher valid for the live cart (and re-checks it when the
  // cart changes) instead of trusting an amount captured earlier.
  const { isSyncing: isSyncingVoucher } = useClaimedVoucherSync({
    items: cartData?.cartItems ?? [],
    enabled: !cartLoading && !cartError,
  });

  // One Idempotency-Key per checkout attempt: a double click or a retry after a slow or lost response
  // reuses it (the server returns the order it already created), a changed cart, address or voucher
  // gets a new one, and it resets once an order exists.
  const checkoutIntents = useMemo(() => createIntentIds(), []);

  const checkoutMutation = useMutation({
    mutationFn: (payload: CheckoutPayload) =>
      orderService.checkout(
        payload,
        checkoutIntents.forIntent(checkoutIntentKey(payload, cartData?.cartItems ?? [])),
      ),
    onSuccess: async (res) => {
      checkoutIntents.done();
      const order = res.data;
      const orderId = order.id;
      const directUrl = order.authorizationUrl;

      // Automatically purge client cart state upon order creation
      clearClientCart(queryClient);
      queryClient.removeQueries({ queryKey: ["discounts"] });

      // 1. Direct Paystack URL from checkout response
      if (directUrl) {
        const checkoutUrl = safePaystackCheckoutUrl(directUrl);
        if (checkoutUrl) {
          window.location.assign(checkoutUrl);
          return;
        }
      }

      // 2. Initialize Paystack gateway immediately for this order
      try {
        const initRes = await paymentService.initialize(orderId);
        const authUrl = initRes.data?.authorizationUrl;
        if (authUrl) {
          const checkoutUrl = safePaystackCheckoutUrl(authUrl);
          if (checkoutUrl) {
            window.location.assign(checkoutUrl);
            return;
          }
        }
      } catch (initErr: unknown) {
        toast.error(
          getApiErrorMessage(initErr, "Order created, but payment could not be opened. Please retry from order details.")
        );
      }

      router.push(`/order/${encodeURIComponent(orderId)}`);
    },
    onError: (err: unknown) =>
      toast.error(getApiErrorMessage(err, "Checkout failed. Please review your address.")),
  });

  const handleCheckoutSubmit = (v?: AddressForm) => {
    let shipping: AddressForm;
    if (effectiveAddressMode === "default" && defaultAddress) {
      shipping = {
        fullName: defaultAddress.fullName,
        phone: defaultAddress.phone,
        street: defaultAddress.street,
        city: defaultAddress.city,
        state: defaultAddress.state,
        country: defaultAddress.country || "Nigeria",
      };
    } else if (v) {
      shipping = v;
      if (saveAsDefault) {
        userService
          .updateShipping({
            fullName: v.fullName,
            phone: v.phone,
            street: v.street,
            city: v.city,
            state: v.state,
            country: v.country || "Nigeria",
            isDefault: true,
          })
          .catch((error: unknown) => {
            toast.error(getApiErrorMessage(error, "Your address could not be saved as default"));
          });
      }
    } else {
      return;
    }

    if (appliedDiscounts.length === 0) {
      checkoutMutation.mutate({ shippingAddress: shipping });
      return;
    }

    // Re-validate the vouchers against the live cart right before ordering so
    // the shopper is never charged a different discount than the one displayed
    // (a code may have expired, been exhausted, or the cart may have changed).
    const appliedCodes = appliedDiscounts.map((d) => d.code);
    // Automatic offers are never sent as codes: the server applies them itself.
    const codesToConfirm = appliedDiscounts.filter((d) => !d.automatic).map((d) => d.code);
    const confirmedTotal = appliedDiscounts.reduce((sum, d) => sum + d.amount, 0);
    setIsApplyingDiscount(true);
    void (async () => {
      try {
        const fresh = (await cartService.previewDiscount(codesToConfirm, { automatic: true })).data;
        const freshCodes = fresh.discounts.map((d) => d.code);
        const unchanged =
          freshCodes.length === appliedCodes.length &&
          freshCodes.every((code) => appliedCodes.includes(code)) &&
          fresh.discountAmount === confirmedTotal &&
          (fresh.rejected ?? []).length === 0;
        if (!unchanged) {
          setAppliedDiscounts(
            fresh.discounts.map((d) => ({
              code: d.code,
              amount: d.amount,
              scope: d.scope,
              automatic: d.automatic,
              label: d.label,
            })),
          );
          for (const rejected of fresh.rejected ?? []) {
            if (rejected.permanent) void release(rejected.code);
          }
          toast.info(
            "Your vouchers were updated. Please review your new total, then place your order again.",
          );
          return;
        }
      } catch (err: unknown) {
        // Strict single-voucher failure: it no longer applies.
        setAppliedDiscounts([]);
        toast.error(
          getApiErrorMessage(
            err,
            "A voucher is no longer valid. Please review your total.",
          ),
        );
        return;
      } finally {
        setIsApplyingDiscount(false);
      }
      checkoutMutation.mutate({
        shippingAddress: shipping,
        discountCodes: codesToConfirm,
      });
    })();
  };

  const handleApplyDiscount = async () => {
    const code = discountCode.trim().toUpperCase();
    if (!code || checkoutMutation.isPending) return;
    setIsApplyingDiscount(true);
    try {
      // One call to validate and hold the code (the server says exactly why it cannot apply, and a bad
      // code never disturbs a voucher that is already applied); the sync hook then prices the cart once.
      if (await claim(code, { silent: true, copy: false })) setDiscountCode("");
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, "Invalid or expired discount code"));
    } finally {
      setIsApplyingDiscount(false);
    }
  };

  const handleRemoveDiscount = (code: string) => {
    if (checkoutMutation.isPending) return;
    void release(code);
    toast.info(`Voucher ${code} removed`);
  };

  if (cartLoading) {
    return (
      <CustomerLayout hideBottomNav>
        <div className="mx-auto max-w-7xl px-4 py-24 text-center">
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-neutral-400" />
          <p className="mt-4 text-sm text-neutral-500">Preparing checkout...</p>
        </div>
      </CustomerLayout>
    );
  }

  if (cartError) {
    return (
      <CustomerLayout hideBottomNav>
        <div className="mx-auto max-w-md px-4 py-20 text-center">
          <ShoppingBag className="mx-auto h-10 w-10 text-muted-foreground" />
          <h1 className="mt-4 text-xl font-semibold text-foreground">
            We couldn&apos;t load your cart
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Your cart has not been cleared. Try loading it again before continuing to checkout.
          </p>
          <Button
            type="button"
            onClick={() => void refetchCart()}
            className="mt-5"
          >
            Try again
          </Button>
        </div>
      </CustomerLayout>
    );
  }

  const items = cartData?.cartItems ?? [];
  const subtotal = cartData?.cart.subtotal ?? 0;
  const deliveryCharge = cartData?.cart.deliveryCharge ?? 0;
  const serviceCharge = cartData?.cart.serviceCharge ?? 0;
  const discountAmount = appliedDiscounts.reduce((sum, d) => sum + d.amount, 0);
  const totalAmount = Math.max(0, subtotal + deliveryCharge + serviceCharge - discountAmount);

  if (items.length === 0) {
    return (
      <CustomerLayout hideBottomNav>
        <div className="mx-auto max-w-md py-24 text-center px-4">
          <ShoppingBag className="mx-auto h-12 w-12 text-muted-foreground stroke-[1.2]" />
          <h1 className="mt-4 text-2xl font-semibold text-foreground">Your cart is empty</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Please add items to your cart before proceeding to checkout.
          </p>
          <Button asChild className="mt-6 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 px-6 text-sm font-medium">
            <Link href="/product">Browse Catalog</Link>
          </Button>
        </div>
      </CustomerLayout>
    );
  }

  return (
    <CustomerLayout hideBottomNav>
      <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8 pb-36 pt-4 sm:pt-6 lg:pb-16">
        {/* Navigation & Header */}
        <div className="mb-4 sm:mb-8 border-b border-border pb-3 sm:pb-5">
          <Link
            href="/cart"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-muted-foreground hover:text-foreground transition-colors mb-1.5"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to shopping cart</span>
          </Link>
          <h1 className="text-xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-foreground">
            Checkout
          </h1>
        </div>

        {/* Mobile Expandable Order Summary Banner */}
        <CheckoutMobileSummary
          items={items}
          subtotal={subtotal}
          deliveryCharge={deliveryCharge}
          serviceCharge={serviceCharge}
          totalAmount={totalAmount}
          appliedDiscounts={appliedDiscounts}
          canAddVoucher={canAddVoucher}
          discountCode={discountCode}
          setDiscountCode={setDiscountCode}
          isApplyingDiscount={isApplyingDiscount}
          isSyncingVoucher={isSyncingVoucher}
          checkoutPending={checkoutMutation.isPending}
          handleApplyDiscount={handleApplyDiscount}
          handleRemoveDiscount={handleRemoveDiscount}
          isMobileSummaryOpen={isMobileSummaryOpen}
          setIsMobileSummaryOpen={setIsMobileSummaryOpen}
        />

        {/* Two-Column Checkout Layout */}
        <div className="grid items-start gap-5 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_440px] lg:gap-10">
          {/* Left Column: Checkout Steps */}
          <div className="space-y-4 sm:space-y-6">
            <FormProvider {...form}>
              <form
                id="checkout-form"
                onSubmit={
                  effectiveAddressMode === "default"
                    ? (e) => {
                        e.preventDefault();
                        handleCheckoutSubmit();
                      }
                    : form.handleSubmit(
                        (v) => handleCheckoutSubmit(v),
                        (errors) => {
                          const firstError = Object.values(errors)[0];
                          if (firstError?.message) {
                            toast.error(String(firstError.message));
                          } else {
                            toast.error("Please fill in all required shipping address fields.");
                          }
                        }
                      )
                }
                className="space-y-4 sm:space-y-6"
              >
                {/* Step 1: Delivery Address */}
                <CheckoutAddressStep
                  defaultAddress={defaultAddress}
                  hasDefaultAddress={hasDefaultAddress}
                  effectiveAddressMode={effectiveAddressMode}
                  setAddressMode={setAddressMode}
                  saveAsDefault={saveAsDefault}
                  setSaveAsDefault={setSaveAsDefault}
                />

                {/* Step 2: Delivery Method */}
                <CheckoutDeliveryStep deliveryCharge={deliveryCharge} />

                {/* Step 3: Payment Gateway */}
                <CheckoutPaymentStep />
              </form>
            </FormProvider>
          </div>

          {/* Right Column: Sticky Order Summary (Desktop / Tablet) */}
          <CheckoutDesktopSummary
            items={items}
            subtotal={subtotal}
            deliveryCharge={deliveryCharge}
            serviceCharge={serviceCharge}
            totalAmount={totalAmount}
            appliedDiscounts={appliedDiscounts}
            canAddVoucher={canAddVoucher}
            discountCode={discountCode}
            setDiscountCode={setDiscountCode}
            isApplyingDiscount={isApplyingDiscount}
            isSyncingVoucher={isSyncingVoucher}
            checkoutPending={checkoutMutation.isPending}
            handleApplyDiscount={handleApplyDiscount}
            handleRemoveDiscount={handleRemoveDiscount}
          />
        </div>
      </div>

      {/* Mobile Fixed Bottom Payment Bar with Safe Area Support */}
      <CheckoutMobilePayBar
        form={form}
        effectiveAddressMode={effectiveAddressMode}
        handleCheckoutSubmit={handleCheckoutSubmit}
        totalAmount={totalAmount}
        checkoutPending={checkoutMutation.isPending}
        isApplyingDiscount={isApplyingDiscount}
        isSyncingVoucher={isSyncingVoucher}
      />
    </CustomerLayout>
  );
}
