# «العروض والخصومات» — Discount campaigns (migration 102)

Status: built on branch `feat/discount-campaigns` (from `origin/dev` 1d87ab0), 2026-12-02.
Not committed, not pushed, not deployed.

## 1. Owner decisions (2026-12-02)

Asked explicitly because no document recorded them:

| Question | Decision |
|---|---|
| Product with a manual «was» price (`previous_price`) inside a campaign scope | **No campaign discount.** Its manual offer stays exactly as it was. Preview reason: `manual_offer`. |
| Product with a pair price (085 `pair_price`) | **No campaign discount.** Preview reason: `pair_offer`. |
| Two or more campaigns cover one product | **Never stacked. Largest amount wins**; tie → earliest `starts_at`; tie → earliest `created_at`; tie → id. |
| Campaign amount ≥ product price | **That product is skipped** (never free or negative). The campaign still saves and still covers the others. If the price later rises above the amount, the product becomes eligible. |

## 2. Business rules

- **Discount type.** A fixed whole-IQD amount (1 … 100,000,000) deducted from the current `products.price` of **each** eligible product independently. 1,000 off → 10,000→9,000, 20,000→19,000, 5,000→4,000.
- **Percentage.** Informational only, per product: `round(amount / originalPrice × 100)`, the same rounding as the existing `discountPercent` (016) and `product_discount_percent()`. No campaign-wide percentage is stored. The 250-IQD rounding rule (BR-33) applies to *calculated* discounts (birthday, level reward); a campaign amount is admin-entered, not calculated, so it is not rounded.
- **Eligibility** (one SQL function, `product_campaign_offer`): stored `state = 'published'` **and** `starts_at <= now < ends_at` (or no `ends_at`) **and** the product is in scope (individually, by category, or by subcategory) **and** not in the campaign's exclusions **and** it has a price, no `previous_price`, no `pair_price`, and `amount < price`.
- **Exclusions win** over every inclusion. A product cannot be both included individually and excluded in the same campaign (400 + unique index).
- **Lifecycle.** Stored state: `draft | published | paused | ended`. Displayed status adds time: `scheduled` (published, before start), `active`, `expired` (published, after end). Transitions: draft→published|ended, published→paused|ended, paused→published|ended, ended→nothing. Publishing/resuming a campaign whose end has passed is refused (`CAMPAIGN_WINDOW_OVER`); extend the end first. Ended campaigns cannot be edited.
- **No scheduler.** Activation and expiry are decided at read time, so a delayed or missing job cannot leave a stale discount. Times are entered and displayed in Baghdad time (UTC+3, no DST) — the dashboard's existing `storeDate` helpers.
- **Precedence with other discounts.** The campaign changes the unit price; the pair offer never coexists with it (rule above); the birthday and level discounts are computed afterwards on the resulting products total, exactly as they are for the pair offer; the delivery promo is untouched.

## 3. Where the price is decided

| Place | Behaviour |
|---|---|
| `product_campaign_offer()` (migration 102) | The only resolver. |
| `catalogRepo.mapProduct` | Every customer product read: `price` = after campaign, `previousPrice` = before, `discountPercent`, `campaign {id, amount, originalPrice, finalPrice, percent, endsAt}`. Older installed apps show it correctly as a normal struck price. Campaign name is never sent to customers. |
| `withBasePricing` | Every dashboard product read/write response: base `price` (what is edited), plus `campaign` for display. Prevents saving the discounted price as the base. |
| `cartRepo` | `unitPrice` after campaign, plus `originalUnitPrice`, `campaignDiscount`, `campaignPercent`, `campaignEndsAt`. |
| Checkout quote + order create | Read through the same mapper inside the transaction; `expectedPrices` and the quote fingerprint already reject a stale price (409 `PRODUCT_PRICE_CHANGED` / `QUOTE_CHANGED`). |
| Sorting by price | Uses the effective price. |

Clients never subtract: Flutter, the web store and the dashboard display server numbers.

## 4. Cart refresh

The cart stores no price (server rule since CA-14); every `GET /cart` re-reads the current price. The app already syncs on resume, every 60 s in the foreground with a non-empty cart, on opening the cart tab and before checkout; concurrent syncs share one request, and a failed sync keeps the last server-confirmed lines (no locally computed price ever replaces a server price). New: the notice distinguishes `cartSyncOfferEnded` / `cartSyncOfferStarted` from a generic price change; cart lines show the struck original price; and when a refresh fails (offline) the cart is marked `pricesUnverified` and says «تعذّر تحديث الأسعار…» until the next successful server response. The cart is not persisted on the device: after a restart it is loaded from the server. Checkout cannot succeed with an outdated price: 409, the app re-syncs and returns to the cart.

## 5. Order snapshot

`order_items` gains `campaign_id`, `campaign_name`, `campaign_discount` (per unit), written in the order-creation transaction from the same product read that produced `price`. `list_price` (077 trigger) is the pre-campaign price, and a CHECK enforces `list_price = price + campaign_discount`. A trigger makes the campaign columns and `price` immutable after insert. Customer order JSON: `campaignDiscount`, `originalPrice`; admin also gets `campaignId`, `campaignName`. Historical orders keep NULL — no backfill. Idempotent replays return the stored order unchanged.

## 6. API (`/api/admin`, permission `products` for every route)

| Route | Purpose |
|---|---|
| `GET /discount-campaigns` | List with status and scope counts |
| `GET /discount-campaigns/:id` | Detail, scope with names, last 50 events |
| `POST /discount-campaigns` | Create (`publish: true` publishes at once) |
| `PATCH /discount-campaigns/:id` | Edit (any field; scope lists replace) |
| `POST /discount-campaigns/:id/{publish,pause,resume,end}` | Lifecycle |
| `POST /discount-campaigns/preview` | Effective product list with prices, percent, skip reason, overlaps and winner — computed by the server |

Inputs are strict zod schemas (unknown keys → 400). Every change writes a `discount_campaign_events` row (snapshot after the action) in addition to the general admin audit.

## 7. Migration and rollback

- Up: `backend/src/database/migrations/102_discount_campaigns.sql` (096–101 are taken by unmerged branches; a gap is allowed by `migration-numbering`).
- Down: `backend/scripts/rollback/102_discount_campaigns.down.sql` — drops the campaign tables and the order-item campaign columns. Order amounts stay; the reason for the difference is lost, so export first (query in the script).
- Tested up → down → up by `tests/migration-rollback.test.ts`.

## 8. Known limits

- The preview lists at most 1,000 products (`truncated: true` beyond).
- The overlap preview considers other **published** campaigns only; paused ones are not shown as competitors until resumed.
- New Sorani strings (`cartSyncOfferEnded`, `cartSyncOfferStarted`, `offerEndsOn`) are provisional and `NEEDS_NATIVE_REVIEW`, like the rest of the corpus.
