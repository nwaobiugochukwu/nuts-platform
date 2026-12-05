# How offers (deals and campaigns) are fetched and drawn

One contract for every screen that shows a discount, so the same product never carries a tag on one screen and none on another, and nothing waits longer than it has to. This implements roadmap items A1, B1, B1b, B2, B3 and B4.

## The data

| What | Route | Same for everyone? | Cached |
|---|---|---|---|
| The deals on one or many products | `GET /public/discounts/product-deals?productIds=a,b,c[&include=vouchers]` | The offers are; what is hidden or marked for a viewer is applied after the cache | One Redis entry per product (`discounts:deal:v6:<id>`), at most 3 minutes and never past the first offer to expire; cleared by discount events |
| The store-wide campaigns for the banner | `GET /public/discounts/campaigns` | The list is; first-order offers are hidden from a returning customer | Redis, cleared by discount events |

`product-deals` answers per product with `bestDiscount` (the offer that saves most right now, with its deal price), `unlockableDiscount` (the offer nearest to unlocking, with how much more to spend) and, only with `include=vouchers`, `allVouchers` (every offer on the product, used ones marked `usedByYou` and listed last).

The api applies the rules once, in one place (`product-deal.util.ts`): cards, the product page and checkout never do discount maths of their own. An offer is shown only while its campaign is running: inactive and deleted campaigns clear the cache by event, and an offer that has expired is dropped when the answer is read, even from a cached copy.

## Where it is fetched

| Screen | What is asked | Loaded by |
|---|---|---|
| Every storefront page (banner) | the campaigns | the storefront layout, on the server (`PromosProvider`) |
| Product page, offers panel | one product with `include=vouchers` | the page, on the server (`serverGetProductDealWithVouchers`) |
| Product page, related shelf | the related products, then their deals | streamed from the server (`RelatedShelfServer`) |
| Catalogue and search results, category rows, store page, trending, "good place to start" | the deals for the cards on screen | the browser, batched (`useBatchProductDeals`), for now |

The browser's batch window is 20 ms (100 ms at most), so cards that render together share one request and a lone shelf does not wait.

## Who sees what, and when

The server draws the page for a **guest**. A signed-in customer first sees that view with first-order offers removed (`safeDealForSignedInViewer`), then their own view replaces it once the sign-in state is known (used offers marked, first-order offers hidden if they have ordered). A guest keeps the server's view and it is not fetched again. Cache keys in the browser include the viewer, so one person's deals are never shown to another.

## What each surface shows

- **Card:** the best offer as a tag and the price after it; when there is none, the offer nearest to unlocking as "add ₦X to unlock".
- **Product page panel:** every offer, the best marked, a used offer marked "Used", an offer needing more spend showing how much.
- **Banner:** the campaigns, rotating; a claimed one shows as claimed.
- **Cart and checkout:** the applied offers and the totals from `GET /cart/discount-preview` (see roadmap C1 to C4); the search drawer rows and the cart lines deliberately do not ask for deals (see the decision below).

## Rules for new screens

1. Ask the single `product-deals` route; never add a second deals route.
2. Prefer the server: load the deals where the product list is loaded and pass them as starting data. Fall back to the browser only for what the server cannot know.
3. Show a skeleton of the tag's size while a deal loads, so the card does not move.
4. Never compute a saving or a deal price in the browser.

## Still to do

The card surfaces in the last table row are fetched in the browser, batched in one request per shelf; moving them to the server is optional now that the deals request is not delayed (B1).

## Decision: compact rows show the price, not the offer

Search drawer rows and cart lines are compact: a thumbnail, a name and one price (the product's own sale price when it has one). They do not ask for deals, because a deal tag on a 64-pixel row is noise, a per-row request in a drawer that opens on every keystroke is cost, and the offers that matter are shown where they are acted on: the product card, the product page's offers panel, and the cart and checkout totals (which come from `GET /cart/discount-preview`, so a shopper is never shown a total the server did not price). The voucher panel and the carousels have skeletons with reserved space (B5).
