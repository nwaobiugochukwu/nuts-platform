import {
serverGetProductBySlug,
serverGetProductDealWithVouchers,
serverGetProductReviews,
} from "@/api/server";
import { RelatedShelfServer } from "@/components/domain/product/detail/RelatedShelfServer";
import { RelatedShelfSkeleton } from "@/components/domain/product/detail/RelatedShelfSkeleton";
import { ProductDetailView } from "@/components/domain/product/ProductDetailView";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

interface ProductPageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: ProductPageProps): Promise<Metadata> {
  const { slug } = await params;
  const product = await serverGetProductBySlug(slug);

  if (!product) {
    return {
      title: "Product Not Found | NUTS",
    };
  }

  return {
    title: `${product.name} | NUTS Marketplace`,
    description:
      product.description || `Buy ${product.name} on NUTS Marketplace.`,
    openGraph: {
      title: product.name,
      description: product.description || undefined,
      images: product.imageUrl ? [product.imageUrl] : [],
    },
  };
}

export default async function ProductDetailPage({ params }: ProductPageProps) {
  const { slug } = await params;
  const product = await serverGetProductBySlug(slug);

  if (!product) {
    notFound();
  }

  // What the page needs to be useful, loaded on the server in parallel from the caches: the reviews
  // and this product's offers. The related shelf is the slowest piece the first time (its lookup),
  // so it is streamed: the page is sent now with the shelf's skeleton in place, and the shelf follows
  // in the same response, with its cards' offers, without a request from the browser.
  const [initialReviews, initialDeal] = await Promise.all([
    serverGetProductReviews(product.id),
    serverGetProductDealWithVouchers(product.id),
  ]);

  return (
    <ProductDetailView
      slug={slug}
      initialProduct={product}
      initialReviews={initialReviews}
      initialDeal={initialDeal}
      relatedSlot={
        <Suspense key={product.id} fallback={<RelatedShelfSkeleton />}>
          <RelatedShelfServer productId={product.id} />
        </Suspense>
      }
      addedFrom="PRODUCT_PAGE"
      fullPath={`/product/${slug}`}
    />
  );
}
