"use client";

import { stockLabel } from "@/lib/stock-label";
import { productService } from "@/api";
import type { RecommendationAttribution } from "@/api/services/analytics";
import type { AddedFromType } from "@/api/dto/cart";
import type { CategoryResponseDto } from "@/api/dto/category";
import type { ProductDealWithVouchers, PublicProductDealDto } from "@/api/dto/discount";
import type {
  ProductCardDto,
  PublicProductResponseDto,
  PublicVariantSummaryDto,
} from "@/api/dto/product";
import type { ProductReviewsMetaDto, ReviewResponseDto } from "@/api/dto/review";
import { CustomerLayout } from "@/components/layout/CustomerLayout";
import { ProductReviews } from "@/components/domain/review/ProductReviews";
import { useTrackProductView } from "@/hooks/use-track-product-view";
import { ProductAccordions } from "@/components/domain/product/detail/ProductAccordions";
import { ProductBreadcrumbs } from "@/components/domain/product/detail/ProductBreadcrumbs";
import { ProductGallery } from "@/components/domain/product/detail/ProductGallery";
import { ProductVariantSelector } from "@/components/domain/product/detail/ProductVariantSelector";
import { RelatedProductsShelf } from "@/components/domain/product/detail/RelatedProductsShelf";
import { ProductVoucherDock } from "@/components/domain/product/ProductVoucherDock";
import { Button } from "@/components/ui/button";
import { useCart } from "@/hooks/use-cart";
import { useWishlist } from "@/hooks/use-wishlist";
import { findCategoryBreadcrumbs } from "@/lib/category-tree";
import { queryKey } from "@/lib/query-key";
import { getApiErrorMessage } from "@/lib/api-error";
import { clearRecommendationAttribution, readRecommendationAttribution } from "@/lib/recommendation-attribution";
import { formatPrice } from "@/lib/util";
import { usePublicCategories } from "@/hooks/use-public-categories";
import { useAuthStore } from "@/zustand/auth";
import { useQuery } from "@tanstack/react-query";
import { Heart, LayoutDashboard, Minus, Plus, Share2, Shield, Star, Truck } from "lucide-react";
import Link from "@/components/navigation/AppLink";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

export interface BreadcrumbItem {
  name: string;
  href: string;
}

export interface ProductDetailViewProps {
  slug: string;
  addedFrom?: AddedFromType;
  breadcrumbs?: BreadcrumbItem[];
  fullPath?: string;
  initialProduct?: PublicProductResponseDto;
  initialReviews?: { data: ReviewResponseDto[]; meta?: ProductReviewsMetaDto } | null;
  /** What the server loaded for the rest of the page, so nothing waits on a request after it loads. */
  /** The related shelf streamed in by the server; when absent the view draws its own shelf. */
  relatedSlot?: ReactNode;
  initialRelated?: ProductCardDto[];
  initialDeal?: ProductDealWithVouchers | null;
  initialRelatedDeals?: Record<string, PublicProductDealDto>;
  categories?: CategoryResponseDto[];
  /** When true, renders without the outer CustomerLayout wrapper (for embedding inside another layout page) */
  noLayout?: boolean;
}

export function ProductDetailView({
  slug,
  addedFrom = "PRODUCT_PAGE",
  breadcrumbs,
  fullPath,
  initialProduct,
  initialReviews,
  relatedSlot,
  initialRelated,
  initialDeal,
  initialRelatedDeals,
  categories,
  noLayout = false,
}: ProductDetailViewProps) {
  const router = useRouter();
  const { data: cachedCategories } = usePublicCategories(categories);
  const productCategories = cachedCategories ?? categories;
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const isAuthInitialized = useAuthStore((state) => state.isInitialized);
  const userId = useAuthStore((state) => state.user?.id);
  const capabilities = useAuthStore((state) => state.capabilities);
  const canPurchase = capabilities ? capabilities.canPurchase : !isAuthenticated;
  const canSell = capabilities?.canSell ?? false;
  const isMerchantOrAdmin = isAuthenticated && !canPurchase;

  const {
    toggleItem,
    isInWishlist,
  } = useWishlist();
  const { addItem: addToCart } = useCart();

  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [recommendationContext, setRecommendationContext] = useState<RecommendationAttribution>();
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
  const [quantity, setQuantity] = useState(1);

  // Accordion state (default closed per user requirement)

  const { data: product, isLoading } = useQuery({
    queryKey: queryKey.product.detail(slug),
    queryFn: async () => {
      const { data } = await productService.getBySlug(slug);
      return data;
    },
    initialData: initialProduct || undefined,
    staleTime: 1000 * 60 * 5,
    enabled: !!slug,
  });

  useEffect(() => {
    let cancelled = false;
    const nextContext = product?.id
      ? readRecommendationAttribution(product.id)
      : undefined;
    queueMicrotask(() => {
      if (cancelled) return;
      setRecommendationContext(nextContext);
    });

    return () => {
      cancelled = true;
    };
  }, [product?.id]);

  useTrackProductView({
    productId: product?.id,
    isAuthInitialized,
    isAuthenticated,
    canPurchase,
    userId,
  });

  const getVariantLabel = (v?: PublicVariantSummaryDto | null) => {
    if (!v) return "";
    if (v.name) return v.name;
    if (Array.isArray(v.options) && v.options.length > 0) {
      return v.options.map((opt) => opt.value || opt.name).join(" / ");
    }
    return "Standard";
  };

  const variantOptionGroups = useMemo(() => {
    const groups = new Map<string, Set<string>>();
    for (const variant of product?.variants ?? []) {
      for (const option of variant.options ?? []) {
        if (!groups.has(option.name)) groups.set(option.name, new Set());
        groups.get(option.name)!.add(option.value);
      }
    }
    return Array.from(groups, ([name, values]) => ({ name, values: Array.from(values) }));
  }, [product?.variants]);

  const defaultVariant = product?.variants?.find((variant) => variant.inStock && variant.stock > 0)
    ?? product?.variants?.[0];

  const defaultOptions = useMemo(() => {
    return Object.fromEntries(
      defaultVariant?.options?.map(({ name, value }) => [name, value]) ?? []
    );
  }, [defaultVariant]);

  const effectiveSelectedOptions = useMemo(() => {
    return { ...defaultOptions, ...selectedOptions };
  }, [defaultOptions, selectedOptions]);

  const variants = useMemo(() => product?.variants ?? [], [product?.variants]);

  const selectedVariant = useMemo(() => {
    if (!variants.length || variantOptionGroups.length === 0) return null;
    return (
      variants.find((variant) =>
        variantOptionGroups.every(({ name }) =>
          variant.options?.some(
            (option) =>
              option.name === name &&
              option.value === effectiveSelectedOptions[name]
          )
        )
      ) ?? null
    );
  }, [variants, variantOptionGroups, effectiveSelectedOptions]);

  const handleSelectOption = (groupName: string, optionValue: string) => {
    if (!variants.length) return;

    const candidateOptions = {
      ...effectiveSelectedOptions,
      [groupName]: optionValue,
    };

    let matched = variants.find((variant) =>
      variantOptionGroups.every(({ name }) =>
        variant.options?.some(
          (opt) => opt.name === name && opt.value === candidateOptions[name]
        )
      )
    );

    if (!matched) {
      matched =
        variants.find(
          (v) =>
            v.inStock &&
            v.stock > 0 &&
            v.options?.some(
              (opt) => opt.name === groupName && opt.value === optionValue
            )
        ) ??
        variants.find((v) =>
          v.options?.some(
            (opt) => opt.name === groupName && opt.value === optionValue
          )
        );
    }

    if (matched?.options?.length) {
      const newSelections = Object.fromEntries(
        matched.options.map((opt) => [opt.name, opt.value])
      );
      setSelectedOptions(newSelections);
    } else {
      setSelectedOptions((current) => ({
        ...current,
        [groupName]: optionValue,
      }));
    }

    setSelectedImageIndex(0);
    setQuantity(1);
  };

  const effectiveBreadcrumbs = useMemo(() => {
    if (breadcrumbs && breadcrumbs.length > 0) return breadcrumbs;
    const targetSlug =
      product?.subcategory?.slug ||
      product?.parentSubcategory?.slug ||
      product?.category?.slug;
    if (targetSlug && productCategories && productCategories.length > 0) {
      const resolved = findCategoryBreadcrumbs(
        targetSlug,
        productCategories
      );
      if (resolved && resolved.length > 0) return resolved;
    }
    return undefined;
  }, [breadcrumbs, product, productCategories]);

  if (isLoading) {
    const skeleton = (
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-2">
          <div className="aspect-square animate-pulse rounded-3xl bg-neutral-100 dark:bg-neutral-800" />
          <div className="space-y-6">
            <div className="h-8 w-2/3 animate-pulse rounded-xl bg-neutral-100 dark:bg-neutral-800" />
            <div className="h-6 w-1/3 animate-pulse rounded-xl bg-neutral-100 dark:bg-neutral-800" />
            <div className="h-24 w-full animate-pulse rounded-xl bg-neutral-100 dark:bg-neutral-800" />
            <div className="h-12 w-full animate-pulse rounded-xl bg-neutral-100 dark:bg-neutral-800" />
          </div>
        </div>
      </div>
    );
    return noLayout ? skeleton : <CustomerLayout categories={productCategories}>{skeleton}</CustomerLayout>;
  }

  if (!product) {
    const notFound = (
      <div className="mx-auto max-w-7xl px-4 py-24 text-center">
        <h2 className="text-3xl font-bold text-foreground">Product Not Found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The product you are looking for does not exist or has been removed.
        </p>
        <Button asChild className="mt-6 rounded-full bg-primary text-primary-foreground hover:bg-primary/90">
          <Link href="/product">Explore All Products</Link>
        </Button>
      </div>
    );
    return noLayout ? notFound : <CustomerLayout categories={productCategories}>{notFound}</CustomerLayout>;
  }

  const p = product;
  const images: string[] = [];
  if (selectedVariant?.images?.length) {
    selectedVariant.images.forEach((img) => {
      if (img && !images.includes(img)) images.push(img);
    });
  }
  if (p.images?.length) {
    p.images.forEach((img) => {
      const url = typeof img === "string" ? img : img?.url;
      if (url && !images.includes(url)) images.push(url);
    });
  } else if (p.imageUrl && !images.includes(p.imageUrl)) {
    images.push(p.imageUrl);
  }

  const activeImage = images[selectedImageIndex] || images[0];

  const basePrice = Number(selectedVariant?.price ?? p.price ?? 0);
  const originalPrice =
    p.discountPrice && Number(p.discountPrice) > basePrice
      ? Number(p.discountPrice)
      : null;

  const stock = selectedVariant?.stock ?? (p.hasVariants ? 0 : p.stock ?? 0);
  const isOutOfStock = stock <= 0;
  // "In stock" or "Few left (3)": the exact number only when it is low.
  const detailStock = stockLabel({
    stockStatus: selectedVariant?.stockStatus ?? (p.hasVariants ? undefined : p.stockStatus),
    stock,
  });
  const isLiked = isInWishlist(p.id, selectedVariant?.id);

  const nextImage = () => {
    if (images.length > 1) {
      setSelectedImageIndex((prev) => (prev + 1) % images.length);
    }
  };

  const handleShare = async () => {
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: p.name,
          text: p.description ?? undefined,
          url: window.location.href,
        });
      } catch {
        // Ignored if user cancels share
      }
    } else {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Link copied to clipboard!");
    }
  };

  function handleAddToCart() {
    if (!isAuthenticated) {
      toast.error("Please sign in to add items to your cart", {
        action: {
          label: "Sign in",
          onClick: () => router.push("/auth/login"),
        },
      });
      return;
    }
    const canPurchase = useAuthStore.getState().capabilities?.canPurchase ?? false;
    if (!canPurchase) {
      toast.info("Your account type cannot make storefront purchases. Please sign in with a shopper account.");
      return;
    }
    if (p.hasVariants && !selectedVariant) {
      toast.error("Select an option before adding this product");
      return;
    }
    if (isOutOfStock) {
      toast.error("This item is currently out of stock");
      return;
    }

    const currentPath =
      fullPath || (addedFrom === "CATEGORY_PAGE" ? window.location.pathname : `/product/${p.slug}`);

    const variantName = selectedVariant ? getVariantLabel(selectedVariant) : undefined;

    addToCart.mutate(
      {
        productId: p.id,
        quantity,
        price: basePrice,
        productName: p.name,
        productSlug: p.slug,
        variantId: selectedVariant?.id,
        variantName,
        addedFrom,
        recommendationContext,
        path: currentPath,
      },
      {
        onSuccess: () => {
          clearRecommendationAttribution(p.id);
          setRecommendationContext(undefined);
          toast.success(
            `Added ${quantity} × "${p.name}" to cart!`,
            {
              action: {
                label: "View Cart",
                onClick: () => {
                  router.push("/cart");
                },
              },
            }
          );
        },
        onError: (error: unknown) => toast.error(getApiErrorMessage(error, "Unable to add this item to your cart")),
      }
    );
  }

  async function handleWishlist() {
    if (!isAuthenticated) {
      toast.error("Please sign in to save items to your wishlist", {
        action: {
          label: "Sign in",
          onClick: () => router.push("/auth/login"),
        },
      });
      return;
    }
    const canPurchase = useAuthStore.getState().capabilities?.canPurchase ?? false;
    if (!canPurchase) {
      toast.info("Your account type cannot maintain customer wishlists.");
      return;
    }

    try {
      const added = await toggleItem(
        {
          id: p.id,
          name: p.name,
          slug: p.slug,
          price: basePrice,
          discountPrice: originalPrice,
          thumbnail: activeImage || p.imageUrl,
          vendor: p.vendor,
        },
        selectedVariant?.id
      );
      if (added) {
        toast.success("Saved to wishlist");
      } else {
        toast.info("Removed from wishlist");
      }
    } catch (error: unknown) {
      toast.error(getApiErrorMessage(error, "Unable to update wishlist"));
    }
  }

  const vendorDescription =
    (p.vendor && "storeDescription" in p.vendor
      ? (p.vendor as { storeDescription?: string | null }).storeDescription
      : null)?.trim() || null;

  const content = (
    <div className="mx-auto max-w-7xl px-3 py-4 pb-28 sm:px-6 sm:py-8 sm:pb-12 lg:px-8">
      {/* Dynamic Breadcrumb Trail */}
      <ProductBreadcrumbs crumbs={effectiveBreadcrumbs} productName={p.name} />
      {/* ─── Main Product Details Grid (Screenshot 6 Layout) ─── */}
      <div className="grid grid-cols-1 gap-6 sm:gap-10 lg:grid-cols-2 lg:gap-16">
        {/* Left Column: Image Viewport & Thumbnails */}
        <ProductGallery
          images={images}
          activeImage={activeImage}
          selectedImageIndex={selectedImageIndex}
          onSelectImage={setSelectedImageIndex}
          onNextImage={nextImage}
          productName={p.name}
        />
        {/* Right Column: Title, Actions, Price, Accordions (Screenshot 6) */}
        <div className="flex flex-col">
          {/* Header: Title & Action Icons */}
          <div className="flex items-start justify-between gap-3">
            <h1 className="text-xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-foreground leading-snug break-words">
              {p.name}
            </h1>

            <div className="flex shrink-0 items-center gap-1 pt-0.5 sm:gap-2">
              {!isMerchantOrAdmin && (
                <button
                  type="button"
                  onClick={handleWishlist}
                  aria-label="Save to wishlist"
                  className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full text-foreground transition-colors hover:bg-secondary hover:text-neutral-600"
                >
                  <Heart
                    className={`h-5 w-5 ${
                      isLiked ? "fill-rose-500 text-rose-500" : "stroke-[1.6]"
                    }`}
                  />
                </button>
              )}

              <button
                type="button"
                onClick={handleShare}
                aria-label="Share product"
                className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full text-foreground transition-colors hover:bg-secondary hover:text-neutral-600"
              >
                <Share2 className="h-5 w-5 stroke-[1.6]" />
              </button>
            </div>
          </div>

          {/* Vendor Badge & Link */}
          {p.vendor?.storeName && (
            <div className="mt-2.5 sm:mt-3 flex items-center gap-2">
              <span className="flex h-4.5 w-4.5 items-center justify-center rounded-full bg-black text-white dark:bg-white dark:text-black text-xs font-bold shrink-0">
                ✓
              </span>
              <Link
                href={`/vendor/${p.vendor.storeSlug || ""}`}
                className="text-xs sm:text-sm font-semibold text-neutral-800 dark:text-neutral-200 hover:text-black dark:hover:text-white underline underline-offset-4 transition-colors"
              >
                {p.vendor.storeName}
              </Link>
            </div>
          )}

          {/* Rating Jump Link */}
          {Boolean(p.reviewCount && p.reviewCount > 0) && (
            <div className="mt-2 flex items-center gap-2">
              <a
                href="#reviews-heading"
                className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-muted-foreground hover:text-foreground transition-colors group"
              >
                <div className="flex items-center gap-0.5">
                  <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                  <span className="font-semibold text-foreground">
                    {Number(p.averageRating || 0).toFixed(1)}
                  </span>
                </div>
                <span>•</span>
                <span className="group-hover:underline underline-offset-4">
                  {p.reviewCount} {p.reviewCount === 1 ? "review" : "reviews"}
                </span>
              </a>
            </div>
          )}

          {/* Short Excerpt */}
          {p.description && (
            <p className="mt-3 text-sm sm:text-base text-muted-foreground leading-relaxed line-clamp-3">
              {p.description}
            </p>
          )}

          {/* Price */}
          <div className="mt-4 sm:mt-6 flex flex-wrap items-baseline gap-2.5 sm:gap-3">
            <span className="text-2xl sm:text-4xl font-extrabold text-foreground tracking-tight">
              {formatPrice(basePrice)}
            </span>
            {originalPrice && (
              <span className="text-base sm:text-xl text-muted-foreground line-through">
                {formatPrice(originalPrice)}
              </span>
            )}
          </div>

          {/* Delivery Estimate & Out of Stock Status */}
          <div className="mt-3 flex flex-col gap-1 sm:mt-4 sm:gap-1.5">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-amber-600 dark:text-amber-500">
              <Truck className="h-4 w-4 shrink-0" />
              <span>Est. delivery time: 24 hours</span>
            </div>
            {isOutOfStock ? (
              <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-rose-600 dark:text-rose-400">
                <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse" />
                <span>Out of stock</span>
              </div>
            ) : (
              <div
                className={`flex items-center gap-2 text-xs sm:text-sm font-semibold ${
                  detailStock.kind === "few"
                    ? "text-amber-600 dark:text-amber-500"
                    : "text-emerald-600 dark:text-emerald-500"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${detailStock.kind === "few" ? "bg-amber-500" : "bg-emerald-500"}`}
                />
                <span>{detailStock.text}</span>
              </div>
            )}
          </div>

          {/* Interactive Deals & Voucher Dock */}
          <ProductVoucherDock productId={p.id} initialDeal={initialDeal} />

          {/* Variants Selector (if applicable) */}
          <ProductVariantSelector
            optionGroups={variantOptionGroups}
            selectedOptions={effectiveSelectedOptions}
            variants={variants}
            selectedVariant={selectedVariant}
            onSelectOption={handleSelectOption}
          />
          {/* Quantity Stepper & Add to Cart Row or Merchant Preview Mode */}
          {isMerchantOrAdmin ? (
            <div className="mt-6 sm:mt-8 rounded-2xl border border-border bg-secondary/50 p-4">
              <div className="flex items-center gap-2 text-foreground font-semibold text-sm">
                {canSell ? (
                  <LayoutDashboard className="h-4 w-4 text-primary" />
                ) : (
                  <Shield className="h-4 w-4 text-primary" />
                )}
                <span>
                  {canSell ? "Vendor Catalog Preview" : "Administrator Preview"}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">
                {canSell
                  ? "You are previewing this product in merchant mode. Storefront purchasing and carts are reserved for customer shopper accounts."
                  : "You are previewing this product in administrative mode. Storefront purchasing actions are disabled."}
              </p>
              {canSell && (
                <Link
                  href="/vendor/product"
                  className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
                >
                  Manage Inventory in Vendor Dashboard &rarr;
                </Link>
              )}
            </div>
          ) : (
            <div className="mt-6 sm:mt-8 flex items-center gap-2.5 sm:gap-3">
              {/* Stepper [- 1 +] */}
              <div className="flex items-center rounded-xl bg-secondary p-1 shrink-0">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  disabled={quantity <= 1 || isOutOfStock}
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg text-foreground hover:bg-card disabled:opacity-30 transition-all"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-8 sm:w-12 text-center text-sm sm:text-base font-bold text-foreground">
                  {quantity}
                </span>
                <button
                  type="button"
                  aria-label="Increase quantity"
                  disabled={quantity >= stock || isOutOfStock}
                  onClick={() => setQuantity((q) => Math.min(stock, q + 1))}
                  className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg text-foreground hover:bg-card disabled:opacity-30 transition-all"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>

              {/* Add to Cart Pill Button */}
              <Button
                size="lg"
                disabled={isOutOfStock || addToCart.isPending}
                onClick={handleAddToCart}
                className="flex-1 min-w-0 h-11 sm:h-14 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 text-sm sm:text-base font-bold shadow-xs transition-all px-3 sm:px-6"
              >
                <span className="truncate">
                  {isOutOfStock
                    ? "Sold Out"
                    : `Add to cart • ${formatPrice(basePrice * quantity)}`}
                </span>
              </Button>
            </div>
          )}

          {/* ─── Expandable Accordions (Screenshot 6) ─── */}
          <ProductAccordions
            vendorDescription={vendorDescription}
            vendorSlug={p.vendor?.storeSlug}
            description={p.description}
          />
        </div>
      </div>

      {/* Mobile Sticky Bottom Action Bar */}
      {!isMerchantOrAdmin && (
        <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-border bg-background/95 p-3 backdrop-blur-md shadow-lg sm:hidden">
          <div className="mx-auto flex max-w-md items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs text-muted-foreground">{p.name}</p>
              <p className="text-sm font-bold text-foreground">{formatPrice(basePrice * quantity)}</p>
            </div>
            <Button
              size="default"
              disabled={isOutOfStock || addToCart.isPending}
              onClick={handleAddToCart}
              className="h-10 shrink-0 rounded-xl px-4 text-xs font-bold"
            >
              {isOutOfStock ? "Sold Out" : "Add to Cart"}
            </Button>
          </div>
        </div>
      )}

        {/* ─── Customer Reviews Section ─── */}
        <ProductReviews
          productId={p.id}
          averageRating={p.averageRating}
          reviewCount={p.reviewCount}
          initialReviews={initialReviews}
        />

        {relatedSlot ?? (
          <RelatedProductsShelf
            key={product?.id}
            productId={product?.id}
            initialProducts={initialRelated}
            initialDeals={initialRelatedDeals}
          />
        )}

      </div>
  );

  return noLayout ? content : <CustomerLayout categories={productCategories}>{content}</CustomerLayout>;
}
