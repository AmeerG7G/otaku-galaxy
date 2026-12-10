/**
 * The subset of the existing API contract the storefront reads. Shapes were
 * taken from the live API (`/api/catalog/*`, `/api/cart`,
 * `/api/orders/checkout-quote`, `/api/orders`) — fields the website does not
 * use are simply not declared.
 */

export interface Paginated<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
}

export interface Subcategory {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

export interface Category {
  id: string;
  name: string;
  imageUrl: string | null;
  sortOrder: number;
  isActive: boolean;
  subcategories: Subcategory[];
}

export interface ProductOption {
  id?: string;
  name: string;
  values: string[];
}

/**
 * A colour of a product (STEP 74, migration 087) — its own image and its own
 * stock. Customers never see an inactive colour; a colour with stock 0 is shown
 * as unavailable and cannot be chosen.
 */
export interface ProductVariant {
  id: string;
  /** Arabic — business content is Arabic-only (2026-11-23). */
  colorName: string;
  colorNameAr: string;
  /** `#RRGGBB` or `null`. */
  colorHex: string | null;
  imageUrl: string;
  stock: number;
  isActive: boolean;
  sortOrder: number;
  /** This design's own price (096); `null`/absent = inherits the product price. */
  priceOverride?: number | null;
  /** The price it sells at (server-computed); absent from an older API. */
  price?: number | null;
}

/**
 * The colour snapshot on a cart line, a quote line and an order item — all
 * `null` (or absent from an older API) for a line without a colour.
 * `variantColorName` is Arabic, like `productName`.
 */
export interface LineVariant {
  variantId?: string | null;
  variantColorName?: string | null;
  variantColorNameAr?: string | null;
  variantColorHex?: string | null;
  /** What the option is (090): colour, design or size; absent/null = colour. */
  variantKind?: VariantKind | null;
}

/** What a product's options represent (090, STEP 77) — names the picker, nothing else. */
export type VariantKind = 'color' | 'design' | 'size';

/** One smaller WebP copy of an uploaded image (API migration 109, G-10). */
export interface ImageVariant {
  url: string;
  width: number;
  height: number;
}

/** `thumb` ≈ 400 px wide, `medium` ≈ 1200 px; a missing one means "use the original". */
export interface ImageVariants {
  thumb?: ImageVariant;
  medium?: ImageVariant;
}

export interface Product {
  id: string;
  name: string;
  description: string;
  /** `null` = coming soon, price not announced yet: shown, never sold (the API refuses it, PRODUCT_NOT_PRICED). */
  price: number | null;
  /** Price for two pieces of this product, any options (migration 085); `null`/absent = no offer. */
  pairPrice?: number | null;
  stock: number;
  images: string[];
  /**
   * Smaller copies of `images` and the colours' `imageUrl`, keyed by that
   * original reference (G-10). Absent (older API) or missing a key = the image
   * has no variant yet: show the original. `images` itself always holds the
   * originals (zoom, JSON-LD).
   */
  imageVariants?: Record<string, ImageVariants>;
  categoryId: string;
  subcategoryId: string | null;
  isActive: boolean;
  previousPrice: number | null;
  discountPercent: number | null;
  /**
   * A discount campaign in force now (migration 102); `null`/absent = none.
   * `price` is already after it and `previousPrice` before it — never subtract here.
   */
  campaign?: ProductCampaign | null;
  hasDeliveryPromo: boolean;
  deliveryPromoAmount: number;
  restockAt: string | null;
  /**
   * When sales open for a scheduled «coming soon» product (100) — sent only
   * while it is still ahead, together with `price: null`. Absent/`null` = on sale
   * (or an older API).
   */
  availableForSaleAt?: string | null;
  options?: ProductOption[];
  /** Ordered colours; `[]`/absent = no colours (the product's own stock is sold). */
  variants?: ProductVariant[];
  /** What `variants` represent (090); absent (older API) = colour. */
  variantKind?: VariantKind;
  /** Average of approved reviews; `null`/absent = none yet. */
  rating?: number | null;
  reviewCount?: number;
  /**
   * The signed-in customer's own state (STEP 76 B1) — only on a product read
   * made with a customer token; absent for visitors and from an older API.
   */
  viewer?: ProductViewer;
}

export interface ProductViewer {
  isFavorite: boolean;
  /** Subscribed to the whole product («أعلمني عند توفره»). */
  restockSubscribed: boolean;
  /** The colours this customer waits for (migration 088). */
  restockVariantIds: string[];
}

export const PRODUCT_SORTS = ['newest', 'price_asc', 'price_desc', 'rating'] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export interface Governorate {
  id: string;
  name: string;
  deliveryFee: number;
  /** Fee range of the active zones; `null` when the governorate has none (its flat fee applies). */
  zoneFeeMin?: number | null;
  zoneFeeMax?: number | null;
  isActive: boolean;
}

export interface Zone {
  id: string;
  governorateId: string;
  name: string;
  deliveryFee: number;
}

/** A campaign discount as the API reports it (102) — display only. */
export interface ProductCampaign {
  amount: number;
  originalPrice: number;
  finalPrice: number;
  percent: number | null;
  /** `null` = no end date. */
  endsAt: string | null;
}

export interface CartLine extends LineVariant {
  id: string;
  productId: string;
  productName: string;
  productImage: string | null;
  optionValue: string | null;
  quantity: number;
  unitPrice: number;
  pairPrice?: number | null;
  /** From the server, after the two-piece offer across this product's lines — never computed here. */
  lineTotal: number;
  /** The colour's stock for a colour line, else the product's. */
  stock: number;
  hasDeliveryPromo: boolean;
  deliveryPromoAmount: number;
  /** Campaign discount per piece now (102); `unitPrice` is after it. `null`/absent = none. */
  campaignDiscount?: number | null;
  originalUnitPrice?: number | null;
  campaignPercent?: number | null;
  campaignEndsAt?: string | null;
}

export interface CartAdjustment {
  lineId?: string;
  productId?: string;
  reason?: string;
  [key: string]: unknown;
}

export interface Cart {
  items: CartLine[];
  adjustments: CartAdjustment[];
}

export interface CheckoutQuote {
  productsTotal: number;
  birthdayDiscount: number;
  loyaltyDiscount: number;
  /** A level gift rides with this order (one level reward per order — STEP 77). */
  loyaltyGiftActivated?: boolean;
  discount: number;
  deliveryFee: number | null;
  deliveryDiscount: number;
  total: number | null;
  /** The priced lines the order would be created from — what the shopper reviews. */
  lines: QuoteLine[];
  /** What would make the API refuse the order right now (unavailable product, short stock). */
  issues: QuoteIssue[];
  /**
   * Sent back as `expectedQuote`: the API refuses the order (409
   * QUOTE_CHANGED) if anything the shopper reviewed has changed. `null` while
   * nothing is submittable yet (no destination, empty cart, open issues).
   */
  fingerprint: string | null;
}

export interface QuoteLine extends LineVariant {
  productId: string;
  optionValue: string | null;
  quantity: number;
  unitPrice: number;
  pairPrice?: number | null;
  lineTotal: number;
}

export type QuoteIssue = (
  | { code: 'PRODUCT_UNAVAILABLE'; productId: string }
  | { code: 'PRODUCT_NOT_PRICED'; productId: string }
  | { code: 'INSUFFICIENT_STOCK'; productId: string; available: number }
  | { code: 'VARIANT_UNAVAILABLE'; productId: string }
) & { variantId?: string | null };

export interface OrderItem extends LineVariant {
  productId: string | null;
  productName: string;
  imageUrl: string | null;
  optionValue: string | null;
  price: number;
  /** Two-piece price at order time (085); `null`/absent = no offer or an older order. */
  pairPrice?: number | null;
  quantity: number;
  /** What the shopper paid for the line — below `price × quantity` when the two-piece offer applied. */
  lineTotal: number;
}

export interface OrderStatusEvent {
  status: string;
  note: string | null;
  createdAt: string;
}

export interface OrderPage extends Paginated<Order> {
  statusCounts: Record<string, number>;
}

export interface Order {
  id: string;
  number: string;
  status: string;
  province: string;
  zoneName: string | null;
  deliveryFee: number;
  deliveryDiscount: number;
  fullAddress: string;
  phone: string;
  productsTotal: number;
  discount: number;
  loyaltyDiscount: number;
  /** A level gift is attached to this order and arrives with it. */
  loyaltyGiftActivated?: boolean;
  total: number;
  createdAt: string;
  items: OrderItem[];
  rejectionReason: string | null;
  deliveryNote: string | null;
  statusHistory: OrderStatusEvent[];
  /** Receipt confirmed: the order's products may be reviewed. The API decides, never this site. */
  canReview?: boolean;
  /** Products still waiting for a review (none yet, or a rejected one to correct). */
  reviewableProductCount?: number;
}

export interface PublicUser {
  id: string;
  username: string;
  phone: string;
  role: 'customer' | 'admin';
  gender: 'male' | 'female' | null;
  avatarUrl?: string | null;
}

export interface LoyaltyLevel {
  key: string;
  number: number;
  nameNeutral: string;
}

// ═══ STEP 76 — the customer's own records, as the API returns them to the app ═══

export type ReviewStatus = 'pending' | 'approved' | 'rejected';

export interface Review {
  id: string;
  productId: string;
  productName: string;
  rating: number;
  comment: string;
  photoUrls: string[];
  status: ReviewStatus;
  rejectionReason: string | null;
  customerName: string;
  createdAt: string;
}

export interface Level {
  key: string;
  number: number;
  requiredPoints: number;
  nameMale: string;
  nameFemale: string;
  nameNeutral: string;
  rewardKind: 'none' | 'discount' | 'gift';
  /** The reward in words, from the API's own ladder. */
  reward: string;
}

export interface RewardState {
  levelKey: string;
  requiredPoints: number;
  kind: 'discount' | 'gift';
  unlocked: boolean;
  claimed: boolean;
  consumed: boolean;
  claimedAt: string | null;
  consumedAt: string | null;
  fulfilledAt: string | null;
  /** Show the claim button now — decided by the API. */
  claimable: boolean;
}

export interface PointsActivity {
  id: string;
  label: string;
  amount: number;
  occurredAt: string;
}

export interface PointsSummary {
  balance: number;
  activity: PointsActivity[];
  levels: Level[];
  level: Level;
  nextLevel: Level | null;
  pointsToNextLevel: number;
  levelProgress: number;
  rewards: RewardState[];
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
  orderId: string | null;
  reviewId: string | null;
  productId: string | null;
}

export interface BirthdayStatus {
  unlocked: boolean;
  day: number | null;
  month: number | null;
  hasBirthday: boolean;
  isBirthdayToday: boolean;
  rewardAvailable: boolean;
  discountPercent: number;
}

export interface ProductAlert {
  productId: string;
  name: string;
  restockAt: string | null;
  inStock: boolean;
}

export interface ColorAlert {
  productId: string;
  variantId: string;
  nameAr: string;
  colorNameAr: string;
  colorHex: string | null;
  inStock: boolean;
}
