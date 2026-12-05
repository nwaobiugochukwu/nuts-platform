# Browser checks

Things that can only be confirmed by using the app in a browser. About 30 minutes. Start the stack (`npm run dev`, which also warms the pages), then work down the list and tick what passes. When something fails, send me: the page address, what you did, what you expected, what happened, the browser (Brave, Chrome), and a screenshot or the red lines from the browser console (F12, Console). For a slow screen also send the Network tab (F12, Network, sort by Time).

Demo accounts (password `DemoPass#2026` for both): customer `demo.customer@nuts.example`, vendor `demo.vendor@nuts.example`. The storefront is at <http://localhost:5173>, Grafana at <http://localhost:3030>.

Check each screen at a phone width (about 360 px), a tablet width and a laptop width (F12, then the device toolbar).

## 1. Sign in and notifications
- [ ] Sign in as the demo customer. A centred "Stay in the loop" dialog appears about a second and a half after the page loads, with **Allow notifications** and **Not now**.
- [ ] In Brave, with "Use Google services for push messaging" off (`brave://settings/privacy`), the dialog explains this and shows the fix instead of failing silently.
- [ ] **Not now** closes it and it does not come back on the next page. **Allow notifications** opens the browser's own prompt.

## 2. Product page
- [ ] Open any product. The **vouchers** section and the **reviews** section start closed and open and close with a click, at all three widths.
- [ ] A product with sizes or colours: choosing an option changes the price and stock shown, and **Add to cart** adds the chosen variant.
- [ ] The offers panel lists the available offers, the best one first. An offer you have used shows **Used**.
- [ ] "You may also like" fills in with products; moving to another product from it shows that product's own shelf, with no old cards left under a loading skeleton and no two skeletons on top of each other. *(Known weak spot, tell me what you see.)*
- [ ] **Accordions** ("About the vendor", "Product details") open and close.

## 3. Category pages and scrolling
- [ ] Open a root category (for example Fashion & Apparel): one row per sub-category, each with products and a "View all" link.
- [ ] Open a sub-category: scrolling to the bottom loads more products by itself. There is **no "Load more" button**, and when there are no more products it simply stops.
- [ ] Open `/discover`: the same automatic loading.
- [ ] The category menu is in the top bar on **Wallet, Orders, Vouchers, Account, Reviews and Checkout** as well, and appears with the page (no gap that fills in later).

## 4. Search and cards
- [ ] Search for `dress` in the search bar: suggestions appear as you type; pressing Enter shows ranked results on `/search`, with a "Matching categories" row of links.
- [ ] Product cards on the home page, category rows and search show discount tags (for example "10% off", price after discount). *(Tell me if a card on one screen has a tag and the same product has none on another.)*

## 5. Cart and checkout
- [ ] Add two products to the cart. The cart page shows the items, quantities and total; changing a quantity updates the total.
- [ ] Open checkout. Watch the delivery address area as the page loads. **Does an empty address form appear first and then change into your saved address?** (This is the known flaw C1 and C2 will fix; tell me how long it shows.)
- [ ] Apply the code `FREESHIP`. The discount line appears and the amount to pay updates. Note how long it takes and whether the amount jumps.
- [ ] Press **Pay**: you reach Paystack's page. Only complete a payment if you are using Paystack's test keys.

## 6. Screens I split without changing behaviour
Sign in as the vendor for the vendor screens. I have no demo admin; skip the admin ones if you have no admin account.
- [ ] **Vendor products**: create a product (with and without variants), edit it, adjust stock (+ and -), deactivate and reactivate it, delete it.
- [ ] **Vendor discounts**: create a coupon for the whole store and one for chosen products, edit it, deactivate, reactivate, delete; the product picker searches.
- [ ] **Admin products and admin discounts** (if you have an admin account): the same, including the category picker on discounts.
- [ ] **Register**: step 1 (name, email, password, optional referral code that shows valid or invalid), step 2 (the six-digit code; the resend timer counts down), step 3 (delivery address). Google sign-up works and a suspended account shows its notice.

## 7. Grafana
- [ ] Dashboard **NUTS overview**: "Consumers running, and queues that lost theirs" shows about 32 consumers and 0 lost; "Messages waiting (the 8 busiest queues)" shows at most 8 lines; the dead-letter queue tile shows 0.
- [ ] No panel says "No data".

## Report
Send the failures in one message, most important first. Anything that is only slow (not wrong) is useful too: say which screen and roughly how many seconds.
