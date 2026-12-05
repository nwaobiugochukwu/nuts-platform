import { serverGetProductDeals, serverGetRelatedProducts } from "@/api/server";
import { RelatedProductsShelf } from "@/components/domain/product/detail/RelatedProductsShelf";

/**
 * The related shelf, loaded on the server and streamed into the page. The product page is sent as
 * soon as the product is known, with the shelf's skeleton in its place (see `RelatedShelfSkeleton`);
 * this component finishes in the same response, so the shelf arrives without a request from the
 * browser and a slow first lookup never delays the rest of the page.
 */
export async function RelatedShelfServer({ productId }: { productId: string }) {
  const related = await serverGetRelatedProducts(productId);
  const deals = await serverGetProductDeals(related.map((card) => card.id));
  return (
    <RelatedProductsShelf
      key={productId}
      productId={productId}
      initialProducts={related}
      initialDeals={deals}
    />
  );
}
