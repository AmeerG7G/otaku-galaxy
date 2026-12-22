# PROJECT_FEATURE_SPEC — Otaku Galaxy (مجرة الأوتاكو)

**Functional source of truth.** Audit-only document. No application code, migration, test, or
design file was modified while producing it.

- **Audit date:** 2026-08-24
- **Repo:** `/home/ameer/otaku_galaxy` — branch `master`, HEAD `a08f924`
- **Working tree:** dirty (large uncommitted change set; audit describes the *working tree*, not HEAD)
- **Visual source of truth read:** `/home/ameer/Videos/Otaku Galaxy v2.dc.html` (358,769 bytes, 28 screen states, 46 section blocks) — inspected via text/label/state extraction
- **Backend tests executed:** `npm test` in `backend/` → **10 files, 115 tests, all passing** (live PostgreSQL) — *re-run 2026-08-25; the original audit run was 9 files / 73 tests*
- **Flutter tests executed:** `flutter test` → **276 tests, 275 passing, 1 failing** (`test/api_integration_test.dart` — pre-existing, see §1.6) — *re-run 2026-08-25*
- **Latest full audit:** 2026-08-25 — see **§17 CURRENT IMPLEMENTATION AUDIT** at the end of this document, which supersedes any older status claim in §1–§15 where they disagree.

> ⚠️ **Snapshot caveat.** Files were being edited by another process concurrently while this audit
> ran (mtimes of 2026-08-24 06:24–06:32 on `cart_state.dart`, `order_data_screen.dart`,
> `order_data.dart`, `product.dart`, `order.dart`, and a **new** `test/business_rules_test.dart`
> created at 06:32). Every claim below was re-verified against file contents at the time of writing;
> the five load-bearing findings were re-confirmed by grep immediately before publishing. The
> specific in-flight area (delivery-promo preview) is called out explicitly in §6-E and §7.4.
>
> **Test counts are as-of the run**, not as-of now: `flutter test` executed at ~06:29, before
> `test/business_rules_test.dart` existed, so that file is **not** included in the 218/217/1 figures
> and is **not** reflected in the §11 coverage matrix.

---

## Status vocabulary

| Marker | Meaning |
|---|---|
| `COMPLETE` | Traced end-to-end through real code: UI → state → repo → HTTP → controller → service → repo → SQL, and covered by a test |
| `PARTIAL` | Chain exists but a link is incomplete, or a sub-capability is absent |
| `PARTIAL — UI EXISTS / FUNCTIONALITY MISSING` | Widget renders; no working data path behind it |
| `BACKEND EXISTS / UI MISSING` | Server capability with no client that reaches it |
| `BROKEN INTEGRATION` | Client reads a path/field the server does not serve |
| `ORPHANED API` | Endpoint exists, is reachable, and nobody calls it |
| `UNUSED DATA MODEL` | Column/table written or defined but never read by any UI |
| `MISSING` | Absent from the codebase entirely |
| `UI ONLY` | Values are hardcoded in the client with no server origin |

**Priorities:** `P0` security / financial / data corruption / core auth · `P1` core customer
functionality · `P2` important feature · `P3` polish / optional.

---

# STEP 1 — PROJECT INVENTORY

## 1.1 Repository shape

| Area | Path | Files | Stack |
|---|---|---|---|
| Flutter app (customer) | `lib/` | 182 `.dart` | Flutter, `flutter_bloc` (Cubit), `auto_route`, `get_it`, `dio`, `flutter_secure_storage`, `shared_preferences` |
| Backend API | `backend/src/` | 66 `.ts` | Node + Express 5, TypeScript ESM, `pg` (raw SQL, no ORM), `zod`, `jsonwebtoken`, `bcryptjs`, `multer`, `helmet`, `express-rate-limit` |
| Admin dashboard | `admin/src/` | 52 `.ts/.tsx` | React + Vite, Ant Design, TanStack Query, Zustand, axios |
| Migrations | `backend/src/database/migrations/` | 19 `.sql` | Plain SQL, applied by `backend/scripts/migrate.ts` |
| Backend tests | `backend/tests/` | 9 `.test.ts` + 2 helpers | Vitest + supertest against a real test DB |
| Flutter tests | `test/` | 11 `.dart` | `flutter_test`, incl. live-server integration tests |
| Design source | `/home/ameer/Videos/Otaku Galaxy v2.dc.html` | 1 | Design-canvas prototype (Arabic + Sorani Kurdish) |

There is **no `CLAUDE.md`** anywhere in the repository.

## 1.2 Flutter inventory

**Routes** — `lib/core/router/app_router.dart` (auto_route, generated `app_router.gr.dart`):

| Path | Page | Guard |
|---|---|---|
| `/` | `SplashRoute` (initial, `keepHistory:false`) | — |
| `/onboarding` | `OnboardingRoute` | — |
| `/login`, `/register`, `/forgot-password`, `/otp`, `/reset-password` | auth screens | — (deliberately ungated) |
| `/main` → `home`, `categories`, `cart`, `account` | `MainNavigationRoute` shell | — |
| `/search`, `/category-products/:categoryId`, `/product/:productId` | browse | — (guest allowed) |
| `/favorites`, `/personalize`, `/community` | | — (in-screen guest prompt) |
| `/order-data`, `/order-review`, `/orders`, `/order-detail/:orderId` | checkout & orders | `AuthGuard` |
| `/settings`, `/notifications`, `/galaxy-points` | account | `AuthGuard` |
| `/rate-order`, `/review-submitted`, `/write-review` | reviews | `AuthGuard` |
| `/collection/:collectionId` | collections | `AuthGuard` |

`AuthGuard` (`lib/core/router/guards/auth_guard.dart`) resolves `next(false)` then pushes
`LoginRoute` — it does **not** leave the navigation pending.

**Bottom navigation** is 5 tabs via `IndexedStack` in
`lib/features/main_navigation/presentation/screens/main_navigation_screen.dart`
(`MainTab.community = 2`, rendered as the raised centre tab) even though the router declares only 4
`/main` children. Community is therefore reachable both as a tab and as `/community`.

**Cubits / Blocs** (all `registerLazySingleton` in `lib/core/di/injection_container.dart`):
`AuthCubit`, `CartCubit`, `FavoritesCubit`, `ThemeCubit`, `LocaleCubit`, `ReviewsCubit`,
`PointsCubit`, `NotificationsCubit`, `CollectionsCubit`.

**Repositories (interfaces → implementations):**

| Domain interface | Implementation | Transport |
|---|---|---|
| `AuthRepository` | `AuthRepositoryImpl` | HTTP |
| `ProductRepository` | `ProductRepositoryImpl` | HTTP |
| `GovernorateRepository` | `GovernorateRepositoryImpl` | HTTP |
| `OrderRepository` | `OrderRepositoryImpl` | HTTP |
| `CartRepository` | `CartRepositoryImpl` | HTTP |
| `FavoritesRepository` | `FavoritesRepositoryImpl` | HTTP |
| `ReviewRepository` | `ApiReviewRepository` | HTTP |
| `PointsRepository` | `ApiPointsRepository` | HTTP |
| `NotificationRepository` | `ApiNotificationRepository` | HTTP |
| `CollectionRepository` | `ApiCollectionRepository` | HTTP |
| — | `BirthdayStorage` | HTTP (server-backed, sync getters over a cached snapshot) |
| — | `StoreSettingsRepository` | HTTP (cached) |
| — | `OnboardingStorage`, `PersonalizeStorage`, `NotificationPrefsStorage`, `SearchHistoryStorage` | `SharedPreferences` |
| — | `AuthLocalStorage` | `FlutterSecureStorage` |

There are **no local/mock repository implementations left** — every domain repository is HTTP-backed.

**Use cases** (thin, 1 method each): `Login`, `Register`, `SendOtp`, `ForgotPassword`, `VerifyOtp`,
`ResetPassword`, `GetMe`, `UpdateProfile`, `ChangePassword`, `FetchHome`, `FetchProducts`,
`FetchCategories`, `FetchCategoryProducts`, `SearchProducts`, `FetchProductDetails`,
`FetchGovernorates`, `PlaceOrder`, `FetchMyOrders`, `FetchOrderDetails`.

**Entities:** `User`, `AuthSession`, `Product`/`ProductOption`, `Category`, `Banner`, `Governorate`,
`DeliveryZone`, `HomeData`, `ProductPage`, `ProductSort`, `CartItem`, `Order`/`OrderStatus`,
`OrderData`, `Review`, `PointsActivity`, `OtakuLevel`, `Collection`, `AppNotification`.

**API client** — `lib/core/network/api_client.dart`: single Dio instance, injects
`Authorization: Bearer` from `AuthLocalStorage.token`, unwraps the uniform
`{ success, data, message, error:{code} }` envelope, calls `AuthCubit.forceLogout()` on 401, exposes
`uploadImage()` (multipart from bytes — web-safe, MIME from the bytes' signature, 60 s upload timeout,
returns the validated `/uploads/…` ref) and `probeHealth()`.

**Base URL** — `lib/core/config/app_config.dart`: `--dart-define=API_BASE_URL` override →
per-environment explicit URL → dev default (`http://10.0.2.2:4000/api` on Android, else
`http://localhost:4000/api`). Staging/production both point at the placeholder
`https://api.otaku-galaxy.example/api`.

**Theme** — `lib/core/design_system/`: tokens (`app_colors`, `app_dimens`, `app_theme_colors`),
`AppTheme.light`/`AppTheme.dark`, and ~40 reusable components under `components/`.

**Localization** — `lib/core/l10n/app_strings.dart`: Arabic + Sorani Kurdish (`ckb`), **18 keys
only** (nav labels + a handful of shared titles). All other UI text is hardcoded Arabic.

## 1.3 Backend inventory

**Composition** — `backend/src/app.ts`:
`helmet` (with `crossOriginResourcePolicy: cross-origin` so images load from another origin) → `cors`
(`config.corsOrigins`) → `express.json({limit:'1mb'})` → global rate limiter → `GET /health` →
`express.static` for `/uploads` → `/api/auth` → `/api/catalog` → `/api` (authenticated customer) →
`/api/admin` (authenticate + requireAdmin) → 404 handler → error handler.

**Route files:** `routes/auth.ts`, `routes/catalog.ts`, `routes/customer.ts`, `routes/admin.ts`.

**Controllers:** `authController`, `catalogController`, `cartController`, `favoritesController`,
`orderController`, `communityController`, `mediaController`, `publicExtrasController`,
`adminController`, `adminExtrasController`.

**Services:** `authService`, `otpService`, `catalogService`, `cartService`, `orderService`,
`favoritesService`, `reviewsService`, `pointsService`, `birthdayService`, `collectionsService`,
`notificationsService`, `mediaService`, `settingsService`, `franchisesService`, `adminService`.

**Repositories:** `userRepo`, `verificationRepo`, `catalogRepo` (`productRepo`/`categoryRepo`/
`subcategoryRepo`), `storefrontRepo` (`bannerRepo`/`governorateRepo`), `cartRepo`, `favoritesRepo`,
`orderRepo`, `reviewsRepo`, `pointsRepo`, `birthdayRepo`, `collectionsRepo`, `notificationsRepo`,
`franchisesRepo`, `zonesRepo`, `settingsRepo`, `mediaRepo`, `statsRepo`.

**Validators (zod):** `auth.ts`, `catalog.ts`, `cart.ts`, `orders.ts`, `community.ts`,
`franchises.ts`, `admin.ts`. `utils/zod.ts#parse` converts any failure into a uniform
`400 VALIDATION_ERROR`.

**Middleware:** `auth.ts` (`authenticate`, `requireAdmin`), `error-handler.ts` (`errorHandler`,
`notFoundHandler`, `authRateLimiter`, `globalRateLimiter`), `upload.ts` (multer memory storage,
5 MB, 1 file, MIME allow-list).

**Storage** — `storage/index.ts`: `StorageDriver` interface + `LocalDiskStorage` writing to
`uploads/<purpose>/<YYYY>/<MM>/<uuid><ext>`, plus `sniffImageMime()` magic-byte validation
(JPEG `FF D8 FF`, PNG 8-byte signature, RIFF/WEBP).

**Transactions** — `database/pool.ts#withTransaction`: BEGIN/COMMIT/ROLLBACK with guaranteed
`client.release()`.

## 1.4 Database inventory (19 migrations)

| # | Migration | Tables / objects created |
|---|---|---|
| 001 | `users` | `users`, `verification_codes`, `idx_users_phone`, `idx_verification_codes_phone_purpose` |
| 002 | `categories` | `categories`, `subcategories`, `idx_subcategories_category` |
| 003 | `products` | `products`, `product_images`, `product_options` + 4 partial indexes |
| 004 | `storefront` | `banners`, `governorates` + partial indexes |
| 005 | `favorites_cart` | `favorites`, `carts`, `cart_items` |
| 006 | `orders` | `order_number_seq`, `orders`, `order_items`, `order_status_history` |
| 007 | `search_and_triggers` | `pg_trgm`, GIN + `text_pattern_ops` indexes on `products.name`, `set_updated_at()` + 7 triggers |
| 008 | `orders_item_image` | `order_items.image_url` |
| 009 | `reviews` | `reviews` + 4 indexes, `refresh_product_rating()`, `reviews_sync_product_rating()` trigger |
| 010 | `points` | `points_ledger` + 2 unique partial indexes (duplicate-award guards) |
| 011 | `collections` | `collections`, `collection_products` |
| 012 | `notifications` | `notifications` + 2 indexes |
| 013 | `birthday` | `users.birth_day/birth_month/birthday_set_at` + pair CHECK, `birthday_discount_usage` (UNIQUE `user_id, used_year`) |
| 014 | `franchises` | `franchises`, `product_franchises` |
| 015 | `delivery_zones` | `governorate_zones`, `orders.zone_id`, `orders.zone_name`, Najaf default zones |
| 016 | `promotions` | `products.previous_price`, `products.has_delivery_promo`, CHECK `previous_price > price`, `product_discount_percent()` |
| 017 | `store_settings` | `store_settings` k/v + 3 social seeds |
| 018 | `media` | `media_files` (purpose CHECK: product/review/avatar/banner/franchise) |
| 019 | `delivery_promo_amount` | `products.delivery_promo_amount` + consistency CHECK, `orders.delivery_discount` + `delivery_discount <= delivery_fee` CHECK |
| 020 | `delivery_and_rating_window` | `orders.delivered_at`, `orders.rating_available_at`, `orders.rating_reminder_sent_at` + 3 CHECKs, backfill of historical COMPLETED orders, `idx_orders_rating_reminder_due` |
| 021 | `relative_media_urls` | **Data normalisation only, no schema change.** `media_ref_to_relative()` helper + rewrite of 8 media columns from absolute to relative refs |
| 022 | `rating_window_anchored_to_dispatch` | `orders.dispatched_at`; drops `orders_rating_window_pair` + `orders_rating_after_delivery`; adds `orders_rating_after_dispatch`; backfills `dispatched_at` from history and re-anchors unsent windows |
| 023 | `media_category_purpose` | Adds `'category'` to the `media_files.purpose` CHECK + relabels category uploads previously filed as `banner` |

**Table count:** 24 tables + 1 sequence + 4 functions + 9 triggers. **23 migrations applied** (verified against `schema_migrations` on 2026-08-25).

## 1.5 Admin dashboard inventory

15 routes in `admin/src/App.tsx`, all lazy-loaded behind `ProtectedRoute` + `AppLayout`:
`/login`, `/` (DashboardHome), `/orders`, `/orders/:id`, `/products`, `/products/new`,
`/products/:id/edit`, `/categories`, `/banners`, `/governorates`, `/customers`, `/offers`,
`/reviews`, `/franchises`, `/zones`, `/settings`.

API modules: `authApi`, `productsApi`, `categoriesApi`, `bannersApi`, `governoratesApi`,
`ordersApi`, `customersApi`, `communityApi` (stats + reviews + franchises + zones + settings),
`uploadsApi`.

Shared components: `ProtectedRoute`, `AppLayout` + `nav`, `ProductForm`, `ImagesEditor`,
`ImageUploadField`, `OptionsEditor`, `StatusTransitionButtons`, `StatusBadge`, `EmptyState`,
`PageLoader`, `PagePlaceholder`.

## 1.6 Test inventory

| Suite | File | Tests | Result |
|---|---|---|---|
| Auth | `backend/tests/auth.test.ts` | 10 | ✅ |
| Catalog + promotions + sorting | `backend/tests/catalog.test.ts` | 13 | ✅ |
| Cart + orders | `backend/tests/orders.test.ts` | 4 | ✅ |
| Admin PATCH integrity + stock on rejection | `backend/tests/admin-integrity.test.ts` | 9 | ✅ |
| Reviews, points, collections, notifications, birthday, zones | `backend/tests/community.test.ts` | 12 | ✅ |
| Community category filter | `backend/tests/community-filter.test.ts` | 6 | ✅ |
| Confirm receipt | `backend/tests/confirm-receipt.test.ts` | 7 | ✅ |
| Delivery promo | `backend/tests/delivery-promo.test.ts` | 8 | ✅ |
| Media upload | `backend/tests/media.test.ts` | 5 | ✅ |
| **Backend total** | | **73** | **✅ all pass** |
| Flutter — design-system smoke, config, DI wiring, session restore, preferences, personalize, header contrast, network failure states, profile contract, widget | `test/*.dart` | 217 | ✅ |
| Flutter — onboarding screen (v2 reconstruction) | `test/onboarding_screen_test.dart` | 11 | ✅ |
| Flutter — live-server integration | `test/api_integration_test.dart` | 1 of them | ❌ **FAILS** |
| Flutter — *added after the run* | `test/business_rules_test.dart` (created 06:32) | not run | ⚠️ **unmeasured by this audit** |

**Known failure (verified, reproduced twice):**
`test/api_integration_test.dart` → *«أقسام الإكسسوارات والحقائب: تحميل منتجاتها ومجموعاتها الفرعية»*
`Expected: non-empty / Actual: []` — «المجموعة الفرعية "ميداليات" في القسم "إكسسوارات" يجب أن تحتوي منتجات».
The test asserts *every* subcategory of «إكسسوارات»/«حقائب» contains at least one product. The
subcategory «ميداليات» exists in the running dev database but is not in `backend/scripts/seed.ts`
(which defines only `سلاسل, خواتم, بروشات` for that category). This is a **data-state failure, not a
code defect** — but it means the Flutter suite is not hermetic: `api_integration_test.dart` requires
a live backend on `localhost:4000` plus specific mutable DB content.

---

# STEP 2 & 3 — FEATURE INVENTORY, TRACED THROUGH THE STACK

Each feature below was traced by reading the actual files named. Anything not traced is marked as
such.

## 2.1 AUTHENTICATION

> **2026-09-12 — SMS/OTP removed. Accounts are admin-managed.** Registration and
> logged-out password recovery are **requests** an administrator resolves from the
> dashboard after verifying the person over WhatsApp — manually. No SMS code, no
> email code. The former OTP sections below §19.2/§19.3 are kept as history and are
> marked SUPERSEDED. Legacy sources live, uncompiled, under `legacy/otp/`.

### Registration → admin approval — `COMPLETE` *(admin-managed since 2026-09-12)*
```
register_screen.dart (form UNCHANGED: name · phone · password · gender)
  → AuthCubit.register → RegisterUsecase → AuthRepositoryImpl.register
  → POST /api/auth/register (202) → authController.register → registerSchema
  → authService.register → userRepo.create (INSERT users, bcrypt hash, phone_verified_at = NULL)
                          + accountRequestRepo.upsertPending(kind='registration')   ← no OTP
  → returns { user, request:{id,status:'pending'} } — NO token, NO session
account_pending_screen.dart  «سيتم التواصل معك من قبل الإدارة لتأكيد إنشاء الحساب.»
admin «طلبات الحساب» → admin verifies on WhatsApp (manual)
  → POST /api/admin/account-requests/:id/approve → UPDATE users SET phone_verified_at = now()
                                                    ← the account becomes active HERE, only here
  → customer logs in normally with the password chosen at registration.
```
`login` refuses an unverified account with `403 ACCOUNT_PENDING_APPROVAL` (or
`ACCOUNT_REQUEST_REJECTED` when the latest request was rejected) and **sends nothing**; the
Flutter login screen pushes `AccountPendingRoute` for the pending case. The pending `users`
row is the secure pending-account mechanism (hash only; nothing plaintext anywhere); the
request row carries **no password field at all** (migration `048_account_requests.sql`).

**Abandoned registrations are resumable.** Re-registering an unverified phone updates the
username/gender/password, bumps `token_version`, and *resumes* the pending request (partial
unique index: one pending per kind+phone). Only a **verified** phone returns `409 PHONE_TAKEN`.
Rejected requests stay in `account_requests` as history; a new registration after a rejection
creates a new pending request next to the old rejected one.
Tests: `auth.test.ts`, `auth-security.test.ts`, `account-requests.test.ts` (backend);
`test/admin_managed_account_flows_test.dart` (Flutter); `AccountRequestsPage.test.tsx` (admin).

### Login — `COMPLETE` *(verification gate since 2026-08-25; no code sent since 2026-09-12)*
`login_screen.dart` → `AuthCubit.login` → `POST /api/auth/login` → `authService.login`
(`bcrypt.compare` → `is_active` → `phone_verified_at`) → `{token, user}`. Admin dashboard uses the
same endpoint via `admin/src/api/authApi.ts#login`. Tested.

Order matters: the password is checked **before** the active/verified checks, so neither state
leaks to someone who does not already know the password.

### Session persistence + restore — `COMPLETE`
`AuthLocalStorage` (`flutter_secure_storage`) holds `auth_token` + `auth_user`. `AuthCubit.loadSession()`
calls `GET /auth/me`; **only an explicit 401 clears the session** — network failure falls back to the
cached user (`_restoreCachedUser`). Covered by `test/auth_session_restore_test.dart`.

### Logout — `COMPLETE`
`account_screen.dart:419` → `AuthCubit.logout()` → `forceLogout()` → secure storage cleared →
`AuthUnauthenticated`. `lib/app/view/app.dart:88-95` then clears **all** per-account state:
`CartCubit`, `FavoritesCubit`, `BirthdayStorage`, `PointsCubit`, `NotificationsCubit`,
`CollectionsCubit`, `ReviewsCubit`.

### Forgot password → admin sets a permanent password — `COMPLETE` *(admin-managed since 2026-09-12)*
```
forgot_password_screen.dart: phone + name + gender + account level (picked from /catalog/loyalty-levels)
  → POST /api/auth/forgot-password (202) → forgotPasswordSchema → authService.forgotPassword
  → accountRequestRepo.upsertPending(kind='password_reset', submitted_* stored AS SUBMITTED,
                                      user_id linked only if the phone exists — response identical either way)
  → returns { request:{id,status:'pending'} } — nothing changes on the account
account_pending_screen.dart  «سيتم التواصل معك من قبل الإدارة لإعادة تعيين كلمة المرور.»
admin «طلبات الحساب»: submitted vs stored profile with match hints (name/gender/level)
  → admin verifies on WhatsApp (manual)
  → PATCH /api/admin/customers/:id/password { newPassword, requestId?, note? }
     → bcrypt.hash → userRepo.update(passwordHash, bumpTokenVersion) → request → approved
  → admin tells the customer the password on WhatsApp → customer logs in → Home.
```
**The four fields are identity information for the administrator, not authentication.** A full
match never resets anything. `approve` on a `password_reset` request is refused
(`400 USE_SET_PASSWORD`): the only way a reset request becomes «approved» is by setting a password.
`requestId` authorizes nothing by itself — the service re-checks it is pending, of kind
`password_reset`, and linked to *that* account (`REQUEST_ACCOUNT_MISMATCH` otherwise).

**CRITICAL PASSWORD RULE.** The administrator-assigned password is the customer's normal,
**permanent** password: no temporary password, no `must_change_password`, no forced change, no
post-login page, no expiry, no special login state. `account-requests.test.ts` proves the new
password opens a normal session, reaches protected routes immediately, works again on a second
login, and that neither the `users` row nor the login payload carries any temp/force/expiry field.

### Change password (settings) — `COMPLETE`
`settings_screen` → `AuthCubit.changePassword` → `PATCH /auth/me/password` →
`authService.changePassword` verifies the current password, no OTP. Tested (2 cases).

### Change username / avatar — `COMPLETE`
`PATCH /auth/me` with `updateProfileSchema`. `AuthRepositoryImpl.updateProfile` builds the body
explicitly so an *absent* key means "unchanged" and an explicit `null` means "clear the avatar".
Covered by `test/profile_update_contract_test.dart`.

### Guest mode — `COMPLETE`
Home/categories/search/product-detail/community/favorites/personalize are reachable without a
session; each account-scoped screen renders `AnimeGuestPrompt` in place of content
(`cart_screen.dart`, `favorites_screen.dart`, `account_screen.dart`). Ordering, orders, settings,
notifications, points, reviews, collections are `AuthGuard`-protected.

### Unauthorized handling — `COMPLETE`
Two layers: Dio `onError` interceptor **and** `_unwrap`/`_request` both call `onUnauthorized` →
`AuthCubit.forceLogout()`. Backend `notFoundHandler` + `errorHandler` never leak internals
(`500 → { code: 'INTERNAL_ERROR' }`).

**OTP delivery — `REMOVED (2026-09-12)`.** No SMS provider is configured, built or checked at
boot. `/auth/verify`, `/auth/resend-code`, `/auth/reset-password`, `otpService`,
`verificationRepo`, `services/sms/` and the `DEV_OTP_*`/`SMS_*`/`VERIFICATION_*` configuration are
gone from the build; sources are preserved under `legacy/otp/`. §7.1, §19.2 and §19.3 are history.

## 2.2 PERSONALIZATION

| Sub-feature | Trace | Status |
|---|---|---|
| Theme (light/dark) | `personalize_screen` / `settings_screen` → `ThemeCubit` → `SharedPreferences` → `MaterialApp.themeMode` | `COMPLETE` (device-local by design) |
| Language (ar / ckb) | `LocaleCubit` → `SharedPreferences` key `app_language_code` → `MaterialApp.locale` | `PARTIAL` |
| RTL | Both `ar` and `ckb` are RTL; `app.dart` keeps direction fixed and comments this explicitly | `COMPLETE` |
| Personalize screen | `/personalize`, ungated (device prefs, not account data) | `COMPLETE` |
| Persistence after restart | `ThemeCubit.loadPreference()` + `LocaleCubit.loadPreference()` called in `injection_container.init()` | `COMPLETE` — covered by `test/preferences_persistence_test.dart` and `test/personalize_screen_test.dart` |

**Language is `PARTIAL`:** `AppStrings` (`lib/core/l10n/app_strings.dart`) contains **18 keys**. Every
other string in all 182 Dart files is hardcoded Arabic. Selecting Kurdish translates the bottom nav
and a few titles; the rest of the app stays Arabic. The file documents this deliberately. No
`intl`/ARB pipeline exists.

## 2.3 CUSTOMER PROFILE

```
account_screen.dart
  ├─ name/avatar → AuthCubit.updateProfile → PATCH /auth/me → users.username / users.avatar_url
  ├─ avatar upload → ImagePicker(gallery) → XFile.readAsBytes → ApiClient.uploadImage('/uploads', purpose:'avatar')
  │    → POST /api/uploads → mediaController.upload → mediaService.upload
  │    → sniffImageMime + storage.save → INSERT media_files → returns { id, url }
  ├─ points card → PointsCubit → GET /points
  ├─ birthday row → BirthdayStorage → GET/POST /birthday
  └─ social rows → StoreSettingsRepository → GET /catalog/settings → store_settings
```
Status: `COMPLETE` — with two deliberate deviations from the design (§5): **camera capture is
removed on purpose** (`account_screen.dart:340` — «الالتقاط بالكاميرا مُزال عمداً»), and the design's
**AVATAR CROP** screen is `MISSING` (only `ImagePicker(maxWidth:1024, imageQuality:85)`).

## 2.4 CATALOG

| Sub-feature | Endpoint | Backend | Status |
|---|---|---|---|
| Home aggregate | `GET /catalog/home` | `catalogService.getHome` → banners + offers + selected + categories + stable-random `discover` (`ORDER BY md5(id\|\|'home')`) | `COMPLETE` |
| Product list | `GET /catalog/products` | `productRepo.list` | `COMPLETE` |
| Categories + subcategories | `GET /catalog/categories` | `categoryRepo.list` (LEFT JOIN + `json_agg … FILTER`) | `COMPLETE` |
| Product detail | `GET /catalog/products/:id` | inline SQL in `catalogService.productDetail` | `PARTIAL` (see below) |
| Product images | `product_images` sorted by `sort_order` | | `COMPLETE` |
| Stock | `products.stock`, shown via `ProductStockPill`, `Product.lowStock` (≤3) | | `COMPLETE` |
| Price / previous price / discount % | `previous_price` + server-computed `discountPercent` | CHECK `previous_price > price` | `COMPLETE` |
| Offers / selected flags | `is_offer`/`is_selected` + `offer_rank`/`selected_rank` | | `COMPLETE` |
| Ratings | `products.rating` + `review_count`, maintained by the `trg_reviews_sync_rating` trigger from **approved** reviews only | | `COMPLETE` |
| Search | `GET /catalog/products/search` | `productRepo.search` — ILIKE, `pg_trgm` GIN index | `COMPLETE` |
| Recent searches | `SearchHistoryStorage` (SharedPreferences) | — | `COMPLETE` (device-local) |
| "Suggested" search chips | hardcoded list `search_screen.dart:37` | — | `UI ONLY` |
| Sorting | `?sort=` closed enum → fixed `ORDER BY` map in `catalogRepo.SORT_CLAUSES` | | `COMPLETE` — 4 sorting tests |
| Filtering | `categoryId`, `subcategoryId`, `offer`, `selected` | | `COMPLETE` |
| Empty / error / loading states | `AnimeEmptyState`, `AnimeErrorState`, `OtakuSkeleton`, `AnimeLoader` | | `COMPLETE` — `test/network_failure_states_test.dart` |

**`PARTIAL` on product detail and home-discover:** `catalogService.productDetail` (line 146) and the
`discover` mapper (line 62) both emit `hasDeliveryPromo` but **not** `deliveryPromoAmount`, while
`catalogRepo.mapProduct` (used by `/catalog/products`) *does*. Consequence traced into the UI:
`anime_product_card.dart:227-232` returns `null` for the promo label when `amount <= 0`, so the
delivery-promo line silently disappears on discover cards; `product_detail_screen.dart:338` falls
back to the amount-free sentence «هذا المنتج ضمن عرض التوصيل المميّز». The backend test
`catalog.test.ts` «promotion fields are exposed consistently» passes because its `PROMO_KEYS` array
lists only `previousPrice, discountPercent, hasDeliveryPromo, franchiseIds` — `deliveryPromoAmount`
is not asserted.

## 2.5 CART — `COMPLETE` *(delivery-promo chain closed 2026-08-24)*

```
cart_screen.dart → CartCubit(add/increase/decrease/remove/load) → CartRepositoryImpl
  → GET/POST /cart, PATCH/DELETE /cart/:id
  → cartController → cartService → cartRepo (ensureCart upsert, UNIQUE(cart_id,product_id,option_value))
  → carts / cart_items
```
- Add/remove/quantity/merge: `COMPLETE` (`cartRepo.upsertItem` uses `ON CONFLICT … quantity + EXCLUDED.quantity`).
- Stock validation: `COMPLETE` — enforced server-side in `cartService.addItem` (checks the *merged*
  total) and `cartService.updateQuantity`; the client additionally hides "+" at `stock`.
- Totals: `COMPLETE` for the products subtotal (`CartState.total`).
- Delivery fee in cart: intentionally deferred — the cart shows «يُحتسب عند إدخال العنوان».
- **Delivery discount in cart: `COMPLETE` since 2026-08-24.** `cartRepo.LINE_SELECT` now also
  selects `p.has_delivery_promo` and `p.delivery_promo_amount`; `CartLine` carries them and
  `CartRepositoryImpl._mapLine` maps them onto the `Product`. `CartState.deliveryPromoTotal` /
  `deliveryDiscountFor(fee)` therefore produce a real figure, and the checkout preview matches what
  the server charges. Regression test: `order-rating-lifecycle.test.ts` «cart lines carry the
  delivery promo fields the checkout preview needs» (asserts both the on and off states).

## 2.6 FAVORITES — `COMPLETE` *(B-1 fixed 2026-08-25)*

```
favorites_screen.dart / favorite_toggle.dart → FavoritesCubit → FavoritesRepositoryImpl
  → GET /favorites?page&limit · POST /favorites {productId} · DELETE /favorites/:productId
  → favoritesController → favoritesService → favoriteRepo
  → favorites (UNIQUE(user_id, product_id), ON CONFLICT DO NOTHING, idx_favorites_user)
```
Add / remove / list / empty state / guest prompt: all traced and working. Tested
(`orders.test.ts` «favorites: add → list → remove»).

**`FIXED` (B-1).** `shapeProductImages` is deleted. `favoriteRepo.list` now selects through
`SELECT_WITH_IMAGES` and maps with the canonical `catalogRepo.mapProduct`, so Favorites returns the
identical product contract as every other surface — including `previousPrice`, `discountPercent`,
`hasDeliveryPromo`, `deliveryPromoAmount`, `isActive` and `franchiseIds`. See §20.

## 2.7 COLLECTIONS — `COMPLETE`

```
favorites_screen (tab "مجموعاتي") → collections_tab.dart / collection_detail_screen.dart
  / add_to_collection_sheet.dart (opened from product_detail_screen.dart:417)
  → CollectionsCubit → ApiCollectionRepository
  → GET/POST /collections · PATCH/DELETE /collections/:id
    · POST /collections/:id/products · DELETE /collections/:id/products/:productId
  → communityController → collectionsService → collectionRepo
  → collections (UNIQUE(user_id,name), CHECK length 1..60) + collection_products (PK composite)
```
Ownership is re-checked server-side before every mutation (`collectionRepo.findOwned`, and the
`rename`/`remove` SQL is itself scoped by `user_id`). Cap: 50 collections/user
(`MAX_COLLECTIONS_PER_USER`). Duplicate names rejected with `COLLECTION_NAME_TAKEN`.
Tested: `community.test.ts` «creates, renames, adds products and blocks other users».

## 2.8 ORDERS — `PARTIAL`

> **2026-09-26 — STEP 58:** step 4's "reject if inactive" does not fire for a line whose product is
> already inactive: the cart read itself filters `p.is_active = TRUE` (since the initial commit), so
> such a line is dropped, not rejected (CA-14, §58.3). Step 7's stock deduction moved to admin
> approval (§47.1); `create` keeps only the request gate.
> **2026-09-26 — STEP 59:** step 4 now holds literally — checkout reads every cart line, inactive
> ones included, and refuses with `409 PRODUCT_UNAVAILABLE`; `GET /cart` synchronizes the cart
> (§59.4).

**Creation** (`orderService.create`, one transaction):
1. Validate governorate is active.
2. Load zones; if any exist the zone is **mandatory** (`ZONE_REQUIRED`) and its fee replaces the
   governorate fee; if none exist, sending a `zoneId` is rejected (`ZONE_NOT_SUPPORTED`).
3. Read the cart server-side; empty cart → 400.
4. Per line: re-read the product, reject if inactive/insufficient stock, snapshot
   `productId/name/image/option/price/quantity/lineTotal`, accumulate `deliveryPromoTotal`.
5. `deliveryDiscount = min(deliveryPromoTotal, deliveryFee)`.
6. Birthday discount = `round(productsTotal * 5 / 100)` **only if** `birthdayRepo.status().rewardAvailable`.
7. `orderRepo.create` → `nextval('order_number_seq')`, INSERT `orders`, INSERT `order_items`,
   `UPDATE products SET stock = stock - qty WHERE id = ? AND stock >= ?`, INSERT initial
   `order_status_history`.
8. If a birthday discount was applied, `birthdayRepo.consume` must succeed or the **whole order rolls
   back** (`BIRTHDAY_DISCOUNT_USED`).
9. `cartRepo.clear`.

**Lifecycle** — `ORDER_STATUS_TRANSITIONS` in `backend/src/types/index.ts`:
`PENDING_ADMIN_CONFIRMATION → {CONFIRMED, REJECTED}`, `CONFIRMED → {PREPARING, REJECTED}`,
`PREPARING → {OUT_FOR_DELIVERY, REJECTED}`, `OUT_FOR_DELIVERY → {COMPLETED, REJECTED}`,
`COMPLETED → {}`, `REJECTED → {}`.
Both the admin path and the customer's confirm-receipt path funnel through the single
`applyStatusTransition()` function, so stock restore, points award, notification, and history are
written exactly once, in one transaction.

| Sub-feature | Status | Evidence |
|---|---|---|
| Create order | `COMPLETE` | `orders.test.ts`, `delivery-promo.test.ts` |
| Status transitions + invalid-transition rejection | `COMPLETE` | `orders.test.ts` «admin walks order through statuses and rejects invalid transition» |
| Rejection restores stock, exactly once | `COMPLETE` | `admin-integrity.test.ts` (3 cases) |
| Rejection reason mandatory | `COMPLETE` | `REJECTION_REASON_REQUIRED`, zod `.refine` |
| Receipt confirmation | `COMPLETE` | `confirm-receipt.test.ts` (7 cases) |
| Order history / list | `COMPLETE` | `GET /orders` + `statusCounts` |
| Order details | `COMPLETE` | `GET /orders/:id`, ownership → 403 |
| ETA | `PARTIAL` | Stored as the `OUT_FOR_DELIVERY` history note, surfaced as `deliveryNote`; admin picks from 4 hardcoded presets in `StatusTransitionButtons.tsx` |
| **Customer cancellation** | **`ORPHANED API`** | `POST /orders/:id/cancel` is fully implemented and tested (`admin-integrity.test.ts` «customer cancellation restores stock atomically, second cancel refused») but **no Flutter code calls it**. `ApiEndpoints.cancelOrder` (`api_endpoints.dart:31`) is declared and never referenced; `OrderRepository` has no `cancelOrder` method. |
| **Status history timeline** | **`COMPLETE`** *(2026-08-24)* | `orderRepo` now returns `statusHistory: [{status, note, createdAt}]` on every order read, deliberately **without** `changed_by` so the customer never sees which admin acted. `Order.statusHistory` parses it and `_OrderJourney._timeFor()` stamps each step with the server's real time. Admin gets the same array as an antd `Timeline`. Test: «exposes a timestamped status history without leaking who changed it». |
| **Delivery timestamp** | **`COMPLETE`** *(2026-08-24)* | `orders.delivered_at` set once on the first transition into `COMPLETED` (`orderRepo.markDelivered`, guarded by `delivered_at IS NULL`). Test: «does not move the rating window when COMPLETED is re-applied». |
| **Rating window** | **`COMPLETE`** *(2026-08-24)* | `orders.rating_available_at = delivered_at + config.orders.ratingDelayHours` (default 24 h). See §2.13 and §16. |

## 2.9 CHECKOUT — `PARTIAL`

> **2026-09-26 — STEP 59 (CA-14 option A):** the body also carries `expectedPrices: [{productId,
> unitPrice}]` — the prices the customer reviewed. A consistency check, not an amount: the server
> refuses a mismatch with `409 PRODUCT_PRICE_CHANGED` and stores its own prices (§59.4).

```
cart_screen → OrderDataRoute (order_data_screen.dart, AuthGuard)
   ├─ governorates: FetchGovernoratesUsecase → GET /catalog/governorates
   ├─ zones: FetchGovernoratesUsecase.zones → GET /catalog/governorates/:id/zones
   ├─ address + phone (validated locally, re-validated by createOrderSchema)
   ├─ BirthdayDiscountCard (preview only)
   └─ summary: subtotal + (deliveryCost − deliveryDiscount) − birthdayDiscount
→ OrderReviewRoute (order_review_screen.dart) → PlaceOrderUsecase → OrderRepositoryImpl.placeOrder
→ POST /api/orders  body = { governorateId, fullAddress, phone, zoneId? }   ← totals NOT sent
→ OrderSuccessView
```
- Zone gating is real: `_zoneMissing` blocks `_continue()`, and no delivery figure is shown for a
  zoned governorate until a zone is picked.
- `OrderData.toJson()` deliberately sends **only** `governorateId, fullAddress, phone, zoneId` — no
  prices, no totals, no discount. Server is authoritative. Verified by `delivery-promo.test.ts`
  «ignores a discount or total forged by the client».
- **`PARTIAL` #1 — no customer name field.** The design's checkout has «الاسم الكامل»
  (`t.fullName`). Neither `order_data_screen.dart` nor `createOrderSchema` has a name field; the
  order's customer name comes from `users.username` via the `ORDER_WITH_CUSTOMER` join.
- **`PARTIAL` #2 — the two checkout screens disagree.** `order_data_screen.dart:175-178` now
  subtracts `deliveryDiscount`; `order_review_screen.dart:246` computes the products line as
  `data.total - data.deliveryCost` and prints `data.deliveryCost` un-discounted. Since
  `OrderData.total` now uses `payableDelivery`, the review screen's "سعر المنتجات" row is
  `productsTotal − deliveryDiscount − birthdayDiscount`, i.e. wrong whenever either discount is
  non-zero. (Moot today because the preview is always 0 — see §7.4 — but it becomes visible the
  moment the cart payload is fixed.)

## 2.10 DELIVERY PROMOTION — `PARTIAL`

| Layer | State | Evidence |
|---|---|---|
| DB | `COMPLETE` | `products.has_delivery_promo`, `products.delivery_promo_amount` + CHECK forcing "enabled ⇔ amount > 0"; `orders.delivery_discount` + CHECK `<= delivery_fee` (migration 019) |
| Admin config | `COMPLETE` | `ProductForm.tsx:243-280` — `hasDeliveryPromo` Switch + conditional `deliveryPromoAmount` InputNumber; `adminService` zeroes the amount when the switch is off, matching the CHECK |
| Server calculation | `COMPLETE` | `orderService.create` sums `amount × qty`, caps at the delivery fee, snapshots onto the order. 8 tests in `delivery-promo.test.ts` including quantity multiplication, multi-line sum, fee cap, zero-fee governorate, historical immutability, and client-forgery rejection |
| Order snapshot | `COMPLETE` | `orders.delivery_discount`; test «keeps past orders unchanged when the product promo changes later» |
| Product-card badge | `PARTIAL` | Works on `/catalog/products` lists; silently absent on home-`discover` and product detail (missing `deliveryPromoAmount` — §2.4) |
| **Cart display** | **`BROKEN INTEGRATION`** | Cart line payload carries no promo fields — §2.5, §7.4 |
| **Checkout display** | **`BROKEN INTEGRATION`** | Same root cause; the preview arithmetic exists but always evaluates to 0 |
| Free-delivery state | `PARTIAL` | `Order.isFreeDelivery` exists and `order_detail_screen.dart:569` renders it for a **placed** order; the pre-order «توصيل مجاني 🎉» state from the design never appears because the preview is 0 |

## 2.11 LOYALTY / GALAXY POINTS — `PARTIAL`

```
account_screen (level card) / galaxy_points_screen.dart → PointsCubit → ApiPointsRepository
  → GET /points → communityController.pointsSummary → pointsService.summary
  → pointsRepo.balance  = SELECT COALESCE(SUM(amount),0) FROM points_ledger WHERE user_id = $1
  → pointsRepo.listActivity = SELECT * … ORDER BY created_at DESC LIMIT 100
```
- **Balance is derived, never stored** — there is no `users.points` column to drift.
- Awards (`POINTS_AWARDS` in `backend/src/types/index.ts`): `orderReceived: 20`,
  `reviewApproved: 1`, `reviewWithPhoto: 5`.
- Award sites: `orderService.applyStatusTransition` (on `COMPLETED`, guarded by
  `order.status !== 'COMPLETED'`) and `reviewsService.moderate` (on approval, guarded by
  `statusUnchanged`).
- **Duplicate prevention is enforced in SQL**, not in code: `uq_points_order_received`
  `UNIQUE(user_id, order_id) WHERE reason='order_received'` and `uq_points_review`
  `UNIQUE(user_id, review_id, reason) WHERE review_id IS NOT NULL`. `pointsRepo.award` uses
  `ON CONFLICT DO NOTHING` so a repeat is a silent no-op rather than a failure of the parent
  operation. Revocation on un-approval: `pointsRepo.revokeForReview` deletes the ledger rows.
- Tests: `community.test.ts` «awards points once for a received order and again when a review is
  approved»; `confirm-receipt.test.ts` «completes the order and awards receipt points exactly once».

**`PARTIAL` — levels are `UI ONLY`.** `lib/features/points/domain/entities/otaku_level.dart` hardcodes
4 levels at thresholds `0 / 30 / 80 / 160` with reward strings («خصم على الطلبات», «هدية مع الطلب»,
«وصول مبكر للتشكيلات»). The thresholds match the design's `LEVELS` array exactly, but there is **no
levels table, no levels endpoint, no admin screen, and no mechanism that grants any of those
rewards**. The file says so itself. ~~Points are also **invisible to the admin** — no admin endpoint or~~ *(**FIXED 2026-08-25 (§21.1)** — `GET /admin/points/summary` and `GET /admin/customers/:id/points`; the original text follows.)* no admin endpoint or
page reads `points_ledger`, and `POINTS_AWARDS` values can only be changed by editing TypeScript.

## 2.12 BIRTHDAY — `PARTIAL`

```
account_screen (birthday row + sheet) / BirthdayDiscountCard → BirthdayStorage
  → GET /birthday  → birthdayService.status → birthdayRepo.status
  → POST /birthday → birthdayService.setBirthday → birthdayRepo.setBirthday
  → users.birth_day / birth_month / birthday_set_at + birthday_discount_usage
```
Rules are all server-side (`birthdayService`, `birthdayRepo`):
- `unlocked` is derived from `COUNT(*) FROM orders WHERE status='COMPLETED'` — the option is hidden
  until the first received order (`BIRTHDAY_LOCKED`).
- Set-once: `UPDATE … WHERE birth_day IS NULL AND birth_month IS NULL`, plus an explicit
  `BIRTHDAY_ALREADY_SET` conflict. `users_birthday_pair` CHECK forces day and month to be set together.
- Day/month sanity: `isValidDayForMonth` (Feb = 29 because no year is stored).
- `rewardAvailable = isBirthdayToday && used_this_year == 0`.
- Once per year is enforced by `birthday_discount_usage UNIQUE(user_id, used_year)`; a losing
  `ON CONFLICT DO NOTHING` insert rolls the whole order back.
- Percentage: `BIRTHDAY_DISCOUNT_PERCENT = 5`, sent to the client as `discountPercent`.

Tested: `community.test.ts` «locks until first completed order, saves once, and cannot be reused in
the same year».

**`PARTIAL` — no admin configuration.** `BIRTHDAY_DISCOUNT_PERCENT` is a TypeScript constant. No
admin page, endpoint, or settings key exposes it, and no admin view shows who has a birthday or who
consumed the discount.

## 2.13 REVIEWS — `COMPLETE`

```
order_detail → RateOrderRoute (rate_order_screen.dart) → per-product state via GET /reviews/find
  → WriteReviewRoute (write_review_screen.dart)
      photo: XFile.readAsBytes → ApiClient.uploadImage('/uploads', purpose:'review') → POST /api/uploads
      submit: ReviewsCubit.submit → POST /reviews  |  resubmit: PATCH /reviews/:id
  → ReviewSubmittedRoute
Public: product_reviews_section.dart → GET /catalog/products/:productId/reviews
Admin:  ReviewsPage.tsx → GET /admin/reviews?status= → PATCH /admin/reviews/:id/moderate
```
Server-enforced submission rules (`reviewsService.submit`): the order belongs to the caller, the
order is `COMPLETED` (`ORDER_NOT_COMPLETED`), **the rating window has opened**
(`RATING_NOT_YET_AVAILABLE` — added 2026-08-24, see §16), the product is in that order
(`PRODUCT_NOT_IN_ORDER`), one review per (order, product) — enforced both in code
(`REVIEW_EXISTS`) and by `UNIQUE(order_id, product_id)` — and **the attached photo must be a file
this server actually stored** (`INVALID_PHOTO_URL`, via `mediaRepo.findByUrl`; closes finding S-3).
Only a `rejected` review may be edited (`REVIEW_NOT_REJECTED`), and resubmission resets it to
`pending` and clears `reviewed_by/reviewed_at/rejection_reason`.
Moderation is transactional: approve → award points (photo-aware) + `reviewApproved` notification;
reject → `revokeForReview` + `reviewRejected` notification; re-applying the same decision is a no-op
guarded by `statusUnchanged` (so notifications don't duplicate).
Rejection reason is mandatory in three independent places: zod `.refine`, `reviewsService.moderate`,
and the DB CHECK `reviews_rejection_reason_required`.
Product rating aggregation is a DB trigger (`trg_reviews_sync_rating` → `refresh_product_rating`)
over **approved** reviews only.
Tests: 5 in `community.test.ts` + 6 in `community-filter.test.ts`.

## 2.14 COMMUNITY — `PARTIAL`

```
community_screen.dart → ReviewRepository.fetchApprovedPhotoReviews()
  → GET /catalog/community/photos   (no query parameters sent)
  → communityController.listCommunityPhotos → reviewsService.listCommunityPhotos(categoryId=null)
  → reviewRepo.listCommunityPhotos → reviews r LEFT JOIN products p LEFT JOIN categories c
     WHERE r.status='approved' AND r.photo_url IS NOT NULL AND btrim(r.photo_url) <> ''
     [AND p.category_id = $2] ORDER BY r.created_at DESC LIMIT 60
```
Working: masonry feed, `_MyPhotoStatusBanners` (pending / rejected with reason + edit CTA),
`CustomerPhotoViewer` with `InteractiveViewer` zoom and a "view product" CTA
(`community_screen.dart:768`), empty state, error state, guest browsing.

**Category filtering — `COMPLETE` (corrected 2026-08-25).** The audit originally recorded this as
`BACKEND EXISTS / UI MISSING`; that is **no longer true**. `ApiReviewRepository.fetchApprovedPhotoReviews({String? categoryId})`
now forwards the parameter, and `community_screen.dart` holds `_categoryId` with filter chips that
re-query on selection. Server side is unchanged (`communityPhotosQuerySchema`, 6 tests in
`community-filter.test.ts`).

Still true: the `LIMIT 60` is fixed — **no pagination** (no `page`/`cursor` parameter on the
endpoint).

**Upload path:** photos only enter the community via the review flow. There is no direct
"post a photo" action, which matches the design (the design's community empty state CTA points at
reviewing an order).

## 2.15 NOTIFICATIONS — `PARTIAL`

```
notifications_screen.dart → NotificationsCubit → ApiNotificationRepository
  → GET /notifications (returns { items, unread })
  → POST /notifications/:id/read · POST /notifications/read-all
  → notificationsService → notificationRepo → notifications table
```
- Server-side creation sites (traced): `orderService.buildStatusNotification` →
  `orderAccepted` (CONFIRMED), `deliveryUpdate` (OUT_FOR_DELIVERY, body = the admin ETA note),
  `receiptReminder` (COMPLETED), `orderRejected` (REJECTED); and `reviewsService.moderate` →
  `reviewApproved` / `reviewRejected`.
- Deep links are data-driven, not text-derived: `notifications_screen.dart:31-45` routes on
  `orderId` → `OrderDetailRoute`, `productId` → `ProductDetailRoute`. `reviewId` is returned by the
  API but **not routed on**.
- `markRead` is owner-scoped in SQL (`WHERE id=$1 AND user_id=$2`), grouping by "اليوم"/older is
  client-side.
- Tested: `community.test.ts` «creates order notifications and tracks read state per owner».

**Gaps:**
- **Rating reminder (added 2026-08-24):** `src/jobs/ratingReminderJob.ts` emits a `receiptReminder`
  notification once per order when `rating_available_at` falls due. Server-scheduled and
  DB-guarded — see §16. `receiptReminder` is reused deliberately rather than adding an enum value,
  which would have required a CHECK migration plus a matching Flutter enum change for no behavioural
  gain; the two bodies differ («تم استلام طلبك» at delivery vs «شلونها المنتجات؟» a day later).
- **`backInStock` is never produced by any backend logic** (`UNUSED DATA MODEL` on that enum value).
  `promotion` is only produced by the manual admin endpoint below.
- **`POST /admin/notifications` is `ORPHANED API`** — `adminExtrasController.createNotification` +
  `createNotificationSchema` exist and work, but `grep -rn "notification" admin/src` returns **zero
  hits**: there is no admin API wrapper, no page, and no nav entry. The endpoint also only targets a
  single `userId` — there is no broadcast.
- **Push notifications: `MISSING`.** No FCM/APNs dependency in `pubspec.yaml`, no device-token table,
  no push code anywhere. Notifications are in-app pull-only.
- **`NotificationPrefsStorage` is `UI ONLY`.** `lib/features/settings/data/notification_prefs_storage.dart`
  stores 6 toggles (`orders`, `reviews`, `stock`, `offers`, `points`, `bday`) in `SharedPreferences`.
  Nothing sends them to the server, and `notificationRepo.create` never consults any preference — so
  disabling "العروض" changes nothing about what is created or listed.

## 2.16 ADMIN — see §10 for the per-page audit

## 2.17 MEDIA / UPLOADS — `PARTIAL`

| Purpose | Uploader | Endpoint | Reached from | Status |
|---|---|---|---|---|
| `avatar` | customer | `POST /api/uploads` | `account_screen.dart:370` | `COMPLETE` |
| `review` | customer | `POST /api/uploads` | `write_review_screen.dart:149` | `COMPLETE` |
| `product` | admin | `POST /api/admin/uploads` | `ImagesEditor` in `ProductForm` | `COMPLETE` |
| `banner` | admin | `POST /api/admin/uploads` | `BannersPage.tsx:397` | `COMPLETE` |
| **`franchise`** | admin | `POST /api/admin/uploads` | **nothing** | **`UNUSED DATA MODEL`** |
| *category image* | admin | `POST /api/admin/uploads` | `CategoriesPage.tsx:379` — **sent with `purpose="banner"`** | **`PARTIAL` (wrong purpose)** |

Validation chain (all server-side): multer MIME allow-list + 5 MB + 1 file →
`mediaService.upload` re-checks the declared MIME → **`sniffImageMime()` magic-byte check**
(the extension written to disk follows the *sniffed* type, not the client's claim) →
`storage.save` → `INSERT media_files`. `LocalDiskStorage.remove` guards against path traversal.
Serving: `express.static(uploadsRoot, { immutable: true, maxAge: '30d', index: false })` with
`crossOriginResourcePolicy: cross-origin`.
Authorization: anonymous uploads impossible (both routers sit behind `authenticate`); non-admins are
restricted to `review`/`avatar` in `mediaController.upload`.
Tests: 5 in `media.test.ts`, incl. «rejects non-image bytes even when declared as an image».

**Gaps:** there is **no `category` value** in the `media_files.purpose` CHECK, which is why category
images are filed as `banner` — both on disk (`uploads/banner/…`) and in the DB.
`mediaRepo.findByUrl` exists but has **no caller** (dead code). Nothing ever deletes a `media_files`
row or its file: replacing a product image or clearing an avatar orphans the blob permanently.

---

# STEP 4 — BUSINESS RULES

Format: **WHO** · **WHEN allowed** · **WHEN rejected** · **WHERE enforced** · **What stops client tampering**.

### 4.1 Authentication
| Rule | Detail |
|---|---|
| Phone format | `^07\d{9}$` — WHERE: zod (`validators/auth.ts`) **and** the `users.phone` CHECK **and** `verification_codes.phone` CHECK. Triple-enforced. |
| Password | 6–72 chars, bcrypt at `config.bcryptRounds` (default 10). Never returned: `toPublicUser` strips `password_hash`. |
| Unique phone | `users.phone UNIQUE`; `authService.register` pre-checks and returns 409 «هذا الرقم مسجّل بالفعل». |
| OTP | 6 digits, bcrypt-hashed at rest, 10-min TTL, max 5 attempts, single-use (`consumed_at`). Issuing a new code invalidates all previous unconsumed codes for that (phone, purpose). Attempts are incremented **before** comparison, so brute force costs attempts even on failure. |
| Suspended account | `is_active=false` → 403 on login **and** on `GET /auth/me` (so an existing token stops working at the next `me` call). |
| JWT | HS256, `expiresIn: '7d'`, payload `{sub, role, phone}`. Verified on every protected request. |
| Client tampering | Role comes from the signed token only; `requireAdmin` reads `req.auth.role`. A client cannot mint or edit a token without `JWT_SECRET`. |

### 4.2 Authorization / ownership
| Resource | Rule |
|---|---|
| Orders | `orderService.getMyOrder` → 403 if `order.customer.id !== userId`. `cancelOrder` and `confirmReceipt` return **404** instead of 403, deliberately, so order IDs of other users can't be probed. Tested. |
| Reviews | `resubmit` → 403 on non-owner. `submit` → 404 if the order isn't the caller's. |
| Collections | `findOwned` before every mutation; `rename`/`remove` SQL is also `user_id`-scoped. |
| Notifications | `markRead` SQL is `user_id`-scoped; a foreign id is silently a no-op, not an error. |
| Cart | Every `cartRepo` call resolves `cart_id` from `userId` first — an item id from another cart never matches. |
| Uploads | `purpose ∈ {review, avatar}` for non-admins (`mediaController.upload`). |
| Admin surface | `app.use('/api/admin', authenticate, requireAdmin, adminRoutes)` — one choke point, no per-route opt-out. |

### 4.3 Pricing — **the client never sets a price**
`POST /api/orders` accepts **only** `{ governorateId, fullAddress, phone, zoneId? }`
(`createOrderSchema`). Line prices come from a fresh `productRepo.findById` inside the transaction;
`products_total`, `delivery_fee`, `discount`, `delivery_discount`, and `total` are all computed in
`orderRepo.create`. `total = max(0, productsTotal + (deliveryFee − deliveryDiscount) − discount)`.
Test: `delivery-promo.test.ts` «ignores a discount or total forged by the client».

### 4.4 Stock
- Decremented at order creation: `UPDATE products SET stock = stock - $2 WHERE id = $1 AND stock >= $2`.
- Restored on rejection **and** on customer cancellation via the shared
  `rejectOrderInTransaction`, guarded by `alreadyRejected` so a retry cannot double-restore.
- Cart additions validate the **merged** quantity against live stock.
- `products.stock >= 0` CHECK is the last line of defence.
- Tests: 4 dedicated cases in `admin-integrity.test.ts`.
- ⚠️ The decrement's `AND stock >= $2` guard silently no-ops on a race rather than aborting the
  transaction — see §8.

### 4.5 Delivery fees & zones
- WHO: admin sets `governorates.delivery_fee` and `governorate_zones.delivery_fee`.
- WHEN: if the chosen governorate has ≥1 active zone, a zone is **required** and its fee wins.
- REJECTED: missing zone → `ZONE_REQUIRED`; unknown zone → `ZONE_INVALID`; zone sent for an
  unzoned governorate → `ZONE_NOT_SUPPORTED`.
- WHERE: `orderService.create`, before any total is computed.
- Snapshot: `orders.zone_id` (FK, `ON DELETE SET NULL`) + `orders.zone_name` (text, immutable).
- Tests: 3 in `community.test.ts` («charges the zone fee, not the governorate fee»).

### 4.6 Delivery promotion
- WHO: admin, per product (`has_delivery_promo` + `delivery_promo_amount`).
- Rule: `deliveryDiscount = min(Σ amount × qty over eligible lines, deliveryFee)`.
- WHERE: `orderService.create`; re-capped in `orderRepo.create`; DB CHECK
  `orders_delivery_discount_within_fee` makes negative delivery structurally impossible.
- Consistency: `products_delivery_promo_amount_positive` CHECK forbids "enabled with amount 0",
  so a badge always corresponds to a real discount.
- Tests: 8.

### 4.7 Birthday discount
See §2.12. The real guard is `birthday_discount_usage UNIQUE(user_id, used_year)` — a losing insert
throws `BIRTHDAY_DISCOUNT_USED` and rolls back the entire order transaction. The Flutter preview in
`order_data_screen._discountFor` is display-only and explicitly commented as such.

### 4.8 Points
See §2.11. WHO: the server only. Duplicate prevention is two unique partial indexes, not code.
`ON CONFLICT DO NOTHING` means a duplicate award never fails the parent operation.

### 4.9 Order status transitions
Single map, single enforcement point (`applyStatusTransition`). Same-status is tolerated
(idempotent retry); anything else outside the map → 409. `REJECTED` requires a note. `COMPLETED` and
`REJECTED` are terminal. `confirmReceipt` additionally requires the caller to own the order, and the
order to be exactly `OUT_FOR_DELIVERY` (`NOT_OUT_FOR_DELIVERY`, `ALREADY_CONFIRMED`).

### 4.10 Review moderation
See §2.13. Rejection reason mandatory in 3 layers. Re-applying the same decision produces no
notification and no points change.

### 4.11 Image ownership & upload validation
- Every upload is attributed (`media_files.uploaded_by`).
- Magic-byte sniffing is the authority on type.
- **Gap:** nothing links a stored `media_files` row to the entity that later references it, and no
  endpoint validates that a submitted URL is one of ours — see §12 S-3 and S-4.

### 4.12 Guest restrictions
Browsing (home, categories, search, product detail, community) is open. Cart, favorites, orders,
reviews, points, collections, notifications, birthday, and uploads are all behind `authenticate`
server-side; the client mirrors this with `AuthGuard` + in-screen `AnimeGuestPrompt`. There is
deliberately **no local guest cart** (documented in `cart_cubit.dart`).

### 4.13 Rate limiting
- Global: `RATE_LIMIT_GLOBAL_MAX` = 300 / 15 min (`app.ts`, applies to everything incl. uploads).
- Auth: `RATE_LIMIT_AUTH_MAX` = 10 / 15 min on the 6 public auth routes only.
- Both `skip: () => isTest`.
- ⚠️ Keyed by IP only — see §12 S-7.

---

# STEP 5 — DESIGN → FUNCTIONAL GAP ANALYSIS

Design read: 28 screen states, 46 section blocks, 370 distinct visible-text nodes, in Arabic and
Sorani Kurdish.

Legend: ✅ present · ⚠️ partial · ❌ absent · n/a not applicable.

| # | Design feature | UI | Flutter | API | Backend | DB | Admin | Tests | Status |
|---|---|---|---|---|---|---|---|---|---|
| 1 | SPLASH | ✅ | ✅ | n/a | n/a | n/a | n/a | ⚠️ | COMPLETE |
| 2 | OFFLINE GATE | ✅ | ✅ `connectivity_plus` | n/a | n/a | n/a | n/a | ✅ | COMPLETE |
| 3 | ONBOARDING (3 slides, once) | ✅ | ✅ `OnboardingStorage` | n/a | n/a | n/a | ❌ | ✅ | COMPLETE |
| 4 | AUTH: login | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 5 | AUTH: register | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 6 | AUTH: OTP (6-box, resend timer) | ✅ | ✅ | ✅ | ⚠️ no SMS provider | ✅ | ❌ | ✅ | PARTIAL |
| 7 | AUTH: forgot + RESET PASSWORD | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 8 | Guest browsing («تصفح كزائر») | ✅ | ✅ | ✅ | ✅ | n/a | n/a | ⚠️ | COMPLETE |
| 9 | LOGIN GATE sheet | ✅ | ✅ `login_gate_sheet.dart` | n/a | n/a | n/a | n/a | ⚠️ | COMPLETE |
| 10 | PERSONALIZATION: theme | ✅ | ✅ | n/a | n/a | n/a | n/a | ✅ | COMPLETE |
| 11 | PERSONALIZATION: language ar/ckb | ✅ | ⚠️ 18 keys only | n/a | n/a | n/a | n/a | ✅ | PARTIAL |
| 12 | HOME hero card | ✅ | ✅ `HomeHeroCard` | ✅ banners | ✅ | ✅ | ✅ | ⚠️ | COMPLETE |
| 13 | HOME promo rail (admin `promo` banners / خصومات) | ✅ | ⚠️ derived max % fallback — **hardcoded «موسم المدرسة» card removed (STEP 62)** | ❌ | ❌ | ❌ | ❌ | ❌ | UI ONLY |
| 14 | HOME offers section | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ OffersPage | ✅ | COMPLETE |
| 15 | HOME categories strip | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 16 | HOME featured / selected | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 17 | HOME delivery assurance strip | ✅ | ⚠️ hardcoded text | ❌ | ❌ | ❌ | ❌ | ❌ | UI ONLY |
| 18 | HOME discover section | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 19 | Product card: `−%` badge | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 20 | Product card: delivery-promo note | ✅ | ⚠️ list only, not detail/discover | ⚠️ | ✅ | ✅ | ✅ | ⚠️ | PARTIAL |
| 21 | Product card: sold-out / stock label | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | COMPLETE |
| 22 | CATEGORIES TAB + counts | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 23 | CATEGORY PRODUCTS + subcategory chips | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ create-only | ❌ | PARTIAL |
| 24 | Sort sheet (4 options) | ✅ | ✅ server-side | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 25 | SEARCH: recent + clear all | ✅ | ✅ | n/a | n/a | n/a | n/a | ❌ | COMPLETE |
| 26 | SEARCH: «الأكثر بحثاً» suggestions | ✅ | ⚠️ 6 hardcoded strings | ❌ | ❌ | ❌ | ❌ | ❌ | UI ONLY |
| 27 | SEARCH: results / empty / searching | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 28 | PRODUCT DETAIL: gallery, options, qty | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 29 | PRODUCT DETAIL: add to collection | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 30 | PRODUCT DETAIL: reviews block + histogram | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 31 | PRODUCT DETAIL: «اشترى هذا المنتج» verified badge | ✅ | ✅ | ✅ (reviews are order-bound) | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 32 | SHARE sheet | ✅ | ✅ `share_plus` (OS sheet) | n/a | n/a | n/a | n/a | ❌ | COMPLETE |
| 33 | CART: items, qty stepper, remove | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 34 | CART: per-item delivery-promo note | ✅ | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ (server) | BROKEN INTEGRATION |
| 35 | CART: summary + «يُحتسب لاحقاً» | ✅ | ✅ | n/a | n/a | n/a | n/a | ❌ | COMPLETE |
| 36 | FAVORITES tab | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 37 | FAVORITES: discount badges on cards | ✅ | ❌ fields absent from payload | ⚠️ | ⚠️ | ✅ | ✅ | ❌ | PARTIAL |
| 38 | COLLECTIONS tab (create/rename/delete) | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | COMPLETE |
| 39 | COLLECTION sheet from product | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 40 | ACCOUNT: profile + level card | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ⚠️ | PARTIAL |
| 41 | ACCOUNT: birthday saved card | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | PARTIAL |
| 42 | ACCOUNT: «تابعنا» social rows | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ SettingsPage | ❌ | COMPLETE |
| 43 | AVATAR PICKER | ✅ | ⚠️ gallery only (camera removed on purpose) | ✅ | ✅ | ✅ | n/a | ✅ | PARTIAL |
| 44 | AVATAR CROP screen | ✅ | ❌ | n/a | n/a | n/a | n/a | ❌ | MISSING |
| 45 | LOGOUT CONFIRMATION | ✅ | ✅ | n/a | n/a | n/a | n/a | ❌ | COMPLETE |
| 46 | BOTTOM NAV (5 tabs, raised community) | ✅ | ✅ | n/a | n/a | n/a | n/a | ✅ | COMPLETE |
| 47 | CHECKOUT: «الاسم الكامل» | ✅ | ❌ | ❌ | ❌ | ⚠️ (`users.username` only) | n/a | ❌ | MISSING |
| 48 | CHECKOUT: governorate picker | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 49 | CHECKOUT: delivery zone (required) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 50 | CHECKOUT: birthday discount row | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | PARTIAL |
| 51 | CHECKOUT: «خصم التوصيل» row | ✅ | ⚠️ computes, always 0 | ❌ | ✅ | ✅ | ✅ | ✅ (server) | BROKEN INTEGRATION |
| 52 | CHECKOUT: «توصيل مجاني 🎉» | ✅ | ⚠️ post-order only | ❌ | ✅ | ✅ | ✅ | ✅ (server) | PARTIAL |
| 53 | CHECKOUT: COD note | ✅ | ✅ | n/a | n/a | n/a | n/a | ❌ | COMPLETE |
| 54 | ORDER SUCCESS | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ⚠️ | COMPLETE |
| 55 | ORDERS list + status chips + ETA | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 56 | ORDER DETAIL: totals, rejection reason | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ no `deliveryDiscount` row | ✅ | PARTIAL |
| 57 | ORDER DETAIL: timeline **with times** | ✅ | ❌ static 4-step, no timestamps | ❌ | ⚠️ table exists, unexposed | ✅ | ❌ | ❌ | PARTIAL |
| 58 | RECEIPT CONFIRMATION prompt | ✅ | ✅ in-card | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 59 | RECEIVED SUCCESS screen (+20 pts) | ✅ | ❌ jumps straight to rate-order | n/a | ✅ points awarded | ✅ | n/a | ✅ (server) | MISSING (screen) |
| 60 | RATE ORDER PRODUCTS list | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 61 | WRITE/EDIT REVIEW + photo + «٥ نقاط» hint | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 62 | REVIEW SUBMITTED (pending) | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE |
| 63 | REVIEW APPROVED state | ✅ | ✅ chip + notification | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 64 | REVIEW REJECTED + reason + resubmit | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 65 | COMMUNITY feed (masonry) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ moderation | ✅ | COMPLETE |
| 66 | COMMUNITY: my-photo status banners | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE |
| 67 | COMMUNITY: category filtering | ❌ | ❌ never sends `categoryId` | ✅ | ✅ | ✅ | n/a | ✅ (server) | BACKEND EXISTS / UI MISSING |
| 68 | COMMUNITY PHOTO VIEWER + zoom + view-product | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ⚠️ | COMPLETE |
| 69 | COMMUNITY pagination | ✅ | ❌ | ❌ fixed LIMIT 60 | ❌ | ✅ | n/a | ❌ | MISSING |
| 70 | GALAXY POINTS: balance + ladder + activity | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | PARTIAL |
| 71 | GALAXY POINTS: level rewards actually granted | ✅ | ❌ display strings | ❌ | ❌ | ❌ | ❌ | ❌ | MISSING |
| 72 | NOTIFICATIONS CENTER + grouping + mark-all | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | PARTIAL |
| 73 | SETTINGS: account rows | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ⚠️ | COMPLETE |
| 74 | SETTINGS: notification toggles | ✅ | ⚠️ local only, no effect | ❌ | ❌ | ❌ | ❌ | ❌ | UI ONLY |
| 75 | BIRTHDAY sheet (day/month) | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | PARTIAL |
| 76 | «أضيف إلى السلة» toast + view-cart | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ⚠️ | COMPLETE |
| 77 | DESIGN FOUNDATION page | ✅ (prototype tool) | n/a | n/a | n/a | n/a | n/a | ✅ smoke tests | n/a |
| 78 | PROTOTYPE SCREEN PICKER | ✅ (prototype tool) | n/a — explicitly not shipped | n/a | n/a | n/a | n/a | n/a | n/a |

**Features implemented but absent from the design (item M of Step 6):** franchises/anime taxonomy;
customer order cancellation; admin dashboard in its entirety; delivery-zone CRUD; product options
(`product_options`); banner destination routing; store social settings management.

---

# STEP 6 — EVERYTHING MISSING

### A. Missing backend features
1. **SMS/OTP provider** — `otpService` has no delivery channel; `development` mode ships a fixed
   `123456`. `P0` for production.
2. **Status-history endpoint** — `order_status_history` is written but never read by any API.
3. **Community pagination** — `listCommunityPhotos` has a hard `LIMIT 60`, no cursor/page.
4. **Broadcast notifications** — `POST /admin/notifications` targets exactly one `userId`.
5. **Preference-aware notification delivery** — nothing reads notification preferences.
6. **Points/level configuration** — `POINTS_AWARDS` and level thresholds are TypeScript constants.
7. **Birthday-percentage configuration** — `BIRTHDAY_DISCOUNT_PERCENT = 5` is a constant.
8. **Home promo-tile content** — no table/endpoint for the two design promo cards.
9. **Search suggestions** — no "most searched" aggregation.
10. **`backInStock` notification producer** — the enum value exists with no writer.
11. **Media garbage collection** — nothing ever removes an orphaned `media_files` row or blob.
12. **`category` media purpose** — absent from the CHECK, so category images are stored as `banner`.
13. ~~**Category / subcategory / governorate lifecycle endpoints** — no delete anywhere~~ **FIXED 2026-08-25 (§21.5)**; no
    activate/deactivate for categories or governorates; no update or delete for subcategories.

### B. Missing Flutter integrations
1. **Order cancellation** — `ApiEndpoints.cancelOrder` declared, never used; `OrderRepository` has no
   `cancelOrder`. The endpoint is implemented and tested server-side.
2. **Community category filter** — `fetchApprovedPhotoReviews()` never sends `categoryId`.
3. **Franchises** — no `ApiEndpoints` entry for `/catalog/franchises`; `Product.franchiseIds` is
   parsed and then never read by any widget.
4. **Cart delivery-promo fields** — see §7.4.
5. **`reviewId` notification routing** — returned by the API, not acted on.
6. **Banner `title` / `destinationType`** — `Banner.fromJson` reads only `id`, `imageUrl`,
   `destinationValue`.

### C. Missing admin features
1. **Notifications page** — zero references to notifications in `admin/src` despite a working endpoint.
2. **Galaxy-points visibility** — no page reads `points_ledger`; no manual grant/revoke UI even
   though `reason='manual'` exists in the schema.
3. **Birthday visibility/configuration.**
4. **Order status-history / audit view.**
5. **`deliveryDiscount` row in order detail** — `admin/src/types/orders.ts#AdminOrder` has no such
   field, and `OrderDetailPage.tsx:219-229` prints `productsTotal`, `discount`, `deliveryFee`,
   `total`. With a promo applied the printed lines do not sum to the printed total.
6. **Franchise image upload** — `FranchisesPage.tsx` has only name / sortOrder / isActive; the
   `franchises.image_url` column is unreachable from the UI.
7. **Category activate/deactivate + delete; subcategory edit/delete; governorate
   activate/deactivate + delete.** (The dashboard already surfaces these limits to the operator in
   `Alert` banners at `CategoriesPage.tsx:214` and `GovernoratesPage.tsx:148`.)
8. **Inactive governorates are invisible** — `adminService.listGovernorates()` calls
   `governorateRepo.listActive(db)`, so a deactivated governorate disappears from the admin list
   permanently and `adminGovernorateSchema` has no `isActive` field to restore it.
9. **Product options are lost in the admin list** — `productRepo.list` never selects
   `product_options`, so `adminProductToDraft` sets `options: []`. `productsApi.ts` documents the
   workaround (fetch the public endpoint) and the hard failure for inactive products
   (`INACTIVE_PRODUCT_OPTIONS_UNAVAILABLE`).
10. **No admin user management beyond active/inactive** — cannot create another admin, reset a
    customer password, or view a customer's orders from `CustomersPage`.

### D. Missing database support
1. No `category` value in `media_files.purpose`.
2. No table for home promo tiles / merchandising slots.
3. No table for levels or level rewards.
4. No settings key for points values, birthday percent, or low-stock threshold.
5. No push-device-token table.
6. No column linking a `media_files` row to the entity that references it.
7. No `orders.customer_name` snapshot — the order's displayed name follows `users.username` forever,
   so renaming the account rewrites the name on every historical order.

### E. Broken API connections
1. ~~**Cart line payload ↔ `CartState.deliveryPromoTotal`**~~ — **RESOLVED 2026-08-24.** The cart
   payload now carries `hasDeliveryPromo` / `deliveryPromoAmount` and Flutter maps them, so the
   checkout preview matches the charged total. Covered by a backend regression test.
2. **`deliveryPromoAmount` absent from `/catalog/products/:id` and home `discover`** — the promo
   badge silently vanishes on those surfaces.
3. **Promotion fields absent from `/favorites`** — discount badges vanish in Favorites.
4. **`order_review_screen.dart:246`** computes the products line as `data.total − data.deliveryCost`,
   which is now wrong given `OrderData.total` uses `payableDelivery`.

No Flutter or admin call targets a non-existent backend route — every path in `api_endpoints.dart`
and every URL in `admin/src/api/*` resolves to a declared route. (`ApiEndpoints.cancelOrder` resolves
too; it simply has no caller.)

### F. Dead / orphaned routes
| Endpoint | Implemented | Tested | Called by |
|---|---|---|---|
| `POST /api/orders/:id/cancel` | ✅ | ✅ | **nobody** |
| `GET /api/catalog/franchises` | ✅ | ❌ | **nobody** |
| `POST /api/admin/notifications` | ✅ | ❌ | **nobody** |
| `GET /api/admin/products/:id/franchises` | ✅ | ❌ | wrapper exists in `communityApi.ts:54`, **no page calls it** |
| `GET /api/admin/governorates/:governorateId/zones` | ✅ | ❌ | **nobody** (the UI uses `GET /admin/zones`) |
| ~~`GET /api/catalog/community/photos?categoryId=`~~ | ✅ | ✅ | **no longer orphaned (2026-08-25)** — Flutter now sends it |

### G. Dead API constants / dead code
- `ApiEndpoints.cancelOrder` — `lib/core/constants/api_endpoints.dart:31`, unreferenced.
- `ApiClient.put()` — defined, never called anywhere in `lib/`.
- ~~`mediaRepo.findByUrl` — no caller.~~ **No longer dead (2026-08-25)** — it backs the review-photo ownership check in `reviewsService.assertOwnedPhoto`.
- `pointsService.awardOrderReceived` / `pointsService.balance` / `pointsService.activity` — dead;
  `orderService` calls `pointsRepo.award` directly and the controller uses `summary`.
- `reviewsService.countPending` — dead; `statsRepo.dashboard` computes the count inline.
- `orderRepo.findByNumber` — no caller.
- `favoritesService.isFavorite` / `cartService.clear` — no controller route.
- `admin/src/api/productsApi.ts#fetchAllProducts` — exported, no importer.
- `admin/src/api/communityApi.ts#productFranchises` — exported, no importer.
- `product_discount_percent()` SQL function (migration 016) — never called; the percentage is
  computed in TypeScript in three separate places instead.

### H. UI-only / fake functionality
1. **Notification preference toggles** (`settings_screen` + `NotificationPrefsStorage`) — persist
   locally, affect nothing.
2. **Search "suggested" chips** — 6 hardcoded strings (`search_screen.dart:37`).
3. **Home promo rail** — «موسم المدرسة» is hardcoded copy (**removed in STEP 62** — the rail is now
   admin `promo` banners, else only the derived discount card); the second card is derived from the
   catalog's max real discount (that half is honest, the merchandising half is not configurable).
4. **Delivery assurance strip** — hardcoded «توصيل لكل المحافظات».
5. **Otaku level rewards** — «خصم على الطلبات» / «هدية مع الطلب» / «وصول مبكر للتشكيلات» are
   display strings with no enforcement anywhere.
6. **Order timeline** — a 4-step ladder derived from the current status, presented as a journey.

### I. Backend-only functionality with no UI
`POST /orders/:id/cancel`; `GET /catalog/franchises` + the whole franchise taxonomy on the customer
side; `POST /admin/notifications`; community `categoryId` filter; `order_status_history`;
`points_ledger` reason `'manual'`; notification types `backInStock` and `promotion` (no producer /
no admin trigger respectively).

### J. Admin-only functionality with no customer UI
Franchise management (`/franchises`) produces `product_franchises` rows and `franchiseIds` in every
product payload — the customer app parses them into `Product.franchiseIds` and **never displays or
filters by them**. There is no "browse by anime" screen.

### K. Customer functionality with no admin management
Galaxy points (balance, ledger, award values); Otaku levels and thresholds; birthday discount
percentage and usage; collections; notification preferences; home promo-tile copy; search
suggestions; the low-stock threshold (`LOW_STOCK_THRESHOLD = 5`, hardcoded in `statsRepo.ts` and
mirrored in the dashboard UI); `Product.lowStock` cutoff (`≤ 3`, hardcoded in `product.dart`).

### L. Design features absent from code
Avatar crop screen (#44); checkout full-name field (#47); order-timeline timestamps (#57);
"received success" celebration screen (#59); community pagination (#69); level rewards actually
granted (#71); per-item delivery-promo note in cart (#34); pre-order delivery-discount and
free-delivery rows (#51, #52).

### M. Features in code, absent from design
Franchises/anime taxonomy; customer order cancellation; the entire admin dashboard; delivery-zone
CRUD; product options; banner destination types; store social-link settings; guest-vs-member
distinction on the favorites screen.

### N. Security weaknesses
See §12 — 9 findings.

### O. Business-rule inconsistencies
1. `order_data_screen` subtracts `deliveryDiscount`; `order_review_screen` does not — two adjacent
   screens in the same flow compute the total differently.
2. Admin order detail omits `deliveryDiscount`, so its breakdown doesn't reconcile with its total.
3. `Product.lowStock` (≤3, customer) vs `LOW_STOCK_THRESHOLD` (≤5, admin) — two "low stock"
   definitions.
4. `catalogRepo.mapProduct`, `catalogService.getHome#discover`, and `catalogService.productDetail`
   each hand-roll their own product shape with different field sets.
5. The discount-percent formula is written **four** times: `catalogRepo.mapProduct`,
   `catalogService` ×2, and the unused SQL function `product_discount_percent()`.

### P. Duplicate business logic (client ↔ server)
| Logic | Server | Client | Risk |
|---|---|---|---|
| Order status transition map | `ORDER_STATUS_TRANSITIONS` | `admin/src/constants/orders.ts#STATUS_ACTIONS` | Two maps to keep in sync; server wins, so worst case is a button that 409s |
| Birthday discount amount | `orderService.create` | `order_data_screen._discountFor` | Preview only, commented as such |
| Delivery-discount cap | `orderService` + `orderRepo` + DB CHECK | `CartState.deliveryDiscountFor` | Preview only |
| Rejection-reason requirement | zod + service + DB CHECK | `StatusTransitionButtons.noteMissing` | Benign |
| Stock ceiling on "+" | `cartService` | `CartCubit.increase` | Benign |
| Level thresholds | *(none)* | `OtakuLevel` | Client is the **only** source — see §6-H.5 |

### Q. Persistence problems
1. **`SearchHistoryStorage` is never cleared on logout** — `app.dart:88-95` clears 7 stores but not
   search history, so the next account on the device sees the previous user's searches.
2. `ApiPointsRepository` caches `_balance`/`_activity` in a singleton and `fetchActivity()` returns
   the cached list without fetching — it is correct only when called after `fetchBalance()`.
3. `StoreSettingsRepository` caches social links for the whole session; an admin change requires an
   app restart.
4. `BirthdayStorage.refresh()` swallows every error, so a failed refresh silently serves a stale
   snapshot.
5. Staging and production `apiBaseUrl` are both the placeholder
   `https://api.otaku-galaxy.example/api`.

### R. Loading / empty / error state gaps
Well covered overall (`AnimeEmptyState`, `AnimeErrorState`, `OtakuSkeleton`, `AnimeLoader`,
`OfflineGate`, and `test/network_failure_states_test.dart`). Remaining gaps:
- `CartCubit.load()` and `_sync()` swallow errors entirely (`catch (_) {}`) — a failed cart load is
  indistinguishable from an empty cart.
- `BirthdayStorage.refresh()` and `StoreSettingsRepository.refresh()` likewise swallow.
- `_loadZones` falls back to "no zones" on failure, which silently downgrades a zoned governorate to
  its flat fee in the **preview** (the server still rejects the order with `ZONE_REQUIRED`, so the
  customer hits an error at submit instead of at selection).

### S. Guest-state inconsistencies
Handled cleanly: no local guest cart, per-account state wiped on `AuthUnauthenticated`, guest prompts
rather than hard redirects on browsable screens. Two minor items:
- Search history is device-scoped (see Q1).
- `PersonalizeStorage` / `ThemeCubit` / `LocaleCubit` are device-scoped by design — correct, but it
  means preferences do not follow the account across devices.

---

# STEP 7 — CURRENT vs INTENDED (incomplete features only)

### 7.1 OTP delivery

> **SUPERSEDED (2026-09-12).** SMS/OTP was removed; registration and password recovery are admin-managed requests. Kept as history. See §2.1.

- **CURRENT:** `otpService.sendVerificationCode` writes a bcrypt-hashed code to `verification_codes`.
  In `development` (the default and the `.env.example` value) the code is the constant `123456`,
  logged to stdout. No other provider exists.
- **EXPECTED:** a real 6-digit code delivered by SMS; the design's OTP screen has a resend timer and
  distinct success/failure states that already assume real delivery.
- **MISSING:** an SMS provider implementation behind the existing `config.verification.provider`
  switch; per-phone (not just per-IP) send throttling; production configuration guard.
- **DEPENDENCIES:** provider account/credentials; `config/index.ts`; deploy-time env validation.

### 7.2 Localization
- **CURRENT:** 18 keys in `AppStrings`; everything else hardcoded Arabic; `ckb` selectable.
- **EXPECTED:** the design ships complete Arabic **and** Sorani Kurdish copy for every screen.
- **MISSING:** extraction of ~350 strings into the translation layer (or an ARB/`intl` pipeline), plus
  Kurdish translations — most of which already exist verbatim inside the design file's `t` dictionary.
- **DEPENDENCIES:** none technical; `AppStrings` already has the right shape.

### 7.3 Community category filtering
- **CURRENT:** server filter complete and tested; `ReviewDto` carries `categoryId`/`categoryName`;
  Flutter sends no parameter and shows no chips.
- **EXPECTED:** filter chips above the masonry feed (one per category, plus "الكل").
- **MISSING:** a `categoryId` parameter on `ReviewRepository.fetchApprovedPhotoReviews`, its
  implementation in `ApiReviewRepository`, chip UI + selection state in `community_screen.dart`, and
  a source for the chip list (`GET /catalog/categories`).
- **DEPENDENCIES:** none — the backend is ready.

### 7.4 Delivery-promo preview in cart & checkout ⚠️ *area under active edit*
- **CURRENT:** DB, admin form, server calculation, order snapshot, and 8 tests are all complete.
  `CartState.deliveryPromoTotal` / `deliveryDiscountFor()` and `OrderData.deliveryDiscount` /
  `payableDelivery` were added to the Flutter side during this audit session. **They evaluate to 0
  in every case**, because `cartRepo.LINE_SELECT` (`backend/src/repositories/cartRepo.ts`, unmodified,
  mtime 2026-08-20) selects only
  `id, product_id, option_value, quantity, created_at, name, stock, price, first image`, and
  `CartRepositoryImpl._mapLine` constructs its `Product` from exactly those fields.
- **EXPECTED (design #34, #51, #52):** each eligible cart line shows
  «🚚 خصم ١٬٠٠٠ د.ع من التوصيل لكل قطعة»; checkout shows a «خصم التوصيل − X» row and «توصيل مجاني 🎉»
  when the discount covers the fee.
- **MISSING:** (a) `p.has_delivery_promo` and `p.delivery_promo_amount` in `LINE_SELECT` and in
  `CartLine`/`mapLine`; (b) those two fields in `CartRepositoryImpl._mapLine`'s `Product`;
  (c) the per-item note in `cart_screen.dart`; (d) reconciling `order_review_screen.dart:246` with
  the new `OrderData.total`.
- **DEPENDENCIES:** backend change is a pure additive SELECT — no migration, no contract break.
  A backend test asserting the cart payload carries both fields would prevent regression.

### 7.5 `deliveryPromoAmount` on detail & discover
- **CURRENT:** present in `catalogRepo.mapProduct` only; absent from the two hand-rolled mappers in
  `catalogService`.
- **EXPECTED:** identical product shape from every catalog surface.
- **MISSING:** add the field to both mappers (ideally collapse all three onto `mapProduct`); add
  `deliveryPromoAmount` to `catalog.test.ts`'s `PROMO_KEYS`.
- **DEPENDENCIES:** none.

### 7.6 Promotion fields in `/favorites`
- **CURRENT:** `favoritesRepo.shapeProductImages` omits `previousPrice`, `discountPercent`,
  `hasDeliveryPromo`, `deliveryPromoAmount`, `franchiseIds`.
- **EXPECTED:** favorites cards look identical to home/category cards.
- **MISSING:** reuse `catalogRepo.mapProduct` in `favoriteRepo.list`.
- **DEPENDENCIES:** none.

### 7.7 Order cancellation
- **CURRENT:** endpoint implemented, transactional, stock-restoring, double-cancel-proof, tested.
  `ApiEndpoints.cancelOrder` is declared and unused.
- **EXPECTED:** a customer-visible cancel action while the order is `PENDING_ADMIN_CONFIRMATION` or
  `CONFIRMED`.
- **MISSING:** `OrderRepository.cancelOrder` + implementation; a confirm sheet and button in
  `order_detail_screen.dart` gated on those two statuses.
- **DEPENDENCIES:** none.
- **NOTE:** the design has no cancel affordance — this is a **code-ahead-of-design** decision that
  needs a product call before UI is built.

### 7.8 Order status-history timeline
- **CURRENT:** every transition writes `order_status_history(order_id, status, note, changed_by,
  created_at)`. The API surfaces only two derived scalars (`rejectionReason`, `deliveryNote`). The
  app renders a static ladder.
- **EXPECTED (design #57):** each completed step shows its time.
- **MISSING:** a `statusHistory: [{status, note, createdAt}]` array on the order DTO (customer view
  must **not** leak `changed_by`); parsing into `Order`; timestamped steps in the timeline widget;
  an admin audit view.
- **DEPENDENCIES:** none — no migration required.

### 7.9 Notification preferences
- **CURRENT:** 6 local toggles with no effect.
- **EXPECTED:** toggles that actually suppress the corresponding notifications.
- **MISSING:** a `notification_preferences` table (or a JSONB column on `users`), GET/PATCH
  endpoints, a preference check in `notificationRepo.create` (or in each producer), and repointing
  `NotificationPrefsStorage` at the API.
- **DEPENDENCIES:** migration + endpoints + Flutter repository. Decide whether "points" and
  "birthday" toggles are meaningful at all — no such notifications are produced today
  (migration 012 states this exclusion deliberately).

### 7.10 Loyalty levels
- **CURRENT:** thresholds and reward copy hardcoded in `otaku_level.dart`; award amounts hardcoded in
  `POINTS_AWARDS`; nothing grants any reward.
- **EXPECTED:** levels and rewards that mean something and that the business can tune.
- **MISSING:** a `levels` table (or settings keys), a `GET /points` response carrying the ladder, an
  admin screen, and an actual redemption mechanism.
- **DEPENDENCIES:** a product decision on what each reward *is* before any of it is built.

### 7.11 Admin gaps (categories / governorates / subcategories / franchise image / notifications)
- **CURRENT:** create + partial update only; no delete anywhere; no activate/deactivate for
  categories or governorates; inactive governorates are invisible to the admin; no franchise image
  field; no notifications page.
- **EXPECTED:** full lifecycle management of every catalog dimension.
- **MISSING:** `isActive` in `adminCategorySchema` and `adminGovernorateSchema`; switch
  `adminService.listGovernorates` to a `listAll`; `PATCH`/`DELETE /admin/subcategories/:id`;
  soft-delete semantics for categories (products FK is `ON DELETE RESTRICT`, so hard delete is
  unsafe); an `ImageUploadField purpose="franchise"` in `FranchisesPage`; a notifications page +
  API wrapper.
- **DEPENDENCIES:** decide soft vs hard delete per entity first.

### 7.12 Media purpose for category images
- **CURRENT:** uploaded as `purpose="banner"` (`CategoriesPage.tsx:379`).
- **EXPECTED:** `purpose="category"`.
- **MISSING:** add `'category'` to the `media_files.purpose` CHECK (migration), to `MEDIA_PURPOSES`,
  to `UploadPurpose` in `uploadsApi.ts`, and change the one call site.
- **DEPENDENCIES:** a migration; existing rows keep the old label unless backfilled.

---

# STEP 8 — DATABASE AUDIT

*(read-only; nothing was changed)*

### 8.1 What is genuinely strong
- Every money column is `NUMERIC(12,2)` with a `>= 0` CHECK — no floats anywhere.
- Business invariants live in the schema, not just in code: `products_previous_price_higher`,
  `products_delivery_promo_amount_positive`, `orders_delivery_discount_within_fee`,
  `users_birthday_pair`, `reviews_rejection_reason_required`.
- Duplicate prevention is by unique index, not by application check:
  `uq_points_order_received`, `uq_points_review`, `birthday_discount_usage(user_id, used_year)`,
  `reviews(order_id, product_id)`, `favorites(user_id, product_id)`,
  `cart_items(cart_id, product_id, option_value)`.
- Historical integrity: `order_items` intentionally has **no** FK to `products`, and carries
  `product_name`, `price`, `image_url` snapshots; `orders` carries `zone_name` and
  `delivery_discount`; `reviews` carries `product_name` and `customer_name`.
- Derived state is computed, not duplicated: points balance is `SUM(points_ledger.amount)`;
  `products.rating`/`review_count` are maintained by a trigger from approved reviews only.
- Partial indexes match the actual query shapes (`WHERE is_active = TRUE`, `WHERE status='pending'`,
  `WHERE read_at IS NULL`, `WHERE status='approved' AND photo_url IS NOT NULL`).

### 8.2 Missing indexes
| Table | Query | Index |
|---|---|---|
| `reviews` | `listForAdmin` with no status filter → `ORDER BY created_at DESC LIMIT/OFFSET` | no plain `(created_at DESC)` index; the three existing ones are all partial |
| `orders` | `listAll` with no status filter (`OrdersPage` default) → `ORDER BY created_at DESC` | `idx_orders_status` is partial on `PENDING_ADMIN_CONFIRMATION` only; no plain `(created_at DESC)` |
| `orders` | `statusCounts` → `GROUP BY status` over the whole table | no `(status)` index |
| `birthday_discount_usage` | `order_id` FK | no index (fine at current scale; matters for cascade deletes) |
| `notifications`, `points_ledger` | `order_id` / `review_id` / `product_id` FKs | unindexed FKs — deleting a product/order/review scans |
| `media_files` | — | `uploaded_by` and `purpose` are indexed; `url` is not, and `findByUrl` (dead today) would seq-scan |

### 8.3 Missing / weak constraints
1. **`banners.destination_value` is unconstrained text** with no CHECK tying it to
   `destination_type`. `destination_type='product'` with a non-UUID value is storable, and nothing
   validates that the target exists. `adminBannerSchema` allows any `string.max(80)`.
2. **`store_settings` has no key allow-list in the DB** — only `SETTING_KEYS` in
   `settingsRepo.ts` filters writes. A direct SQL insert can add arbitrary keys.
3. **`products.rating` / `review_count` are directly writable** by
   `PATCH /admin/products/:id` (`adminProductUpdateSchema` accepts `rating` and `reviewCount`), which
   the review trigger will silently overwrite on the next moderation. The admin form disables both
   inputs (`ProductForm.tsx:325, 333`) but the API does not.
4. **No CHECK that `orders.total` equals its components** — the invariant lives only in
   `orderRepo.create`.
5. **`order_items.product_id` is nullable with no FK** (intentional for history) but there is no
   partial index on it; `reviews.product_id` is the same.
6. **`verification_codes` is never pruned** — consumed and expired rows accumulate forever.

### 8.4 Nullable columns that arguably should not be
- `products.rating` — `NULL` legitimately means "no approved reviews yet". Correct as-is.
- `banners.title` — nullable and, separately, never read by Flutter (§8.6).
- `franchises.image_url` — nullable and unreachable from the admin UI (§8.6).
- `orders.zone_id` — nullable by design (unzoned governorates), `ON DELETE SET NULL` with
  `zone_name` preserving the history. Correct.

### 8.5 Orphan-record risks
1. **`media_files` rows and their blobs are never deleted.** Replacing a product's images
   (`DELETE FROM product_images` then re-insert) or clearing an avatar leaves the file on disk and the
   row in the table with nothing referencing it.
2. **`banners.image_url` / `categories.image_url` / `franchises.image_url` / `users.avatar_url` /
   `reviews.photo_url` are plain text**, not FKs to `media_files`. There is no referential link in
   either direction.
3. `products.category_id` is `ON DELETE RESTRICT`, which is why no category delete exists — correct
   and deliberate.

### 8.6 Fields never used by any UI
| Column | Written by | Read by |
|---|---|---|
| `order_status_history.*` | every transition | only two derived scalars (`rejectionReason`, `deliveryNote`); no timeline anywhere |
| `banners.title` | admin | **nothing** — `Banner.fromJson` ignores it |
| `banners.destination_type` | admin | **nothing** — Flutter reads only `destinationValue` |
| `franchises.image_url` | **nothing** (no admin field) | `franchiseRepo` returns it; no UI shows it |
| `product_franchises` → `franchiseIds` | admin | parsed into `Product.franchiseIds`, **never rendered** |
| `governorates.is_active` | migration default only | admin can neither set nor see inactive rows |
| `categories.is_active` | migration default only | admin can see it, cannot change it |
| `subcategories.is_active`, `subcategories.sort_order` | create only | no update path |
| `media_files.purpose='franchise'` | never | — |
| `notifications.type='backInStock'` | never | — |
| `notifications.review_id` | reviews moderation | returned in the DTO, **not routed on** by the app |
| `points_ledger.reason='manual'` | never (no admin UI) | — |
| `users.birthday_set_at` | `setBirthday` | never read |
| `product_discount_percent()` fn | — | never called |

### 8.7 Fields the UI/logic needs but that do not exist
- `orders.customer_name` snapshot (renaming an account rewrites history).
- A `category` value in `media_files.purpose`.
- Notification-preference storage.
- Level/threshold/reward storage.
- Configurable points values, birthday percentage, and low-stock threshold.
- Push-device tokens.

### 8.8 Migration consistency
19 migrations, strictly additive, correctly ordered, each with an explanatory Arabic header. No
`DROP`, no destructive `ALTER`. Migration 015 backfills Najaf zones at the existing governorate fee
(no silent price change) and 019 backfills `delivery_promo_amount = 1000` for products that already
had the flag (preserving observed behaviour) **before** adding the consistency CHECK — the correct
order. `migrate.ts` supports `--reset`. **No down-migrations exist** — rollback is manual.

---

# STEP 9 — API CONTRACT AUDIT

Response envelope is uniform everywhere: `{ success, data, message }` on success,
`{ success:false, data:null, message, error:{ code, details? } }` on failure. `204` returns no body
(`noContent`, used by 2 admin deletes).

## 9.1 Public — `/api/auth` (per-purpose rate limits since 2026-08-25 — see §19.1)

> **2026-09-12:** `/verify`, `/resend-code`, `/reset-password` removed. `register` and
> `forgot-password` answer **202** with a pending request and no token. Admin resolution:
> `GET/POST /api/admin/account-requests[/:id/approve|/:id/reject]`,
> `GET /api/admin/customers/:id`, `PATCH /api/admin/customers/:id/password`. See §2.1.

| Method | Path | Auth | Role | Request | Response | DB effect | Flutter | Admin | Status |
|---|---|---|---|---|---|---|---|---|---|
| POST | `/auth/register` | — | — | `{username, phone, password, gender}` | **202** `{user, request}` (no token) | INSERT `users` (unverified, hash), upsert `account_requests` | ✅ | ❌ | COMPLETE |
| POST | `/auth/login` | — | — | `{phone, password}` | `{token, user}` (403 `ACCOUNT_PENDING_APPROVAL` if unverified) | — | ✅ | ✅ | COMPLETE |
| POST | `/auth/forgot-password` | — | — | `{phone, username, gender, levelKey}` | **202** `{request}` | upsert `account_requests` (kind `password_reset`) — nothing else | ✅ | ❌ | COMPLETE |
| GET | `/admin/account-requests` | JWT | admin | `?kind&status&search&page&limit` | `{items, pending, …}` | — | ❌ | ✅ | COMPLETE |
| POST | `/admin/account-requests/:id/approve` | JWT | admin | `{note?}` | request | UPDATE `users.phone_verified_at` (registration only) | ❌ | ✅ | COMPLETE |
| POST | `/admin/account-requests/:id/reject` | JWT | admin | `{note?}` | request | UPDATE `account_requests` (kept) | ❌ | ✅ | COMPLETE |
| GET | `/admin/customers/:id` | JWT | admin | — | profile + points + orders + requests (no secrets) | — | ❌ | ✅ | COMPLETE |
| PATCH | `/admin/customers/:id/password` | JWT | admin | `{newPassword, requestId?, note?}` | `{customerId, request}` (no password) | UPDATE `users.password_hash` + `token_version`; request → approved | ❌ | ✅ | COMPLETE |
| GET | `/auth/me` | JWT | any | — | `{user}` | — | ✅ | ✅ | COMPLETE |
| PATCH | `/auth/me` | JWT | any | `{username?, avatarUrl?}` | `{user}` | UPDATE `users` | ✅ | ❌ | COMPLETE |
| PATCH | `/auth/me/password` | JWT | any | `{currentPassword, newPassword}` | `null` | UPDATE `users.password_hash` | ✅ | ❌ | COMPLETE |

## 9.2 Public — `/api/catalog` (no auth)

| Method | Path | Request | Response | Flutter | Admin | Status |
|---|---|---|---|---|---|---|
| GET | `/catalog/home` | — | `{banners, offers, selectedProducts, categories, discover}` | ✅ | ❌ | PARTIAL — `discover` items lack `deliveryPromoAmount` |
| GET | `/catalog/categories` | — | `{items:[{id,name,imageUrl,sortOrder,isActive,subcategories[]}]}` | ✅ | ❌ | COMPLETE |
| GET | `/catalog/governorates` | — | `{items:[{id,name,deliveryFee,isActive}]}` | ✅ | ❌ | COMPLETE |
| GET | `/catalog/products` | `page,limit,categoryId,subcategoryId,offer,selected,sort` | `Paginated<Product>` | ✅ | ❌ | COMPLETE |
| GET | `/catalog/products/search` | `q,page,limit` | `Paginated<Product>` | ✅ | ❌ | COMPLETE |
| GET | `/catalog/products/:id` | — | full product + `options` | ✅ | ✅ (edit workaround) | PARTIAL — lacks `deliveryPromoAmount`; **404 for inactive products**, which is what forces the admin workaround |
| GET | `/catalog/governorates/:governorateId/zones` | — | `{items:[Zone]}` | ✅ | ❌ | COMPLETE |
| GET | `/catalog/franchises` | — | `{items:[Franchise]}` | ❌ | ❌ | **ORPHANED API** |
| GET | `/catalog/products/:productId/reviews` | — | `[ReviewDto]` | ✅ | ❌ | COMPLETE |
| GET | `/catalog/community/photos` | `categoryId?` | `[ReviewDto]` (max 60) | ⚠️ param never sent | ❌ | PARTIAL — no pagination |
| GET | `/catalog/settings` | — | `{social:{tiktok,instagram,whatsapp}}` | ✅ | ❌ | COMPLETE |

## 9.3 Customer — `/api` (JWT required on all)

| Method | Path | Request | DB effect | Flutter | Status |
|---|---|---|---|---|---|
| GET | `/favorites` | `page,limit` | — | ✅ | PARTIAL — payload lacks promotion fields |
| POST | `/favorites` | `{productId}` | INSERT `favorites` | ✅ | COMPLETE |
| DELETE | `/favorites/:productId` | — | DELETE `favorites` | ✅ | COMPLETE |
| GET | `/cart` | — | upsert `carts` | ✅ | PARTIAL — lines lack promo fields |
| POST | `/cart` | `{productId, quantity, optionValue?}` | upsert `cart_items` | ✅ | COMPLETE |
| PATCH | `/cart/:id` | `{quantity}` | UPDATE `cart_items` | ✅ | COMPLETE |
| DELETE | `/cart/:id` | — | DELETE `cart_items` | ✅ | COMPLETE |
| POST | `/orders` | `{governorateId, fullAddress, phone, zoneId?}` | INSERT orders/items/history, UPDATE stock, maybe INSERT birthday usage, clear cart | ✅ | COMPLETE |
| GET | `/orders` | `page,limit,status?` | — | ✅ | COMPLETE |
| GET | `/orders/:id` | — | — | ✅ | PARTIAL — no `statusHistory` |
| POST | `/orders/:id/cancel` | — | UPDATE status, restore stock, INSERT history | ❌ | **ORPHANED API** |
| POST | `/orders/:id/confirm-receipt` | — | → COMPLETED, award points, notify | ✅ | COMPLETE |
| GET | `/reviews` | — | — | ✅ | COMPLETE |
| GET | `/reviews/find` | `orderId,productId` | — | ✅ | COMPLETE |
| POST | `/reviews` | `{orderId, productId, rating, comment, photoUrl?}` | INSERT `reviews` (trigger recomputes rating) | ✅ | PARTIAL — `photoUrl` unvalidated (§12 S-3) |
| PATCH | `/reviews/:id` | `{rating, comment, photoUrl?}` | UPDATE `reviews` → pending | ✅ | PARTIAL — same |
| GET | `/points` | — | — | ✅ | COMPLETE |
| GET/POST | `/collections` | `{name}` | INSERT `collections` | ✅ | COMPLETE |
| PATCH/DELETE | `/collections/:id` | `{name}` | UPDATE/DELETE | ✅ | COMPLETE |
| POST/DELETE | `/collections/:id/products[/:productId]` | `{productId}` | INSERT/DELETE `collection_products` | ✅ | COMPLETE |
| GET | `/notifications` | — | — | ✅ | COMPLETE |
| POST | `/notifications/read-all` | — | UPDATE `read_at` | ✅ | COMPLETE |
| POST | `/notifications/:id/read` | — | UPDATE `read_at` (owner-scoped) | ✅ | COMPLETE |
| GET | `/birthday` | — | — | ✅ | COMPLETE |
| POST | `/birthday` | `{day, month}` | UPDATE `users` (once) | ✅ | COMPLETE |
| POST | `/uploads` | multipart `file` + `purpose` | INSERT `media_files` + disk write | ✅ | COMPLETE |

## 9.4 Admin — `/api/admin` (JWT + `role='admin'` on all)

| Method | Path | Admin caller | Status |
|---|---|---|---|
| GET/POST `/admin/products`, PATCH/DELETE `/admin/products/:id` | `productsApi.ts` | ✅ | PARTIAL — list omits `product_options` |
| GET/POST `/admin/categories`, PATCH/DELETE `/admin/categories/:id`, PATCH/DELETE `/admin/subcategories/:id` | `categoriesApi.ts` | ✅ | COMPLETE — delete guarded by dependency check (§21.5) |
| POST `/admin/subcategories` | `categoriesApi.ts` | ✅ | PARTIAL — create only |
| GET/POST `/admin/banners`, PATCH/DELETE `/admin/banners/:id` | `bannersApi.ts` | ✅ | COMPLETE |
| GET/POST `/admin/governorates`, PATCH `/admin/governorates/:id` | `governoratesApi.ts` | ✅ | PARTIAL — `listActive` only, no isActive field |
| GET `/admin/orders`, GET `/admin/orders/:id`, PATCH `/admin/orders/:id/status` | `ordersApi.ts` | ✅ | PARTIAL — client DTO lacks `deliveryDiscount` |
| GET `/admin/users`, PATCH `/admin/users/:id/active` | `customersApi.ts` | ✅ | COMPLETE |
| GET `/admin/stats` | `communityApi.ts` | ✅ | COMPLETE |
| GET `/admin/reviews`, PATCH `/admin/reviews/:id/moderate` | `communityApi.ts` | ✅ | COMPLETE |
| GET/POST `/admin/franchises`, PATCH/DELETE `/admin/franchises/:id` | `communityApi.ts` | ✅ | PARTIAL — no image field |
| GET `/admin/products/:id/franchises` | wrapper only | ❌ | **ORPHANED API** |
| GET `/admin/zones`, POST `/admin/zones`, PATCH/DELETE `/admin/zones/:id` | `communityApi.ts` | ✅ | COMPLETE |
| GET `/admin/governorates/:governorateId/zones` | — | ❌ | **ORPHANED API** |
| GET/PATCH `/admin/settings` | `communityApi.ts` | ✅ | COMPLETE |
| POST `/admin/notifications` | — | ❌ | **ORPHANED API** |
| POST `/admin/uploads` | `uploadsApi.ts` | ✅ | COMPLETE |

## 9.5 Contract findings
1. **No Flutter or admin call targets a missing endpoint.** Every path resolves.
2. **6 orphaned endpoints / parameters** (§6-F).
3. **Endpoints returning incomplete data:** `/catalog/products/:id` and home `discover`
   (`deliveryPromoAmount`); `/favorites` (all promotion fields); `/orders/:id` and
   `/admin/orders/:id` (`statusHistory`); `/admin/products` (`product_options`);
   `/admin/orders/:id` — `deliveryDiscount` exists on the wire but is absent from
   `admin/src/types/orders.ts` and unused.
4. **Missing request validation:** `submitReviewSchema.photoUrl` / `resubmitReviewSchema.photoUrl` —
   `z.string().trim().max(500)` with **no URL format check and no ownership check**, while the
   admin's `imageUrl` validator requires `https?://…` or `/uploads/…`. `updateProfileSchema.avatarUrl`
   requires `.url()` but accepts **any** origin.
5. **Missing authorization:** none found. Every mutating route is behind `authenticate`, and
   `/api/admin/*` behind `requireAdmin`, at the router level.
6. **Inconsistent response structures:** list endpoints are inconsistent —
   `{items:[…]}` (categories, governorates, zones, franchises, notifications, cart),
   bare arrays (`/reviews`, `/collections`, `/catalog/community/photos`,
   `/catalog/products/:id/reviews`), and `Paginated<T>` (`/catalog/products`, `/orders`,
   `/favorites`, `/admin/products`, `/admin/reviews`). Clients handle each shape ad hoc.
7. **Three different product shapes** are emitted by the catalog domain (§6-O.4).

---

# STEP 10 — ADMIN DASHBOARD AUDIT

Auth: `LoginPage` → `POST /auth/login` → `useAuthStore` (Zustand) → `ProtectedRoute`.
Axios interceptor injects the bearer token and, on 401, clears the store and hard-redirects to
`/login`.

### `/` — DashboardHome
- **View:** pending-orders count, out-for-delivery count, pending-reviews count, out-of-stock count
  (with low-stock tooltip), completed revenue, this-month revenue, in-progress order value, total /
  completed / rejected orders, customers, active products, 5 most recent orders, low-stock table.
- **Create/Edit/Delete/Upload:** none.
- **API:** `GET /admin/stats`, `GET /admin/orders?limit=5`.
- **Tables:** `orders`, `products`, `users`, `reviews` (one aggregated SQL statement in
  `statsRepo.dashboard`).
- **Rules:** revenue counts `COMPLETED` only; in-progress excludes `COMPLETED` and `REJECTED`;
  `LOW_STOCK_THRESHOLD = 5` (hardcoded server-side and mirrored in the UI copy).

### `/orders` + `/orders/:id`
- **View:** paginated list, status filter, status counts, full detail (customer, phone, province,
  zone, address, items, totals).
- **Edit:** status transitions only, via `StatusTransitionButtons`.
- **Delete/Upload:** none (correct — orders are financial records).
- **API:** `GET /admin/orders`, `GET /admin/orders/:id`, `PATCH /admin/orders/:id/status`.
- **Rules enforced client-side (mirroring the server):** allowed transitions from
  `STATUS_ACTIONS`; rejection note mandatory (`noteMissing`); 4 ETA presets for `OUT_FOR_DELIVERY`.
- **Gap:** no `deliveryDiscount` line; no status-history view.

### `/products`, `/products/new`, `/products/:id/edit`
- **View:** paginated admin list (includes inactive).
- **Create/Edit:** name, description, price, stock, category, subcategory, franchises (multi-select),
  images (multi-upload + reorder), options (`OptionsEditor`), `previousPrice` (with computed
  discount preview), `hasDeliveryPromo` + `deliveryPromoAmount`, `isOffer`, `isSelected`, `isActive`.
  `rating` and `reviewCount` are shown **disabled** (trigger-owned).
- **Delete:** soft only (`DELETE /admin/products/:id` → `is_active=false`).
- **Upload:** `ImagesEditor purpose="product"`.
- **Rules:** `previousPrice > price` surfaced as `INVALID_PREVIOUS_PRICE`; PATCH is
  presence-aware — an absent key means "unchanged", an explicit `[]` clears (9 dedicated tests).
- **Gap:** the admin list omits `product_options`, forcing `getProductForEdit` to fetch the public
  endpoint; that endpoint 404s for inactive products, so `patchProductFlags` fails on them with an
  explicit `INACTIVE_PRODUCT_OPTIONS_UNAVAILABLE` error.

### `/categories`
- **View:** name, image, sortOrder, `isActive` (read-only tag), subcategory list.
- **Create:** category + subcategory. **Edit:** category name/image/sortOrder only.
- **Delete:** none. **Upload:** `ImageUploadField purpose="banner"` ← wrong purpose.
- The page itself warns the operator at `CategoriesPage.tsx:214` that activation/deletion and
  subcategory editing are unavailable.

### `/banners`
Full CRUD + image upload + `destinationType`/`destinationValue`/`sortOrder`/`isActive`.
**Note:** `title` and `destinationType` are stored but ignored by the Flutter app.

### `/governorates`
- **View:** active governorates only. **Create/Edit:** name + `deliveryFee`.
- **Delete / activate / deactivate:** none — the page states this at `GovernoratesPage.tsx:148`.

### `/customers`
- **View:** paginated customers (`role='customer'` only). **Edit:** active toggle only.
- No order history, no points, no password reset, no admin creation.

### `/offers`
Toggles `isOffer` / `isSelected` via `patchProductFlags`, which first re-reads the public product to
avoid the images/options wipe. Fails loudly on inactive products.

### `/reviews`
- **View:** paginated, status-filtered, with the photo rendered via antd `Image` (zoomable).
- **Edit:** approve / reject with a mandatory reason.
- **API:** `GET /admin/reviews`, `PATCH /admin/reviews/:id/moderate`.
- **Effects:** points award/revoke + customer notification, transactional.

### `/franchises`
Create / edit (name, sortOrder, isActive) / delete. Delete is refused when
`productCount > 0` (`FRANCHISE_HAS_PRODUCTS`). **No image field**, so `franchises.image_url` is dead.

### `/zones`
Full CRUD, `isActive` toggle, `deliveryFee` per zone. Duplicate name per governorate →
`ZONE_NAME_TAKEN`; unknown governorate → `GOVERNORATE_NOT_FOUND`.

### `/settings`
Three social links (TikTok, Instagram, WhatsApp), validated as URL-or-empty (WhatsApp also accepts
`+?\d{8,15}`). Server-side key allow-list in `settingsRepo.SETTING_KEYS`.

### Customer features with **no** admin control
Galaxy points & ledger · Otaku levels & rewards · birthday percentage & usage · collections ·
notification preferences · manual notifications (endpoint exists, no page) · home promo-tile copy ·
search suggestions · order status history · community category curation.

### Configuration that should not be hardcoded
| Value | Where hardcoded |
|---|---|
| `POINTS_AWARDS` = 20 / 1 / 5 | `backend/src/types/index.ts` — **now the fallback default; admin-editable via `store_settings` (§21.6)** |
| `BIRTHDAY_DISCOUNT_PERCENT` = 5 | `backend/src/types/index.ts` — **now the fallback default; admin-editable (§21.6)** |
| Level thresholds 0/30/80/160 + reward copy | `lib/features/points/domain/entities/otaku_level.dart` |
| `LOW_STOCK_THRESHOLD` = 5 | `backend/src/repositories/statsRepo.ts` |
| `Product.lowStock` cutoff = 3 | `lib/features/products/domain/entities/product.dart` |
| `MAX_COLLECTIONS_PER_USER` = 50 | `backend/src/services/collectionsService.ts` |
| `COMMUNITY_LIMIT` = 60 | `backend/src/services/reviewsService.ts` |
| OTP TTL 10 min / 5 attempts | `backend/src/services/otpService.ts` (duplicated in `config`, **the service constants win**) |
| ETA presets (4 strings) | `admin/src/components/StatusTransitionButtons.tsx:34` |
| ~~Home promo copy «موسم المدرسة»~~ | **removed in STEP 62** — no hardcoded promo copy remains in `home_compositions.dart` |
| Search suggestion chips | `lib/features/search/presentation/screens/search_screen.dart:37` |

> Note: `otpService.ts` defines its own `CODE_TTL_MS` and `MAX_ATTEMPTS` and **never reads**
> `config.verification.lifetimeMinutes` / `maxAttempts`. Those two env vars in `.env.example` have no
> effect.

---

# STEP 11 — TEST COVERAGE MATRIX

| Feature | Unit | Widget | Integration | Backend | E2E | Security | Verdict |
|---|---|---|---|---|---|---|---|
| Register + OTP + login + me | — | — | ✅ Flutter | ✅ 10 | — | ✅ (invalid phone, dup phone, wrong code, unauth routes) | COVERED |
| Session restore / 401 handling | ✅ | ✅ | ✅ | ✅ | — | ✅ | COVERED |
| Password reset / change | — | — | — | ✅ 3 | — | ✅ (unauth change refused) | COVERED |
| Guest restrictions | — | ⚠️ | — | ✅ («blocks unauthenticated customer routes») | — | ✅ | PARTIAL |
| Theme / language / persistence | ✅ | ✅ | — | n/a | — | — | COVERED |
| Catalog list / search / detail / 404 | — | — | ✅ | ✅ 5 | — | — | COVERED |
| Sorting (closed enum, SQL-injection-proof) | — | — | — | ✅ 4 | — | ✅ | COVERED |
| Promotion fields (previousPrice/%) | — | — | — | ✅ 3 | — | ✅ (invalid previousPrice refused) | PARTIAL — `deliveryPromoAmount` not asserted |
| Favorites | — | — | ✅ | ✅ 1 | — | — | COVERED |
| Cart add/update/remove/stock | — | ✅ | ✅ 3 | ✅ 1 | — | — | COVERED |
| **Cart promo-field payload** | — | — | — | ❌ | — | — | **MISSING** |
| Order creation + totals + cart clear | — | — | ✅ | ✅ | — | ✅ (forged total ignored) | COVERED |
| Status transitions | — | — | — | ✅ 2 | — | ✅ | COVERED |
| Stock restore on reject/cancel | — | — | — | ✅ 4 | — | ✅ (double-restore, double-cancel) | COVERED |
| Confirm receipt | — | — | — | ✅ 7 | — | ✅ (cross-user, double-confirm, wrong state, unauth) | COVERED |
| Delivery zones pricing | — | — | — | ✅ 3 | — | ✅ (admin-only zone management) | COVERED |
| Delivery promo (server) | — | — | — | ✅ 8 | — | ✅ (client forgery) | COVERED |
| **Delivery promo (client preview)** | — | ❌ | ❌ | — | — | — | **MISSING** |
| Birthday | — | — | — | ✅ 1 (multi-assert) | — | ✅ (reuse in same year) | COVERED |
| Points ledger + duplicate prevention | — | — | — | ✅ 2 | — | ✅ | COVERED |
| **Otaku levels** | ❌ | ❌ | — | n/a | — | — | **MISSING** |
| Reviews submit/moderate/resubmit | — | — | — | ✅ 5 | — | ✅ (cross-user review, customer moderating) | COVERED |
| Community photos + category filter | — | — | — | ✅ 6 | — | ✅ (invalid uuid rejected) | COVERED (server) / MISSING (client) |
| Collections + ownership | — | — | — | ✅ 1 (multi-assert) | — | ✅ | COVERED |
| Notifications + read state | — | — | — | ✅ 1 | — | ✅ (per-owner) | COVERED |
| **Notification preferences** | — | ❌ | — | ❌ | — | — | **MISSING** |
| Media upload + magic bytes + purpose | — | — | — | ✅ 5 | — | ✅ (anon, wrong purpose, fake image) | COVERED |
| **Review `photoUrl` validation** | — | — | — | ❌ | — | ❌ | **MISSING** |
| Admin PATCH integrity | — | — | — | ✅ 5 | — | — | COVERED |
| Admin auth boundary | — | — | — | ✅ (zones, reviews) | — | ✅ | PARTIAL — not every admin route probed |
| Design system rendering (light/dark × 3 widths) | — | ✅ ~200 | — | n/a | — | — | COVERED |
| DI wiring / shared ApiClient | ✅ | — | — | n/a | — | — | COVERED |
| Network failure states | — | ✅ | — | n/a | — | — | COVERED |
| Admin dashboard (React) | ❌ | ❌ | ❌ | n/a | ❌ | ❌ | **MISSING — zero tests** |
| Rate limiting | — | — | — | ❌ (`skip: isTest`) | — | ❌ | **MISSING** |

**Structural notes.**
- The admin dashboard has **no test runner and no tests at all** (`admin/package.json` has no test
  script and no testing dependency).
- `test/api_integration_test.dart` is not hermetic: it needs a live backend on `localhost:4000` and
  specific seeded content, and it currently **fails** on a data condition (§1.6).
- Rate limiting is disabled in tests (`skip: () => isTest`), so neither limiter is exercised.

---

# STEP 12 — SECURITY TRIPWIRE

*Findings only. Nothing was fixed, and no live exploitation was attempted; every item below is
grounded in the code path named.*

> **Status as of 2026-08-25 (re-verified against the code):** S-3 is **fixed**. S-1, S-2, S-4, S-5,
> S-6, S-7, S-8 and S-9 are **all still present**. See §17 → *Production Blockers* for the current
> list with evidence.

### ✅ Probes that the code already defeats

| Probe | Why it fails | Evidence |
|---|---|---|
| Forged product price | `POST /orders` accepts no prices; lines are re-read inside the transaction | `createOrderSchema`, `orderService.create` |
| Forged delivery fee | Fee comes from the governorate/zone row | `orderService.create` |
| Forged discount / total | Computed in `orderRepo.create`; extra body keys are stripped by zod | `delivery-promo.test.ts` «ignores a discount or total forged by the client» |
| Forged order status | Client cannot set status; transitions validated against a fixed map | `applyStatusTransition` |
| Cross-user order read/cancel/confirm | Ownership checked; 404 (not 403) used so IDs can't be probed | `confirm-receipt.test.ts` «does not let another customer confirm someone else's order» |
| Cross-user collection/review/notification access | Owner-scoped SQL + explicit checks | `community.test.ts` (3 tests) |
| Anonymous upload | Both upload routers sit behind `authenticate` | `media.test.ts` «refuses anonymous uploads» |
| Wrong upload purpose | Non-admin restricted to `review`/`avatar` | `media.test.ts` «refuses customer uploads for admin-only purposes» |
| Polyglot / fake image | Magic-byte sniff overrides the declared MIME; extension follows the sniff | `media.test.ts` «rejects non-image bytes even when declared as an image» |
| Duplicate points | Two unique partial indexes | `uq_points_order_received`, `uq_points_review` |
| Duplicate birthday discount | `UNIQUE(user_id, used_year)`; a losing insert rolls back the order | `community.test.ts` |
| Duplicate order completion | `ALREADY_CONFIRMED` + `order.status !== 'COMPLETED'` guard on the award | `confirm-receipt.test.ts` |
| Double stock restore | `alreadyRejected` guard inside the transaction | `admin-integrity.test.ts` |
| Unauthorized admin endpoints | Single `requireAdmin` choke point on the router | `community.test.ts` «only admins can manage zones», «a customer cannot moderate reviews» |
| Guest access to protected endpoints | Router-level `authenticate` | `auth.test.ts` «blocks unauthenticated customer routes» |
| SQL injection via `sort` | Closed enum → fixed `ORDER BY` map; no interpolation | `catalog.test.ts` «an unknown sort value is rejected, never interpolated into SQL» |
| SQL injection generally | 100 % parameterised `$n` queries across all 17 repositories | reviewed by hand |
| Password disclosure | `toPublicUser` strips `password_hash` from every response | `userRepo.ts` |
| Internal-error disclosure | `httpError` collapses non-`AppError` to `INTERNAL_ERROR` | `utils/response.ts` |

### ⚠️ Findings

**S-1 · `P0` · Fixed OTP `123456` is the default, with no production guard.**
`config.verification.provider` defaults to `'development'` and `.env.example` ships that value. In
that mode `sendVerificationCode` always issues `config.verification.developmentCode` (`'123456'`).
There is no startup assertion that production uses a real provider, and no `sms` implementation
exists. Deployed as-is, **any phone number can be registered or password-reset by anyone**, because
`POST /auth/forgot-password` + `POST /auth/reset-password` with code `123456` is a full account
takeover. `authRateLimiter` (10 / 15 min per IP) is the only obstacle, and 5 attempts are allowed per
issued code.
*Files:* `backend/src/services/otpService.ts:29-40`, `backend/src/config/index.ts:23-28`,
`backend/.env.example:20-26`.

**S-2 · `P0` · Insecure default secrets.**
`config.jwtSecret` falls back to `'insecure_dev_secret_change_me'`; `databaseUrl` falls back to a
hardcoded credential. Nothing fails startup when `JWT_SECRET` is unset. `backend/scripts/seed.ts:169`
creates admin `07700000000 / admin123` and prints the credentials.
*Files:* `backend/src/config/index.ts:18`, `backend/scripts/seed.ts:169-180`.

**S-3 · `P1` · ~~Review `photoUrl` accepts arbitrary strings~~ — RESOLVED 2026-08-24.**
`reviewsService.assertOwnedPhoto()` now rejects any `photoUrl` that has no row in `media_files`
(`400 INVALID_PHOTO_URL`), on both submit and resubmit. Tests: «refuses a review photo that was
never uploaded to this server» and «accepts a review photo that really was uploaded». The original
finding is preserved below for the record.

**S-3 (original finding) · Review `photoUrl` accepts arbitrary strings and is displayed to every user.**
`submitReviewSchema.photoUrl` and `resubmitReviewSchema.photoUrl` are
`z.string().trim().max(500).nullish()` — no URL format check, no origin allow-list, and no lookup
against `media_files`. A client can submit any 500-character string. That value is stored in
`reviews.photo_url` and, once an admin approves the review, served to **all** users through
`GET /catalog/community/photos` and rendered by `Image.network` in the Flutter app and by antd
`<Image src>` in the admin `ReviewsPage`. Consequences: arbitrary third-party image hosting under the
store's brand, IP-address leakage of every viewer to an attacker-controlled host, and a broken-image
denial of quality. Compare `backend/src/validators/admin.ts:6-14`, where admin image URLs **must**
match `https?://…` or start with `/uploads/`. Moderation is the only barrier, and moderators see the
image rendered rather than the URL.
*Files:* `backend/src/validators/community.ts:8-14,22-26`.

**S-4 · `P1` · `avatarUrl` accepts any external origin.**
`updateProfileSchema.avatarUrl` is `z.string().url()` — a well-formed URL on any host is accepted and
stored in `users.avatar_url`, with no check that it came from `POST /uploads`. Same class of issue as
S-3 but lower blast radius.
*File:* `backend/src/validators/auth.ts:37-40`.

**S-5 · `P1` · `products.rating` and `review_count` are directly writable by the API.**
`adminProductUpdateSchema` accepts `rating` (0–5) and `reviewCount`, and `adminService.updateProduct`
writes them. This lets an admin publish a rating no customer produced. The admin **form** disables
both fields (`ProductForm.tsx:325,333`), so today this is only reachable by calling the API directly —
but the DB trigger will silently overwrite the value on the next moderation, so the two sources of
truth also disagree in the meantime.
*Files:* `backend/src/validators/admin.ts:84-85`, `backend/src/services/adminService.ts:130-146`.

**S-6 · `P2` · Uploads share the global rate limiter only.**
`POST /api/uploads` and `POST /api/admin/uploads` are covered by `globalRateLimiter`
(300 / 15 min / IP) with a 5 MB cap and no per-user quota, no total-storage cap, and no cleanup. One
authenticated customer can write ~1.5 GB per 15-minute window from a single IP, and nothing ever
deletes the files.
*Files:* `backend/src/app.ts:27`, `backend/src/middleware/upload.ts`.

**S-7 · `P2` · Rate limiting is IP-only and unbounded per identity.**
Both limiters key on IP. Behind a proxy or CGNAT this either over-blocks legitimate users or
under-blocks an attacker with address rotation. Notably there is **no per-phone throttle** on
`register` / `forgot-password` / `resend-code`, so one attacker IP gets 10 OTP issuances per window
spread across 10 different victim phone numbers. `app.set('trust proxy', …)` is never configured, so
behind a reverse proxy every request may be attributed to the proxy's IP.
*File:* `backend/src/middleware/error-handler.ts:29-52`.

**S-8 · `P1` · Account-status changes do not invalidate live tokens.**
JWTs live 7 days with no denylist and no `jti`. `authenticate` only verifies the signature. Suspending
a user (`PATCH /admin/users/:id/active`) blocks login and `GET /auth/me`, but **every other**
authenticated route — placing orders, uploading, reviewing — keeps working until the token expires.
Same for a password change: old tokens remain valid.
*File:* `backend/src/middleware/auth.ts:16-38`.

**S-9 · `P3` · User enumeration on the auth surface.**
`POST /auth/forgot-password` and `POST /auth/resend-code` return `409 «هذا الرقم غير مسجّل»` for
unknown numbers, confirming which phone numbers have accounts. `POST /auth/login` correctly returns a
generic message, so the inconsistency is what makes this exploitable.
*File:* `backend/src/services/authService.ts:57,73`.

### Not applicable / by design
No payment integration exists (cash on delivery only), so there is no card-data surface. There is no
file-download path that accepts a client-supplied path — `express.static` is rooted at `uploadsRoot`
and `LocalDiskStorage.remove` re-resolves and checks the prefix.

---

# STEP 13 — FINAL MASTER MATRIX

| # | Feature | Customer UI | Flutter | API | Backend | DB | Admin | Tests | Status | Priority |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Registration + OTP verify | ✅ | ✅ | ✅ | ⚠️ no SMS | ✅ | ❌ | ✅ | PARTIAL | P0 |
| 2 | Login | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P0 |
| 3 | Session persistence / restore | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P0 |
| 4 | Logout + state wipe | ✅ | ✅ | n/a | n/a | n/a | n/a | ⚠️ | COMPLETE | P0 |
| 5 | Forgot / reset password | ✅ | ✅ | ✅ | ⚠️ no SMS | ✅ | ❌ | ✅ | PARTIAL | P0 |
| 6 | Change password | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | COMPLETE | P1 |
| 7 | Change username / avatar | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | COMPLETE | P1 |
| 8 | Guest mode + auth guards | ✅ | ✅ | ✅ | ✅ | n/a | n/a | ✅ | COMPLETE | P0 |
| 9 | 401 handling | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | ✅ | COMPLETE | P0 |
| 10 | Theme | ✅ | ✅ | n/a | n/a | n/a | n/a | ✅ | COMPLETE | P3 |
| 11 | Language ar/ckb | ✅ | ⚠️ 18 keys | n/a | n/a | n/a | n/a | ✅ | PARTIAL | P2 |
| 12 | RTL | ✅ | ✅ | n/a | n/a | n/a | n/a | ✅ | COMPLETE | P1 |
| 13 | Onboarding (once) | ✅ | ✅ | n/a | n/a | n/a | ❌ | ✅ | COMPLETE | P3 |
| 14 | Offline gate | ✅ | ✅ | n/a | n/a | n/a | n/a | ✅ | COMPLETE | P2 |
| 15 | Home aggregate | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 16 | Home promo rail | ✅ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ❌ | UI ONLY | P3 |
| 17 | Home delivery strip | ✅ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ❌ | UI ONLY | P3 |
| 18 | Categories + subcategories | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ | PARTIAL | P1 |
| 19 | Product list + filters | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 20 | Product sorting | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE | P2 |
| 21 | Product detail | ✅ | ✅ | ⚠️ | ✅ | ✅ | ✅ | ✅ | PARTIAL | P1 |
| 22 | Product images | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 23 | Product options | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ | PARTIAL | P2 |
| 24 | Previous price / discount % | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 25 | Ratings aggregation | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ writable | ✅ | PARTIAL | P1 |
| 26 | Search | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE | P1 |
| 27 | Recent searches | ✅ | ✅ | n/a | n/a | n/a | n/a | ❌ | COMPLETE | P3 |
| 28 | Search suggestions | ✅ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ❌ | UI ONLY | P3 |
| 29 | Loading / empty / error states | ✅ | ✅ | n/a | n/a | n/a | ✅ | ✅ | COMPLETE | P2 |
| 30 | Cart CRUD + stock validation | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE | P1 |
| 31 | Cart promo display | ✅ | ❌ | ❌ | ✅ | ✅ | ✅ | ⚠️ | BROKEN | P1 |
| 32 | Favorites | ✅ | ✅ | ⚠️ | ✅ | ✅ | ❌ | ✅ | PARTIAL | P1 |
| 33 | Collections | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | COMPLETE | P2 |
| 34 | Order creation | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE | P0 |
| 35 | Order lifecycle + transitions | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P0 |
| 36 | Stock restore on reject/cancel | n/a | n/a | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P0 |
| 37 | Order cancellation (customer) | ❌ | ❌ | ✅ | ✅ | ✅ | n/a | ✅ | ORPHANED | P2 |
| 38 | Receipt confirmation | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE | P1 |
| 39 | "Received success" screen | ❌ | ❌ | n/a | ✅ | ✅ | n/a | ⚠️ | MISSING | P3 |
| 40 | Order history / details | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 41 | Order status history timeline | ⚠️ | ❌ | ❌ | ⚠️ | ✅ | ❌ | ❌ | PARTIAL | P2 |
| 42 | Rejection reason | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 43 | ETA / delivery note | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ presets | ✅ | PARTIAL | P2 |
| 44 | Checkout address + phone | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE | P1 |
| 45 | Checkout full-name field | ❌ | ❌ | ❌ | ❌ | ⚠️ | n/a | ❌ | MISSING | P3 |
| 46 | Governorates | ✅ | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ | PARTIAL | P1 |
| 47 | Delivery zones | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 48 | Delivery promo (server) | n/a | n/a | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P0 |
| 49 | Delivery promo (client preview) | ✅ | ❌ | ❌ | ✅ | ✅ | ✅ | ❌ | BROKEN | P1 |
| 50 | Free-delivery state | ✅ | ⚠️ post-order | ⚠️ | ✅ | ✅ | ✅ | ✅ | PARTIAL | P2 |
| 51 | Order success screen | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ⚠️ | COMPLETE | P2 |
| 52 | Galaxy points balance + ledger | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | PARTIAL | P1 |
| 53 | Points duplicate prevention | n/a | n/a | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE | P0 |
| 54 | Otaku levels + rewards | ✅ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ❌ | UI ONLY | P2 |
| 55 | Birthday date + discount | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | PARTIAL | P1 |
| 56 | Birthday once-per-year | n/a | n/a | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE | P0 |
| 57 | Review create + photo | ✅ | ✅ | ⚠️ unvalidated URL | ✅ | ✅ | ✅ | ✅ | PARTIAL | P1 |
| 58 | Review moderation + reasons | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 59 | Review points | n/a | n/a | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE | P1 |
| 60 | Community feed | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 61 | Community category filter | ❌ | ❌ | ✅ | ✅ | ✅ | n/a | ✅ | BACKEND ONLY | P2 |
| 62 | Community pagination | ❌ | ❌ | ❌ | ❌ | ✅ | n/a | ❌ | MISSING | P2 |
| 63 | Community photo viewer | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ⚠️ | COMPLETE | P2 |
| 64 | Notification list + read state | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | PARTIAL | P1 |
| 65 | Notification creation (events) | n/a | n/a | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE | P1 |
| 66 | Manual admin notification | ❌ | ❌ | ✅ | ✅ | ✅ | ❌ | ❌ | ORPHANED | P2 |
| 67 | Notification preferences | ✅ | ⚠️ | ❌ | ❌ | ❌ | ❌ | ❌ | UI ONLY | P2 |
| 68 | Push notifications | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | MISSING | P2 |
| 69 | Franchises / anime taxonomy | ❌ | ⚠️ parsed only | ✅ | ✅ | ✅ | ⚠️ no image | ❌ | BACKEND ONLY | P2 |
| 70 | Store social links | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | COMPLETE | P2 |
| 71 | Avatar upload | ✅ | ✅ | ✅ | ✅ | ✅ | n/a | ✅ | COMPLETE | P1 |
| 72 | Avatar crop | ❌ | ❌ | n/a | n/a | n/a | n/a | ❌ | MISSING | P3 |
| 73 | Product / banner image upload | n/a | n/a | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 74 | Category image upload | n/a | n/a | ⚠️ wrong purpose | ✅ | ⚠️ | ✅ | ❌ | PARTIAL | P3 |
| 75 | Franchise image upload | n/a | n/a | ✅ | ✅ | ✅ | ❌ | ❌ | BACKEND ONLY | P3 |
| 76 | Media validation (MIME + magic) | n/a | n/a | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P0 |
| 77 | Media cleanup / GC | n/a | n/a | ❌ | ❌ | ⚠️ | ❌ | ❌ | MISSING | P2 |
| 78 | Admin dashboard stats | n/a | n/a | ✅ | ✅ | ✅ | ✅ | ❌ | COMPLETE | P2 |
| 79 | Admin product management | n/a | n/a | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 80 | Admin category lifecycle | n/a | n/a | ⚠️ | ⚠️ | ✅ | ⚠️ | ❌ | PARTIAL | P2 |
| 81 | Admin subcategory lifecycle | n/a | n/a | ⚠️ create only | ⚠️ | ✅ | ⚠️ | ❌ | PARTIAL | P2 |
| 82 | Admin governorate lifecycle | n/a | n/a | ⚠️ | ⚠️ | ✅ | ⚠️ | ❌ | PARTIAL | P2 |
| 83 | Admin order management | n/a | n/a | ✅ | ✅ | ✅ | ⚠️ no promo row | ✅ | PARTIAL | P1 |
| 84 | Admin customer management | n/a | n/a | ✅ | ✅ | ✅ | ⚠️ | ❌ | PARTIAL | P2 |
| 85 | Admin review moderation | n/a | n/a | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 86 | Admin zones management | n/a | n/a | ✅ | ✅ | ✅ | ✅ | ✅ | COMPLETE | P1 |
| 87 | Admin store settings | n/a | n/a | ✅ | ✅ | ✅ | ✅ | ❌ | COMPLETE | P2 |
| 88 | Admin points visibility | n/a | n/a | ✅ | ✅ | ✅ | ✅ | ✅ | **DONE (§21.1)** | P2 |
| 89 | Admin birthday visibility | n/a | n/a | ✅ | ✅ | ✅ | ✅ | ✅ | **DONE (§21.2)** | P3 |
| 90 | Admin tests | n/a | n/a | n/a | n/a | n/a | ⚠️ | ⚠️ | **PARTIAL** — admin endpoints covered by backend tests; the React app still has no test runner (§21.8) | P2 |
| 91 | OTP SMS delivery | ✅ | ✅ | ✅ | ❌ | ✅ | n/a | ⚠️ dev code | MISSING | P0 |
| 92 | Production secrets hygiene | n/a | n/a | n/a | ⚠️ | n/a | n/a | ❌ | PARTIAL | P0 |
| 93 | Review photoUrl validation | n/a | n/a | ❌ | ❌ | ✅ | n/a | ❌ | MISSING | P1 |
| 94 | Token revocation on suspend | n/a | n/a | ❌ | ❌ | ✅ | ⚠️ | ❌ | MISSING | P1 |
| 95 | Rate limiting per identity | n/a | n/a | ⚠️ IP only | ⚠️ | n/a | n/a | ❌ | PARTIAL | P2 |

**Counts (95 audited features):**

| Status | Count |
|---|---|
| COMPLETE | 45 |
| PARTIAL | 27 |
| BROKEN INTEGRATION | 2 |
| MISSING | 12 |
| ORPHANED | 3 |
| UI ONLY | 4 |
| BACKEND ONLY | 3 |

| Priority | Count |
|---|---|
| P0 | 15 |
| P1 | 33 |
| P2 | 30 |
| P3 | 17 |

---

# STEP 14 — IMPLEMENTATION ROADMAP

*Dependency-ordered. Not executed.*

## Phase 0 — P0 · Security & authentication (blocks any production deployment)

| # | Item | Depends on | Notes |
|---|---|---|---|
| 0.1 | Implement an SMS provider behind `config.verification.provider` | provider account | The `sms` branch already exists in `otpService`; only the delivery call is missing (S-1) |
| 0.2 | Fail startup when `JWT_SECRET`, `DATABASE_URL`, or a real `VERIFICATION_PROVIDER` are unset in production | 0.1 | Removes the insecure fallbacks in `config/index.ts` (S-2) |
| 0.3 | Make `otpService` read `config.verification.lifetimeMinutes` / `maxAttempts` | 0.2 | Two documented env vars currently have no effect |
| 0.4 | Add per-phone throttling on `register` / `forgot-password` / `resend-code`; configure `app.set('trust proxy')` | 0.1 | S-7; needed before OTP is real, otherwise SMS cost is an attack surface |
| 0.5 | Remove the seeded admin password from `seed.ts` output; require an env-supplied admin password | — | S-2 |

## Phase 1 — P0/P1 · Financial & data integrity

| # | Item | Depends on | Notes |
|---|---|---|---|
| 1.1 | Validate `photoUrl` in `submitReviewSchema` / `resubmitReviewSchema`: require `/uploads/…` or `PUBLIC_BASE_URL`, and verify the row exists in `media_files` | — | S-3; mirrors the existing admin `imageUrl` validator |
| 1.2 | Apply the same rule to `updateProfileSchema.avatarUrl` | 1.1 | S-4 |
| 1.3 | Remove `rating` / `reviewCount` from `adminProductUpdateSchema` | — | S-5; the trigger is the only legitimate writer. Check no test asserts the current behaviour first |
| 1.4 | Invalidate tokens on suspend / password change (`users.token_version` in the JWT, checked by `authenticate`) | migration | S-8 |
| 1.5 | Make `forgot-password` / `resend-code` responses non-enumerating | — | S-9 |
| 1.6 | Add per-user upload quotas + a `media_files` GC job | 1.1 | S-6 + §8.5; 1.1 first, so ownership is knowable |

## Phase 2 — P1 · Backend completions (unblock Flutter work)

| # | Item | Depends on | Notes |
|---|---|---|---|
| 2.1 | Add `has_delivery_promo` + `delivery_promo_amount` to `cartRepo.LINE_SELECT` and `CartLine` | — | **Unblocks 4.1.** Pure additive SELECT; no migration |
| 2.2 | Add `deliveryPromoAmount` to `catalogService.productDetail` and the `discover` mapper — ideally collapse all three product mappers onto `catalogRepo.mapProduct` | — | §7.5; fixes §6-O.4 at the same time |
| 2.3 | Use `catalogRepo.mapProduct` in `favoriteRepo.list` | 2.2 | §7.6 |
| 2.4 | Add `deliveryPromoAmount` to `catalog.test.ts#PROMO_KEYS`, and a new test asserting the cart payload carries both promo fields | 2.1, 2.2 | Prevents regression of exactly the bug this audit found |
| 2.5 | Expose `statusHistory[]` on `GET /orders/:id` and `GET /admin/orders/:id` (customer view must omit `changed_by`) | — | §7.8; no migration |
| 2.6 | Add pagination (`page`/`limit` or a cursor) to `GET /catalog/community/photos` | — | §6-A.3 |
| 2.7 | Include `product_options` in `productRepo.list` when `includeInactive` is set | — | Removes the admin's public-endpoint workaround and the `INACTIVE_PRODUCT_OPTIONS_UNAVAILABLE` dead end |
| 2.8 | Add `deliveryDiscount` to the admin order DTO consumer type | 2.5 | So the admin breakdown reconciles |

## Phase 3 — P1/P2 · Admin controls

| # | Item | Depends on | Notes |
|---|---|---|---|
| 3.1 | Add a `deliveryDiscount` row to `OrderDetailPage` | 2.8 | Financial display correctness |
| 3.2 | Add `isActive` to `adminCategorySchema` + `adminGovernorateSchema`; switch `adminService.listGovernorates` to list **all** | — | §6-C.7, §6-C.8. Do these together — the list change without the field leaves rows visible but unfixable |
| 3.3 | Add `PATCH` / `DELETE /admin/subcategories/:id` | 3.2 | Decide soft vs hard delete (`products.subcategory_id` is `ON DELETE SET NULL`, so hard delete is safe) |
| 3.4 | Add an `ImageUploadField purpose="franchise"` to `FranchisesPage` | — | Makes `franchises.image_url` reachable |
| 3.5 | Add a `category` value to `media_files.purpose` (migration) and use it in `CategoriesPage` | migration | §7.12 |
| 3.6 | Build an admin notifications page (single-user + broadcast) | — | Activates the orphaned `POST /admin/notifications` |
| 3.7 | Build an admin order status-history view | 2.5 | Audit trail |
| 3.8 | ~~Build an admin points view (ledger + manual grant)~~ **DONE 2026-08-25 (§21.1)** — read-only; manual grant deliberately not built (§21.1). | — | §6-C.2 |

## Phase 4 — P1 · Flutter integrations

| # | Item | Depends on | Notes |
|---|---|---|---|
| 4.1 | Map the promo fields in `CartRepositoryImpl._mapLine`; render the per-item delivery-promo note in `cart_screen.dart` | **2.1** | §7.4 — the preview stays at 0 until 2.1 lands |
| 4.2 | Reconcile `order_review_screen.dart:246` with `OrderData.total` / `payableDelivery` | 4.1 | §6-E.4; becomes visibly wrong once 4.1 works |
| 4.3 | Add a `categoryId` parameter to `ReviewRepository.fetchApprovedPhotoReviews` + filter chips in `community_screen.dart` | — | §7.3; backend is ready today |
| 4.4 | Add `OrderRepository.cancelOrder` + a cancel action gated on `PENDING`/`CONFIRMED` | product decision | §7.7 — **the design has no cancel affordance; get a product call first** |
| 4.5 | Render a timestamped timeline in `order_detail_screen.dart` | 2.5 | §7.8 |
| 4.6 | Add community pagination / infinite scroll | 2.6 | §6-A.3 |
| 4.7 | Route notification taps on `reviewId` | — | Field is already returned |
| 4.8 | Decide and implement franchise browsing, or delete the taxonomy | product decision | §6-J — do not leave it half-wired |
| 4.9 | Clear `SearchHistoryStorage` in the `AuthUnauthenticated` branch of `app.dart` | — | §6-Q.1, one line |
| 4.10 | Surface cart-load failures instead of `catch (_) {}` | — | §6-R |

## Phase 5 — P2 · Configuration & edge cases

| # | Item | Depends on | Notes |
|---|---|---|---|
| 5.1 | ~~Move `POINTS_AWARDS`, `BIRTHDAY_DISCOUNT_PERCENT`, `LOW_STOCK_THRESHOLD` into `store_settings`~~ **DONE 2026-08-25 (§21.6)** for points, birthday % and rating delay. `LOW_STOCK_THRESHOLD` deliberately left in code — see §21.6. | 3.x | §10 config table |
| 5.2 | Design and implement notification preferences (table + endpoints + enforcement in producers) | 5.1 | §7.9 — first decide whether "points"/"birthday" toggles mean anything, since no such notifications exist |
| 5.3 | Levels: table or settings, exposed via `GET /points`, admin-editable, with an actual redemption mechanism | 5.1 + product decision | §7.10 — **the reward semantics are undefined; do not build until they are** |
| 5.4 | Push notifications (FCM/APNs + device-token table) | 5.2 | §6-A |
| 5.5 | Add the missing indexes from §8.2 | — | Independent; do under load measurement |
| 5.6 | Prune `verification_codes` on a schedule | — | §8.3.6 |
| 5.7 | Snapshot `orders.customer_name` at creation | migration | §8.7 |
| 5.8 | Normalise list-response shapes (`{items}` vs bare array vs `Paginated<T>`) | — | **Breaking change** — coordinate a client release |

## Phase 6 — P2 · Testing

| # | Item | Depends on |
|---|---|---|
| 6.1 | Make `test/api_integration_test.dart` hermetic: seed its own fixtures or drop the "every subcategory has products" invariant | — |
| 6.2 | Stand up a test runner for `admin/` (Vitest + Testing Library) and cover `patchProductFlags`, `StatusTransitionButtons`, and order totals | — |
| 6.3 | Widget tests for cart/checkout delivery-promo display | 4.1 |
| 6.4 | Backend tests for the S-3/S-4 URL validators | 1.1, 1.2 |
| 6.5 | Rate-limit tests behind an explicit opt-in flag rather than `skip: isTest` | 0.4 |
| 6.6 | Unit tests for `OtakuLevel` | — |

## Phase 7 — P3 · Visual QA & polish

| # | Item | Depends on |
|---|---|---|
| 7.1 | Extract the remaining ~350 strings into `AppStrings` + Kurdish translations (most already exist in the design's `t` dictionary) | — |
| 7.2 | Avatar crop screen (design #44) | — |
| 7.3 | "Received success" screen with the points celebration (design #59) | — |
| 7.4 | Admin-managed home promo tiles (replaces the hardcoded rail) | 5.1 |
| 7.5 | Server-driven search suggestions | — |
| 7.6 | Checkout full-name field, or an explicit decision to keep using `users.username` | product decision |
| 7.7 | Consume `banners.title` and `destination_type` in the Flutter banner carousel | — |
| 7.8 | Remove the dead code listed in §6-G | — |

**Critical dependency chain (the one that gates the most work):**
```
2.1 (cart payload)  →  4.1 (cart/checkout promo UI)  →  4.2 (review-screen totals)  →  6.3 (tests)
```
**Second chain:** `0.1 (SMS) → 0.2 (secret guards) → 0.4 (per-phone throttle)` — nothing ships to
production before all three.
**Third chain:** `1.1 (photoUrl validation) → 1.6 (upload quotas + GC)`.

---

# STEP 15 — FINAL VERIFICATION

Self-check performed against this document after writing it:

- ✅ **Every major customer-facing feature is represented** — auth (9), personalization (5), profile
  (6), catalog (15), cart (6), favorites (5), collections (7), orders (14), checkout (9), delivery
  promo (7), points (8), birthday (8), reviews (10), community (9), notifications (7), media (6).
- ✅ **Every backend domain is represented** — all 4 route files, all 10 controllers, all 15
  services, all 17 repositories, all 7 validator modules, all 3 middleware modules, the storage
  driver, and the config module are named in §1.3, §9, or §12.
- ✅ **Every admin page is represented** — all 15 routes audited individually in §10.
- ✅ **Every database domain is represented** — all 19 migrations and all 24 tables in §1.4 and §8.
- ✅ **The v2 HTML design was inspected** — 358,769 bytes; 28 screen states, 46 section blocks, and
  370 visible-text nodes extracted; 78 design features enumerated in §5; Arabic and Kurdish label
  dictionaries sampled for delivery-promo, points, birthday, checkout, community, and settings copy.
- ✅ **No implementation changes were made** — the only file created is this one. `git status`
  entries are pre-existing; the mtime changes noted in the header were caused by a concurrent editor,
  not by this audit.
- ✅ **No test was weakened** — both suites were executed unmodified and their real results are
  reported, including the one Flutter failure.

## Summary

| # | Metric | Value |
|---|---|---|
| 1 | Total features audited | **95** |
| 2 | COMPLETE | **45** |
| 3 | PARTIAL | **27** |
| 4 | BROKEN INTEGRATION | **2** |
| 5 | MISSING | **12** |
| 6 | ORPHANED | **3** |
| 7 | UI ONLY | **4** |
| 8 | BACKEND ONLY | **3** |
| 9 | P0 issues | **15** |
| 10 | P1 issues | **33** |
| 11 | P2 issues | **30** |
| 12 | P3 issues | **17** |

**13 · Most important dependencies**
1. `cartRepo.LINE_SELECT` promo fields → the entire cart/checkout delivery-promo UI. One SELECT
   change unblocks four Flutter items and a design gap that currently **overstates the customer's
   total**.
2. A real SMS provider → the whole authentication surface is unsafe to deploy without it (S-1).
3. `photoUrl` / `avatarUrl` validation → gates the upload-quota and media-GC work (S-3, S-4, S-6).
4. `statusHistory` exposure → both the customer timeline and the admin audit view.
5. A settings-backed configuration store → points, birthday, low-stock, levels, and promo tiles are
   all currently frozen in source.
6. Product decisions still owed before code: **what an Otaku level reward actually grants**, and
   **whether customer-initiated order cancellation should exist** (it is implemented and tested
   server-side but appears nowhere in the design).

**14 · Recommended implementation order**
```
Phase 0  P0 security & auth        (0.1 SMS → 0.2 secret guards → 0.3 → 0.4 → 0.5)
Phase 1  P0/P1 data integrity      (1.1 photoUrl → 1.2 avatarUrl → 1.3 rating → 1.4 tokens → 1.5 → 1.6)
Phase 2  P1 backend completions    (2.1 cart payload FIRST → 2.2 → 2.3 → 2.4 tests → 2.5 → 2.6 → 2.7 → 2.8)
Phase 3  P1/P2 admin controls      (3.1 → 3.2 → 3.3 → 3.4 → 3.5 → 3.6 → 3.7 → 3.8)
Phase 4  P1 Flutter integrations   (4.1 needs 2.1 → 4.2 → 4.3 → 4.5 needs 2.5 → 4.6 needs 2.6 → 4.7 → 4.9 → 4.10)
Phase 5  P2 configuration & edges  (5.1 settings store → 5.2 → 5.3 → 5.4 → 5.5 → 5.6 → 5.7 → 5.8)
Phase 6  P2 testing                (6.1 → 6.2 → 6.3 needs 4.1 → 6.4 needs 1.1 → 6.5 → 6.6)
Phase 7  P3 visual QA & polish     (7.1 l10n → 7.2 → 7.3 → 7.4 needs 5.1 → 7.5 → 7.6 → 7.7 → 7.8)
```
Items awaiting a product decision (4.4 cancellation, 4.8 franchises, 5.3 level rewards, 7.6 full
name) should be resolved during Phase 2 so they do not stall Phase 4 or Phase 5.

---

---

# STEP 15 — IMPLEMENTATION LOG

Entries below record changes made *after* the audit above. The audit sections remain as written;
only the rows those changes invalidate were edited (§1.6 test inventory, §5 row 3, §13 row 13).

## 2026-08-24 — ONBOARDING screen rebuilt against the visual reference

**Screen:** `/onboarding` → `OnboardingRoute` → `OnboardingScreen`. Reached from `SplashScreen`
when `OnboardingStorage.hasSeenOnboarding` is `false`. Shown once per install.

**Status:** `COMPLETE` (unchanged) — this was a **visual reconstruction**, not a functional change.

**Functional surface — deliberately unchanged.** The screen is entirely local: no API, no
controller, no service, no table, no admin surface. Its only persistence is
`OnboardingStorage` (`SharedPreferences`, key `has_seen_onboarding_v1`). No backend, database,
migration, admin, business-rule, authentication or authorization code was touched for this screen.

**Flutter files changed**
- `lib/features/onboarding/presentation/screens/onboarding_screen.dart` — rebuilt to the reference.
- `lib/core/design_system/components/buttons/anime_primary_button.dart` — **additive only**: new
  optional `borderRadius` parameter, defaulting to `AppDimens.radiusLg`. No existing caller changes
  behaviour.
- `test/onboarding_screen_test.dart` — **new**, 11 tests.

**Visual corrections applied** (reference + `Otaku Galaxy v2.dc.html` ONBOARDING block)
- Header: padding `20/22`, logo `36`, gap `10`, brand `Tajawal 800 / 14.5`.
- Per-slide radial background wash (was absent entirely).
- Glow circle repositioned to the source values (`top 24`, `start -64`, `270`), with the source's
  two-stop pink→violet gradient.
- Slide-1 art anchored top-start at `78%` of slide height (was centre-right at a fixed `320`).
- Floating chip moved to absolute `top 122 / end 15`; title and body both `15px`, body at light
  weight, both on `onSurface` — matching the source's `font-weight:200` second line.
- Page indicators: height `5` (was `8`), gap `7`, **start-aligned** (was centred), active pill `28`.
- Footer padding `24/6/30` with `16` gaps.
- «لدي حساب — تسجيل الدخول» now occupies its space on every slide but is transparent and
  `IgnorePointer`-wrapped except on the last slide, matching the source's `opacity:0;
  pointer-events:none`.
- CTA radius `r-m (22)` and gradient `pink → violet` left-to-right.

**Known deviation from the reference image (intentional):** the reference screenshot shows a dark
«الشاشات» chip at bottom-left. That is the prototype's screen picker; the design file labels it
«أداة معاينة — لن تظهر في التطبيق النهائي». It is **not** implemented.

**Newly discovered, not fixed (out of scope for this screen):** the global
`AppThemeColors.primaryGradient` runs `topRight → bottomLeft`, which is the mirror of the design's
`linear-gradient(135deg, pink, violet)`. This screen passes an explicit correctly-oriented gradient
to its CTA rather than changing the shared token. Every other gradient surface in the app is
currently mirrored relative to the design and should be reviewed when those screens are rebuilt.

**Tests executed**
- `flutter analyze` → clean.
- `flutter test` (all suites except the non-hermetic `api_integration_test.dart`) → **236 passed**.
- New `test/onboarding_screen_test.dart` → 11 passed: renders without layout overflow at
  320×640 / 375×812 / 412×892 in both light and dark under RTL; slide-1 text, chip and CTA content;
  three indicators with the first active; login link inert on slide 1 and active on slide 3;
  slide advance; `markSeen` persistence across a fresh storage instance.
- Backend `npm run typecheck`, `npm test` (73 passed), `npm run build` → all clean (regression
  guard only; no backend file was modified).
- Visual QA was performed by rendering the widget to PNG at 412 light, 412 dark and 320 light and
  comparing against the reference; the temporary capture harness was removed afterwards and no
  golden files were committed (they would be brittle across font/platform versions).

**Remaining limitations for this screen**
- The source's one-shot `og-art` entry animation on the character art is not reproduced; the
  continuous `og-float` on the chip is. Re-triggering an entry animation per `PageView` page would
  be visually noisier than the source.
- Slide 2 and 3 glow/chip coordinates were derived from the design file, not from a reference
  screenshot; only slide 1 has been visually verified against an image.
- No admin control over onboarding content — matches the design, which has none.

## 2026-08-24 — Reference-screenshot reconstruction, batch 1 (8 of 20 screens)

A set of 20 reference screenshots became the visual source of truth. Batch 1 covers 8 of them.
Verification method for every screen: render the real widget to PNG at 412×892 with the project's
Tajawal/Cairo/MaterialIcons fonts and the real asset bundle, then compare against the reference.

**Screens brought to the reference:** onboarding slides 1–3, login, personalize, galaxy points,
account, favorites.

**Behavioural / structural changes (not purely cosmetic)**
- `AppLanguage.kurdish.label` `'کوردی'` → `'كوردي'`. The reference writes it in Arabic letters, and
  Tajawal has no glyph for the Persian ک — it was rendering as tofu on the personalize cards.
- `AnimeProductCard` gained a `compact` variant (name + price only). The design's favorites card has
  no stock pill, rating or delivery-promo line; the full card was being used there.
- Galaxy points: removed the gradient level-summary card — the reference places that on **account**,
  not on points. The explainer card was a list of point awards; the reference is an "i" + paragraph
  («شنو هي نقاط المجرّة؟»). Level rows now read «مستوى N — الاسم» with an `N+` threshold, and the
  current level uses a pink-8% fill + pink border instead of a full gradient.
- Account: rows reordered to the reference (طلباتي → المفضلة → الإعدادات) and المفضلة now shows a
  **real** count from the already-loaded `FavoritesCubit` (no extra request).
- Onboarding: slides 2 and 3 place their title/body at the **top** of the slide, not the bottom —
  the previous build used one bottom-text template for all three. Each slide is now its own
  composition in `onboarding_slides.dart`.
- `AnimePrimaryButton` gained optional `borderRadius` (additive, defaults unchanged).
- New `AuthField` for auth screens: label **above** the field, no prefix icons, `dir=ltr` hint for
  phone numbers. The shared `AnimeTextField` puts the label inside and adds icons the design has not.

**Known deviation from the references (intentional)**
- The dark «الشاشات» chip in every screenshot is the prototype's screen picker; the design file
  labels it «أداة معاينة — لن تظهر في التطبيق النهائي». Not implemented.
- Favorites and account show a bottom navigation bar in the references. In this app they are pushed
  routes, not tabs, so they render a back button instead. Changing that is a navigation-architecture
  change and was left alone.

**Blocked**
- Account «تقييماتي» row (reference shows it with a count): no destination exists. The design
  prototype points it at the rate-order screen, which requires an order argument. Adding the row
  without a working destination would be a dead control, so it was not added.
- Account «طلباتي» count badge would need an orders fetch on the account screen; not added.

**Tests:** `flutter analyze` clean · `flutter test` **242 passed** · `flutter build web` clean ·
backend untouched in this batch.

**Not yet reconstructed (12 screenshots):** home + receipt-confirmation sheet, received-success,
rate-order, write-review sheet (empty and filled), review-submitted, review-approved, orders list,
and order detail in its received / received-scrolled / rejected / pending states.

---

## 2026-08-24 — Reference-screenshot reconstruction, batch 2

Second set of 20 reference screenshots. Verified by rendering each real widget to PNG at 412×892
with the project's Tajawal/Cairo/MaterialIcons fonts and real assets, then comparing to the
reference.

**Brought to the reference this batch:** register, cart (empty state), notifications, order-success.
OTP had its code corrected but could **not** be visually captured (see limitations).

**Design-system change**
- New `AppColors.ctaGradient` (`pink → violet`, top-left → bottom-right). Every reference CTA shows
  pink on the physical left; the app-wide `primaryGradient` runs the other way. `ctaGradient` is
  deliberately **separate** from `primaryGradient` rather than flipping it, because the references
  show gradient *surfaces* (account profile card) running the opposite direction to gradient
  *buttons*. Adopted by onboarding, login, personalize, register, OTP, order-success, and the shared
  empty-state action.

**Shared component changes**
- `AnimeEmptyState`: was vertically centred; the design anchors the panel to the **top** with a
  ~380 height (clamped to 260 on short screens), and places the action button at the panel's
  bottom-start rather than inline under the text. Affects cart / favorites / orders / community
  empty states — all of which the design lays out this way.
- `AuthField` now also used by register (was login-only).

**Copy corrected to the references**
- Cart: «0 منتجات في السلة», «السلة فاضية», «خذ جولة بالمتجر…», «استكشف المنتجات».
- Notifications: «تعليم الكل كمقروء»; time buckets reduced to the design's three
  (اليوم / هذا الأسبوع / أقدم) — an extra «أمس» bucket was being produced.
- Order success: «تم إرسال طلبك» (emoji removed), «بانتظار الموافقة», «الخطوات الجاية»,
  step labels, «متابعة التسوق», and Arabic-Indic step numerals ١ ٢ ٣.
- Register/OTP: header back-arrow removed (the references show only the logo; the
  «عندك حساب؟ تسجيل الدخول» link and the system back gesture remain as navigation).

**Tests:** `flutter analyze` clean · `flutter test` **242 passed** · `flutter build web` clean ·
backend untouched.

**Limitation:** the OTP screen cannot be captured by the widget harness — its resend countdown uses
`Future.doWhile` with real delays, leaving a pending timer that fails at teardown. Its changes
(CTA gradient, artwork box, header) were applied but are **not** visually verified.

**Still not reconstructed** (~27 screenshot slots across both batches): home (header / hero /
offers), category products + subcategory chips, product detail (3 states), community, collections
tab, bottom navigation bar, offline gate, login-gate sheet, review-rejected, orders list, order
detail (4 states), rate-order, write-review (2 states), review-submitted, review-approved,
received-success, and the home + receipt-confirmation sheet.

---

## 2026-08-24 — Order → delivery → rating lifecycle completed end-to-end

**Scope.** Close the remaining gaps in the purchase flow so the customer app, backend, database and
admin dashboard all agree on one state machine, and so the rating step is driven by server time
rather than by anything the client can influence.

### What was already working (verified, not rebuilt)
Cart CRUD with server-side stock validation · transactional order creation with server-authoritative
pricing (`POST /api/orders` accepts no prices at all) · the six-state order machine with a single
enforcement point · stock restore on rejection/cancellation · backend-originated order notifications
· review submission, moderation, points award/revoke, and the product-rating trigger. These were
re-run, not re-implemented.

### What was actually missing, and what was built

**1. Rating window (the headline gap).** Ratings previously opened the instant an order hit
`COMPLETED`; the requirement is one day after delivery.
- Migration `020_delivery_and_rating_window.sql` adds `orders.delivered_at`,
  `orders.rating_available_at`, `orders.rating_reminder_sent_at`, three CHECK constraints
  (pair-consistency, window-not-before-delivery, reminder-needs-window) and a partial index for the
  scheduler.
- `orderRepo.markDelivered()` stamps both timestamps inside the same transaction that completes the
  order, guarded by `delivered_at IS NULL` so re-applying `COMPLETED` cannot shift the window.
- Time is computed by PostgreSQL (`now() + make_interval(...)`), not by Node — no dependence on the
  app server's clock or timezone.
- `reviewsService.submit()` rejects an early rating with `409 RATING_NOT_YET_AVAILABLE`.
- Delay is `config.orders.ratingDelayHours` (env `ORDER_RATING_DELAY_HOURS`, default 24).

**Migration safety:** historical `COMPLETED` orders are backfilled with
`rating_available_at = delivered_at`, i.e. they stay immediately ratable. The new delay applies only
to orders delivered after the upgrade — a server upgrade must not revoke a right a customer already
had. They are also stamped `rating_reminder_sent_at = now()` so the scheduler does not blast every
historical customer on first boot.

**2. Scheduled rating reminder.** No job/cron/queue infrastructure existed anywhere in the backend.
- New `src/jobs/ratingReminderJob.ts`. `dispatchDueRatingReminders()` claims due rows and inserts the
  notifications in **one** statement (`UPDATE … RETURNING` feeding an `INSERT … SELECT`), with
  `FOR UPDATE SKIP LOCKED` so running more than one API instance cannot double-send.
- `startRatingReminderScheduler()` is called from `server.ts` only — never from `createApp()` — so
  the test suite never starts a background timer. The interval handle is `unref()`ed.
- Due-ness is derived entirely from database state, so a restart loses nothing and repeats nothing;
  `rating_reminder_sent_at` is the idempotency guard. This satisfies the "must survive app close,
  phone restart, offline, and a week's absence" requirement without any client timer.

**3. Order tracking with real timestamps.** `order_status_history` was written on every transition
since migration 006 but never exposed. Orders now return
`statusHistory: [{status, note, createdAt}]` — deliberately **without** `changed_by`, so the customer
cannot see which administrator acted. Flutter stamps each journey step; admin renders an antd
`Timeline`.

**4. Cart delivery-promo chain.** Documented in the audit as `BROKEN INTEGRATION`: the Flutter
checkout computed a delivery discount from fields the cart endpoint never sent, so it always
evaluated to zero and the customer was shown a **higher** total than the server would charge.
`LINE_SELECT` now carries `has_delivery_promo` / `delivery_promo_amount` and Flutter maps them.

**5. Review photo ownership (security finding S-3).** `photoUrl` accepted any 500-character string
and, once approved, that URL was served to every user of the community feed. `assertOwnedPhoto()`
now requires a matching `media_files` row on submit and resubmit. This reuses `mediaRepo.findByUrl`,
which the audit had flagged as dead code.

**6. Error surfacing.** `write_review_screen._submit()` caught every failure and showed one generic
"try again", hiding `RATING_NOT_YET_AVAILABLE`, `REVIEW_EXISTS` and `INVALID_PHOTO_URL`. It now maps
the server's `error.code` to a specific message and falls back to the server's own text.

**7. Admin totals.** `AdminOrder` was missing `deliveryDiscount`, so with a promo applied the printed
breakdown did not sum to the printed total. Added as its own row, plus delivery/rating timestamps.

**8. `GET /api/admin/orders` was returning 500 — pre-existing, found during this work.**
`adminController.listOrders` parsed the status filter with
`updateOrderStatusSchema.partial().pick({ status: true })`. `updateOrderStatusSchema` carries a
`.refine()` (rejection reason mandatory), and Zod refuses `.partial()` on a refined object —
so **every** call to the endpoint threw and the global error handler turned it into
`500 INTERNAL_ERROR`. The admin Orders page and the dashboard's recent-orders panel were therefore
dead, and had been since `adminController.ts` was last edited on 2026-08-23.

No test touched this route, which is exactly why the audit's 73 green tests did not reveal it. Fixed
by reusing the existing `listOrdersSchema` — the same schema the customer route already uses, so the
status filter is now defined once. Five regression tests were added for the endpoint (unfiltered
list, status filter, invalid status → 400, customer → 403, totals reconcile).

### Order state machine (unchanged shape, now fully observable)

```
PENDING_ADMIN_CONFIRMATION ─┬─→ CONFIRMED ─┬─→ PREPARING ─┬─→ OUT_FOR_DELIVERY ─┬─→ COMPLETED
                            │              │              │                     │      │
                            └─→ REJECTED ←─┴──────────────┴─────────────────────┘      │
                                                                                        ↓
                                                        delivered_at := now()  ·  rating_available_at := now() + 24h
                                                                                        ↓
                                                        (scheduler) receiptReminder notification
                                                                                        ↓
                                             review: pending ──→ approved (published + points)
                                                             └─→ rejected (reason; editable, resubmits as pending)
```

`COMPLETED` and `REJECTED` are terminal. `ORDER_STATUS_TRANSITIONS` in `backend/src/types/index.ts`
is the single definition; the admin dashboard mirrors it for button rendering only, and the server
rejects anything outside it with `409`.

### API changes
No new endpoints. Four response additions on existing order reads
(`GET /api/orders`, `GET /api/orders/:id`, `GET /api/admin/orders`, `GET /api/admin/orders/:id`):
`deliveredAt`, `ratingAvailableAt`, `ratingAvailable`, `statusHistory[]`.
Cart reads (`GET/POST /api/cart`, `PATCH/DELETE /api/cart/:id`) add `hasDeliveryPromo` and
`deliveryPromoAmount` per line. All additive — no field was removed or renamed.

New error codes: `RATING_NOT_YET_AVAILABLE` (409), `INVALID_PHOTO_URL` (400).

### Files changed
- **Backend:** `migrations/020_delivery_and_rating_window.sql` (new), `jobs/ratingReminderJob.ts`
  (new), `config/index.ts`, `repositories/orderRepo.ts`, `repositories/cartRepo.ts`,
  `services/orderService.ts`, `services/reviewsService.ts`, `controllers/adminController.ts`,
  `server.ts`.
- **Flutter:** `orders/domain/entities/order.dart`, `cart/data/repositories/cart_repository_impl.dart`,
  `orders/presentation/screens/order_detail_screen.dart`,
  `reviews/presentation/screens/write_review_screen.dart`, `core/utils/formatters.dart`.
- **Admin:** `types/orders.ts`, `pages/OrderDetailPage.tsx`.
- **Tests:** `tests/order-rating-lifecycle.test.ts` (new, 13 tests), `tests/helpers.ts`
  (`fastForwardRatingWindow`, `registerUploadedPhoto`), `tests/community.test.ts`,
  `tests/community-filter.test.ts`.

### Tests
`npm test` (backend) — **10 files, 91 tests, all passing.**
`flutter analyze` — clean · `flutter test` — **251 passing, 1 pre-existing failure**
(`api_integration_test.dart`, the «ميداليات» data-state assertion documented in §1.6) ·
`npx tsc --noEmit` and `npm run build` (admin) — clean.

**Live end-to-end run** against the running dev server (not just supertest), verifying in order:
signup → cart (promo fields present on the line) → order placed with a **forged**
`total: 1, discount: 999999` in the body, both ignored by the server → admin sees it →
`PENDING → COMPLETED` refused `409` → customer calling the admin route refused `403` → full
lifecycle walk → `deliveredAt` stamped and window opening in exactly 24.0 h → 5-entry
`statusHistory` with no `changedBy` leak → early rating refused `RATING_NOT_YET_AVAILABLE` →
window fast-forwarded → scheduler dispatched 1 reminder, second run dispatched 0 → reminder visible
in the notification centre → forged photo refused `INVALID_PHOTO_URL` → rating accepted as
`pending` → not publicly visible → duplicate refused `REVIEW_EXISTS` → admin publishes →
publicly visible, `product.rating = 5`, `reviewCount = 1` → `reviewApproved` notification →
points balance 21 (20 receipt + 1 review).

Four pre-existing review tests began failing when the rating gate landed, because they submitted a
review immediately after completing an order. They were **not** relaxed: a `fastForwardRatingWindow()`
helper shifts `delivered_at` and `rating_available_at` equally into the past, so the production rule
stays enforced and the test is the thing that moves time. Two more began failing on the photo check
because they used fabricated URLs; they now register a real `media_files` row via
`registerUploadedPhoto()`.

### Known limitations
- **No UI to mark delivery from the customer side beyond the existing confirm-receipt action** —
  unchanged from before; admin `OUT_FOR_DELIVERY → COMPLETED` and customer confirm-receipt both work
  and share one code path.
- **Notification type reuse:** the rating reminder is a `receiptReminder`, not a dedicated
  `ratingReminder` type (rationale above). If a distinct icon/filter is ever wanted, it needs a CHECK
  migration plus a Flutter enum change.
- **Scheduler is in-process.** Correct and safe for multiple instances thanks to
  `FOR UPDATE SKIP LOCKED`, but if the API is scaled to zero (serverless), reminders stop until an
  instance runs. A real queue/cron would be the next step at that point.
- **Push notifications remain absent** — reminders land in the in-app centre only. Unchanged scope;
  still tracked as `MISSING` in §13.
- **`POST /orders/:id/cancel` is still orphaned** in the Flutter client (§6-F). Left alone
  deliberately: the visual design has no cancel affordance, so shipping one is a product decision,
  not a gap to silently fill.
- `test/api_integration_test.dart` remains non-hermetic (live server + mutable dev data + auth rate
  limiter). See §1.6.

---

---

## 2026-08-25 — "Added to cart" confirmation stayed on screen forever

**Symptom.** After adding a product, «تمت إضافة المنتج إلى السلة» appeared and never went away.

**Root cause — a Flutter framework default, not a missing timer.** The snackbar already passed
`duration: const Duration(seconds: 3)` and already called `hideCurrentSnackBar()` first, so the
obvious suspects were all clean. The real cause is in `SnackBar`'s constructor
(`flutter/lib/src/material/snack_bar.dart:303`, Flutter 3.47.1):

```dart
persist = persist ?? action != null;
```

`SnackBar.persist` defaults to **true whenever the snackbar has an action**, and
`ScaffoldMessengerState.build()` creates the dismiss timer with this body
(`scaffold.dart:619`):

```dart
_snackBarTimer = Timer(snackBar.duration, () {
  if (snackBar.persist) {
    return;                     // ← fires, does nothing, snackbar stays
  }
  hideCurrentSnackBar(reason: SnackBarClosedReason.timeout);
});
```

This snackbar carries an action («عرض السلة»), so `persist` silently became `true`: the timer ran
to completion after three seconds and then returned without hiding anything. The declared duration
was dead code. This is a Material-3 behaviour change (snackbars offering an action are expected to
wait for the user); the screen was written against the older default.

An audit of every `SnackBar` in `lib/` found **exactly one** with an action — this one — so no other
message in the app is affected.

**Fix.** Pass `persist: false` explicitly. The action button, colours, shape, margin, icon and copy
are untouched, so the visual design is unchanged.

While fixing it the snackbar was moved out of `_ProductDetailScreenState` into
`showAddedToCartSnack(BuildContext)` in the existing
`lib/features/cart/presentation/cart_actions.dart` — beside `addToCartGuarded`, which the same
screen already uses. No new notification system was introduced; this only makes the widget reachable
from a test and available to any future quick-add entry point.

**Not a leak.** `ScaffoldMessenger` owns the timer and cancels it in its own `dispose`, and
`hideCurrentSnackBar()` before each show replaces rather than stacks. No `Timer`, `setState` or
`mounted` handling was added — adding one would have been a second workaround stacked on a framework
default that simply needed to be set correctly.

**Files:** `lib/features/cart/presentation/cart_actions.dart`,
`lib/features/product_detail/presentation/screens/product_detail_screen.dart`,
`test/added_to_cart_snack_test.dart` (new).

**Tests:** `test/added_to_cart_snack_test.dart` — 8 tests covering appear-then-auto-dismiss and
still-visible-before-timeout in **both** light and dark, a second add replacing rather than stacking
the first, five rapid adds collapsing to one message that still dismisses, navigating to another
route while visible, and full tree teardown while visible (no exception, no post-dispose update).

Verified the tests are not vacuous: with `persist: false` removed, **6 of the 8 fail**; with it
restored, all 8 pass.

`flutter analyze` clean · `flutter test` **259 passing, 1 pre-existing failure**
(`api_integration_test.dart`, §1.6).

---

## 2026-08-25 — Order submission fix · admin-controlled delivery reminder · birthday prompt

### 1. Order submission failure — root cause

**Symptom.** «تعذر إرسال الطلب، حاول مرة أخرى» on pressing «تأكيد إرسال الطلب».

**It was not a backend fault.** Reproduced against the running server: a well-formed order creates
fine. The failing payload is the one the checkout screen actually builds when the customer never
opens the governorate picker.

`order_data_screen` renders «المحافظة» and «منطقة التوصيل» with `_pickerRow` — a tappable row, **not
a `FormField`** — so `_formKey.currentState!.validate()` never sees them. `_continue()` guarded only
`!formValid || _zoneMissing`, so a missing governorate passed straight through and
`OrderData(governorateId: _governorateId ?? '')` sent `governorateId: ""`. The server correctly
answered `400 VALIDATION_ERROR` / «اختر محافظة صالحة» — and `order_review_screen`'s `catch (_)`
replaced that precise message with the generic one, which is why the failure looked inexplicable.

Reproduction (live server):
```
POST /api/orders  {"governorateId":"", ...}
→ 400  {"code":"VALIDATION_ERROR"}  «اختر محافظة صالحة»
```

**A second, narrower path** had the same shape: `_loadZones()` caught any failure and set
`_zones = []`, which is indistinguishable from "this governorate has no zones". For a zoned
governorate (النجف) a network hiccup therefore let the customer through with no zone, and the server
rejected with `ZONE_REQUIRED` after the whole form was filled.

**Fixes.**
- `_continue()` now also blocks on `_governorateMissing` and `_zonesFailed`, and a `_submitted` flag
  keeps fields un-reddened until the customer actually presses continue.
- `_pickerRow` takes `errorText` instead of a bool `hasError` (its message had been hardcoded to the
  zone text), so the governorate row states its own «يرجى اختيار المحافظة».
- `_loadZones()` distinguishes failure from emptiness: `_zonesFailed` shows a `_ZonesRetryNotice`
  with a retry and blocks continue, rather than guessing.
- `order_review_screen` surfaces the server's own message, mapping `ZONE_REQUIRED`,
  `ZONE_INVALID`/`ZONE_NOT_SUPPORTED` and `BIRTHDAY_DISCOUNT_USED`, and falling back to
  `error.message`.

### 2. Admin order visibility
Already fixed and recorded in the previous entry (`GET /api/admin/orders` was 500 for everyone).
Re-verified here end-to-end: order created from the client payload → visible in
`?status=PENDING_ADMIN_CONFIRMATION` with correct customer, items, quantity and server-computed
total → admin walked it to `COMPLETED` → customer read back the new status.

### 3. Delivery-confirmation reminder — admin-controlled — **implemented**

Extends the existing scheduler; no second notification system was introduced.

| Capability | Where |
|---|---|
| Default 24 h after delivery | `config.orders.ratingDelayHours`, stamped at `COMPLETED` |
| Per-order reschedule | `PATCH /api/admin/orders/:id/reminder` — `{delayHours}` **or** `{remindAt}`, never both |
| Send immediately | `POST /api/admin/orders/:id/reminder/send-now` |
| Sent state | `ratingReminderSentAt` on the order DTO |

**Why rescheduling cannot leave a stale pending reminder:** nothing is ever held in process memory.
The scheduler reads `rating_available_at` from the row on each pass, so moving the column *is* the
reschedule. There is no old timer to cancel.

**Duplicate prevention** is a single database guard, `orders.rating_reminder_sent_at`, written in the
*same* statement that inserts the notification (`UPDATE … RETURNING` feeding `INSERT … SELECT`).
Manual send and scheduled send use the identical guard, so they cannot both fire; the periodic path
additionally uses `FOR UPDATE SKIP LOCKED` so multiple API instances take disjoint batches. Pressing
«إرسال الإشعار الآن» twice returns `409 REMINDER_ALREADY_SENT` on the second press.

Rescheduling after the reminder has gone out is refused (`REMINDER_ALREADY_SENT`), and a reminder for
an undelivered order is refused (`ORDER_NOT_DELIVERED`). Both endpoints sit behind
`authenticate + requireAdmin`; a customer token gets `403`, no token `401`.

**Routing.** The reminder is inserted with `order_id`, and
`notifications_screen._openNotification()` routes on `orderId` → `OrderDetailRoute` — the screen that
holds both the receipt-confirmation prompt and the rating entry. The destination comes from the
envelope, never from parsing the notification text.

**Naming note.** The reminder reuses the existing 24-hour post-delivery job (`receiptReminder`,
«شلونها المنتجات؟»), which is the only scheduled reminder in the system. The in-card
«هل استلمت طلبك؟» prompt on `OUT_FOR_DELIVERY` is a separate, unscheduled UI affordance and was not
touched.

### 4. Birthday prompt on first delivered order — **implemented**

Reuses the existing columns and endpoints — `users.birth_day` / `birth_month` / `birthday_set_at`,
`GET`/`POST /api/birthday`. No new profile field, no second birthday system.

The sheet previously lived as a private method inside `account_screen`; it is now
`showBirthdayPrompt()` in `lib/features/birthday/presentation/birthday_prompt.dart`, and both
entry points call it. `order_detail_screen._promptBirthdayIfDue()` runs right after a successful
receipt confirmation, gated on `isUnlocked && !hasBirthday`.

**Both conditions are server-derived**, which is what makes the "show it once, ever" rule hold:
`unlocked` comes from `COUNT(*) FROM orders WHERE status='COMPLETED' > 0`, and `hasBirthday` from the
stored column — read through `GET /api/birthday`. `SharedPreferences` plays no part in the decision,
so reinstalling, logging in on another device, or logging out and back in does not resurrect the
prompt. The server also enforces set-once (`BIRTHDAY_ALREADY_SET`) and unlock-after-first-order
(`BIRTHDAY_LOCKED`).

### 5. "Added to cart" duration
Reduced from 3 s to **1500 ms**; `persist: false` (the previous entry's fix) is unchanged. The
widget tests were re-pointed at the shorter window.

### APIs
Added: `PATCH /api/admin/orders/:id/reminder`, `POST /api/admin/orders/:id/reminder/send-now`
(both admin-only). Order DTO gains `ratingReminderSentAt`. No endpoint was removed or renamed.
**No migration was required** — the columns landed in `020_delivery_and_rating_window.sql`.

### Files changed
- **Backend:** `repositories/orderRepo.ts` (`rescheduleReminder`, `ratingReminderSentAt`),
  `jobs/ratingReminderJob.ts` (`sendRatingReminderNow`), `services/orderService.ts`,
  `controllers/adminController.ts`, `routes/admin.ts`, `validators/orders.ts`.
- **Admin:** `types/orders.ts`, `api/ordersApi.ts`, `pages/OrderDetailPage.tsx`
  (`ReminderControls`: 1/6/12/24/48 h presets, custom date-time, send-now with confirm, sent-state
  alert).
- **Flutter:** `checkout/.../order_data_screen.dart`, `checkout/.../order_review_screen.dart`,
  `birthday/presentation/birthday_prompt.dart` (new), `account/.../account_screen.dart`,
  `orders/.../order_detail_screen.dart`, `cart/presentation/cart_actions.dart`.
- **Tests:** `tests/order-rating-lifecycle.test.ts` (+10 reminder tests),
  `test/added_to_cart_snack_test.dart`.

### Tests
Backend `npm test` — **101 passing**. `flutter analyze` clean · `flutter test` — **259 passing,
1 pre-existing failure** (`api_integration_test.dart`, §1.6). Admin `tsc --noEmit` + `npm run build`
clean.

Live end-to-end against the running server: empty-governorate payload still refused with a legible
reason · valid order created and present in the customer's history · visible to admin with correct
customer/items/quantity/total · walked to `COMPLETED` and the customer saw it · default delay
measured at 24.0 h · admin reset it to 6.0 h · customer `PATCH` refused `403` · three presses of
send-now → `200, 409, 409` with exactly **1** notification carrying `orderId` · scheduler run three
more times after the manual send dispatched **0** each time, total stays 1 · birthday
`unlocked=true, hasBirthday=false` → saved 14/3 → fresh login shows `hasBirthday=true` (prompt will
not reappear) → second attempt refused `BIRTHDAY_ALREADY_SET`.

### Status
| Item | Status |
|---|---|
| Order submission fix | Implemented, verified |
| Admin order visibility | Implemented, verified |
| Reminder default 24 h | Implemented, verified |
| Admin-adjustable timing (presets + custom) | Implemented, verified |
| Send-now + duplicate prevention | Implemented, verified |
| Reminder deep-link to the order | Implemented, verified server-side |
| Birthday prompt + server persistence | Implemented, verified |
| Push notifications | **Not implemented** — in-app centre only, unchanged |
| Flutter UI click-through | **Not performed** — see limitation below |

**Limitation — UI verification.** Every phase above was verified through the real HTTP API, database
and scheduler, plus widget tests. A visual click-through of the Flutter screens was **not** performed:
the Browser pane cannot composite frames in this environment, and Flutter web renders to canvas so
there is no DOM to drive. The Flutter-side changes (checkout guards, birthday prompt trigger, admin
reminder card) are covered by `flutter analyze`, the widget suite, and the server contracts they call,
but not by an on-device run.

---

## 2026-08-25 — Media URL architecture · app-entry delivery confirmation · dynamic rating gate · birthday registry

### 1. Product / category / profile images never loaded on device — one root cause

`LocalDiskStorage.save()` returned an **absolute** URL built from `PUBLIC_BASE_URL`
(`http://localhost:4000/uploads/...`) and that string was frozen into `product_images.url`,
`categories.image_url`, `users.avatar_url`, `banners.image_url` and `reviews.photo_url` at upload
time.

The Flutter app resolves its API base per platform — `10.0.2.2:4000` on Android, `localhost:4000`
elsewhere — so on a phone `localhost` is *the phone*. Every admin-uploaded image was therefore
unreachable, while the seeded `https://placehold.co/...` products kept working, which is exactly the
reported "admin images don't show but the app looks fine".

The system was already *designed* for relative refs — `validators/admin.ts` accepts
`value.startsWith('/uploads/')` and says so — but the storage driver contradicted it.

**Fix — one representation, one resolver per consumer.**
- `LocalDiskStorage` now returns `/uploads/<key>`; `publicBaseUrl` is no longer baked in.
- Migration `021_relative_media_urls.sql` rewrites existing rows across all eight columns via
  `regexp_replace(..., '^https?://[^/]+(/uploads/)', '\1')`, so any host (not just localhost) is
  normalised. External URLs are untouched — the predicate matches `/uploads/` only.
- Flutter: `lib/core/network/media_url.dart` — `resolveMediaUrl()` / `resolveMediaUrls()`, origin
  configured once in DI from the same `AppConfig` the API client uses. Applied at model boundaries
  (`Product`, `Category`, `Banner`, `User`, `Review`, cart line, order item) so every existing widget
  keeps working unchanged.
- Admin: `src/utils/media.ts` — same rule against `VITE_API_BASE_URL`. It is a **display-only**
  helper; forms still save the raw relative ref, because converting before save would re-bake an
  origin and reintroduce the bug.
- `updateProfileSchema.avatarUrl` was `z.string().url()`, which rejects a relative ref — it would have
  blocked every avatar save after the switch. It now accepts `/uploads/...` or an absolute URL, the
  same rule the admin image validator already used.

### 2. Delivery confirmation on app entry — implemented

`GET /api/orders/pending-confirmation` returns the customer's oldest `OUT_FOR_DELIVERY` order, or
`null`. Order status *is* the pending question, so nothing is stored locally: confirming moves the
order to `COMPLETED` and the endpoint stops returning it, permanently and across devices.

`MainNavigationScreen` checks after first frame **and** on `AppLifecycleState.resumed`, guarded by
`_askingConfirmation` so a resume mid-sheet cannot stack a second one. "لم أستلمه بعد" is remembered
in memory for the session only — the order genuinely is still out for delivery, so the question
should return next launch rather than be suppressed on the server.

Answering "نعم" routes to `OrderDetailRoute(confirmOnOpen: true)` rather than confirming inside the
sheet, so points, the birthday prompt and the rating hand-off stay on one path instead of being
duplicated. The notification tap route is unchanged and lands on the same screen.

The sheet (`delivery_confirmation_sheet.dart`) follows the supplied reference: title + subtitle,
artwork right, a bordered row showing «قيد التوصيل» and the order total, then
«نعم، استلمت الطلب» and «لم أستلمه بعد».

### 3. Rating availability made genuinely dynamic

The visible bug: after confirming receipt the app pushed `RateOrderRoute` **unconditionally**, so the
customer reached a write-review form the server would refuse with `RATING_NOT_YET_AVAILABLE`.
Now it navigates only when `updated.ratingAvailable`; otherwise it stays on the order screen, whose
card shows «التقييم متاح بعد …» computed from the backend's `ratingAvailableAt`.

Remaining hardcoded copy was removed: the `remaining == null` fallback no longer claims "بعد يوم",
and the review-submit error now surfaces the server's own text. `formatRemaining` gained Arabic
singular/dual/plural, so it reads «٥ ساعات» rather than «٥ ساعة».

**The clock is never restarted.** `orderRepo.markDelivered` writes `delivered_at` and
`rating_available_at` under `WHERE delivered_at IS NULL`, so no later transition moves the window —
covered by «does not move the rating window when COMPLETED is re-applied».

**Scheduler and UI cannot disagree** because they read the same column: `ratingAvailable` is
`rating_available_at <= now()` computed server-side, and the reminder job selects on that column.
Verified live: an admin reschedule to +1 h moved the reminder *and* the rating gate together.

> Note on the stated Scenario A (admin marks delivered, then the customer presses "استلمت الطلب"
> an hour later): that sequence cannot occur — once an admin moves the order to `COMPLETED`, the
> customer's confirm-receipt returns `409 ALREADY_CONFIRMED` and the prompt is not shown. The
> underlying invariant it is asking for — never restart the window — is enforced and tested.

### 4. Cart toast — tap to dismiss
The content is wrapped in a `GestureDetector` calling
`messenger.hideCurrentSnackBar(reason: SnackBarClosedReason.dismiss)`. The messenger is captured
before the snackbar is shown, so dismissal is safe even if the originating screen is gone.
`ScaffoldMessenger` cancels its own timer inside `hideCurrentSnackBar`, so there is no timer of ours
to leak. Duration is 1500 ms; `persist: false` from the earlier fix is unchanged.

### 5. Admin birthday registry — implemented
`GET /api/admin/customers/birthdays` (admin-only, paginated) reads the **existing** `users.birth_day`
/ `birth_month` / `birthday_set_at` — no second field, no new table. It adds `completedOrders` (why
the option opened) and `discountUsedThisYear`. It exposes name, phone, avatar and birthday only — no
password hash, no address. New page at `/birthdays` with a nav entry, ordered by month then day.

The once-only rule is unchanged and server-enforced: `unlocked` from completed-order count,
`hasBirthday` from the column, `BIRTHDAY_ALREADY_SET` on a second attempt.

### Database
`021_relative_media_urls.sql` — data normalisation only, no schema change. No other migration.

### APIs
Added: `GET /api/orders/pending-confirmation` (customer),
`GET /api/admin/customers/birthdays` (admin). Changed: `updateProfileSchema.avatarUrl` now accepts
relative refs. All media fields now carry `/uploads/...` instead of an absolute URL — a
**representation change** consumers must resolve; both shipped clients do.

### Files changed
- **Backend:** `storage/index.ts`, `validators/auth.ts`, `repositories/orderRepo.ts`,
  `repositories/userRepo.ts`, `services/orderService.ts`, `services/adminService.ts`,
  `controllers/orderController.ts`, `controllers/adminController.ts`, `routes/customer.ts`,
  `routes/admin.ts`, `migrations/021_relative_media_urls.sql` (new).
- **Flutter:** `core/network/media_url.dart` (new), `core/di/injection_container.dart`,
  `core/constants/api_endpoints.dart`, `core/utils/formatters.dart`, entities
  (`product`, `category`, `banner`, `user`, `review`, `order`), `cart_repository_impl.dart`,
  `order_repository.dart` + impl, `orders/presentation/widgets/delivery_confirmation_sheet.dart`
  (new), `main_navigation_screen.dart`, `order_detail_screen.dart`, `write_review_screen.dart`,
  `cart_actions.dart`, `app_router.gr.dart` (regenerated).
- **Admin:** `utils/media.ts` (new), `types/birthdays.ts` (new), `pages/BirthdaysPage.tsx` (new),
  `api/customersApi.ts`, `App.tsx`, `layouts/nav.tsx`, and the eight render sites now resolving refs.
- **Tests:** `tests/order-rating-lifecycle.test.ts` (+8), `test/media_url_test.dart` (new, 5),
  `test/added_to_cart_snack_test.dart` (+2).

### Tests
Backend **109 passing** · Flutter **266 passing, 1 pre-existing failure**
(`api_integration_test.dart`, §1.6) · `flutter analyze` clean · admin `tsc -b` + `vite build` clean.

Live end-to-end: pending-confirmation `null` → order id once `OUT_FOR_DELIVERY` → `null` again after
confirming · confirm-receipt left the window at **24.0 h** and `ratingAvailable=false` · admin
reschedule to **1.0 h** moved reminder and rating gate together · early rating refused
`RATING_NOT_YET_AVAILABLE` · admin product upload returned `/uploads/...`, persisted through admin
list and public API, file served `200` · avatar upload saved and returned relative, served `200` ·
birthday registry lists the customer with no private fields, prompt does not reappear.

### Status
| Item | Status |
|---|---|
| Media URL architecture (product / category / avatar) | Implemented, verified |
| Delivery confirmation on app entry | Implemented, verified server-side |
| Dynamic rating gate | Implemented, verified |
| Cart toast tap-to-dismiss | Implemented, widget-tested |
| Admin birthday registry | Implemented, verified |
| Push notifications | **Not implemented** (unchanged) |
| Flutter UI click-through | **Not performed** — see below |

**Limitation.** Everything above was verified through the real API, database, migration and widget
tests. A visual pass over the Flutter screens was **not** possible here: the Browser pane cannot
composite frames and Flutter web renders to canvas. The new sheet's pixel fidelity to the supplied
reference, and the on-device appearance of the now-resolvable images, still need one manual run.

---

# STEP 17 — CURRENT IMPLEMENTATION AUDIT

**Audit date: 2026-08-25.** Every claim in this section was checked against the code on that date.
Where it disagrees with §1–§15, **this section wins** — those sections are the original audit plus a
dated change log, and some of their statements are now historical.

## 17.1 Verification run (real numbers, this date)

| Check | Command | Result |
|---|---|---|
| Backend tests | `npm test` in `backend/` | **10 files, 115 tests, all passing** |
| Flutter analyzer | `flutter analyze` | **No issues found** |
| Flutter tests | `flutter test` | **276 tests — 275 passing, 1 failing** |
| Admin types | `npx tsc --noEmit` | clean |
| Admin build | `npm run build` | clean |
| Migrations | `schema_migrations` | **23 applied** |

**The one failing Flutter test** is
`test/api_integration_test.dart › أقسام الإكسسوارات والحقائب`. It asserts that *every* subcategory of
«إكسسوارات»/«حقائب» contains at least one product; the dev database has a subcategory «ميداليات»
with no products, and `backend/scripts/seed.ts` never creates it.

- **Classification: pre-existing, environment/data-dependent. Not a regression.** It was failing in
  the very first audit run on 2026-08-24, before any of this work.
- It was **not** modified to go green. The file is not hermetic — it needs a live backend on
  `localhost:4000` *and* specific mutable data — which is the actual defect (§17.5, `T-1`).

Note also that this suite exercises the auth rate limiter (10 requests / 15 min / IP). Running it
repeatedly in quick succession produces extra spurious 401/429 failures that disappear once the
window drains. Those are environmental, not code faults.

---

## 17.2 Delivery confirmation — `IMPLEMENTED`

**API:** `GET /api/orders/pending-confirmation` (customer, JWT required).
Returns the caller's **oldest** order in `OUT_FOR_DELIVERY`, or `null`. One order at a time, ordered
by `created_at`, so a customer with several deliveries in flight is asked about them in sequence
rather than getting stacked prompts.

**Source of truth is the order row.** There is no "pending confirmation" flag anywhere — the status
`OUT_FOR_DELIVERY` *is* the pending question, and confirming moves the order to `COMPLETED` so the
endpoint stops returning it. Nothing is written to `SharedPreferences` to decide this, so the
behaviour is identical after reinstall, on another device, and after logout/login.

**App entry (`MainNavigationScreen`):** checked in `addPostFrameCallback` after the first frame and
again on `AppLifecycleState.resumed` — "opening the app" covers returning from background, not only
a cold start. Guarded by `_askingConfirmation` so a resume while the sheet is open cannot stack a
second one. Only runs when `AuthCubit.isLoggedIn`.

**"لم أستلمه بعد"** is remembered in an in-memory `Set` for the session only. Deliberate: the order
genuinely *is* still out for delivery, so the question should return on the next launch rather than
be suppressed server-side.

**"نعم، استلمت الطلب"** does **not** confirm inside the sheet. It routes to
`OrderDetailRoute(orderId, confirmOnOpen: true)`, which runs the same `_confirmReceived` path as the
in-screen button — so points, the birthday prompt and the rating hand-off exist once, not twice.
`_confirmOnOpenPending` is consumed once and re-checks `status == delivering` after load, so a
reload cannot re-fire it and a status change between screens is handled.

**Notification tap** is unchanged: `notifications_screen._openNotification()` routes on the
envelope's `orderId` → `OrderDetailRoute`. Both entry points therefore land on the same screen for
the same order.

**UI:** `orders/presentation/widgets/delivery_confirmation_sheet.dart` — title + subtitle, artwork,
a bordered row showing «قيد التوصيل» and the order total, then the two actions. Built to the supplied
reference; **pixel fidelity is unverified** (§17.4).

## 17.3 Dynamic rating availability — `IMPLEMENTED`

> ⚠️ **Superseded 2026-08-25 by §18.6.** The description below was accurate for the previous
> implementation, in which the window was anchored to the `COMPLETED` transition. It is now anchored
> to **dispatch** (`OUT_FOR_DELIVERY`). Read §18.6 for current behaviour.

**The backend owns the timestamp.** On the first transition into `COMPLETED`,
`orderRepo.markDelivered()` writes:

```sql
UPDATE orders
   SET delivered_at = now(),
       rating_available_at = now() + make_interval(hours => $2)
 WHERE id = $1 AND delivered_at IS NULL
```

`WHERE delivered_at IS NULL` is what makes it once-only. Both timestamps are computed by PostgreSQL,
not Node, so they do not depend on the app server's clock or timezone. Delay is
`config.orders.ratingDelayHours` (env `ORDER_RATING_DELAY_HOURS`, default 24).

**Flutter never computes `now + 24h`.** `Order.ratingAvailable` and `Order.ratingAvailableAt` are
parsed straight from the response; `Order.timeUntilRating` subtracts from `ratingAvailableAt`, and
`_ReviewInvite` renders «التقييم متاح بعد {formatRemaining(...)}». Grepping `lib/` for `24` returns
only design tokens (icon sizes, spacing) — **no hardcoded rating delay anywhere in the client**; the
only `24` in the rating path is the backend default `config.orders.ratingDelayHours`. Reopening the screen refetches the order, so the remaining time is recalculated from server
state rather than a surviving local countdown.

**After confirming receipt, navigation is gated:**

```dart
if (updated.ratingAvailable) {
  await context.router.push(RateOrderRoute(order: updated));
}
```

Previously this push was unconditional, which dropped the customer onto a form the server would
refuse. When the window is still closed the app now stays on the order screen showing the real
remaining time.

**Server-side gate:** `reviewsService.submit` rejects with `409 RATING_NOT_YET_AVAILABLE` when
`!order.ratingAvailable`.

**Invariant confirmed during testing:** once an order is `COMPLETED`, a further confirm-receipt is
rejected with `409 ALREADY_CONFIRMED`. Combined with the `delivered_at IS NULL` guard, there is no
path by which a customer's button press restarts the rating window.

> The scenario "admin marks delivered, then the customer presses استلمت الطلب an hour later and gets
> a fresh 24 h" **cannot occur**: once the admin completes the order the confirm-receipt endpoint
> refuses and the prompt is not shown. The invariant it protects against is enforced regardless.

**Scheduler and UI cannot disagree** — structurally, not by convention. `ratingAvailable` is
`rating_available_at <= now()` evaluated in the same SELECT that returns the order, and
`dispatchDueRatingReminders()` selects on the same column. An admin reschedule moves both together;
verified live.

## 17.4 Cart success message — `IMPLEMENTED`

`showAddedToCartSnack()` in `lib/features/cart/presentation/cart_actions.dart` — the app's single
add-to-cart confirmation, using the existing `ScaffoldMessenger`. No second notification system.

- **Auto-dismiss:** `duration: 1500 ms`, `persist: false`. The `persist` flag is essential — in
  Flutter 3.47 `SnackBar` sets `persist = persist ?? action != null`, so any snackbar with an action
  (this one has «عرض السلة») would otherwise fire its timer and return without hiding, staying on
  screen forever.
- **Tap to dismiss:** the content is wrapped in a `GestureDetector` calling
  `messenger.hideCurrentSnackBar(reason: SnackBarClosedReason.dismiss)`. The messenger is captured
  *before* the snackbar is shown, so dismissal is safe even if the originating screen is gone.
- **Replacement:** `hideCurrentSnackBar()` runs before each show, so a second add replaces rather
  than queues.
- **No leak:** there is no timer of ours. `ScaffoldMessenger` owns and cancels it, including in its
  own `dispose`. No `setState`-after-dispose path exists because no state of ours outlives the sheet.

Covered by 10 widget tests in `test/added_to_cart_snack_test.dart` (light + dark, rapid adds,
tap-dismiss, navigate-away, full teardown).

## 17.5 Media / image architecture — `IMPLEMENTED`

### The rule
**One representation everywhere: a relative reference, `/uploads/<key>`.** Each consumer resolves it
against the origin *it* knows. External absolute URLs pass through untouched.

### Why
`LocalDiskStorage.save()` used to return `${PUBLIC_BASE_URL}/uploads/<key>` and that absolute string
was frozen into the database at upload time. Flutter resolves its API base per platform —
`10.0.2.2:4000` on Android, `localhost:4000` elsewhere — so on a phone `localhost` is *the phone*.
Every admin-uploaded image was unreachable on device, while seeded `https://placehold.co/...`
products kept working. The codebase was already written for relative refs (`validators/admin.ts`
accepts `/uploads/…` and says so in its comment); the storage driver contradicted that intent.

### Current pieces
| Layer | Behaviour |
|---|---|
| Storage | `LocalDiskStorage.save()` returns `/uploads/<purpose>/<YYYY>/<MM>/<uuid><ext>` |
| Database | relative refs only for uploaded media; external URLs untouched |
| Migration `021` | `regexp_replace(raw, '^https?://[^/]+(/uploads/)', '\1')` over 8 columns — strips **any** host, not just localhost |
| Flutter | `lib/core/network/media_url.dart` → `resolveMediaUrl()` / `resolveMediaUrls()`, origin set once in DI from the same `AppConfig` the API client uses |
| Admin | `admin/src/utils/media.ts` → `resolveMediaUrl()` against `VITE_API_BASE_URL` |

### Why forms must save the raw reference
The admin helper is **display-only**. If a form resolved before saving, it would write an
origin-bearing absolute URL back into the database and reintroduce exactly the bug that was fixed.
`ImageUploadField` and `ImagesEditor` therefore resolve for the `<Image src>` preview but keep the
raw relative value in form state.

### Consumers actually wired (verified by grep, not assumed)
**Flutter (7):** `Product.images`, `Category.imageUrl`, `Banner.imageUrl`, `User.avatarUrl`,
`Review.photoUrl`, cart line `productImage` (`cart_repository_impl`), order item `imageUrl`
(`Order._mapItem`).

**Admin (10 render sites):** `ImageUploadField`, `ImagesEditor`, `ProductsPage`, `CategoriesPage`,
`BannersPage`, `ReviewsPage`, `OffersPage`, `DashboardHome`, `OrderDetailPage`, `CustomersPage`,
plus `BirthdaysPage`.

Resolution happens at the **model boundary** in Flutter, so every existing widget kept working with
no change.

### Schema change required for avatars
`updateProfileSchema.avatarUrl` was `z.string().url()`, which rejects a relative reference — it would
have blocked every avatar save after the switch. It now accepts `/uploads/…` **or** an absolute
`http(s)` URL, matching the rule `validators/admin.ts` already used. **No new column, no second
avatar field** — `users.avatar_url` is reused.

### Verified end-to-end (live server, 2026-08-25)
Admin uploads product image → returns `/uploads/...` → persists through the admin list → same value
on the public API → file serves `200` → resolves correctly for both a `localhost` and a `10.0.2.2`
origin. Same for an avatar: upload → `PATCH /auth/me` → `GET /auth/me` returns the relative ref →
file serves `200`. Database counts confirm uploaded refs are relative while seeded external URLs
(21 `product_images` rows on `placehold.co`) are untouched.

**Cache behaviour is unchanged** — the app uses `Image.network` with Flutter's default image cache.
Because a new upload produces a new UUID filename, a changed image is a different URL and cannot be
served stale. Re-uploading to the *same* key is not possible through any current path.

## 17.6 Birthday — `IMPLEMENTED`

**No duplicate field.** The existing `users.birth_day`, `users.birth_month`, `users.birthday_set_at`
(migration `013`) are reused. There is no second birthday column and no separate table.

**Business rule, enforced server-side:**
- `unlocked` is derived from `COUNT(*) FROM orders WHERE status='COMPLETED' > 0` — the prompt cannot
  appear before the first delivered order.
- `hasBirthday` comes from the stored column.
- `birthdayService.setBirthday` refuses a second attempt with `409 BIRTHDAY_ALREADY_SET`, and
  `birthdayRepo.setBirthday` updates under `WHERE birth_day IS NULL AND birth_month IS NULL`.
- `users_birthday_pair` CHECK forces day and month to be set together.

Because both conditions come from `GET /api/birthday`, the "ask once, ever" rule survives reinstall,
another device, and logout/login. `SharedPreferences` plays no part in the decision.

**Prompt trigger:** `order_detail_screen._promptBirthdayIfDue()` runs immediately after a successful
receipt confirmation, gated on `isUnlocked && !hasBirthday`. The sheet itself lives once, in
`lib/features/birthday/presentation/birthday_prompt.dart` (`showBirthdayPrompt()`); `account_screen`
calls the same function, so there is a single implementation.

**Admin section:** `GET /api/admin/customers/birthdays` (admin-only, paginated, max 50/page) and the
`/birthdays` page, ordered by month then day. Exposed fields: username, phone, avatar, birth day and
month, `birthdaySetAt`, `completedOrders`, `discountUsedThisYear`. **Not exposed:** password hash,
address, order contents, or any other private data.


## 17.7 Notifications & scheduler — `PARTIAL` (in-app only)

**One system, reused throughout.** All notifications are rows in `notifications`, created
server-side, read by the customer through `GET /api/notifications`. There is no parallel notification
mechanism anywhere in the codebase.

**Producers (all backend-originated):**
| Trigger | Type |
|---|---|
| Order → `CONFIRMED` | `orderAccepted` |
| Order → `OUT_FOR_DELIVERY` (body = admin ETA note) | `deliveryUpdate` |
| Order → `COMPLETED` | `receiptReminder` |
| Order → `REJECTED` | `orderRejected` |
| Review approved / rejected | `reviewApproved` / `reviewRejected` |
| Rating reminder when the window falls due | `receiptReminder` («شلونها المنتجات؟») |
| Manual admin notification | `promotion` — **endpoint exists, no admin UI calls it** |

**Scheduler:** `backend/src/jobs/ratingReminderJob.ts`, started from `server.ts` only (never from
`createApp()`, so tests never spawn a timer), interval `RATING_REMINDER_INTERVAL_MS` (default 5 min),
handle `unref()`ed.

**Duplicate prevention is a single database guard**, `orders.rating_reminder_sent_at`, written in the
*same statement* that inserts the notification:

```sql
WITH due AS (UPDATE orders SET rating_reminder_sent_at = now() WHERE id IN (... FOR UPDATE SKIP LOCKED) RETURNING id, user_id)
INSERT INTO notifications (...) SELECT ... FROM due RETURNING id
```

- **Restart-safe:** due-ness is derived from database state, never process memory. A restart loses
  and repeats nothing.
- **Multi-instance-safe:** `FOR UPDATE SKIP LOCKED` gives each instance a disjoint batch.
- **Manual vs scheduled cannot both fire:** `sendRatingReminderNow()` uses the identical guard, so
  whichever writes the column first wins. Repeat presses return `409 REMINDER_ALREADY_SENT`.
- **Rescheduling leaves nothing pending:** there is no in-memory timer to cancel — moving
  `rating_available_at` *is* the reschedule.

**Limitations (real, not planned):**
- **No push notifications.** No FCM/APNs dependency in `pubspec.yaml`, no device-token table, no push
  code. Everything is in-app pull-only — the customer sees a reminder when they next open the app.
  The delivery-confirmation-on-open check (§17.2) is what compensates for this today.
- The rating reminder reuses `receiptReminder` rather than a dedicated type. A distinct type would
  need a CHECK migration plus a matching Flutter enum change.
- `backInStock` has no producer at all — an unused enum value.
- Notification preferences (`NotificationPrefsStorage`, 6 toggles) are **device-local and have no
  effect**: nothing sends them to the server and no producer consults them.

## 17.8 Admin Dashboard — current state

18 declared routes in `App.tsx` — 16 pages plus `/login` and the `*` catch-all. Per-area status as
of this audit:

| Area | State |
|---|---|
| Orders list + detail | Working. Status counts, filter, full detail |
| Order status transitions | Working, mirrors the server map; rejection note mandatory; 4 hardcoded ETA presets |
| Order totals | Working — includes the `deliveryDiscount` row, so the breakdown reconciles with the total |
| Order status timeline | Working — antd `Timeline` from `statusHistory`, plus delivery/rating timestamps |
| Delivery-reminder controls | Working — 1/6/12/24/48 h presets, custom date-time, «إرسال الإشعار الآن» with confirm, and a sent-state alert that locks the controls |
| Birthday customers | Working — new `/birthdays` page |
| Products | Working incl. image upload, options, promo fields. `rating`/`reviewCount` shown **disabled** |
| Categories | **Partial** — create/edit only. No activate/deactivate, no delete, no subcategory edit/delete. The page states this in an `Alert` |
| Governorates | **Partial** — create/edit only; `listGovernorates()` still calls `governorateRepo.listActive`, so a deactivated governorate is invisible and unrecoverable from the UI |
| Banners, Zones, Reviews, Settings, Offers, Customers | Working |
| Franchises | **Partial** — no image field, so `franchises.image_url` is unreachable |
| Notifications | **Missing** — no page; the endpoint is orphaned |
| Points / birthday configuration | **Missing** — no admin visibility into `points_ledger`, no way to tune award values or the birthday percentage |
| Tests | **None.** `admin/package.json` has no test script and no testing dependency |

## 17.9 End-to-end verification performed

Run against the live development backend on 2026-08-25. Each line was observed, not inferred.

| Flow | Result |
|---|---|
| Pending confirmation: none → order id once `OUT_FOR_DELIVERY` → `null` after answering | ✅ |
| Pending confirmation: oldest-first with two in-flight orders | ✅ (backend test) |
| Pending confirmation: never leaks another customer's order; `401` without a token | ✅ |
| Confirm receipt → window opens at **24.0 h**, `ratingAvailable=false` | ✅ |
| Admin reschedule to **1.0 h** → reminder *and* rating gate move together | ✅ |
| Rating before the window → `409 RATING_NOT_YET_AVAILABLE` | ✅ |
| «إرسال الإشعار الآن» ×3 → `200, 409, 409`, exactly 1 notification carrying `orderId` | ✅ |
| Scheduler run 3× after a manual send → dispatched 0 each time | ✅ |
| Product image: upload → admin list → public API → serves `200` → resolves for both origins | ✅ |
| Category image: same pipeline | ✅ |
| Avatar: upload → `PATCH /auth/me` → `GET /auth/me` → serves `200` | ✅ |
| Birthday: prompt condition true → saved → fresh login shows `hasBirthday=true` → second attempt `409` | ✅ |
| Birthday registry lists the customer, no private fields | ✅ |
| Order submission with `governorateId: ""` → `400` with a legible message | ✅ |
| Forged `total`/`discount` in the order body → ignored, server total used | ✅ |
| Cart toast: auto-dismiss, tap-dismiss, replacement, teardown | ✅ (10 widget tests) |
| Media resolver: relative → absolute, external passthrough, empty handling | ✅ (5 widget tests) |

**Not performed: any on-device or visual run.** See §17.11.

---

## 17.10 IMPLEMENTED & VERIFIED

Genuinely complete, exercised against the real backend and database:

- Authentication (register, OTP verify, login, session restore, logout, forgot/reset, change password)
- Guest browsing and auth guards
- Catalog: home, categories, products, product detail, search, sorting, filtering
- Cart CRUD with server-side stock validation, including delivery-promo fields on cart lines
- Checkout with governorate/zone validation and server-authoritative pricing
- Order creation (transactional, client prices ignored), full status machine, stock restore on
  rejection/cancellation
- Admin order management: list, filter, detail, transitions, totals that reconcile, status timeline
- Order status history exposed with timestamps and **without** `changed_by`
- Delivery timestamps and the rating window
- Delivery confirmation on app entry (§17.2)
- Dynamic rating availability (§17.3)
- Admin-controlled reminder timing + send-now + duplicate prevention (§17.7)
- Reviews: submit, moderate, resubmit, points award/revoke, product-rating trigger
- Review photo ownership check (closes S-3)
- Community feed **with category filtering**
- Galaxy points ledger with SQL-enforced duplicate prevention
- Birthday: prompt trigger, set-once, server persistence, admin registry (§17.6)
- Media architecture: one relative representation + per-consumer resolver (§17.5)
- Cart success message: auto-dismiss + tap-dismiss (§17.4)
- Notifications: backend-originated, deep-linked by `orderId`/`productId`
- Theme startup: light default before any explicit choice, saved choice restored

## 17.11 IMPLEMENTED BUT NEEDS MANUAL VERIFICATION

Passed automated and/or backend verification, but **not confirmed on a real device or visually**.
The Browser pane in this environment cannot composite frames, and Flutter web renders to canvas, so
no click-through or screenshot was possible at any point.

| # | Item | What specifically needs eyes |
|---|---|---|
| M-1 | Delivery-confirmation sheet | Pixel fidelity against the supplied reference screenshots — spacing, artwork placement, the total row |
| M-2 | Android image rendering | The whole point of the media change. Confirm product/category/avatar images actually render on a physical Android device against `10.0.2.2` or a LAN `API_BASE_URL` |
| M-3 | App-entry confirmation timing | That the sheet appears at the right moment on cold start and on resume, and never stacks |
| M-4 | Birthday prompt in-flow | That it appears right after receipt confirmation and reads correctly |
| M-5 | Rating countdown copy | That «التقييم متاح بعد ٥ ساعات» renders correctly in RTL at the real font size |
| M-6 | Cart toast timing | That 1500 ms feels right, and tap-to-dismiss is comfortable on a touch target |
| M-7 | Checkout validation UX | The new governorate error and the zones-retry notice |
| M-8 | Admin reminder card | Presets, custom date-time picker, and the locked state after sending |
| M-9 | Category card image | That the uploaded image renders and the gradient scrim keeps the title legible over a light image (§18.1) |
| M-10 | Category colour match | That the same category shows one colour across home rail, categories list and detail header (§18.2) |
| M-11 | Chip legibility | Selected «أقلام» and the community «الكل / قرطاسية» row, both themes, no clipping (§18.3, §18.4) |
| M-12 | Banner carousel | Two real banner images paging correctly, and a changed image appearing after restart (§18.5) |


## 17.12 KNOWN BUGS

Confirmed defects in current code. Each was verified by reading the named file on 2026-08-25.

| # | Pri | Bug | Evidence |
|---|---|---|---|
| B-1 | ~~P1~~ **FIXED 2026-08-25 (§20)** | ~~**`/favorites` omits every promotion field.** `favoritesRepo.shapeProductImages` returns no `previousPrice`, `discountPercent`, `hasDeliveryPromo`, `deliveryPromoAmount` or `franchiseIds`. A product showing `−40٪` on the home screen shows **no badge** in Favorites, because `Product.hasDiscount` needs those fields~~ — now maps through the canonical `catalogRepo.mapProduct` | `backend/src/repositories/favoritesRepo.ts` |
| B-2 | ~~P1~~ **FIXED 2026-08-25 (§20)** | ~~**`deliveryPromoAmount` missing from product detail and home `discover`.** `catalogService` hand-rolls two mappers that emit `hasDeliveryPromo` but not the amount, so the promo line silently disappears on those surfaces while working on `/catalog/products`~~ — both hand-rolled mappers deleted; the service now delegates to `productRepo.findDetailById` / `productRepo.listDiscover` | `backend/src/services/catalogService.ts` |
cd ~/otaku_galaxy/backend
APP_ENV=dev npm run dev| B-3 | P2 | **Inactive governorates are invisible and unrecoverable.** `adminService.listGovernorates()` calls `governorateRepo.listActive`, and `adminGovernorateSchema` has no `isActive`, so a deactivated governorate cannot be seen or restored from the admin UI | `adminService.ts:256`, `validators/admin.ts` |
| B-4 | P2 | **Admin product list omits `product_options`**, so `getProductForEdit` falls back to the public endpoint — which 404s for inactive products, making `patchProductFlags` fail on them with `INACTIVE_PRODUCT_OPTIONS_UNAVAILABLE` | `catalogRepo.ts` (no `product_options` select), `admin/src/api/productsApi.ts` |
| B-5 | P2 | **`franchises.image_url` is unreachable.** `FranchisesPage` has no image field, so the column and the `franchise` media purpose are never written | `admin/src/pages/FranchisesPage.tsx` — no `ImageUploadField` |
| B-6 | P2 | **Notification preference toggles do nothing.** 6 switches persist to `SharedPreferences`; nothing sends them to the server and no producer reads them | `lib/features/settings/data/notification_prefs_storage.dart` |
| B-7 | P2 | **Otaku level rewards are display strings.** «خصم على الطلبات» / «هدية مع الطلب» / «وصول مبكر للتشكيلات» are hardcoded in `otaku_level.dart` with no table, endpoint, admin screen, or redemption mechanism | `lib/features/points/domain/entities/otaku_level.dart` |
| B-8 | P3 | **`SearchHistoryStorage` is not cleared on logout.** `app.dart` clears 7 per-account stores but not search history, so the next account on the device sees the previous user's searches | `lib/app/view/app.dart` |
| B-9 | P3 | **Two "low stock" definitions.** `Product.lowStock` is `≤ 3` (customer) while `LOW_STOCK_THRESHOLD` is `5` (admin) | `product.dart` vs `statsRepo.ts` |
| B-10 | P3 | **`banners.title` and `destination_type` are stored but ignored** by Flutter — `Banner.fromJson` reads only `id`, `imageUrl`, `destinationValue` | `lib/features/products/domain/entities/banner.dart` |

## 17.13 KNOWN LIMITATIONS

Deliberate or accepted; not bugs.

- **No push notifications.** In-app pull only (§17.7). The app-entry confirmation check compensates
  partially.
- **Localization is 18 keys.** `AppStrings` covers nav labels and a few titles; the rest of the UI is
  hardcoded Arabic. Selecting Kurdish translates very little. The design file already contains full
  Kurdish copy.
- **Scheduler is in-process.** Correct and safe across instances via `SKIP LOCKED`, but if the API
  scales to zero (serverless) reminders stop until an instance runs.
- **Rating reminder reuses `receiptReminder`** rather than a dedicated type.
- **Community feed has no pagination** — fixed `LIMIT 60`.
- **Customer order cancellation is deliberately unwired.** `POST /orders/:id/cancel` is implemented
  and tested, but the design has no cancel affordance, so shipping one is a product decision.
- **Franchise taxonomy is admin-only.** `Product.franchiseIds` is parsed by Flutter and never
  rendered; there is no "browse by anime" screen.
- **No media garbage collection.** Replacing a product image or clearing an avatar orphans the file
  and its `media_files` row permanently.
- **Business constants are in source**, not settings: `POINTS_AWARDS` (20/1/5),
  `BIRTHDAY_DISCOUNT_PERCENT` (5), `LOW_STOCK_THRESHOLD` (5), level thresholds, ETA presets, home
  promo copy, search suggestion chips.
- **`config.publicBaseUrl` is now dead.** After the media change nothing reads it; the env var and
  `.env.example` entry are vestigial.
- **`otpService` ignores two documented env vars** — it defines its own `CODE_TTL_MS` and
  `MAX_ATTEMPTS` and never reads `config.verification.lifetimeMinutes` / `maxAttempts`.

## 17.14 PRODUCTION BLOCKERS

Re-verified against the code on 2026-08-25. **The two P0 items from the original audit are still
present and unchanged.**

| # | Pri | Issue | Status | Evidence |
|---|---|---|---|---|
| S-1 | **P0** | **Fixed OTP `123456`.** `VERIFICATION_PROVIDER` defaults to `development` and `.env.example` ships that value; in that mode every code is `DEVELOPMENT_OTP_CODE` (`123456`). No SMS provider exists and there is **no startup guard** for production. Deployed as-is, `forgot-password` + `123456` is a full account takeover for any phone number | **STILL PRESENT** | `config/index.ts:23,26`; `otpService.ts:33,45`; no `NODE_ENV === 'production'` check anywhere in `backend/src` |
| S-2 | **P0** | **Insecure default secrets.** `jwtSecret` falls back to `'insecure_dev_secret_change_me'`; `DATABASE_URL` falls back to a hardcoded credential; startup does not fail when they are unset. `seed.ts` creates admin `07700000000 / admin123` and prints it | **STILL PRESENT** | `config/index.ts:18,12,15`; `seed.ts:170,180` |
| S-4 | P1 | **`avatarUrl` accepts any external origin.** Now also accepts `/uploads/…`, but an absolute URL on any host is still stored without checking it came from `POST /uploads` | **STILL PRESENT** | `validators/auth.ts:50` |
| S-5 | P1 | **`products.rating` / `review_count` are API-writable.** `adminProductUpdateSchema` accepts both, letting an admin publish a rating no customer produced — which the review trigger then silently overwrites. The form disables the inputs; the API does not | **STILL PRESENT** | `validators/admin.ts:80-81` |
| S-6 | P2 | **Uploads have only the global rate limit.** 300 req/15 min/IP, 5 MB each, no per-user quota, no storage cap, no cleanup | **STILL PRESENT** | `app.ts`, `middleware/upload.ts` |
| S-7 | P2 | **Rate limiting is IP-only.** No per-phone throttle on `register`/`forgot-password`/`resend-code`, and `app.set('trust proxy')` is never configured | **STILL PRESENT** | `middleware/error-handler.ts` |
| S-8 | P1 | **No token revocation.** 7-day JWTs, no denylist, no `jti`, no `token_version`. Suspending a user blocks login and `/auth/me` but every other authenticated route keeps working until expiry. Same for password change | **STILL PRESENT** | `middleware/auth.ts`; grep for `token_version`/`jti` returns nothing |
| S-9 | P3 | **User enumeration.** `forgot-password` and `resend-code` return `409 «هذا الرقم غير مسجّل»` for unknown numbers while `login` is generic | **STILL PRESENT** | `authService.ts:57,73` |
| S-3 | — | Review `photoUrl` accepted arbitrary strings shown to every user | **FIXED** | `reviewsService.assertOwnedPhoto` + 2 tests |

**Deployment gate: S-1 and S-2 must be resolved before any production deployment.** Nothing else in
this document changes that.

## 17.15 OTHER AUDIT FINDINGS

**Orphaned endpoints (implemented, reachable, nobody calls them):**
`POST /api/orders/:id/cancel` (tested) · `GET /api/catalog/franchises` ·
`POST /api/admin/notifications` · `GET /api/admin/products/:id/franchises` (wrapper exists, no page)
· `GET /api/admin/governorates/:governorateId/zones`.
*No longer orphaned:* the community `?categoryId=` parameter — Flutter now sends it.

**Dead code:** `ApiClient.put()` · `admin/src/api/productsApi.ts#fetchAllProducts` ·
`admin/src/api/communityApi.ts#productFranchises` · `pointsService.awardOrderReceived` / `.balance` /
`.activity` · `reviewsService.countPending` · `orderRepo.findByNumber` ·
`favoritesService.isFavorite` · `cartService.clear` · the `product_discount_percent()` SQL function ·
`config.publicBaseUrl`.
*No longer dead:* `mediaRepo.findByUrl` — now backs the photo-ownership check.

**TODO/FIXME/HACK/XXX:** none in `lib/`, `backend/src/` or `admin/src/`. The only `XXX` match is the
placeholder text `07XXXXXXXXX` in the admin login field.

**Swallowed errors:** 26 `catch (_)` / bare-catch sites remain. Most are deliberate and commented
(cache refreshes, optional loads). The ones that still hide real failure from the user:
`CartCubit.load()`/`_sync()` — a failed cart load is indistinguishable from an empty cart;
`BirthdayStorage.refresh()` and `StoreSettingsRepository.refresh()` silently serve stale data.
*Fixed this batch:* `order_review_screen`, `write_review_screen` and `order_data_screen._loadZones`
now surface real causes.

**Hardcoded hosts:** confined to `app_config.dart` (documented per-platform dev defaults, overridable
via `--dart-define=API_BASE_URL`), `admin/src/api/client.ts` (`VITE_API_BASE_URL` fallback) and
`config/index.ts` (dev fallbacks — part of S-2). No hardcoded host in any feature code.

**Duplicated logic:** two media resolvers (Flutter + admin) — **intentional**, one per consumer
applying the same rule; the order-status transition map exists in both server and admin (server is
authoritative, admin only renders buttons); the discount-percent formula is written four times
(`catalogRepo`, `catalogService` ×2, and the unused SQL function).

**Missing states:** covered well overall (`AnimeEmptyState`, `AnimeErrorState`, `OtakuSkeleton`,
`OfflineGate`). Remaining gaps are the swallowed-error sites above.

**Tests:** `admin/` has **no test runner and zero tests**. `test/api_integration_test.dart` is not
hermetic (T-1). Rate limiting is never exercised (`skip: () => isTest`).

## 17.16 RECOMMENDED NEXT STEPS

Ordered by what actually blocks value.

**Before any production deployment**
1. **S-1** — implement a real SMS provider behind `config.verification.provider`, add per-phone
   throttling, and fail startup if production is configured with `development`.
2. **S-2** — fail startup when `JWT_SECRET` / `DATABASE_URL` are unset; remove the seeded admin
   password from `seed.ts` output.

**High value, small effort (each is a contained fix with an obvious test)**
3. ~~**B-1 / B-2** — reuse `catalogRepo.mapProduct` in `favoriteRepo.list` and in the two
   `catalogService` mappers.~~ **DONE 2026-08-25 (§20)** — all three duplicate mappers deleted; the
   discount formula now exists in exactly one place.
4. **S-5** — drop `rating` / `reviewCount` from `adminProductUpdateSchema`; the trigger is the only
   legitimate writer.
5. **S-8** — add `users.token_version` to the JWT and check it in `authenticate`, so suspension and
   password change actually invalidate sessions.
6. **T-1** — make `api_integration_test.dart` hermetic (seed its own fixtures, or drop the
   "every subcategory has products" invariant). This is the only failing test in the project.

**Then**
7. **M-1…M-8** — one manual device pass to close out §17.11, especially **M-2** (Android image
   rendering), which is the payoff of the media change.
8. **B-3 / B-4 / B-5** — admin lifecycle gaps: governorate activate/deactivate, product options in
   the admin list, franchise image upload.
9. Stand up a test runner for `admin/` — it currently has zero coverage while holding real financial
   display logic.
10. Move business constants into `store_settings` (points, birthday percent, low-stock threshold) and
    give the admin a screen for them.

**Product decisions still owed** (blocking work that is otherwise ready)
- What an Otaku level reward actually grants (B-7).
- Whether customer-initiated order cancellation should ship — the endpoint is built and tested.
- Whether franchise browsing ships or the taxonomy is removed.
- Whether notification preferences should be real (B-6) — note that "points" and "birthday" toggles
  currently correspond to notifications that are never produced.


---

# STEP 18 — CATEGORY IMAGES · CATEGORY COLOUR · CHIP CLIPPING · BANNERS · RATING ANCHOR

**2026-08-25.** Six reported defects. Each root cause below was found by reading the code and, where
possible, reproduced against the live server before any change.

## 18.1 Main category images — `FIXED`

**Root cause: the card never read the field.** `AnimeCategoryCard` built a gradient plus a giant
watermark of the category's first letter (`category.name.trim().characters.first`) and **never
referenced `category.imageUrl` at all**. The admin could upload an image, the backend persisted it,
the API returned it, `Category.fromJson` resolved it — and the widget discarded it. So the reported
«ق» was not a fallback for a missing image; it was the only thing the card could ever draw.

**Fix.** The card now renders `Image.network(category.imageUrl)` filling the card, under a gradient
scrim derived from the category's own palette so the title stays legible over any image. The letter
watermark is kept **only** when there is no image, and a failed load falls back to it rather than
showing a broken-image box. No image URL is hardcoded; the value comes from the model, already
resolved by `resolveMediaUrl`.

**Also fixed: the upload purpose.** `CategoriesPage` uploaded with `purpose="banner"` because
`media_files.purpose` had no category value, so category images were filed under `uploads/banner/`
and mislabelled in the media table. Migration `023` adds `'category'` and relabels the rows that can
be attributed to a category with certainty. Existing files are **not** moved on disk — the storage
key is part of the URL already saved in `categories.image_url`, and moving them would break working
images.

**Verified live:** upload (`purpose=category`) → `/uploads/category/2026/08/…` → saved on «قرطاسية» →
survives admin reload → same value from `GET /catalog/categories` → file serves `200`.

## 18.2 Category detail header colour — `FIXED`

**Root cause: the colour was derived from list position.** `gradientFor(index)` indexes a
five-gradient palette by the category's position in whatever list the screen happens to hold.
`category_products_screen` recovered that index by re-fetching all categories and calling
`indexWhere` — inside a `try/catch (_)` that silently left `_categoryIndex = 0` on any failure, and
which only ran *after* the header had already painted with index 0.

That makes the colour unstable by construction: it changes when the admin adds, reorders or
deactivates a category, and differs between any two screens showing different subsets.

**Fix.** New `AnimeCategoryCard.gradientForCategory(Category)` derives the palette from a stable sum
over `category.id` rather than list position. The card, the home rail and the detail header now all
call it, so the colour is identical everywhere and correct on first paint — no cross-screen
coordination and no backend field required. `gradientFor(index)` is kept for compatibility with a
comment explaining why it should not be used.

**No new colours were introduced** — the same five design-source gradients are used.

## 18.3 Inner category selected state — `FIXED`

**Root cause: vertical clipping, plus a transparent fill.** `_buildSubcategoryPills` wrapped a
horizontal `ListView` in `SizedBox(height: 52)` with `padding: fromLTRB(18, 14, 18, 4)` — leaving
**34 px** for a chip that needs ~35 (9 + 9 padding around a ~17 px line). The capsule and the text
inside it were cut. Separately, `AnimeChoiceChip` set `color: Colors.transparent` for the selected
state, relying entirely on the gradient to paint it — so a clipped or unpainted gradient read as a
pale, translucent shape.

**Fix.** The fixed height is gone: the row is now a `SingleChildScrollView` + `Row` that measures its
own content, so it grows with text scaling and cannot clip. The selected chip keeps its
`primaryGradient` but now sits on a solid `AppColors.secondary` fill instead of `transparent`, so it
is opaque in every case. Existing tokens only — no new colours.

## 18.4 Community filter row clipped — `FIXED`

**Root cause: the same class of bug, worse.** `SizedBox(height: 54)` with
`padding: fromLTRB(18, 16, 18, 8)` left **30 px** for the same ~35 px chip, which is why roughly half
of each label was missing. Not a font, overflow or RTL problem.

**Fix.** Same treatment — content-measured horizontal scroll, no fixed height. Verified at 320 / 390
/ 430 px widths in both themes.

## 18.5 Banners — `FIXED`

**Root cause: the banner data was thrown away.** `BannerCarousel` used `widget.banners` only for the
page count and the dots. Each page rendered `_PromoSlide(index: index)`, which built from a
**hardcoded list of three promo tuples** inside the file and never touched
`widget.banners[index].imageUrl`. The admin's image was uploaded, stored, returned by the API and
parsed by Flutter — and then discarded by the widget. Nothing was wrong with the media pipeline.

**Fix.** `_PromoSlide` now takes the `Banner` and renders its image. The previous promotional design
survives as `_PromoFallback`, shown when a banner has no image or its image fails to load, and an
`OtakuSkeleton` covers loading.

**Cache:** no cache-busting strings were added and none are needed. Every upload gets a fresh UUID
filename, so changing a banner produces a *different* URL and Flutter's image cache cannot serve the
old one.

**Verified live with two images:** banner set to image 1 → public API returns image 1 → changed to
image 2 → public API returns image 2 → image 2 serves `200`; `/catalog/home` returns both banners.

## 18.6 Rating window anchored to dispatch, not to the customer's tap — `FIXED`

**Root cause, reproduced against real data.** `markDelivered` ran on the transition into `COMPLETED`
and set `rating_available_at = now() + delay`. In the customer path, `COMPLETED` **is** the moment
the customer taps «نعم، استلمت الطلب» — so the 24-hour clock started from their tap. A query over
recent orders showed it plainly:

```
order | dispatch→complete | complete→ratingAvailable | confirmed by
#69   | 0.2 min           | 24.00 h                  | CUSTOMER
#68   | 0.5 min           | 24.00 h                  | CUSTOMER
#63   | 1.7 min           | 24.00 h                  | CUSTOMER
```

`rating_available_at − delivered_at` was always exactly the configured delay, and `delivered_at` was
always the customer's tap. That is precisely the behaviour that must never happen.

**Fix: move the anchor to the admin's action.** `markDispatched` now sets `dispatched_at` **and**
`rating_available_at` when the order enters `OUT_FOR_DELIVERY`, guarded by `dispatched_at IS NULL`
so re-applying the status cannot move it. `markDelivered` still stamps `delivered_at` on
confirmation but uses `COALESCE(rating_available_at, …)` — it can only fill a window that does not
exist yet (legacy rows), never move one.

This matches the stated rule exactly: dispatched 10:00 with a 24 h rule → window opens 10:00 next
day, whether the customer confirms at 10:30 or never.

**Schema (migration `022`).** `orders_rating_window_pair` and `orders_rating_after_delivery` both
encoded the old assumption — that the window cannot exist before confirmation, and cannot precede it.
Both are dropped and replaced by `orders_rating_after_dispatch`. `dispatched_at` is backfilled from
`order_status_history`, and orders whose reminder has **not** yet been sent are re-anchored so
existing customers benefit; orders already reminded are left alone because the notification has gone.

**Verified against the real services** (`config.orders.ratingDelayHours` varied per scenario):

| Scenario | Rule | Confirmed | window − dispatch | window − confirm | ratingAvailable |
|---|---|---|---|---|---|
| A | 24 h | 0.5 h after dispatch | **24.00 h** | 23.50 h | `false` (correctly locked) |
| B | 24 h | 25 h after dispatch | **24.00 h** | −1.00 h | `true` (immediately) |
| E | 0 h | 1.5 h after dispatch | **0.00 h** | −1.50 h | `true` (immediately) |

`window − dispatch` always equals the rule; `window − confirm` never does. The tap does not move the
clock.

## 18.7 Admin delivery timing (investigation result)

The Admin Dashboard was **not** at fault — it updates status through the same transactional path and
the timestamps were being written correctly. The defect was purely which transition owned the
anchor. Nothing was stale, null, or cached.

Admin now also *shows* the anchor: the order page displays «خروج الطلب للتوصيل» alongside
«تأكيد الاستلام», the reminder presets read «بعد الخروج للتوصيل بـ», and the reminder card appears as
soon as the order is dispatched rather than waiting for confirmation
(`ORDER_NOT_DISPATCHED` replaces `ORDER_NOT_DELIVERED`).

## 18.8 One source of truth (audit)

Searched the whole codebase for duplicated delay logic:

- **`Duration(hours: …)` in `lib/`: none.** No client-side delay arithmetic exists.
- The only rating `24` is `config.orders.ratingDelayHours` (env `ORDER_RATING_DELAY_HOURS`) — the
  legitimate business configuration.
- `24` matches in `admin/src` are antd grid columns, not time.
- Backend gate: `rating_available_at IS NOT NULL AND rating_available_at <= now()` in
  `orderRepo`'s order projection.
- Scheduler: `rating_available_at <= now()` in `ratingReminderJob`.
- Flutter: consumes the server's `ratingAvailable` boolean and renders remaining time from
  `ratingAvailableAt`.

All three read the same persisted column. Disagreement is structurally impossible.

## 18.9 Files changed

- **Backend:** `migrations/022_rating_window_anchored_to_dispatch.sql` (new),
  `migrations/023_media_category_purpose.sql` (new), `repositories/orderRepo.ts`
  (`markDispatched`, `dispatchedAt`, reschedule guard), `services/orderService.ts`,
  `types/index.ts`.
- **Flutter:** `core/design_system/components/cards/anime_category_card.dart`,
  `core/design_system/components/inputs/anime_choice_chip.dart`,
  `features/categories/presentation/screens/category_products_screen.dart`,
  `features/community/presentation/screens/community_screen.dart`,
  `features/home/presentation/widgets/banner_carousel.dart`.
- **Admin:** `types/orders.ts`, `pages/OrderDetailPage.tsx`, `pages/CategoriesPage.tsx`,
  `api/uploadsApi.ts`.
- **Tests:** `tests/order-rating-lifecycle.test.ts` (+6 anchor tests), `tests/helpers.ts`
  (`fastForwardRatingWindow` now shifts all three stamps), `test/category_and_chips_test.dart`
  (new, 9 tests).

## 18.10 API changes

Additive only. Order payloads now include `dispatchedAt`. Upload `purpose` accepts `category`.
New error code `ORDER_NOT_DISPATCHED` replaces `ORDER_NOT_DELIVERED` on the reminder endpoints.
No endpoint added, removed or renamed.

## 18.11 Verification

Backend `npm test` — **115 passing** (was 109; +6 anchor tests).
`flutter analyze` — clean. `flutter test` — **275 passing, 1 pre-existing failure**
(`api_integration_test.dart`, §17.1). Admin `tsc --noEmit` and `npm run build` — clean.
Migrations `022` and `023` applied to the dev database.

## 18.12 Remaining limitations for this batch

- **No visual/on-device confirmation.** All six fixes are verified through the API, the database, the
  real services and widget tests. The Browser pane cannot composite frames here and Flutter web
  renders to canvas, so nothing was seen rendered. Items needing eyes: category image on the card and
  its scrim contrast, header colour match across the three screens, chip legibility in both themes,
  the banner carousel with two real images, and the rating countdown copy. These are added to
  §17.11's manual-verification list.
- **Category colour is still client-derived.** It is now stable and consistent, but the admin cannot
  *choose* a category's colour. If that becomes a requirement it needs a `categories.color` column —
  deliberately not added here, since nothing in the current product asks for it.
- `_categoryIndex` was removed from `category_products_screen`; the screen now keeps the resolved
  `Category` instead, which also gives it access to the category image if a future header wants it.

---

*End of PROJECT_FEATURE_SPEC.md — audit sections above are audit-only; see the implementation log
for post-audit changes.*

---

# STEP 19 — AUTHENTICATION & PRODUCTION SECURITY HARDENING
*2026-08-25 · registration/login root cause · real OTP architecture · SMS boundary · S-2 · S-4 · S-8*

## 19.0 Why new accounts could not register or log in

> **SUPERSEDED (2026-09-12).** The OTP gate described here was replaced by admin approval (`account_requests`). The resumable-registration rule survived. Kept as history. See §2.1.


Three independent defects stacked on the same journey. All three were reproduced against the real
server over HTTP before anything was changed.

**(a) One rate-limit bucket for six endpoints — the primary cause.**
`routes/auth.ts` created a *single* `authRateLimiter()` instance (`RATE_LIMIT_AUTH_MAX=10`, 15 min,
keyed by IP) and shared it across `register`, `verify`, `resend-code`, `login`, `forgot-password`
and `reset-password`. Observed: after **7** registrations from one address, every auth endpoint —
including `login` — returned `429` for 15 minutes. One honest signup costs 2–5 requests, so a
single user with a mistyped code plus one resend consumed half the bucket. Worse, `app.ts` never
set `trust proxy`, so behind nginx or carrier-grade NAT (the normal case on Iraqi mobile networks)
**every user in the country shared one bucket of ten**.

**(b) The account row was created before verification, and the number was then locked.**
`authService.register` inserted the user, then any retry hit
`409 هذا الرقم مسجّل بالفعل`. A user whose SMS was slow, who mistyped, or who closed the app was
permanently unable to finish signing up on that number.

**(c) There was no verification state at all.**
`users` had no verified column. OTP verification wrote nothing durable, and
`authService.login` never consulted it — so an unverified account logged in normally and the OTP
step was decorative. "The account becomes verified only after successful verification" was
unimplemented.

### Fixes
| Cause | Fix |
|---|---|
| (a) shared bucket | Per-purpose limiters; sensitive ones keyed **per (phone + IP)**; `trust proxy` configurable |
| (b) locked number | Unverified rows are *pending registrations* — re-registering resumes them |
| (c) no state | `users.phone_verified_at`; set only by `verifyRegistration`; enforced by `login` |

### Verified end-to-end on the running server (not mocks, not tests)
```
register (new phone)                 → 200, isPhoneVerified:false
login before verifying               → 403 PHONE_NOT_VERIFIED
verify with wrong code               → 400 OTP_INVALID
verify with correct code             → 200, isPhoneVerified:true, token issued
verify again (reuse)                 → 400 OTP_INVALID
login after verifying                → 200
login with wrong password            → 401 (same message as unknown phone)
/auth/me, /cart, /orders with token  → 200, 200, 200
25 registrations from one IP         → 18×200 then 429 (OTP-send bucket only)
   …login during that 429            → 200  ← previously 429, this was the bug
```

## 19.1 Rate limiting

`middleware/error-handler.ts` now exposes four limiters instead of one.

| Limiter | Key | Default | Guards |
|---|---|---|---|
| `authRateLimiter` | IP | 60 / 15 min | flooding only — deliberately wide |
| `loginRateLimiter` | **phone + IP** | 10 / 15 min | password guessing |
| `otpVerifyRateLimiter` | **phone + IP** | 10 / 15 min | code guessing (above the per-code ceiling) |
| `otpSendRateLimiter` | IP | 20 / 15 min | SMS cost / flooding |

IPv6 keys go through `ipKeyGenerator` so a /64 cannot be used to multiply the budget. The
per-**phone** resend ceiling lives in `otpService` and is backed by the database, because it must
survive restarts and hold across multiple server instances behind a load balancer.

`TRUST_PROXY` (default `1` in production, `false` in development) must match the real number of
proxy hops or every client collapses into one bucket again.

## 19.2 OTP lifecycle

> **SUPERSEDED (2026-09-12).** The verification-code lifecycle no longer exists in the build; `otpService`/`verificationRepo` are in `legacy/otp/`. Kept as history. See §2.1.


```
send   → assertSendAllowed (per-phone cooldown + window ceiling, from DB)
       → consumeAllActive (only one live code per phone+purpose)
       → crypto.randomInt(0, 1_000_000), zero-padded to 6   [or the dev code, if explicitly enabled]
       → store bcrypt hash + expires_at
       → SmsProvider.send                                   [or console, in development only]
verify → latestActive → expired? → attempts exhausted?
       → increment attempts BEFORE comparing (a crash cannot buy free attempts)
       → bcrypt.compare → consume on success, and consume on the final failed attempt
```

| Property | Value | Source |
|---|---|---|
| Code space | 6 digits, CSPRNG (`crypto.randomInt`) | `otpService.generateCode` |
| Lifetime | 10 min | `VERIFICATION_CODE_LIFETIME_MINUTES` |
| Attempts per code | 5 | `VERIFICATION_MAX_ATTEMPTS` |
| Resend cooldown | 60 s | `VERIFICATION_RESEND_COOLDOWN_SECONDS` |
| Resend ceiling | 5 per 15 min | `VERIFICATION_MAX_SENDS_PER_WINDOW` / `..._WINDOW_MINUTES` |
| Storage | bcrypt hash only — never plaintext | `verification_codes.code_hash` |
| In API responses | never | — |
| In logs | development only, and only when `DEV_OTP_ENABLED=true` | `otpService` |

Single-use is enforced by `consumed_at`: success consumes, expiry consumes, exhausting attempts
consumes. `latestActive` filters on `consumed_at IS NULL`, so a consumed code cannot be replayed.

### Development vs production OTP
`DEV_OTP_ENABLED=true` is the **only** way to enable the fixed `123456`, and it is impossible in
production: `NODE_ENV=production` + `DEV_OTP_ENABLED=true` **refuses to boot**. Absence of
`NODE_ENV` does *not* enable it — the previous design turned it on by default, so any deployment
that forgot `NODE_ENV` accepted `123456` for every account.

The Flutter "رمز التجربة" hint follows the same rule: shown only in a **debug build** of the
**development** environment, and suppressible with `--dart-define=SHOW_DEV_OTP_HINT=false`. A
release build never hints that a fixed code exists.

## 19.3 SMS provider boundary — **ready, not connected**

> **SUPERSEDED (2026-09-12).** No SMS provider is configured or checked at boot anymore. `services/sms/` is in `legacy/otp/`. Kept as history. See §2.1.


`backend/src/services/sms/index.ts` defines `SmsProvider { name, send({to, message}) }`. The
authentication system knows only this interface; no vendor name appears anywhere else.

| `SMS_PROVIDER` | Behaviour | Production |
|---|---|---|
| `console` | prints to terminal | **refused at boot** |
| `noop` | sends nothing (tests) | **refused at boot** |
| `http` | generic JSON `POST`, fully env-configured | supported |

`http` sends `POST {SMS_BASE_URL}` with `Authorization: Bearer {SMS_API_KEY}`, optional
`X-Api-Secret`, body `{ to, message, sender }`, and an `AbortController` timeout. Non-2xx and
network failures raise `SmsDeliveryError` — never a silent success.

**Verified:** the provider is built from config, issues a real HTTP request with the documented
headers and body, and surfaces a 502 as an error (`sms-http-roundtrip.ts` fixture, two tests).
**Not verified:** delivery through an actual carrier. **No real SMS has been sent.**

Still required before real SMS works:
1. A carrier/aggregator account and a registered sender ID.
2. `SMS_PROVIDER=http`, `SMS_BASE_URL`, `SMS_API_KEY`, `SMS_API_SECRET` (if used), `SMS_SENDER`.
3. Confirm the vendor accepts the `{to, message, sender}` JSON shape and Bearer auth. If it differs
   (form encoding, query auth, XML), add a class in `sms/index.ts` and register it in
   `createSmsProvider` — nothing outside that file changes.
4. Confirm the accepted phone format (the app stores local `07XXXXXXXXX`; many vendors want E.164
   `+9647XXXXXXXX` — the conversion belongs in the provider class).
5. Delivery-failure policy: `register` currently propagates a send failure to the caller.

## 19.4 JWT — S-2 `FIXED`

`insecure_dev_secret_change_me` is gone. `config/index.ts` collects every configuration fault and
throws once at import, so the server **fails fast at startup** rather than serving traffic with a
guessable signing key.

In production `JWT_SECRET` must exist, be ≥ 32 characters, and not be a known placeholder
(`insecure_dev_secret_change_me`, `change_me_generate_a_long_random_hex_string`, `secret`,
`changeme`). Development falls back to `development_only_jwt_secret_do_not_use_in_production` —
named so it can never be mistaken for, or silently promoted to, a production secret.

Tokens carry `{ sub, role, phone, tv }` and expire per `JWT_EXPIRES_IN` (was hardcoded `7d`,
ignoring the setting). Existing sessions were **not** invalidated: tokens without `tv` are treated
as version `0`, which is the column default.

## 19.5 DATABASE_URL `FIXED`

Production requires `DATABASE_URL`; it is parsed and rejected unless it is a `postgres://` URL with
a host and a database name. Development and test keep their local defaults. Previously a production
box with no `DATABASE_URL` silently connected to a hardcoded localhost URL with a hardcoded
password.

## 19.6 Admin seed `FIXED`

`admin123` is removed. `scripts/seed.ts` creates an admin **only** when both `SEED_ADMIN_PHONE` and
`SEED_ADMIN_PASSWORD` are set; the password must be ≥ 12 characters and **is never printed** (the
old code logged `Admin user: 07700000000 / admin123` into every deploy log). Seeding a production
database additionally requires `ALLOW_PRODUCTION_SEED=true`.

**2026-09-12 — E.164 fix.** The admin step moved to `scripts/seedAdmin.ts` and now runs the phone
through `normalizeIraqiPhone` before inserting. Until then it validated `^07\d{9}$` and inserted the
local form, which migration 037's `users_phone_check` (E.164) rejected — no admin could be seeded on
any post-037 database. `SEED_ADMIN_PHONE` accepts any Iraqi mobile form and is stored as `+9647…`;
the constraint is unchanged. Proved in-process by `tests/seed-admin.test.ts` (insert → login → admin
route) and by a real `db:seed` run against the dev database.

Test code uses its own local constant in `tests/helpers.ts` — a test fixture, not a product default.

## 19.7 Token revocation — S-8 `FIXED`

**The problem:** `authenticate` verified the signature and nothing else. Suspending an account
stopped new logins but left every already-issued token working on every protected route for up to
seven days. Only `/auth/me` rejected it, and only because it happened to read the database.

**The mechanism** (smallest change that fits the existing stateless-JWT design):
- `users.token_version INTEGER NOT NULL DEFAULT 0`; tokens carry it as `tv`.
- `authenticate` performs one primary-key lookup (`findAuthState`: `is_active`, `token_version`,
  `role`, `phone`) and rejects on `is_active = false` (`403 ACCOUNT_SUSPENDED`) or on
  `tv ≠ token_version` (`401 SESSION_REVOKED`).
- `role` and `phone` are read from the row, not the token, so a role change applies immediately.

`token_version` is incremented on suspension, password reset, password change, and when a pending
registration is overwritten. Password change returns a fresh token so the acting device stays
signed in while its other sessions drop.

Both clients now end the session on `401` **or** on `403 ACCOUNT_SUSPENDED`, and *only* that 403 —
a permission-denied 403 or `PHONE_NOT_VERIFIED` must not log anyone out
(`api_client.dart#_endsSession`, `admin/src/api/client.ts`).

Cost: one indexed lookup per authenticated request. Accepted deliberately — without it, "suspend"
does not suspend.

## 19.8 avatarUrl — S-4 `FIXED`

Previously `updateProfileSchema` accepted any `https://…`, so a user could store an origin they
control and have it fetched by every viewer of their profile — leaking viewer IPs and user-agents,
with content swappable after saving.

Now the value must be a relative `/uploads/…` reference **and** resolve to a row in `media_files`
(`authService.assertOwnedAvatar`), mirroring `reviewsService.assertOwnedPhoto`. `null` still clears
the avatar. The relative-URL representation from the media batch is preserved — nothing external is
accepted, and no absolute origin is stored.

## 19.9 Database changes — `024_auth_hardening.sql`

| Change | Note |
|---|---|
| `users.phone_verified_at TIMESTAMPTZ` | verification state |
| backfill `= created_at` for existing rows | existing users keep working; the gate applies onward |
| `users.token_version INTEGER NOT NULL DEFAULT 0` | revocation |
| `idx_verification_codes_phone_created` | serves the resend-window count |

Additive only. No column or table was dropped or renamed.

## 19.10 API changes

| Endpoint | Change |
|---|---|
| `POST /auth/register` | resumes unverified registrations; `409 PHONE_TAKEN` only for verified |
| `POST /auth/login` | `403 PHONE_NOT_VERIFIED` (+ resend) for unverified; `403 ACCOUNT_SUSPENDED` |
| `POST /auth/verify` | sets `phone_verified_at`; typed codes `OTP_INVALID` / `OTP_EXPIRED` / `OTP_ATTEMPTS_EXCEEDED` |
| `POST /auth/resend-code` | uniform response whether or not the number exists; `429 OTP_RESEND_COOLDOWN` / `OTP_RESEND_LIMIT` |
| `POST /auth/forgot-password` | uniform response whether or not the number exists |
| `PATCH /auth/me` | `400 INVALID_AVATAR_URL` for non-owned references |
| `PATCH /auth/me/password` | now returns `{ token, user }` (other sessions are revoked) |
| all protected routes | `403 ACCOUNT_SUSPENDED` / `401 SESSION_REVOKED` |
| `PublicUser` | gains `isPhoneVerified: boolean` |

**Breaking for clients:** `PATCH /auth/me/password` returns a body where it returned `null`. The
Flutter client ignores it, so nothing breaks today, but a client that stores the old token will
start getting `401 SESSION_REVOKED` — it should adopt the returned token.

## 19.11 Required production environment

```bash
NODE_ENV=production
JWT_SECRET=<openssl rand -hex 32>        # ≥32 chars, not a placeholder — boot fails otherwise
DATABASE_URL=postgres://user:pass@host:5432/db   # boot fails if missing/invalid
TRUST_PROXY=1                            # MUST match the real proxy hop count
SMS_PROVIDER=http
SMS_BASE_URL=https://<vendor>/send
SMS_API_KEY=<key>
SMS_API_SECRET=<secret, if the vendor uses one>
SMS_SENDER=<registered sender id>
# DEV_OTP_ENABLED must be absent or false — true refuses to boot in production
```
Optional: `VERIFICATION_*` (code lifetime/attempts/resend), `RATE_LIMIT_*`, `JWT_EXPIRES_IN`,
`SEED_ADMIN_PHONE`/`SEED_ADMIN_PASSWORD` (+ `ALLOW_PRODUCTION_SEED=true`).

## 19.12 Tests

`backend/tests/auth-security.test.ts` — 40 tests: full new-account journey, verification gate,
resumable abandoned registration, no-duplicate-users, credential rejection without enumeration,
invalid/expired/reused OTP, attempt ceiling, resend cooldown and window ceiling, non-enumerating
resend and forgot-password, code randomness, JWT_SECRET (missing / placeholder / too short / valid),
DATABASE_URL (missing / invalid / valid), dev-OTP behaviour in development / production / with
`NODE_ENV` absent, SMS provider construction and a real HTTP round-trip plus failure surfacing,
suspension revocation across `/auth/me` `/cart` `/orders`, unaffected bystanders, reactivation,
password-change revocation, avatar validation (external / unowned / owned / clear), and seed safety.

Config-dependent cases run in child processes with `DOTENV_CONFIG_PATH` pointed at an empty file —
otherwise `dotenv` reloads the developer's `.env` and "the secret is missing" tests silently pass
with the secret present, testing nothing.

`test/auth_revocation_contract_test.dart` — 4 tests: `403 ACCOUNT_SUSPENDED` and `401` end the
session; permission-denied `403` and `PHONE_NOT_VERIFIED` do not.

| Suite | Result |
|---|---|
| Backend `npx vitest run` | **155 passed** (115 pre-existing + 40 new) |
| Flutter `flutter test` | **279 passed, 1 failed** — pre-existing catalog data gap, see below |
| `flutter analyze` | clean |
| Admin `npm run build` (`tsc -b` + vite) | clean |

## 19.13 Known issues and limitations

1. **`api_integration_test.dart` "أقسام الإكسسوارات والحقائب" fails — pre-existing, unrelated.**
   It asserts every subcategory of «إكسسوارات» has products; the dev database has **0** products in
   «ميداليات» (and in «قلائد», «أساور», «إكسسوارات أخرى», «ساعة يد / ساعة جيب»). A catalog-content
   gap, not an auth defect; left alone as out of scope for this batch.
2. **No real SMS has been sent.** See §19.3.
3. **Phone-number format for the vendor.** Codes are sent to the stored local format; E.164
   conversion, if required, belongs in the provider class.
4. **Rate-limit state is per-process** (`express-rate-limit` memory store). With several instances
   the effective ceiling multiplies by instance count. The per-phone OTP ceilings are DB-backed and
   unaffected; move the HTTP limiters to a shared store if the API is scaled horizontally.
5. **Suspension costs one DB lookup per authenticated request.** Deliberate; add a short-TTL cache
   only if profiling shows it matters.
6. **`register` surfaces SMS delivery failure to the user.** Reasonable while the provider is
   synchronous; revisit if the vendor is flaky.

---

# STEP 20 — PRODUCT MAPPER CONSOLIDATION (B-1 / B-2)
*2026-08-25 · one canonical product representation across every surface*

## 20.0 Root cause

**Five different functions built "a product", each forgetting different fields.**

The product contract was never defined in one place. Every surface that needed to return a product
wrote its own object literal, and each author included whatever that screen happened to need at the
time. The result was a product that was discounted on one screen and full-price on another.

| # | Mapper | Location | Fields dropped |
|---|---|---|---|
| 1 | `mapProduct` | `catalogRepo.ts` | — complete — |
| 2 | discover mapper | `catalogService.getHome` (inline) | `deliveryPromoAmount`, `isActive` |
| 3 | detail mapper | `catalogService.productDetail` (inline) | `deliveryPromoAmount`, `isActive` |
| 4 | `shapeProductImages` | `favoritesRepo.ts` | `previousPrice`, `discountPercent`, `hasDeliveryPromo`, `deliveryPromoAmount`, `isActive`, `franchiseIds` |
| 5 | `CartItem.fromJson` | `lib/features/cart/.../cart_item.dart` | **dead code** — read `json['product']`, a key the API has never sent |

Mappers 1–3 each carried **their own copy of the discount formula**
(`Math.round(((previousPrice - price) / previousPrice) * 100)`) — three chances to drift.

**Why it was invisible.** Nothing ever threw. `Product.fromJson` in Flutter reads a missing field as
`null` / `0`, and the card deliberately hides the delivery-promo line when the amount is `0`
(`_deliveryPromoLabel` returns `null` unless `amount > 0`). So a dropped field did not produce an
error, a warning, or a log line — it produced a silently missing badge on one screen.

### Reproduced before the fix (same product, real API, real HTTP)

```
SURFACE           prevPrice  disc%  hasPromo  promoAmt
catalog list          20000     25      True      2500
product detail        20000     25      True   MISSING   ← B-2
home offers           20000     25      True      2500
home selected         20000     25      True      2500
home discover         20000     25      True   MISSING   ← B-2
search                20000     25      True      2500
favorites           MISSING MISSING   MISSING   MISSING   ← B-1
```

## 20.1 Canonical mapper

**`catalogRepo.mapProduct` is the single source of truth**, chosen because it was already the only
complete one and already served the highest-traffic paths (`/catalog/products`, search, offers,
selected, and every admin product route). Adopting it changed *no* response that was already
correct — the four working surfaces were byte-identical before and after.

It is now exported alongside the SQL fragments the mapping depends on:

| Export | Purpose |
|---|---|
| `mapProduct(row)` | the only product representation; derives `discountPercent` from the two prices |
| `PRODUCT_RELATION_COLUMNS(prefix)` | the `images` + `franchise_ids` subqueries `mapProduct` requires |
| `SELECT_WITH_IMAGES(prefix)` | full product `SELECT` built on the above |

Two repository methods absorbed the SQL that previously lived in the service layer, so that query
and mapping stay together:

- `productRepo.listDiscover(db, seed, limit)` — the stable-random "discover" list.
- `productRepo.findDetailById(db, id)` — `mapProduct` plus `options`, the one legitimate difference
  between detail and list.

## 20.2 Files modified

| File | Change |
|---|---|
| `backend/src/repositories/catalogRepo.ts` | exported `mapProduct`, `PRODUCT_RELATION_COLUMNS`, `SELECT_WITH_IMAGES`; added `listDiscover`, `findDetailById` |
| `backend/src/services/catalogService.ts` | deleted both inline mappers and their SQL; delegates to the repo |
| `backend/src/repositories/favoritesRepo.ts` | deleted `shapeProductImages`; uses `SELECT_WITH_IMAGES` + `mapProduct` |
| `lib/features/cart/domain/entities/cart_item.dart` | removed dead `CartItem.fromJson` |
| `backend/tests/product-contract.test.ts` | **new** — cross-surface contract suite |
| `test/product_promotion_contract_test.dart` | **new** — client model + card rendering |
| `test/api_integration_test.dart` | added a live cross-surface promotion test |

## 20.3 APIs affected

No breaking change: every affected response **gained** fields, none lost any, and no field changed
type or meaning.

| Endpoint | Change |
|---|---|
| `GET /api/favorites` | now returns `previousPrice`, `discountPercent`, `hasDeliveryPromo`, `deliveryPromoAmount`, `isActive`, `franchiseIds`, `createdAt`, `updatedAt` |
| `GET /api/catalog/products/:id` | now returns `deliveryPromoAmount`, `isActive`, `createdAt`, `updatedAt` |
| `GET /api/catalog/home` → `discover[]` | now returns `deliveryPromoAmount`, `isActive`, `createdAt`, `updatedAt` |
| `/catalog/products`, `/catalog/products/search`, home `offers`/`selectedProducts`, all `/admin` product routes | **unchanged** — already canonical |

## 20.4 Verified after the fix (same product, real API)

```
SURFACE           prevPrice  disc%  hasPromo  promoAmt   price  stock
catalog list          20000     25      True      2500   15000      7
product detail        20000     25      True      2500   15000      7
home offers           20000     25      True      2500   15000      7
home selected         20000     25      True      2500   15000      7
home discover         20000     25      True      2500   15000      7
search                20000     25      True      2500   15000      7
favorites             20000     25      True      2500   15000      7
discover: 10 products, 0 with missing fields
```

Verified per requirement: normal price, sale price (`previousPrice` → `price`), promotion flags
(`isOffer` / `isSelected`), discount amount (`previousPrice − price`), discount percentage
(server-derived), `deliveryPromoAmount`, promotion badges (`−25٪` rendered by `_badgeLabel`),
availability (`stock`, `isActive`), and category information (`categoryId`, `subcategoryId`).

## 20.5 Discount formula — one place only

`discountPercent` is derived inside `mapProduct` and nowhere else. It is never accepted as input.
Two independent guards back it:

- `products_previous_price_higher` — the database rejects `previous_price <= price`, so a negative
  or zero discount cannot exist as data.
- `mapProduct` returns `null` unless `previousPrice > price`, so no badge renders without a real
  discount.

Flutter never computes a discount: `Product.hasDiscount` only tests presence and ordering of
server-supplied values, and `discountedPrice` is simply `price`.

## 20.6 The cart line is deliberately not a product

`cartRepo.mapLine` stays a separate shape — it models a cart *line* (`unitPrice`, `lineTotal`,
`quantity`, `optionValue`), not a catalogue product. It carries `hasDeliveryPromo` and
`deliveryPromoAmount` because checkout needs them, and a test asserts those match the catalogue
values exactly. The cart UI renders no discount badge, so no promotion field is missing in practice.
Left as-is deliberately: unifying it would mean embedding a full product in every cart line, which
is a larger architectural change than this batch calls for.

## 20.7 Tests

`backend/tests/product-contract.test.ts` — 5 tests:
required-field contract across all 7 product surfaces (aggregating every gap in one failure rather
than stopping at the first); literal value equality of all promotion fields across those surfaces;
the discover list's contract for *all* its products regardless of the random slice; server-derived
discount (absent `previousPrice` → `null` percent, and the DB constraint proven to reject an
inverted price); and cart-line promo parity with the catalogue.

`test/product_promotion_contract_test.dart` — 5 tests: the client model parses every promotion
field; a stripped payload degrades silently (documenting *why* the bug was invisible); the card
renders the `−25٪` badge and the delivery-promo line; the line disappears when the amount is
missing (the exact pre-fix symptom); no badge without a previous price.

`test/api_integration_test.dart` — live cross-surface promotion test through the real Flutter data
layer against the running server. It **skips** unless the dev catalogue contains a product with both
a previous price and a delivery promo; create one from the admin dashboard to exercise it.

| Suite | Result |
|---|---|
| Backend `npx vitest run` | **160 passed** (155 + 5 new) |
| Flutter `flutter test` | **285 passed, 1 failed** — the pre-existing catalog data gap (§19.13.1) |
| `flutter analyze` | clean |
| Admin `npm run build` | clean |

## 20.8 Remaining issues

1. **`Product.categoryName` and `Product.subcategory` are never populated by any catalogue
   endpoint.** The Flutter model reads them but no product query joins `categories` /
   `subcategories`; only `reviewsRepo` emits `categoryName`. No screen currently displays them (the
   category screen receives its title through route arguments), so nothing is visibly broken. Now
   that mapping is centralised this is a one-place change — but it adds a join to every product
   query, so it is left as a deliberate decision rather than folded into a bug-fix batch.
2. **The cart line remains a distinct shape** — see §20.6.
3. **`api_integration_test.dart` "أقسام الإكسسوارات والحقائب" still fails** — the pre-existing
   catalogue content gap documented in §19.13.1, unrelated to mapping.
4. **Response payloads grew slightly** for favorites, detail and discover (`createdAt`, `updatedAt`,
   `franchiseIds`, `isActive` now included). Consistency was judged worth more than the few bytes;
   trimming would mean reintroducing per-surface shapes, which is the defect this batch removed.

---

# STEP 21 — ADMIN DASHBOARD EXPANSION
*2026-08-25 · points visibility · birthday management · notifications · banners · lifecycle CRUD · business configuration*

Everything below reuses the systems that already existed. No second points ledger, no second
birthday field, no second notification system, no second settings table, no new database tables.

## 21.1 Points visibility — `IMPLEMENTED`

| Endpoint | Returns |
|---|---|
| `GET /admin/customers/:id/points` | `customer` (id, username, phone, isActive, createdAt), `balance`, `ledger[]` with `label`, `amount`, `reason`, `orderId`, `reviewId`, `createdAt` |
| `GET /admin/points/summary` | `totalInCirculation`, `totalAwarded`, `totalRevoked`, `ledgerEntries`, `customersWithPoints`, `byReason[]`, `topBalances[]` |

Both read `points_ledger` through the existing `pointsRepo`. The balance stays derived
(`SUM(amount)`) — there is still no stored balance column that could drift.

**What is deliberately not exposed:** addresses, order contents, and every other column of the
customer record. A test asserts the customer object has exactly five keys.

**Read-only, deliberately.** No manual grant endpoint exists. Every ledger row corresponds to a real
event and is protected by a unique index (`uq_points_order_received`, `uq_points_review`) that makes
double-awarding impossible. A hand-written grant has no event to key on, so it would break that
guarantee and make balances unexplainable. Tests assert `POST /admin/customers/:id/points` is not a
route.

**UI:** `PointsPage` (totals, distribution by reason, top balances, per-customer ledger modal) plus a
«النقاط» column on `CustomersPage` opening the same ledger.

## 21.2 Birthday management — `IMPLEMENTED`

The page and endpoint already existed; this batch added **registration status** and a filter:

`GET /admin/customers/birthdays?filter=registered|pending|all` — `pending` lists customers who are
*eligible* (≥1 completed order) but have not registered, which is the question the previous
registered-only view could not answer. Each row carries `isRegistered` (derived from `birth_day`,
not a new column), `birthdaySetAt`, `completedOrders`, `discountUsedThisYear`, `isActive`.

### The "asked once" rule — verified, not assumed

The rule is enforced in SQL, not in the client:

```sql
UPDATE users SET birth_day = $2, birth_month = $3, birthday_set_at = now()
 WHERE id = $1 AND birth_day IS NULL AND birth_month IS NULL
```

Because the authoritative state is a column on `users` and the app asks the server
(`GET /birthday` → `hasBirthday`) rather than reading local storage, the behaviour survives logout,
reinstall, and device change by construction — there is nothing on the device to lose.

**Verified end-to-end against the running server** (§21.9).

## 21.3 Admin notifications — `IMPLEMENTED`

| Endpoint | Supports |
|---|---|
| `GET /admin/notifications` | `page`, `limit`, `type`, `userId`, `read` |
| `GET /admin/notifications/stats` | `total`, `unread`, `recipients`, `byType[]` |

Both go through the existing `notificationRepo` against the same `notifications` table the app reads.

**Read-only for notifications.** There is no admin route to mark a customer's notification read —
"read" is state the recipient owns, and forging it corrupts their unread counter without them ever
opening the message. A test asserts that route does not exist.

**Reminder controls** reuse the endpoints that already existed (`PATCH /admin/orders/:id/reminder`,
`POST /admin/orders/:id/reminder/send-now`) and are surfaced on the same page: current
`ratingAvailableAt`, whether the reminder was already sent, editing the timing, and sending now.

**Duplicate protection is unchanged and verified.** Both the scheduler and "send now" write
`rating_reminder_sent_at` inside the same atomic statement that inserts the notification, so whoever
marks the row first wins. Verified live: first send succeeded, second returned
`REMINDER_ALREADY_SENT`, and the database held exactly one rating reminder for that order.

## 21.4 Banners — pipeline verified, two real defects fixed

**The image pipeline works and was verified end-to-end before any change** (§21.9). The root cause of
the historical complaint was fixed in §18.5 (the carousel discarded the banner data).

Two genuine defects were found while verifying and are now fixed:

**(a) `POST`/`PATCH` returned a different shape from `GET`.** Create and update returned the raw
database row (`image_url`, `destination_type`, `is_active`) while the list returned camelCase. A
single exported `toBannerDto` in `storefrontRepo.ts` is now used by all three. Same defect class as
the product mappers in §20, on another table.

**(b) [CRITICAL] Editing a banner's image silently erased its destination.** `updateBanner` parsed
with `adminBannerSchema.partial()`, and **Zod's `.partial()` does not remove `.default()`** — so an
absent `destinationType` was filled with `'none'`. Changing only the image reset the destination to
`none` while leaving `destination_value` populated: a broken banner in an internally inconsistent
state, with no error. A dedicated `adminBannerUpdateSchema` with no defaults now backs `PATCH`, so an
absent field means "unchanged" as PATCH requires. Regression-tested.

`title` and `destinationType` were already editable and listed in the admin UI; both are covered by
the shape tests. Flutter still ignores them (bug **B-10**, unchanged — no destination-navigation
architecture exists yet, and inventing one was out of scope).

## 21.5 Lifecycle CRUD — `IMPLEMENTED`

> **2026-09-26 — STEP 59 (CA-18):** deactivating a category or subcategory hides the section only;
> products, their stock, carts and orders are untouched — no cascade (§59.7).

| Endpoint | Guard |
|---|---|
| `DELETE /admin/categories/:id` | `409 CATEGORY_HAS_DEPENDENTS` if any product or subcategory references it |
| `PATCH /admin/subcategories/:id` | name / sortOrder / isActive (parent category is immutable) |
| `DELETE /admin/subcategories/:id` | `409 SUBCATEGORY_HAS_DEPENDENTS` if any product references it |
| `DELETE /admin/governorates/:id` | `409 GOVERNORATE_HAS_DEPENDENTS` if any order or delivery zone references it |

**Nothing cascades.** A deleted product would vanish from closed orders and from customers' carts; a
deleted governorate would tear a hole in a settled financial record. Each handler counts dependents
first and refuses with a message naming what blocks the deletion, so the admin can move the items or
deactivate instead. Verified live: the guards refused, and the dependent row counts were identical
before and after.

Franchise CRUD was already complete and was not rewritten. Its image field was verified through the
full path — admin upload → `franchises.image_url` → `GET /admin/franchises` → served `200`.

## 21.6 Business configuration — `IMPLEMENTED`

Extends the existing `store_settings` key/value table and its `SETTING_KEYS` allowlist. **No new
table.** Five keys were added:

| Key | Default (current production value) | Range |
|---|---|---|
| `points_order_received` | 20 | 0–10000 |
| `points_review_approved` | 1 | 0–10000 |
| `points_review_with_photo` | 5 | 0–10000 |
| `birthday_discount_percent` | 5 | 0–100 |
| `order_rating_delay_hours` | 24 | 0–720 |

`businessConfigService` is the only place that converts, validates, and falls back. Two distinct
behaviours, deliberately:

- **Reading** falls back silently to the code default when a stored value is missing or corrupt — a
  bad row must never drop an order or block a points award.
- **Writing** rejects with a message. An admin who typed `500%` must see the rejection, not believe
  they saved something the system quietly ignored.

Clearing a field (empty or `null`) restores the default; the API distinguishes `value` (what is
stored, `null` = unset) from `effectiveValue` (what runs now), so the admin can tell "set to 20" from
"unset, so 20".

**Deployment is behaviour-neutral:** until an admin edits something, every key is unset and every
value is the constant that was already in the code.

### What stays out, and why

`bcrypt` rounds, JWT lifetime, OTP lifetime and attempt ceiling, rate limits, and upload caps remain
in code/environment. These are security parameters — exposing them as ordinary commercial settings
would make weakening the system a one-click operation from a browser. A test asserts no key matching
`jwt`, `bcrypt`, `otp`, `rate_limit`, or `upload` appears in the business settings response.

`LOW_STOCK_THRESHOLD`, `MAX_COLLECTIONS_PER_USER`, and `COMMUNITY_LIMIT` were also left alone: they
are operational/UI tuning, not commercial levers, and moving every constant into the database was
explicitly out of scope.

### [CRITICAL] Points history is never rewritten

`points_ledger.amount` stores the amount awarded **at the moment of the award**. Configuration is
read at award time only, and the balance is `SUM(amount)` over rows that already exist. Raising
`points_review_approved` from 1 to 5 therefore leaves every prior row at 1.

Verified live: a customer with a 1-point row had the setting changed to 5, then received a new award.
The old row stayed at 1, the new row was 5, and the balance became 6 — not 10.

### [CRITICAL] Rating countdowns are never restarted

`order_rating_delay_hours` feeds the *existing* rating lifecycle; no second mechanism was added. The
value is read when a status transition occurs and written into `orders.rating_available_at` at that
moment. Both writers are already guarded — `markDispatched` by `WHERE dispatched_at IS NULL` and
`markDelivered` by `COALESCE(rating_available_at, …)` — so a persisted timestamp is never rewritten.

**Defined behaviour: newly dispatched/completed orders use the current value; existing orders keep
the timestamp they already have.** The scheduler reads the same column, so it cannot disagree with
what the app shows. Covered by a test that changes the setting and asserts an existing order's
`rating_available_at` is byte-identical.

## 21.7 Database changes

**None.** No migration was added in this batch. `store_settings` gained rows (created on first write
by the existing upsert), not columns; every other feature reads tables that already existed.

## 21.8 Tests

`backend/tests/admin-dashboard.test.ts` — **31 tests**: authorization (401 without a token, 403 for a
customer, on every new route including writes); points (ledger with reasons, exposed-field whitelist,
404 for unknown customer, summary derived from the ledger, no mutation route); notifications
(filter by type / user / read state, pagination without overlap, stats, no admin mark-read route);
lifecycle (409 with dependents + dependent counts unchanged, successful delete when empty,
subcategory patch/delete); business settings (defaults when unset, persistence, invalid values
rejected, clearing restores default, corrupt stored value falls back, no security keys present,
**points history immutable across a config change**, **existing `rating_available_at` unchanged**);
banners (identical key set across POST/PATCH/GET, **image-only PATCH preserves destination**, public
feed shape).

| Suite | Result |
|---|---|
| Backend `npx vitest run` | **191 passed** (160 + 31 new) |
| Backend `tsc --noEmit` | clean |
| Flutter `flutter test` | **284 passed, 1 skipped, 1 failed** — the pre-existing catalog data gap (§19.13.1) |
| `flutter analyze` | clean |
| Admin `tsc -b` | clean |
| Admin `vite build` | clean |

**The admin React app still has no test runner** — by decision, behavioural coverage for the new
admin functionality lives in the backend suite where it exercises the real endpoints. Adding Vitest +
React Testing Library remains open (§21.11).

## 21.9 Real end-to-end verification

Run against the development server and database, not mocks.

**Points.** Real customer; award written at the effective config value (1); admin endpoint returned
`balance=1`, `reason`, `createdAt`, and exactly the five whitelisted customer keys; config changed to
5; new award taken at 5; **old row still 1, balance 6**.

**Birthday.** Status before any order: `unlocked=false`. Real order created and driven
`CONFIRMED → PREPARING → OUT_FOR_DELIVERY → COMPLETED` through the admin API; 20 points auto-awarded.
Birthday registered → `birth_day=14, birth_month=8, birthday_set_at` present. Admin page showed
`registered=true, 14/8, completedOrders=1`. Second order created → `hasBirthday` still true, prompt
not shown; changing it refused with `BIRTHDAY_ALREADY_SET`. Fresh login (new token) → still
`hasBirthday=true, 14/8`, prompt not shown.

**Notifications.** Three real notifications produced by the order flow appeared in admin; type filter,
user filter, read/unread filter, and pagination (`page1: 2 items hasMore=true`, total 3) all correct.
Reminder timing edited (`delayHours=2` moved `ratingAvailableAt`); "send now" succeeded; second
"send now" refused with `REMINDER_ALREADY_SENT`; database held **exactly one** rating reminder.
(The order also carries a separate `receiptReminder`-typed "order received" notification — a
different message that shares the type; see §21.11.)

**Banners.** Upload → create with title + category destination → POST/PATCH/GET all returned the same
seven camelCase keys → image changed → public `/catalog/home` returned the new URL → image served
`200 image/png`. After the fix, an image-only PATCH left `destinationType=category` and its value
intact.

**Lifecycle.** Category with 7 products → `409`, products before/after both 7. Empty category →
deleted, 0 rows remain. Subcategory patch → 200; delete with 3 products → `409`. Governorate with 64
orders → `409`, orders before/after both 64. Empty governorate → deleted.

**Business settings.** Valid write 200 and persisted (`value=12, effective=12, default=5,
usingDefault=false`); invalid `500` rejected with a range message; clearing restored all five keys to
`usingDefault=true` with effective values 20 / 1 / 5 / 5 / 24.

**Franchise media.** Upload → `franchises.image_url` → `GET /admin/franchises` → served `200`.

## 21.10 Files modified

**Backend:** `repositories/settingsRepo.ts`, `repositories/pointsRepo.ts`,
`repositories/notificationsRepo.ts`, `repositories/catalogRepo.ts`, `repositories/storefrontRepo.ts`,
`repositories/userRepo.ts`, `services/businessConfigService.ts` *(new)*, `services/adminService.ts`,
`services/orderService.ts`, `services/reviewsService.ts`, `services/pointsService.ts`,
`controllers/adminController.ts`, `controllers/adminExtrasController.ts`, `validators/admin.ts`,
`routes/admin.ts`, `tests/admin-dashboard.test.ts` *(new)*.

**Admin:** `types/points.ts`, `types/notifications.ts`, `types/businessSettings.ts` *(all new)*,
`types/birthdays.ts`, `api/pointsApi.ts`, `api/notificationsApi.ts`, `api/businessSettingsApi.ts`
*(all new)*, `api/customersApi.ts`, `api/categoriesApi.ts`, `api/governoratesApi.ts`,
`pages/PointsPage.tsx`, `pages/NotificationsPage.tsx` *(both new)*,
`components/BusinessSettingsCard.tsx` *(new)*, `pages/BirthdaysPage.tsx`, `pages/CustomersPage.tsx`,
`pages/CategoriesPage.tsx`, `pages/GovernoratesPage.tsx`, `pages/SettingsPage.tsx`, `App.tsx`,
`layouts/nav.tsx`.

**Flutter:** none. No Flutter behaviour changed in this batch.

## 21.11 Remaining limitations

1. **Two different notifications share the `receiptReminder` type** — the "order received"
   confirmation and the "rate your order" reminder. Filtering by that type in admin returns both.
   Separating them needs a new enum value (migration + Flutter `NotificationType`), which was out of
   scope for a batch told not to touch the notification system.
2. **The admin React app has no test runner** (§21.8).
3. **Banner `title` / `destinationType` are still ignored by Flutter** (B-10) — storing and editing
   them works; acting on them needs a destination-navigation architecture that does not exist yet.
4. **No manual points adjustment** — deliberate (§21.1). If the business ever needs goodwill grants,
   it needs a designed event type with its own idempotency key, not a free-form amount field.
5. **`points_ledger.reason='manual'`** is still only reachable by direct SQL.
6. **Business config is read per call** (one small query per award / order transition). Fine at
   current volume; add a short-TTL cache if it ever shows up in profiling.
7. **`api_integration_test.dart` "أقسام الإكسسوارات والحقائب" still fails** — the pre-existing
   catalog content gap of §19.13.1, unrelated to this batch.

---

# STEP 22 — MEDIA PIPELINE AUDIT (ALL IMAGE TYPES)
*2026-08-25 · one representation, end to end · two real defects fixed*

## 22.0 Scope and method

Every column that can hold a media reference was enumerated from
`information_schema`, then every pipeline was traced end to end:
admin upload → storage driver → database → API → client model → resolver → image widget → cache.

**Media columns (8).** `banners.image_url`, `categories.image_url`, `franchises.image_url`,
`media_files.url`, `order_items.image_url`, `product_images.url`, `reviews.photo_url`,
`users.avatar_url`.

**`subcategories` has no image column** — "subcategory images" do not exist in this schema. The admin
subcategory form carries a name and sort order only. Nothing was added; the gap is noted, not invented.

## 22.1 Stored representation — audited, correct

Counted across the development database:

| Column | rows | empty | `/uploads/…` | absolute | other |
|---|---|---|---|---|---|
| `banners.image_url` | 2 | 0 | 2 | 0 | 0 |
| `categories.image_url` | 6 | 4 | 2 | 0 | 0 |
| `franchises.image_url` | 1 | 1 | 0 | 0 | 0 |
| `media_files.url` | 39 | 0 | 39 | 0 | 0 |
| `order_items.image_url` | 84 | 2 | 8 | 74 | 0 |
| `product_images.url` | 23 | 0 | 2 | 21 | 0 |
| `reviews.photo_url` | 4 | 1 | 1 | 2 | 0 |
| `users.avatar_url` | 98 | 94 | 3 | 1 | 0 |

**Zero rows anywhere contain an absolute URL pointing at this server's own `/uploads/`** — the defect
migration 021 removed has not returned through any write path. The remaining absolutes are external
hosts (`placehold.co` seed data, plus `img.test` / `cdn.test` / `x` left by test runs against the dev
database); `resolveMediaUrl` passes full external URLs through unchanged, by design.

## 22.2 URL builders — audited, single per layer

| Layer | Builder | Call sites |
|---|---|---|
| Backend | `LocalDiskStorage.save` → `${publicPath}/${storageKey}` | the only writer of a media reference |
| Flutter | `resolveMediaUrl` / `resolveMediaUrls` (`core/network/media_url.dart`) | 7 entity `fromJson`s |
| Admin | `resolveMediaUrl` (`utils/media.ts`) | 11 display sites |

`config.publicBaseUrl` is not used to build any stored reference. No layer has a second, competing
builder. Every `Image.network` call site in Flutter (8 of them) receives an already-resolved URL from
an entity; none concatenates a URL inline.

## 22.3 [CRITICAL] Defect 1 — the resolved avatar URL was persisted to the device

`User.fromJson` resolved `avatarUrl` into an **absolute** URL, and `User.toJson` wrote that absolute
value back. `AuthCubit` persists `jsonEncode(user.toJson())` into secure storage at three call sites.

**This is exactly the bug migration 021 removed from the database, reintroduced in the Flutter cache
layer** — and worse, because it lives on the device and survives restarts. A session saved on the
Android emulator stored `http://10.0.2.2:4000/uploads/avatar/…`; opened later on a real device, a
staging build, or production, that origin is unreachable and the avatar is permanently broken until
the session is cleared.

Reproduced before the fix:

```
toJson()['avatarUrl'] → 'http://10.0.2.2:4000/uploads/avatar/2026/08/abc.png'
after switching origin to staging, restored avatarUrl → still 10.0.2.2
```

**Fix.** `User` now stores `avatarRef` — the reference exactly as the server sent it — and exposes
`avatarUrl` as a **computed getter** that resolves against the origin in force *at read time*.
`toJson` persists `avatarRef`. Nothing resolved is ever written to disk, and a restored session
follows whatever origin the app is running against now. Widgets are unchanged: they still read
`user.avatarUrl`.

## 22.4 [CRITICAL] Defect 2 — the media origin could drift from the API base

`_mediaOrigin` was set once from `AppConfig` at DI time, while `ApiClient` can be constructed with an
arbitrary `dio` base URL. When the two disagree, **the API works and only images fail** — a
particularly hard failure to diagnose, because nothing errors except image loads.

This was not hypothetical: the integration suite constructs `ApiClient` against
`http://localhost:4000/api`, but the media origin stayed at the boot default and every `/uploads/`
fetch resolved to `http://10.0.2.2:4000/…` and timed out. The same drift occurs in the product if
`--dart-define=API_BASE_URL` is used to point at a LAN address while media resolution is configured
from somewhere else.

**Fix.** `configureMediaOriginFromBaseUrl(String)` was added, and `ApiClient` calls it from its own
effective base URL in the constructor. The media origin **is** the API origin, enforced structurally —
they can no longer be configured independently.

## 22.5 Cache behaviour — audited, no change needed

The requirement was to use cache invalidation "only where technically appropriate". It is not
appropriate here, and adding it would be wrong:

| Layer | Behaviour | Evidence |
|---|---|---|
| Storage keys | `randomUUID()` per upload — a key is never reused | `storage/index.ts`; test asserts 4 uploads of identical bytes produce 4 distinct URLs |
| `/uploads` HTTP | `Cache-Control: public, max-age=2592000, immutable` | correct **because** a URL's bytes can never change |
| API responses | no cache headers at all | grep: none set |
| Flutter HTTP | no Dio cache interceptor | grep: none |
| Flutter images | `Image.network` → in-memory `ImageCache`, keyed by URL | cleared on process restart |

**Changing an image always produces a new URL, so the old cached entry is never consulted.** Verified
live: replacing a product image produced a different URL, and the two URLs served content with
different checksums.

Cache-busting query strings (`?v=…`) were deliberately **not** added. They would defeat the
legitimate 30-day caching of genuinely immutable files and buy nothing, since staleness is already
impossible.

What *is* time-bounded is **data** freshness, not image freshness: the home screen loads once in
`initState` and refreshes on pull-to-refresh or app restart. A banner changed in admin therefore
appears on the next refresh or restart — correct behaviour, and unrelated to image caching.

## 22.6 Defect 3 — test fixture used a representation production never produces

`tests/helpers.ts#registerUploadedPhoto` built an **absolute** URL from `config.publicBaseUrl` and
inserted it into `media_files`. Every review-photo test therefore exercised a shape the system has not
produced since migration 021, so a regression in the relative-reference path could not have been
caught there. It now writes the relative reference the storage driver actually produces.

## 22.7 Verification

### Automated (repeatable, in CI)

`backend/tests/media-contract.test.ts` — **9 tests**: every upload purpose
(`product`/`category`/`banner`/`avatar`/`franchise`) returns a relative reference and records the same
value in `media_files`; repeated uploads never reuse a key; and every surface that returns media
emits the same representation — catalog list, product detail, home (banners, categories, offers,
selected, discover), `/auth/me`, favorites, community photos, cart lines, and the admin product,
category, banner, franchise and customer routes. A shared assertion rejects any reference matching
`^https?://…/uploads/` — the exact shape of the original defect. Writes are covered too: three
absolute avatar values are rejected with 400.

`test/media_reference_persistence_test.dart` — **6 tests**: display resolves against the current
origin; `toJson` persists the relative reference and contains no origin; a session saved under one
origin resolves correctly under another; external URLs round-trip untouched; absent images stay
absent; repeated save/restore cycles do not accumulate origins.

`test/api_integration_test.dart` — a new test walks every `/uploads/` reference returned by the live
`/catalog/home` through the app's own model + resolver and performs a **real HTTP GET** on each,
asserting `200` and an `image/*` content type. This is the end-to-end proof that the resolved URL is
actually fetchable, not merely well-formed.

### Manual, against the running server and database

Upload for all five purposes returned `/uploads/...` and served `200`. For each type: admin write →
database value → public API value were byte-identical relative references —
product (`/uploads/product/…`), category, banner, avatar. Changing a product image produced a new URL
whose content checksum differed from the old one, with both still served. An absolute avatar value was
rejected with `400`.

### Device verification — **NOT PERFORMED**

`flutter devices` reports only **Linux desktop** and **Chrome**; `flutter emulators` reports none, and
`adb` is not installed. **No Android or iOS device verification was carried out, and none of the
above should be read as such.**

A Flutter **web** run was attempted as the closest available substitute. The app compiled, served, and
successfully called the API through CORS (`/api/catalog/settings` → 200), but did not advance past the
splash screen in this headless environment, so **no screenshot of a rendered image was obtained and
the widget painting layer was not visually verified.** The pipeline below the widget — resolver output
and real image fetch — is covered by the automated test above.

Still requiring a human on a real device: that `Image.network` visibly paints product, category,
banner and avatar images, and that they survive an app restart on that device.

| Suite | Result |
|---|---|
| Backend `npx vitest run` | **200 passed** (191 + 9 new) |
| Backend `tsc --noEmit` | clean |
| Flutter `flutter test` | **291 passed, 1 skipped, 1 failed** — the pre-existing catalog data gap (§19.13.1) |
| `flutter analyze` | clean |
| Admin `tsc -b` / `vite build` | clean |

## 22.8 Files modified

**Backend:** `tests/helpers.ts` (relative fixture), `tests/media-contract.test.ts` *(new)*.
No production backend code required changes — the storage, database and API layers were already
consistent.

**Flutter:** `lib/features/auth/domain/entities/user.dart` (persist the raw reference),
`lib/core/network/media_url.dart` (`configureMediaOriginFromBaseUrl`),
`lib/core/network/api_client.dart` (bind media origin to the API base),
`test/media_reference_persistence_test.dart` *(new)*, `test/api_integration_test.dart` (real fetch test).

**Admin:** none — every call site already treated `resolveMediaUrl` as display-only and persisted the
raw upload result.

**Database:** no migration; no schema change.

## 22.9 Remaining limitations

1. **No device verification** (§22.7). This is the main gap in this batch.
2. **Test-run litter in the development database** — `img.test`, `cdn.test`, `http://x/y.png` in
   `product_images`, `order_items`, `reviews`, `users`. Harmless (external references pass through)
   but they are not real content; left untouched because deleting another suite's fixtures is not
   this batch's call.
3. **`subcategories` has no image column** (§22.0) — if subcategory images are wanted, that is a
   schema addition, not a pipeline fix.
4. **`order_items.image_url` is a historical snapshot** taken at order time and is intentionally not
   re-resolved; if the product image later changes, the order keeps the image the customer bought
   from. Correct, but worth knowing when auditing counts.
5. **Home data refreshes on pull-to-refresh or restart, not live** (§22.5) — a deliberate data-freshness
   choice, not an image-cache defect.

---

# STEP 23 — DELIVERY CONFIRMATION & RATING TIMING AUDIT
*2026-08-25 · verification batch · one new defect found and fixed*

This batch audited existing behaviour rather than changing it. The delivery/rating lifecycle was
found **already correct**; the work was proving it, closing two coverage gaps, and fixing one
unrelated crash discovered while doing so.

## 23.1 Delivery confirmation on app entry — `VERIFIED`

**Backend is the only authority.** `GET /orders/pending-confirmation` →
`orderRepo.findAwaitingConfirmation` returns the oldest order in `OUT_FOR_DELIVERY` for that customer,
or `null`. Nothing local decides whether the prompt appears — a grep for local-storage gating of the
confirmation found nothing.

**Flutter gate** (`main_navigation_screen.dart`):

| Trigger | Mechanism |
|---|---|
| Normal launch | `initState` → `addPostFrameCallback` → `_checkPendingConfirmation()` |
| App resume / already running | `didChangeAppLifecycleState(resumed)` → same call |
| Notification tap | routes to `OrderDetailRoute`, which renders its own «هل استلمت طلبك؟» card for `OUT_FOR_DELIVERY` |
| Multiple orders | backend returns one at a time, oldest first; the next surfaces on the next check |
| Duplicate screens | `_askingConfirmation` re-entrancy flag guards the whole async path |

«ليس بعد» adds the order to an in-memory `_deferred` set — a per-session UX deferral, not an
authority: the backend still reports it pending, and it reappears next launch.

Confirming routes to `OrderDetailRoute(confirmOnOpen: true)` so points, the birthday prompt and the
rating hand-off run through **one** path rather than two copies.

## 23.2 Dynamic rating — `VERIFIED`

`ratingAvailable` is computed **in SQL** on the server:

```sql
(o.rating_available_at IS NOT NULL AND o.rating_available_at <= now()) AS rating_available
```

The client never derives availability from the device clock, so moving the phone's time forward does
not unlock rating. Flutter's `Order.timeUntilRating` derives the remaining duration from the server's
`ratingAvailableAt` at read time and clamps negatives to zero; `_ReviewInvite` renders
`formatRemaining(...)` and disables the button while locked.

**No `24` is hardcoded anywhere in the Flutter rating path** — verified by grep and now guarded by a
source-scanning test.

## 23.3 Admin delivery timing — `VERIFIED`

`PATCH /admin/orders/:id/reminder` writes `rating_available_at` only, guarded by
`dispatched_at IS NOT NULL AND rating_reminder_sent_at IS NULL`. `delivered_at` is untouched. The
scheduler and the customer API read the *same column*, so they cannot disagree.

The configurable `order_rating_delay_hours` (§21.6) applies at transition time: a newly dispatched
order gets the current value, an already-dispatched order keeps its persisted timestamp.

## 23.4 Scheduler — `VERIFIED, unchanged`

`dispatchDueRatingReminders` marks `rating_reminder_sent_at` and inserts the notification in one
atomic statement with `FOR UPDATE SKIP LOCKED`. "Send now" uses the same guard, so whichever fires
first wins and the other becomes a no-op. No second scheduler was created.

## 23.5 [CRITICAL] Defect found — an idle DB disconnect killed the whole server

While running the scenarios, the development server **died**:

```
[rating-reminder] أُرسل 1 تذكير تقييم
node:events:487  throw er; // Unhandled 'error' event
error: terminating connection due to administrator command   (code 57P01)
```

**Root cause.** `pg.Pool` was created with no `'error'` listener. The pool emits `'error'` when an
**idle** pooled client is dropped by the database — failover, `pg_terminate_backend`, an
administrative restart, or a middlebox reaping idle connections. In Node an `'error'` event with no
listener is not a warning; it is an uncaught exception that ends the process. A single transient
blip therefore took down the API **and the rating-reminder scheduler that lives in the same process**.

**Fix.** `createPool` now attaches an `'error'` listener that logs and continues. The pool discards the
broken client and opens a fresh one on the next query, which is the documented `pg` behaviour.

**Proving the test is not vacuous.** The first version of the regression test passed with *and*
without the fix — its `pg_terminate_backend` filter matched nothing. It was rewritten to hold a client,
record its PID, release it so it sits idle, then terminate that exact PID from a **separate**
connection outside the pool. Without the guard the run now reports
`Unhandled Errors … code: '57P01'`, and an explicit assertion on `db.listenerCount('error')` makes the
test **fail** rather than merely warn. Verified both ways: fails without the guard, passes with it.

## 23.6 Scenario results

| Scenario | How verified | Result |
|---|---|---|
| **A** — delivered T0, window T0+24h, confirm after 1h | automated + **live** | `rating_available_at` byte-identical before and after confirm; `delivered_at` stamped; rating stayed locked |
| **B** — confirm after the window elapsed | automated + **live** | `ratingAvailable=true` before and after; a real review submitted `200` |
| **C** — close/reopen before the window | Flutter tests | remaining recomputed from the server stamp at each read; never stored on the entity |
| **D** — admin changes timing | automated | customer API and scheduler both follow the new persisted value; `deliveredAt` untouched; a new order uses the configured delay while an existing one keeps its stamp |
| **E** — pending appears, confirm, reopen | automated + **live** | pending returned the order, then `null` after confirmation |

Live runs used the development server and database with real HTTP calls, then the probe data was
removed.

## 23.7 Tests added

`test/rating_window_contract_test.dart` — **8 tests**: the server's `ratingAvailable` wins even when
the stamp disagrees (a past stamp with `ratingAvailable:false` stays locked — the device-clock guard);
remaining time follows the server for 1/6/24/48/72-hour windows; no counter is invented when no stamp
exists; Scenario C recomputation; and a source scan asserting no `Duration(hours: 24)` or
`Duration(days: 1)` in `lib/features/orders` or `lib/features/reviews`.

`backend/tests/order-rating-lifecycle.test.ts` — **2 tests added**: Scenario D now asserts the
*customer-facing* API reflects an admin reschedule (previously only the scheduler was checked), and
the configurable delay applies to the next order without moving an existing one.

`backend/tests/db-resilience.test.ts` — **1 test**: the pool survives an idle-client termination.

| Suite | Result |
|---|---|
| Backend `npx vitest run` | **203 passed** (200 + 3 new) |
| Backend `tsc --noEmit` | clean |
| Flutter `flutter test` | **299 passed, 1 skipped, 1 failed** — the pre-existing catalog data gap (§19.13.1) |
| `flutter analyze` | clean |
| Admin `tsc -b` / `vite build` | clean |

## 23.8 Files modified

**Backend:** `src/database/pool.ts` (error guard — the only production change),
`tests/order-rating-lifecycle.test.ts`, `tests/db-resilience.test.ts` *(new)*.

**Flutter:** `test/rating_window_contract_test.dart` *(new)*. **No production Flutter code changed** —
the rating path was already server-driven.

**Database / API / Admin:** unchanged.

## 23.9 Remaining limitations

1. **The gate's re-entrancy and resume behaviour is verified by reading, not by an automated test.**
   `MainNavigationScreen` needs the router, DI and `AuthCubit` to instantiate; a widget test would be
   mostly harness. The backend contract underneath it is fully covered.
2. **`_deferred` («ليس بعد») is per-session** — the prompt returns on the next launch while the order
   is still out for delivery. Intended, but worth stating.
3. **Two different notifications share the `receiptReminder` type** (§21.11) — unchanged here.
4. **No device verification** — no Android emulator or `adb` in this environment (§22.7).
5. **`api_integration_test.dart` calls `markTestSkipped` when the backend is down but the tests still
   run and fail.** Pre-existing harness weakness, unrelated to this batch; the suite must be run with
   the dev server up.

---

# STEP 24 — THREE-ENVIRONMENT SPLIT (dev / staging / prod)
*2026-08-25 · environment separation across Flutter, backend, admin and Git*

Operational reference lives in [`README.md`](README.md). This section records what
changed and, importantly, what was and was not verified.

## 24.1 Two real defects found during the split

**(a) [CRITICAL] staging and production shared one API host.** `AppConfig.staging`
and `AppConfig.production` both pointed at `https://api.otaku-galaxy.example/api`.
A staging build would have written to production data with nothing to indicate it.
They now have distinct hosts, and `config_test.dart` asserts they can never be
equal again.

**(b) [CRITICAL] staging inherited development's security posture.** `isProduction`
was `nodeEnv === 'production'`, so a staging deploy fell into the *development*
branch of every secret check: the marked dev JWT fallback was accepted, the fixed
OTP `123456` could be enabled, `SMS_PROVIDER=console` was allowed, and seeding was
permitted. A host carrying realistic data with development-grade auth is the worst
combination available. `requiresRealSecrets = (prod || staging)` now governs all of
it — verified live: staging refuses to boot without `JWT_SECRET`/`DATABASE_URL`,
and refuses `DEV_OTP_ENABLED=true`.

A third, smaller issue: `usesCleartextTraffic="true"` applied to **every** Android
build including production. It is now scoped to the dev flavor's manifest.

## 24.2 Git

Branches `dev`, `staging`, `prod`, all created from one commit so they start
identical. `prod` is the GitHub default. `master` is retained as a historical
pointer only.

Release path is `dev → staging → prod`, never `dev → prod`. Pull requests state
direction explicitly (`base` = destination, `compare` = source).

**Protection (verified by attempting a direct push, which was rejected):**

| | `staging` | `prod` |
|---|---|---|
| Pull request required | ✅ | ✅ |
| Approving reviews | 0 | 1 |
| Required status checks | 3 | 3 |
| Branch must be up to date | ✅ | ✅ |
| Force push | ❌ | ❌ |
| Deletion | ❌ | ❌ |
| Applies to admins | ✅ | ✅ |

`enforce_admins` matters: with it off, protection *warned* but the owner's direct
push to `prod` still succeeded. It is now on for both branches.

## 24.3 Flutter

Three entry points (`main_dev` / `main_staging` / `main_prod`) delegating to one
shared `main_common.dart`. No application code is duplicated. The legacy
`main.dart` still honours `--dart-define=APP_ENV`.

Android flavors `dev` / `staging` / `prod`. **The production `applicationId` is
unchanged** (`com.otakugalaxy.otaku_galaxy`) so Play Store updates are unaffected;
dev and staging carry `.dev` / `.staging` suffixes so all three coexist on a device.

## 24.4 Backend

`APP_ENV` (`dev`/`staging`/`prod`) selects the environment and its file. Loading
order — process environment → `.env.<APP_ENV>` → `.env` — so deployment secrets can
be injected without ever touching disk. Templates are committed
(`.env.<env>.example`); real files are gitignored.

`DOTENV_CONFIG_PATH`, when set, loads *only* that file. This preserves the test
isolation contract: without it, the fixtures re-loaded the developer's `.env` and
the production fail-fast tests silently passed while testing nothing. That
regression was introduced and caught during this batch.

## 24.5 Admin dashboard

Vite modes `dev` / `staging` / `prod` with per-mode `.env` files. A **DEV** or
**STAGING** badge appears in the header; production shows none — the three
dashboards are otherwise identical, so the badge is the practical guard against
editing the wrong database.

## 24.6 Verification

| Check | Result |
|---|---|
| Backend `tsc --noEmit` | clean |
| Backend `vitest` | **209 passed** (203 + 6 new staging-hardening tests) |
| staging refuses to boot without secrets | **verified live** |
| staging refuses `DEV_OTP_ENABLED=true` | **verified live** |
| dev still boots with fallbacks | **verified live** |
| `npm run dev` + real API call | **verified live** (`/catalog/home` → 200) |
| `flutter analyze` | clean |
| `flutter test --exclude-tags integration` | **291 passed** |
| Admin `tsc -b` | clean |
| Admin build in all three modes | **verified**, each bakes a different API host |
| Direct push to `prod` / `staging` | **verified rejected** |

**Not verified — Android builds.** `flutter build apk --flavor …` cannot complete
in this environment: only a JRE is installed (`javac` absent), so Gradle fails at
`compileDevDebugJavaWithJavac`. What *was* verified is that Gradle configures the
flavors and generates every expected variant task — `assembleDevDebug`,
`assembleStagingDebug`, `assembleProdRelease`, `bundleProdRelease` all resolve.
Completing an actual APK/AAB needs a JDK and must be confirmed by the maintainer.

## 24.7 Remaining limitations

1. **Android/iOS builds unverified** (§24.6). iOS flavors (schemes + xcconfigs)
   were not configured at all — Xcode is unavailable here.
2. **API hosts are placeholders.** `*.otaku-galaxy.example` does not resolve.
   Real hosts must be set in the env files, or passed via
   `--dart-define=API_BASE_URL`. `AppConfig.usesPlaceholderApi` logs a warning.
3. **No staging or production database exists yet** — both must be provisioned.
4. **CI has never run**; its checks are required by branch protection, so the
   first pull request will be what actually exercises the workflow.

---

# STEP 25 — DEV AUDIT & GAP ANALYSIS
*2026-08-29 · dev branch only · two repository-level defects found and fixed*

Documentation-and-audit batch. Operational status now lives in
[`README.md`](README.md) §9–§10 with explicit ✅ / ⚠️ / ❌ / 🔧 labels; this
section records what the audit found.

## 25.1 [CRITICAL] The repository was missing 23 source files

`flutter analyze` **passes locally but failed in CI** with
`Target of URI doesn't exist: …/auth_repository_impl.dart`. The files exist on
disk; they were never committed.

**Root cause.** `.gitignore` carried a bare `data/` rule under a
"Database / local dev" heading. A bare pattern matches at **every** depth, so it
excluded `lib/features/*/data/` — thirteen directories holding the entire
Flutter data layer (repositories and local datasources). 191 Dart files existed
under `lib/`; only 168 were tracked.

**Consequence.** A fresh clone could not build the app. The only reason this was
invisible is that every working copy already had the files.

**Fix.** The rule is anchored to the repository root (`/data/`), which is what
the "local dev database" intent meant. All 191 files are now tracked.

This is exactly the class of defect that only surfaces on a clean checkout, and
CI is what surfaced it.

## 25.2 [CRITICAL] Concurrent migration runs corrupted each other

The backend CI job failed with
`duplicate key value violates unique constraint "pg_class_relname_nsp_index"`.

**Root cause.** `runMigrations` had no mutual exclusion. `CREATE TABLE IF NOT
EXISTS` is not concurrency-safe in PostgreSQL: two sessions both pass the
existence check, then collide on a system catalogue index.

**Reproduced locally** — two concurrent runners against an empty schema: one
succeeded, the other failed with `pg_type_typname_nsp_index`.

**Fix.** The runner takes a session-scoped `pg_advisory_lock` for the duration
of the run and releases it explicitly. Re-verified: both concurrent runners now
succeed (one applies 24 migrations, the other no-ops), and a third run is a
clean no-op.

## 25.3 Known failing Flutter test — classified, not fixed

```
test/api_integration_test.dart
  أقسام الإكسسوارات والحقائب
```

**Classification: TEST DATA PROBLEM (pre-existing).** The test asserts every
subcategory of «إكسسوارات» holds at least one product; 5 of its 8 are empty in
the development database. Those subcategories were created through the admin
dashboard — the seed script defines only three.

**Not an application defect** — verified live that the API returns
`success: true` with `0` items for an empty subcategory rather than erroring.

Deliberately **not fixed**: the remedy is a merchandising decision (stock those
subcategories) or a test-scope decision (stop asserting catalogue completeness),
and neither is mine to make. Both options are recorded in README §10.

## 25.4 Security audit — no findings

| Check | Result |
|---|---|
| `.env` files tracked or in history | none — only `*.example` templates and an intentionally empty test fixture |
| Hardcoded secrets in tracked source | none |
| Real values in committed templates | none — all `change_me_*`, `USER:PASSWORD`, `*.example` |
| Production URL leaked into dev config | none; each environment's host lives in its own `AppConfig` entry |
| Dev or staging pointing at a production database | no; templates are distinct per environment |
| CORS | empty allow-list when unset, which blocks all cross-origin |
| Rate limiting | global + per-purpose auth limiters active |
| Secrets in logs | none; the seed logs the admin phone and explicitly not the password |

Authorization coverage already asserted by existing tests: unauthenticated
requests rejected, customers blocked from admin routes, customers unable to read
or confirm another customer's order, unable to review another customer's order,
unable to moderate reviews; and idempotency on points, stock restoration,
reminders and the birthday registration.

## 25.5 Verified state

| Check | Result |
|---|---|
| Backend `tsc --noEmit` | clean |
| Backend `vitest` | **209 passed** (15 files) |
| Admin `tsc -b` | clean |
| Admin `vite build` (dev / staging / prod) | all three succeed |
| `flutter analyze` | clean |
| `flutter test --exclude-tags integration` | **291 passed** |
| `flutter test` (backend running) | 301 passed, 1 skipped, 1 failed (§25.3) |
| Migration race, before/after fix | reproduced, then fixed and re-verified |

**Not verified:** Android and iOS builds. The environment has a JRE but no JDK,
so Gradle cannot compile; there is no emulator or device. Gradle *configuration*
of all three flavors was verified.

## 25.6 Gap summary

**P0 — before staging is possible:** provision a staging database and backend
host, generate staging secrets, replace the placeholder hostnames, and get one
green CI run.

**P1 — reliability:** connect a real SMS provider (the `http` provider is
implemented but has never spoken to a carrier), verify Android builds on a
machine with a JDK, configure iOS flavors, decide the catalogue-data question.

**P2 — later:** release signing (release currently signs with the debug key), a
deployment pipeline (CI runs tests only), backup/restore, monitoring, load
testing, and an admin dashboard test runner.

---

# STEP 26 — DEV: ADMIN DASHBOARD ENHANCEMENT & FEATURE INTEGRATION

**Branch:** `dev` only. Nothing was merged, deployed, or promoted to `staging`
or `prod`; no PR was opened. All schema changes are additive migrations applied
to the development database only.

This step is written the way the audit steps before it are: what already
existed, what was actually missing, what was built, and what was deliberately
**not** built. Only features verified in the repository are marked implemented.

## 26.1 Audit — what already existed

The request assumed several systems were missing. Most were not.

| Feature | Database | Backend | Admin UI | Flutter | Verdict before this step |
|---|---|---|---|---|---|
| Anime (`franchises`) | ✅ 014 | ✅ CRUD | ✅ page + product picker | ✅ browse | **Complete** except search |
| Delivery zones | ✅ 015 | ✅ server-side pricing | ✅ separate page | ✅ mandatory picker | **Complete**, but split across two screens |
| Notifications | ✅ 012 | ⚠️ single-user only | ⚠️ read-only + 1 recipient | ✅ inbox | **Partial** — no targeting |
| Galaxy Points ledger | ✅ 010 | ✅ | ✅ read-only | ✅ | **Complete** |
| Galaxy **levels** | ❌ | ❌ | ❌ | ⚠️ hardcoded `enum` | **Flutter only** |
| Birthday | ✅ 013 | ⚠️ 3 coarse filters | ⚠️ flat list | ✅ | **Partial** |
| Customers | ✅ 001 | ⚠️ page/limit only | ⚠️ no search | — | **Partial** |
| Banners | ✅ 004 | ✅ | ✅ CRUD | ✅ carousel | **Complete** — symptom already fixed |
| Categories/subcategories | ✅ 002 | ⚠️ no product filter | ⚠️ no drill-down | ✅ | **Partial** |
| Order state machine | ✅ 006 | ✅ | ✅ | ✅ | **Complete**, but two-step confirm |

Consequence: this step **extended** existing systems. No table, endpoint, or
screen was duplicated, and no working API was replaced.

## 26.2 Orders — the confirmation stage was removed, not renamed

`ORDER_STATUS_TRANSITIONS` changed:

```
PENDING_ADMIN_CONFIRMATION: ['CONFIRMED', 'REJECTED']   →  ['PREPARING', 'REJECTED']
```

Three consequences had to be handled rather than discovered later:

1. **`CONFIRMED` still exists.** Real orders stopped there. Deleting the value
   or its outgoing transition would strand those rows in a state the machine
   cannot move. It is reachable *out of*, never *into*.
2. **Notification ownership moved.** `PREPARING` now emits «تم قبول طلبك», but
   only from `PENDING_ADMIN_CONFIRMATION`. Without that condition, a legacy
   order moved out of `CONFIRMED` would send a second acceptance notification
   for one order.
3. **Customer cancellation window.** Cancelling was allowed in `PENDING` and
   `CONFIRMED`. Collapsing the stage would have silently removed the customer's
   ability to cancel the instant an admin clicked confirm. `PREPARING` was added
   to `CUSTOMER_CANCELLABLE_STATUSES` to preserve the existing right.

Flutter previously rendered `PREPARING` as «قيد التوصيل» and offered *confirm
receipt* on it — a button the server refuses with `NOT_OUT_FOR_DELIVERY`. Both
were corrected.

Eight existing tests drove the old path (`CONFIRMED → PREPARING → …`). They were
updated to the new path, not deleted; the two that assert transition behaviour
specifically were rewritten to assert the new rule.

## 26.3 Anime search — the data existed, the path did not

`franchises` and `product_franchises` shipped in migration 014, but
`productRepo.search` matched `products.name` alone. A product named «قلادة فضية»
tagged *Demon Slayer* was unreachable to anyone searching the anime.

Migration `025` adds `alt_names TEXT[]` plus a `franchise_search_text()` helper.
Search now matches product name **or** franchise name **or** any alias, and
skips inactive franchises so hiding an anime hides it from search too.

## 26.4 Bind-parameter defect found during implementation

The first birthday/audience implementation interpolated `$1` (timezone) and `$2`
(window days) directly into the filter conditions. PostgreSQL **rejects any
statement passed more parameters than it references**, so filters that need
neither — «لم يسجّل ميلاده», «له طلبات» — failed with a 500 while the others
worked. Caught by an existing dashboard test before it reached a screen.

Fixed by binding both parameters in an explicit scope join used by every query:

```sql
FROM users u CROSS JOIN (SELECT $1::text AS tz, $2::int AS days) k
```

Conditions read `k.tz` / `k.days` by name, so both parameters are always
referenced regardless of the filter. The same latent defect existed in the
audience builder and was fixed the same way.

## 26.5 Timezone — «today» is the customer's calendar

`config.storeTimezone` (`STORE_TIMEZONE`, default `Asia/Baghdad`) is passed into
every birthday query. A UTC server rolls over at 03:00 Baghdad time: tomorrow's
greeting would arrive three hours before today ended, and the real birthday
would be classified as "yesterday". Migration `026` adds `next_birthday()` and
`safe_birthday_date()`, which handle year-wrap and 29 February (celebrated on
the 28th in non-leap years instead of dropping the customer from every list).

## 26.6 Loyalty levels — moved out of the app binary

Migration `027` creates `loyalty_levels`, seeded with the **exact** values that
were in `otaku_level.dart`, so the upgrade changed nothing visible.

Two invariants are enforced in the database, not by convention:

- `required_points` is `UNIQUE` — two equal thresholds make "current level" a
  question with no single answer.
- A deferred constraint trigger requires **an active level at 0 points**. Without
  it, deleting or disabling the base level leaves every new customer (balance 0)
  off the ladder with no level at all.

**[CRITICAL] The ledger is never rewritten.** A test compares every
`points_ledger` row before and after a threshold edit and asserts they are
byte-identical. Editing a threshold changes how a balance is *interpreted*,
never its amount.

Flutter has **no fallback ladder** on purpose. A cached local ladder would show
a customer a reward cancelled a month ago and look correct.

## 26.7 Strict payload validation for broadcasts

`audience: "all"` sent together with `userIds: [two customers]` used to be
accepted — Zod strips unknown keys by default — and the announcement would reach
**every** customer while the admin believed they were messaging two. The
broadcast schema is now a `.strict()` discriminated union; the contradictory
payload is rejected with 400 and a test asserts **zero** notification rows are
created. No message can be recalled after sending.

## 26.8 Deliberately NOT implemented

| Requested | Status | Why |
|---|---|---|
| Scheduled notification sending | ❌ Not implemented | No calendar scheduler exists. The only scheduler is the rating reminder, driven by order state. Nothing would fire a scheduled send. |
| Automatic birthday greetings | ❌ Not implemented | Same reason. Greetings are sent by an admin click; the screen says so. |
| Push notification delivery | ❌ Not implemented | No provider connected. The API returns `push: null` and the UI states records are in-app only. |
| Banner start/end dates | ❌ Not implemented | The column does not exist and was not invented. |
| Manual points adjustment | ❌ Not implemented (pre-existing decision) | Every ledger row mirrors a real event guarded by a unique index. A manual grant with no event breaks that guarantee. |

## 26.9 Verification

| Command | Result |
|---|---|
| `backend: npx tsc --noEmit` | ✅ clean |
| `backend: npx vitest run` | ✅ **281 passed** (22 files) |
| `admin: npx tsc -b` | ✅ clean |
| `admin: npx vite build --mode dev\|staging\|prod` | ✅ all three |
| `flutter analyze` | ✅ clean |
| `flutter test --exclude-tags integration` | ✅ **292 passed** |
| `flutter test test/api_integration_test.dart` (live dev backend) | ⚠️ 10 passed, 1 skipped, **1 failed — the pre-existing empty-subcategory data problem from STEP 25, unchanged** |

Verified in the running dev application (browser, real dev database):

- Order **#93**: one click on «تأكيد الطلب» → status `PREPARING`, history
  `['PENDING_ADMIN_CONFIRMATION', 'PREPARING']` — no intermediate stage.
- Unified **المحافظات والتوصيل** screen: 10 governorates, Najaf expanding to two
  zones; inside-district fee set to 3,000 and read back from the public
  `/catalog/governorates/:id/zones` endpoint as 3,000 / 4,000.
- **Banners**: `/catalog/home` returns two active banners with relative
  references; both images served `200` with correct content types.
- **Loyalty ladder** rendering with live customer counts per level (104/1/0/0,
  reconciling with 105 customers).
- **Customer search**: `0771` → 13 of 105, filtered in SQL.
- **Birthdays**: «لم يسجّل ميلاده» → 102 customers, timezone displayed as
  `Asia/Baghdad`; composer opened pre-targeted with a live audience count of 102
  and the "in-app record, not push" warning.
- **Responsive**: drawer navigation confirmed at 319 px viewport.

A bug was found *during* browser verification and fixed: the broadcast
composer's reset effect depended on an object literal rebuilt by its parent on
every render, so it re-ran continuously and would have wiped whatever the admin
was typing. It now resets only on the closed → open transition.

## 26.10 Not verifiable in this environment

- **Android / iOS builds and on-device runs** — no JDK (`javac` absent), no
  emulator, no device. Unchanged from STEP 25.
- **Flutter UI rendering** — the web build launches and reaches the dev backend
  (verified: `GET /api/catalog/settings` → 200 from the browser), but Flutter
  renders to canvas and the preview pane cannot capture frames here, so no
  screenshot-level UI verification was possible. The Flutter data layer is
  covered instead by the integration suite above, run against the live backend.

---

# STEP 27 — DEV: DYNAMIC CHARACTER ARTWORK

**Branch:** `dev` only. Not merged, deployed, or promoted. One additive
migration applied to the development database only.

## 27.1 What existed before

The preceding audit (see the Character Art Slots report) established the
baseline: 48 references in `lib/`, 12 illustration files, ~30 placements, heavy
reuse (`a-i0.png` in seven places), 22 of 24 inline `Image.asset` calls without
error handling, and no disk image cache. The backend already had uploads, MIME
sniffing, a storage driver, `media_files`, relative URLs and immutable cache
headers. Nothing about image handling needed inventing.

This step therefore **extended** that infrastructure. No table, endpoint or
upload component was duplicated.

## 27.2 The single design decision everything follows

An unconfigured slot is **omitted** from `/catalog/visuals` rather than returned
empty. Absence is the fallback signal.

The alternative — returning every slot with a possibly-empty image list — forces
the app to distinguish "not configured" from "configured with nothing", two
states that mean the same thing to it. Omission makes the post-upgrade state
(no rows at all) and the deleted-image state identical and correct, with no
branch in the client.

`ManagedArtwork.fallbackAsset` is required for the same reason. An optional
fallback would let one forgotten call site render nothing on a customer's phone.

## 27.3 Rotation is resolved server-side

> **Superseded by STEP 50 (2026-09-20):** rotation, `urls` and `validUntil` no
> longer exist. A slot holds exactly one fixed image; `GET /catalog/visuals`
> returns `{ version, slots: [{ slotKey, currentUrl }] }`. Kept as history.

`GET /catalog/visuals` returns the chosen `currentUrl`, the full `urls` list for
prefetching, and `validUntil`.

Resolving on the device would have meant: a character that changes whenever a
widget rebuilds, two phones disagreeing because their clocks differ, and a user
able to see tomorrow's character by moving their clock forward. The daily index
is `((now() AT TIME ZONE store_tz)::date - epoch) % count`, computed in SQL —
no device state, no randomness, stable for the whole store day.

## 27.4 Guards added at the database level

- `slot_key` is `UNIQUE` and CHECK-constrained to `^[a-z][a-z0-9_]{2,48}$`. A key
  with a space or an Arabic letter would store fine and then match no
  `ManagedArtwork` in the app — a slot that looks configured and never appears.
  The validator repeats the same pattern so the rejection is a 400, not a 500.
- `UNIQUE (slot_id, url)` — the same image twice in one slot skews daily
  rotation for no benefit.
- Images are ordered by `sort_order, created_at`. Without the second key, two
  images sharing a `sort_order` have undefined order, and the daily index picks
  a different one between requests on the same day.
- `ON DELETE CASCADE` from slot to images: an image has no meaning outside its
  slot. Files on disk are left alone — that is a separate cleanup decision.

## 27.5 Migration of existing artwork

| Category | Count | Action |
|---|---|---|
| A — must stay local | 5 placements | Untouched: splash ×2, offline gate art, offline gate logo, store logo |
| B — migrated | 25 placements | Now `ManagedArtwork` across 16 slots |
| C — static UI | 0 | None found; every remaining `Image.asset` is either a fallback branch or Category A |

No bundled asset was deleted. Every migrated placement kept its original file as
the required fallback.

Five design-system widgets gained an optional `artworkSlot` alongside the
existing `artwork` path (`OtakuScreenHeader`, `AnimeEmptyState`,
`OtakuEditorialPanel`, `AnimeGuestPrompt`, `AuthScaffold`), so 23 call sites
changed by exactly one added argument and no layout changed.

## 27.6 Security review

- Read is public and read-only; there is no write handler on the customer route.
- All mutations sit behind `adminRoutes`, which enforces auth + admin role
  before the controller runs. Verified: customer token → 403, no token → 401,
  on every mutation path.
- Uploads keep the existing magic-byte MIME sniffing; `purpose: 'slot'` is
  admin-only because `mediaController` already restricts non-admins to `review`
  and `avatar`. Verified: customer uploading `purpose=slot` → 403.
- A `/uploads/` URL that has no `media_files` row is rejected
  (`MEDIA_NOT_FOUND`), so a slot cannot be pointed at a dangling reference.
- Image mutations verify the image belongs to the named slot, so an image id
  from another slot returns 404 rather than silently succeeding.
- **Upload ceiling left at 5 MB** as instructed. Character art renders at
  76–250 px wide, so a lower ceiling or upload-time resizing is worth
  considering — documented here rather than changed silently.
- No `.env` committed, no secrets introduced, no production database touched.

## 27.7 Verification

| Command | Result |
|---|---|
| `backend: npx tsc --noEmit` | ✅ clean |
| `backend: npx vitest run` | ✅ **303 passed** (23 files) — 22 new |
| `admin: npx tsc -b` | ✅ clean |
| `admin: vite build --mode dev\|staging\|prod` | ✅ all three |
| `flutter analyze` | ✅ clean |
| `flutter test --exclude-tags integration` | ✅ **309 passed** — 17 new |

Verified against the running DEV stack with real data:

- Baseline `/catalog/visuals` → `{ slots: [], timezone: "Asia/Baghdad" }`, so an
  unconfigured install renders bundled assets.
- Two real images uploaded with `purpose=slot`, a slot created, both attached.
- Chosen image served `200 image/png` with `Cache-Control: public,
  max-age=2592000, immutable`.
- Daily rotation returned the identical URL across five consecutive reads.
- `validUntil` = `21:00Z` = midnight Baghdad.
- Disabling every image → slot omitted (app falls back); re-enabling → returned.
- Dashboard page renders the slot with preview, counts, rotation and per-image
  active state; the detail drawer shows both images with ordering and controls.
- Flutter DEV app fetched `GET /api/catalog/visuals → 200` at splash and
  downloaded **exactly one** image — the selected one, not the whole list.

## 27.8 Not verified

- **Android / iOS builds and on-device runs** — no JDK (`javac` absent), no
  emulator, no device. This step adds `cached_network_image`, which pulls
  `sqflite` and `path_provider` — **native plugins**. The Android and iOS builds
  must be run on a machine with a working toolchain before this is trusted.
- **Disk cache persistence across cold starts** — on Flutter web the browser
  HTTP cache does the work (the immutable header covers it); the real disk cache
  path is mobile-only and could not be exercised here.
- **Visual comparison of migrated screens** — Flutter renders to canvas and this
  environment cannot capture frames. Layout is unchanged by construction (same
  widget, same size arguments, artwork swapped inside), and 309 widget tests
  pass, but a human should look at the screens.

## 27.9 Promotion status

This implementation remains **DEV-only**. It is NOT ready to be promoted to
staging until the remaining application features are complete and tested, and
until the Android/iOS builds have been verified on a machine with a working
toolchain.

---

# STEP 28 — DEV: FULL VISUAL SLOT CATALOGUE

**Branch:** `dev` only. One additive migration (`029`) on the development
database. Nothing merged, pushed, deployed, or promoted.

STEP 27 built the mechanism with 16 role-based slots. This step completes the
coverage: an exhaustive scan of the Flutter source, one slot per placement, and
a dashboard that groups them by where they appear.

## 28.1 The scan

| Search | Hits |
|---|---|
| `Image.asset(` | 10 |
| `AssetImage` / `ExactAssetImage` | **0** |
| `DecorationImage` | **0** |
| `'assets/` literals (any form) | **47** |

`Image.asset` plus the named parameters (`artwork:`, `fallbackAsset:`, `asset:`,
`art:`) are therefore the complete surface. Reusable widgets were traced to
their call sites rather than counted once: `_Art` in onboarding serves three
slides, `_PromoCard` serves two cards, and each now carries its own slot.

47 literals = 5 permanently local + 42 managed.

## 28.2 Granularity decision

STEP 27 used role slots (`auth_header` for four screens). That was wrong for
this product: the shop owner thinks "the login screen character", not "the auth
header role". Split to **one slot per placement**.

Only two slots remain shared, and both are shared *in the code* — a single
literal serving several screens — not merged by choice:

- `auth_cta_character` — one panel inside `AuthScaffold`.
- `guest_prompt_character` — one default in `AnimeGuestPrompt`.

Splitting either would require adding a parameter to a widget so that four
screens could pass four different values for something that is visually one
element. That is complexity bought with nothing.

## 28.3 Seeding is safe

Migration 029 seeds all 42 slots with label, location and group. This is the
difference between a dashboard the owner can browse and one that demands they
know internal Dart identifiers.

It changes nothing in the app: `listPublished` requires at least one **active
image**, so a seeded-but-empty slot is still omitted, and every screen still
renders its bundled asset. A test asserts exactly this — published count equals
total slots minus slots without active images.

## 28.4 The silent-failure guard

A slot key is a contract between two sides that never meet: the server sends
`slot_key`, and `ManagedArtwork` asks for a Dart constant written by hand. A
one-character typo throws nothing and logs nothing — the slot looks configured
in the dashboard, the admin uploads an image, and the app never changes. Only
someone diffing the two files by eye would find it.

`backend/tests/visual-catalogue.test.ts` is that diff, automated: it parses
`lib/features/visuals/domain/visual_slot.dart` with a regex and compares the
extracted keys against `visual_slots` in both directions. It also asserts every
row has a label, a location and a real group, and that no key contains `splash`,
`offline`, `logo` or `brand`.

**2026-09-12 — sync with the current screens.** The two-way check above has a
blind spot: a constant that is *declared* but *consumed by no screen* passes on
both sides. That is how `otp_character` survived the removal of the OTP screen
(§19) — still seeded, still active, still listed under «المصادقة» in the
dashboard, while nothing in `lib/` could ever render it. Migration
`049_drop_otp_slot.sql` retires the row (same decision and same cascade as 031;
`media_files` rows and files on disk untouched) and rewrites the seeded
`auth_cta_character` description from "four" to "three" auth screens — only
where the text is still the seeded one, so an admin-edited description is kept.
`VisualSlots.otp` is gone from Dart — the catalogue is now **43 slots** on both
sides; the account-pending screen deliberately
reuses `register_character` / `forgot_password_character` by request kind, so
no new key was added. `visual-catalogue.test.ts` now also guards the third leg:
every `VisualSlots.*` constant must be referenced by a file under `lib/`
(`legacy/` cannot satisfy it), retired keys stay absent from DB and Dart, every
`group_key` in the DB is known to the dashboard's `GROUP_ORDER`/`GROUP_LABELS`,
and the `auth_cta` description tracks the actual `AuthScaffold` consumer count.
`admin/src/pages/VisualSlotsPage.test.tsx` pins the dashboard side: it renders
exactly the slots the API returns, grouped in journey order with unknown groups
last (never hidden), shows «مضمَّن» for a slot with no current image, a disabled
slot, or a `currentImageId` that matches no image, and never substitutes a
different image for the server's choice. Dashboard code itself needed no change —
it was already data-driven.

## 28.5 Verification

| Command | Result |
|---|---|
| `backend: npx tsc --noEmit` | ✅ clean |
| `backend: npx vitest run` | ✅ **310 passed** (24 files) |
| `admin: npx tsc -b` | ✅ clean |
| `admin: vite build --mode dev\|staging\|prod` | ✅ all three |
| `flutter analyze` | ✅ clean |
| `flutter test --exclude-tags integration` | ✅ **315 passed** |

Static cross-check: all 42 declared Dart constants are wired to a real call
site, and no call site references an undeclared key (set comparison, both
directions empty).

Live against the running DEV stack:

- `GET /admin/visual-slots` → 42 slots across 10 groups, each with label,
  location and group key.
- Dashboard renders them grouped by app area, showing «6 من 42 موضعاً مخصَّص»,
  with plain-Arabic locations and a «مضمَّن» tag on unconfigured slots.
- Six slots configured spanning five areas — auth, home, shopping, orders,
  rewards — and `GET /catalog/visuals` returns exactly those six.
- The Flutter DEV app logged
  `▶ [web] base=http://localhost:4000/api GET .../catalog/visuals`
  against the DEV backend.

## 28.6 Not verified

- **Android / iOS builds** — no JDK, no device. `cached_network_image` pulls
  `sqflite` and `path_provider`, which are native plugins; the mobile builds
  must be exercised on a real toolchain.
- **Per-screen visual comparison** — Flutter renders to canvas and this
  environment cannot capture frames. Layout is unchanged by construction (same
  widget, same size arguments) and 315 widget tests pass, but a human should
  look at the screens.
- **Disk cache across cold starts** — mobile-only path.

## 28.7 Promotion status

**DEV-only.** Not ready for staging until the remaining application features are
complete and the mobile builds are verified on a working toolchain.

---

# STEP 29 — DEV: IMAGE REPLACEMENT FIX + HOME/CATEGORIES UI

**Branch:** `dev` only. Three additive migrations (`030`–`032`) on the
development database. Nothing merged, pushed, deployed, or promoted.

## 29.1 Root cause — the replaced image never appeared

Reproduced before touching anything:

```
BEFORE: f145432b.png
uploaded replacement: cae7abd9.png
AFTER : f145432b.png      ← unchanged
```

> **Superseded by STEP 50 (2026-09-20):** there is no image list any more —
> `PUT /admin/visual-slots/:id/image` overwrites the single `image_url`. The
> defect below cannot recur by construction. Kept as history.

**`fixed` rotation returns the image at `sort_order` 0. Uploading appended at
`MAX(sort_order) + 1`.** So a "replacement" landed at the end of a list whose
head was still the old image. The dashboard showed two images and the app kept
serving the first one, forever.

It is the worst shape a defect can take: no error, no log, nothing to notice
except that the dashboard and the phone disagree.

### The fix — replacement is now its own operation

`POST /admin/visual-slots/:id/images` takes `mode`:

| mode | behaviour |
|---|---|
| `append` | adds to the end — builds a rotation set |
| `replace` | deactivates every existing image and inserts the new one **first** |

Both happen in one transaction, so a failure midway cannot leave a slot with no
active image. The old image is **deactivated, not deleted**: the file stays on
disk, other things may reference it, and undo is one click.

The dashboard picks the mode automatically — uploading into a slot that already
has an active image means *replace*; "إضافة صورة إلى مجموعة التدوير" is the
explicit second action.

### Second cause — a running app never re-fetched

The configuration was read once at splash. An admin changing an image while the
app was open on a customer's phone would not be seen until a cold restart,
which nobody performs deliberately.

`VisualsRepository` now installs an `AppLifecycleListener` and re-fetches on
resume, throttled to two minutes. And it only bumps `revision` when the new
`version` hash differs, so a resume with no changes rebuilds nothing.

### Cache

Uploads mint a UUID filename, so a replacement is always a **new URL** — the
`immutable, max-age=30d` header stays truthful and no cache-busting query
parameter is needed. What needed a freshness signal was the *configuration*, and
that is the new `version` field on `GET /catalog/visuals`.

### Third defect, found during live verification

`prefetch()` awaited each image's `ImageStream` with no timeout. On platforms
where the listener never fires — Flutter web, which has no disk cache — the
loop stopped at the first image and **no image was ever prefetched**. Silent
again: no error, no log. Each warm-up now has an 8-second ceiling, and a test
asserts `prefetch()` returns even when every URL is unreachable.

## 29.2 Slot catalogue corrections

| Change | Reason |
|---|---|
| `home_categories_backdrop` **removed** (migration 031) | Its screen section was deleted; a slot for a location that no longer renders promises something that cannot happen |
| `social_tiktok` · `social_instagram` · `social_whatsapp` **added** (032) | The account screen used generic Material glyphs (a music note for TikTok). Brand logos cannot be bundled — they are trademarks — and no licensed icon package is present, so the shop owner uploads them |

Catalogue is now **44 slots**. The parity test between the Dart constants and
the database covers all of them, and it caught its own suite leaking throwaway
slots during this step — which is exactly what it is for.

## 29.3 Category card — the image was a background

`Image.network(fit: BoxFit.cover)` inside a `Stack(fit: StackFit.expand)`, with
a gradient veil painted over it so the text stayed readable. The uploaded
character swallowed the whole card and half of it disappeared under the veil.

Now a `Row`: text in the leading half, a dedicated 96px art area on the
trailing side — which in this RTL layout is the physical **left**, as asked.
`BoxFit.contain`, no veil, no background: a transparent PNG stays transparent
over the card's own gradient and is never stretched. The watermark letter
remains the fallback when no image is uploaded.

The per-category image already existed and is managed from the Categories page.
No parallel system was created for it.

## 29.4 Home — three blocks, one source

Before: hero baked into the code, promo rail baked into the code, and a
server-driven banner carousel underneath. The admin owned the least visible of
the three and none of the prominent ones.

Migration 030 adds `placement` (`hero` | `promo`) and `subtitle` to the existing
`banners` table, plus `anime` as a destination type.

- **Hero** — the first active `hero` banner. Image, title, subtitle and tap
  destination all come from it. Unset → the bundled design renders unchanged.
- **Promo rail** — every active `promo` banner, in the admin's order, unlimited.
  Empty → the two bundled cards render unchanged.
- **The third carousel is removed** from Home, and `banner_carousel.dart` was
  deleted rather than left as dead code. Existing banners were migrated to
  `promo` so nothing the admin had uploaded disappeared.

Destination is data, not code: a banner with no destination falls back to the
categories tab rather than swallowing the tap silently.

## 29.5 Product cards — measured, not guessed

The grid reserved a fixed `mainAxisExtent: 292`. Measured content height:

```
column 190 → 259     column 165 → 272     column 132 → 285
```

So on an ordinary phone every card carried **33px of dead space** below its
content. The constant had been sized for the narrowest phone and everyone paid
for it.

`productGridDelegate(context)` now derives the extent from the actual column
width and the user's text scale. Narrow phones keep the room they need.

## 29.6 Product image is never recoloured

`ProductPhotoSlot` applied a `ColorFilter.matrix` when stock hit zero — the
system was altering a photograph the shop owner uploaded and showing it in a
colour nobody chose. The filter and its parameter are gone; three call sites
were updated. Out-of-stock is stated by the existing `ProductStockPill` and a
new "نفدت" chip over the image corner.

## 29.7 Auth screens — the gap was in the wrong place

The reference puts `margin-top:auto` on the footer inside a full-height flex
column, so slack falls **between** the card and the footer. Flutter stacked the
footer directly under the card inside a `SingleChildScrollView`, so all the
slack collected **below** it — the reported empty space.

Now `LayoutBuilder` + `ConstrainedBox(minHeight: viewport)` + `Spacer()`: the
Flutter equivalent of that CSS. Content still scrolls when the keyboard opens.
No authentication logic, validation, navigation or artwork placement changed.

## 29.8 Verification

| Command | Result |
|---|---|
| `backend: npx tsc --noEmit` | ✅ clean |
| `backend: npx vitest run` | ✅ **315 passed** (24 files) |
| `admin: npx tsc -b` | ✅ clean |
| `admin: vite build --mode dev\|staging\|prod` | ✅ all three |
| `flutter analyze` | ✅ clean |
| `flutter test --exclude-tags integration` | ✅ **316 passed** |

Live on the DEV stack, the full replacement chain:

```
before   f5fe…  current 2562b8b1.png   version 5fa2470f29
upload   e9e29a2d.png, mode=replace → "استُبدلت الصورة"
after           current e9e29a2d.png   version f5fe5909db
served   200 image/png 344160b
images   e9e29a2d.png active · 2562b8b1.png INACTIVE
```

Also verified live: 44 slots grouped by location in the dashboard; the reworked
drawer showing the live image, a full-width centred drop zone and the
replace/append distinction; the banners page showing the new placement column;
`GET /catalog/home` returning `heroBanner` and two `promoBanners`; and the
Flutter DEV app logging
`▶ [web] base=http://localhost:4000/api GET .../catalog/visuals`.

## 29.9 Not verified

- **Android / iOS** — no JDK, no device. `cached_network_image` pulls native
  plugins (`sqflite`, `path_provider`); the mobile builds must be run on a real
  toolchain.
- **Disk cache across cold starts** — mobile-only. On web there is no disk
  cache, which is why `prefetch()` performs no downloads there (harmless: the
  display path fetches on demand and the browser HTTP cache applies).
- **Pixel-level comparison of the changed screens** — Flutter renders to canvas
  and this environment cannot capture frames. The changes are structural
  (dedicated art area, responsive extent, `Spacer`) and 316 widget tests pass,
  but a human should look at Home, Categories, Cart, Account and the auth
  screens.

## 29.10 Promotion status

**DEV-only.** Not ready for staging until the remaining features are complete
and the mobile builds are verified on a working toolchain.
# STEP 30 — DEV: ONBOARDING SCREEN 2 PRODUCT IMAGE

## 30.1 Goal

Add a real, locally-bundled image into the miniature "product card" on
**Onboarding Screen 2** of the user app, replacing the previous neutral photo
placeholder, so the card gives a visual hint of the real store card without
needing any network access.

## 30.2 Reference design

The source of truth is `Otaku Galaxy v2.dc.html`. In its **slide 2** (ob2)
markup the miniature product card is declared as:

```
position:absolute; bottom:214px; right:10px; width:112px; padding:9px;
border-radius:20px; background:var(--surf); border:1px solid var(--line);
box-shadow:var(--sh)
  └─ .img: height:52px; border-radius:13px; background:var(--ph);
       border:1px dashed var(--ph-line)
```

The reference card ships **no product image**: its image area is literally a
*photo placeholder* (the `--ph` tint, a dashed photo/landscape glyph, and two
loading bars). The reference asset tree also contains no product image at all
— only character art (`art/opt/*.png`) and the store logo.

## 30.3 Asset decision

- **Requested:** a real, visible product image that is available locally.
- **Constraint:** the onboarding runs fully offline (screen is documented
  "محلّية بالكامل — لا شبكة ولا خادم"); the shared real store card
  (`ProductPhotoSlot`) loads a **network** image, which is not acceptable here.
- **Local assets actually bundled** (registered in `pubspec.yaml`):
  `assets/art/opt/*.png` (anime character art) and
  `assets/branding/otaku-galaxy-logo.jpg`. The `assets/images/` folder holds
  uncutated downloaded anime images but is **not** registered in `pubspec.yaml`,
  so it is not bundled and was not used.
  > **Superseded by STEP 46.** `otaku-galaxy-logo.jpg` was deleted in the brand
  > refresh and replaced by `assets/branding/otaku-mark.png`. The decision this
  > section records is unaffected — the asset chosen here was
  > `assets/art/opt/a-luffy-kid.png`, which is unchanged.
- **Chosen:** `assets/art/opt/a-luffy-kid.png` — an already-registered,
  locally-bundled anime figure render that reads as a compact merchandise
  visual inside the 112×52px mini card.

## 30.4 Files changed

- `lib/features/onboarding/presentation/widgets/onboarding_slides.dart`
  — in `OnboardingSlideTwo`, the mini product card's image area
  (previously a `Container` with the `Icons.image_outlined` placeholder)
  now renders the bundled asset via `Image.asset` wrapped in a
  `ClipRRect(borderRadius: 13)` + `ColoredBox(photoSlot)` + `SizedBox`.
  The `BoxFit.cover` crops to the fixed 52px card height, the photo-slot
  backdrop remains beneath while loading, and an `errorBuilder` keeps it
  silent if the asset were ever removed. Card dimensions, radius, padding,
  floating animation and the two loading bars are unchanged.
- `PROJECT_FEATURE_SPEC.md` — this step.

## 30.5 Where the image was placed

Onboarding Screen 2 → "كل ما يخص عالمك، بمكان واحد" → floating mini product
card (start side, `bottom`-anchored) → the image area that occupies the top
of the card (52px tall, radius 13).

## 30.6 Verification

- `flutter analyze` → **No issues found!**
- `flutter test test/onboarding_screen_test.dart` → **11/11 passed** (6 RTL
  overflow checks across 3 sizes × light/dark, slide-1 content & indicators,
  advancing to slides 2–3, single `ابدأ التسوق` CTA, persistence).
- Programmatic slide-2 probe (throwaway test, since removed): the
  `Image.asset('assets/art/opt/a-luffy-kid.png')` was present on slide 2,
  rendered at non-zero size with no layout exception.
- `flutter build web --release` → built; asset confirmed bundled at
  `build/web/assets/assets/art/opt/a-luffy-kid.png`.

## 30.7 Runtime visual verification

**NO.** Flutter web renders to a `<canvas>` with no DOM text/click surface, and
screenshots of the continuously-animating onboarding (floating surfaces) are
torn, so the image could not be visually confirmed in a real renderer in this
environment. The change is verified structurally (asset bundled, present on
slide 2, non-zero size, no overflow) via widget tests and the web build only —
a human should confirm it visually on a device/emulator.

## 30.8 Scope / design note

Per the confirmed decision, a bundled anime art asset was used as the visible
mini-card image. This intentionally deviates from:
- the reference's literal *photo placeholder* (the reference simply provides
  no product image here), and
- the store's "no anime art inside product-image slots" rule, which governs the
  **real** product cards (`anime_product_card.dart`, `product_photo_slot.dart`)
  and does not apply to this decorative onboarding hint.

## 30.9 Promotion status

**DEV-only.** Not promoted; no commit/push/merge/deploy/staging/prod touched.

---

# STEP 31 — DEV: ONBOARDING 2 PRODUCT IMAGE RE-APPLIED + TWO WORKING-TREE PROBLEMS FOUND

**Date:** 2026-09-01. **Branch:** `dev`. No commit, push, merge, or deployment. Only
`onboarding_slides.dart` and this file changed.

## 31.1 Why this step exists — STEP 30's code change was not in the tree

STEP 30 documents this exact task (product image in the Onboarding-2 mini card, asset
`assets/art/opt/a-luffy-kid.png`). **That change was not present in the source when this step
began**: `OnboardingSlideTwo` still rendered the neutral placeholder —
`Container(...) → Center(child: Icon(Icons.image_outlined))`. Only the documentation survived.

The change was therefore re-applied. STEP 30's asset decision was **kept, not overridden**: its
text records `a-luffy-kid.png` as a confirmed decision, and an independent render comparison showed
both it and the alternative read acceptably at slot size, so there was no reason to substitute a
personal preference for a decision already taken with the user.

## 31.2 Implementation

Reference geometry (`Otaku Galaxy v2.dc.html`, slide 2) preserved exactly — card `112px` wide,
`padding:9`, `radius:20`; image slot `height:52`, `radius:13`. Only the slot's *content* changed
from placeholder glyph to a real image:

```dart
Container(
  height: 52,
  width: double.infinity,          // المرجع: عنصر كتلة يملأ عرض محتوى البطاقة
  decoration: BoxDecoration(
    color: context.themeColors.photoSlot,
    borderRadius: BorderRadius.circular(13),
    border: Border.all(color: theme.colorScheme.outlineVariant),
  ),
  clipBehavior: Clip.antiAlias,     // الصورة تتبع نصف قطر الفتحة
  child: Image.asset(
    'assets/art/opt/a-luffy-kid.png',
    fit: BoxFit.cover,              // يملأ بلا تشويه النسب
    alignment: Alignment.topCenter, // يُبقي الوجه داخل القصّ
    filterQuality: FilterQuality.medium,
    errorBuilder: ...,              // أصلٌ مفقود يعيد الرمز لا يُسقط الشريحة
  ),
)
```

`width: double.infinity` is the faithful translation of the reference's block-level `div`, and is
what makes the slot deterministic — without it the `Container` would size to the image's intrinsic
width instead of the card's content box.

**Local, never network** — onboarding runs before the first successful API call and may open with no
connectivity at all; a network image here means an empty card on first launch.

## 31.3 Verification — actually rendered, not inferred

The widget tree was rendered via `RepaintBoundary.toImage()` and the output inspected:

- Measured image rect: **90 × 50 px** — exactly the 94 × 52 slot minus the 1 px borders of the
  floating surface and the slot itself. It fills the content box precisely; no overflow.
- Visible, correctly clipped to the 13 px radius, face in frame under `topCenter`.
- Confirmed in **light**, **dark**, and on a **320 × 640** small screen — identical, since the card
  is fixed-width by reference design.

**A pitfall worth recording:** the first render showed the slot *empty* — and so did the slide's
main `trio-l` art. That was not a bug: `Image.asset` decoding is asynchronous and does not complete
under `tester.pump()`. Wrapping `precacheImage` in `tester.runAsync()` before capturing made both
appear. Anyone verifying images in widget tests will hit this and may wrongly conclude the image is
invisible.

| Command | Result |
|---|---|
| `flutter analyze` | ✅ clean, 0 issues |
| `flutter test --exclude-tags integration` | **387 passed, 1 failed** — the failure is pre-existing, see §31.4 |

## 31.4 [PRE-EXISTING] A failing test that this step did not cause

`test/onboarding_screen_test.dart › slide one … shows the brand header, title, body, chip and CTA`
fails: it expects `'أهلاً بك في مجرة الأوتاكو'`, but `onboarding_slides.dart:294` now reads
`'أهلاً بك في متجر مجرة الأوتاكو'` (the word «متجر» was added).

**Proven not caused by this step:** the change was isolated by temporarily reverting *only* this
step's image hunk and re-running — the test failed identically. The copy edit is someone else's
in-flight change sitting in the working tree.

The reference (`obTitles[0]`, line 2726) says **`'أهلاً بك في مجرة الأوتاكو'` — without «متجر»**,
so the code currently diverges from the reference and the test still encodes the reference. **Left
untouched deliberately**: reverting the wording would undo another session's intentional edit, and
updating the test would ratify a copy change whose intent is not this step's to decide. The fix is
one line either way, once the owner of that edit decides which is correct.

## 31.5 [DATA LOSS] `PROJECT_FEATURE_SPEC.md` was truncated by something outside this step

Earlier in the same working session this file was **8044 lines, ending at STEP 41**. It is now
**5481 lines, ending at STEP 30** (mtime `2026-08-31 09:38`). STEPs 31–41 — the engineering-quality
audit, the DEV→STAGING readiness audit, phone E.164 normalization, deployment infrastructure, the
real Docker verification, the restock/notification-preferences integration, and the splash work —
are **gone from the file**.

They were never committed (this branch has had zero commits throughout), so git cannot restore
them; they exist only in this session's transcript. The standing instruction across all these tasks
has been *append only, never rewrite history* — that instruction was violated by whatever replaced
this file, not by an append.

**Recommended:** commit `PROJECT_FEATURE_SPEC.md` soon so history stops being reconstructible only
from chat, and so a concurrent overwrite is recoverable.

## 31.6 Files changed

- `lib/features/onboarding/presentation/widgets/onboarding_slides.dart` — mini-card image slot only.
- `PROJECT_FEATURE_SPEC.md` — this step (appended).

Card geometry, radius, padding, float animation, the two loading bars, both other slides, and all
startup/routing logic are untouched.

## 31.7 Runtime visual verification

**NO — not on a device or emulator.** Verified by rendering the real widget tree offscreen and
inspecting the pixels (§31.3), which is stronger than static inspection but is not a device run.

Attempts made this session and why they failed: **Linux desktop** — build fails, `libsecret-1`
missing for `flutter_secure_storage_linux` (installing system packages was out of scope).
**Android** (a real device *is* connected, `EEFMR4OJ794LCQNV`) — Gradle's Kotlin compile daemon
could not start; the machine had ~1.2 GiB RAM free with swap nearly exhausted. **Flutter web** —
built successfully and served, but the pane capture did not complete before this step concluded.

## 31.8 Promotion status

**DEV only.** Nothing committed, pushed, merged, or deployed; `staging`, `prod`, and `master`
untouched.

---

# STEP 32 — DEV: PUSH NOTIFICATIONS + CART EMPTY STATE + AUDIT OF THREE ALREADY-DONE ITEMS

**Date:** 2026-09-01. **Branch:** `dev`. No commit, push, merge, or deployment. `staging`/`prod`/
`master` untouched. No provider credentials created or committed.

Five items were requested. **Two were already fully implemented, one was already satisfied, and two
needed real work.** Inspecting first — as instructed — avoided building duplicates of working
systems.

## 32.1 Kurdish localization — infrastructure ALREADY COMPLETE, but unused

Already present and correctly wired, not built by this step:
`AppLanguage.kurdish` (`ckb`), a full `_ckb` translation map, `LocaleCubit` with
`SharedPreferences` persistence, the selector in `personalize_screen.dart`, and in
`app/view/app.dart`: `locale`, `supportedLocales`, the three `GlobalMaterialLocalizations`
delegates, and a `localeResolutionCallback` that falls back to Arabic Material strings (Flutter
ships no `ckb` bundle). Switching language updates the UI immediately; both languages are RTL so
layout does not change.

**The real gap, measured:** `AppStrings` defines 34 keys but `context.strings` has **zero call
sites**, while `lib/` contains **~747 hardcoded Arabic string literals**. The translation layer is
complete and unreachable — switching to Kurdish changes almost nothing on screen.

**Not closed in this step, deliberately.** Routing ~747 literals across ~40 screens through the
localization layer and translating each is a multi-session migration with regression risk on every
screen, and it is a different task from the four others requested here. What was added instead is
the guard that makes such a migration safe: `AppStrings.keys` plus a test asserting **every** Arabic
key has a distinct Kurdish translation — a missing key silently falls back to Arabic (`call()`), so
without this a half-translated screen looks correct and reports nothing.

## 32.2 Social media icons from Admin — ALREADY COMPLETE

Verified end-to-end, nothing built:

| Layer | State |
|---|---|
| Backend | `updateSettingsSchema` validates `social_tiktok`, `social_instagram`, `social_whatsapp`; URLs must be `http(s)://` or empty; WhatsApp additionally accepts an international number |
| Admin | `SettingsPage.tsx` has all three fields with their icons and placeholders |
| Flutter | `StoreSettingsRepository` fetches them; `account_screen.dart` renders `links.tiktok/.instagram/.whatsapp` — **no hardcoded URL anywhere** |
| Refresh | Loaded on splash via `StoreSettingsRepository.refresh()`; an admin change needs no new app build |
| Empty/invalid | Empty means "unset" and the row keeps safe behaviour; the scheme check blocks `javascript:`/`data:` |

The social **icons** themselves are additionally dashboard-managed through the visual-slot system
(`VisualSlots.socialTiktok/socialInstagram/socialWhatsapp`).

## 32.3 Empty cart — CENTERED (real change), and a bug the code read would have missed

`AnimeEmptyState` gained an opt-in `centered` flag; `cart_screen.dart` passes `centered: true`.

**Opt-in, not a default change:** this component is shared by **11 screens**, and the side layout
(artwork breaking the panel edge, action pinned bottom-start) is what the reference specifies for
the rest. Flipping it globally would have redesigned ten screens nobody asked about.

**Bug found by measuring, not reading:** the first implementation rendered the "centered" column
**hugging the right edge** (centre at x=229 instead of 206). Cause: a non-positioned child of a
`Stack` is aligned to `AlignmentDirectional.topStart` — under RTL that is top-**right** — and gets
loose constraints, so it took the width of its widest child rather than the panel's. "Centred inside
a box that is itself stuck to the edge" is not centred. Fixed with `Positioned.fill`.

Verified by rendering the real widget: image `159–253` and button `101–311` both centre on **206.0**
= the panel centre exactly, with the image above the button.

## 32.4 Home header — ALREADY has no container

`_buildBrandHeaderWithSearch()` wraps its content in a `Container` whose decoration is
`const BoxDecoration()` — fully transparent, padding only. Logo, store name, search and bell already
sit directly on the Home background, for guests and authenticated users alike.

The only rectangular surfaces in that area are the **search CTA** and the **notification bell**
(`42×42, radius 15` — the reference's own numbers). Both are the interactive controls the request
explicitly said to keep. **Nothing was changed**, because the described container does not exist and
removing the two that do exist would delete Search and Notifications' affordances. If something
else was meant, pointing at it will make it a one-line change.

## 32.5 Push notifications — full architecture built, provider deliberately not connected

Nothing existed before (`grep` for firebase/fcm/push/device_token found nothing in either
`pubspec.yaml` or `backend/src`). The existing in-app system was **extended, not replaced** — its
`BroadcastResult` already reserved a `push` field as `null`, which now carries a real result.

### Database — migration `038_device_tokens.sql`

`device_tokens(id, user_id → users ON DELETE CASCADE, token UNIQUE, platform, is_active,
last_seen_at, created_at, updated_at)` + partial index `(user_id) WHERE is_active`.

**`UNIQUE` is on `token`, not `(user_id, token)`** — the security-relevant choice. Providers recycle
tokens between devices and apps; inserting a second row would leave the previous owner's row active
and deliver *their* notifications to *someone else's* phone. `ON CONFLICT (token) DO UPDATE`
transfers ownership instead. Rejected tokens are **deactivated, not deleted**, so a device that
stopped receiving leaves a trace.

### Backend
`deviceTokenRepo`, `pushService`, `services/push/index.ts` (a `PushProvider` interface mirroring the
SMS provider: `console` / `noop` / `fcm`, with `console`/`noop` **refusing to boot** in
staging/prod), validators, controller, and routes `GET|POST /api/devices` and
`POST /api/devices/unregister`.

**Security:** no endpoint accepts a client-supplied user id — every operation uses `req.auth!.id`.
The token itself is **never returned** in any response. Broadcasting stays behind `requireAdmin`.
Push failure never fails the request: the in-app record is written **first** and remains the source
of truth, since a push is a best-effort transient alert.

### Flutter
`PushTokenRepository` (talks to the backend — the token is **not** kept only in local storage),
`PushRegistrar` (permission → token → register → follow refresh; `onLogin`/`onLogout` wired into the
existing `AuthCubit` listener in `app/view/app.dart`), and `PushTokenSource`, the single seam to the
provider.

**Why `firebase_messaging` is not in `pubspec.yaml`:** it pulls the google-services Gradle plugin,
which hard-fails without `android/app/google-services.json`. That file is absent, and the app has
three flavors (`.dev`, `.staging`, production) with different application ids, so it needs one per
flavor. Adding the package now would have **broken the Android build for everyone** on the next
pull. `UnconfiguredPushTokenSource` returns no token and no error, so the whole system runs and is
tested without a provider — and does not pretend to deliver anything.

Logout unregisters **before** the session is cleared: the route is authenticated, so doing it after
would 401 and leave the device bound to the account that just logged out.

## 32.6 Provider configuration — required, not supplied

Added to `.env.staging.example` and `.env.prod.example` (placeholders only, **no secret committed**):
`PUSH_PROVIDER=fcm`, `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY`, `PUSH_TIMEOUT_MS`.

Still required before a phone can receive anything:
1. A Firebase project; `google-services.json` per flavor into `android/app/src/{dev,staging,prod}/`.
2. Add `firebase_core` + `firebase_messaging` and the google-services Gradle plugin.
3. Implement `FirebasePushTokenSource` against the existing `PushTokenSource` interface.
4. Complete `FcmPushProvider.obtainAccessToken()` (service-account JWT → OAuth2), or swap the class
   for `firebase-admin`. It currently **throws explicitly** rather than returning a fake token.
5. Android 13+ `POST_NOTIFICATIONS` runtime permission; iOS APNs key if iOS ships.

## 32.7 Tests

| Suite | Result |
|---|---|
| `backend: tsc --noEmit` | ✅ clean |
| `backend: vitest run` | ✅ **401 passed (37 files)** — 12 new in `push-devices.test.ts` |
| `flutter analyze` | ✅ clean |
| `flutter test` | **398 passed, 1 failed** — the failure is pre-existing, see §32.8 |
| `admin: tsc -b` / `lint` / `vitest` / 3 builds | ✅ clean / 0 warnings / 22 passed / all three |

New tests: device-token ownership, token recycling transferring owner, multi-device, cross-user
unregister refused, invalid platform/short token rejected, dead-token deactivation, admin-only
broadcast, in-app record written independent of push; Flutter push lifecycle (login/logout/refresh/
permission-denied/network-failure) and Kurdish key completeness; cart centring measured
geometrically.

**One existing test was updated, not weakened:** `admin-audience` asserted `push: null` from when no
provider existed. Its intent — never conflate "in-app record written" with "push delivered" — is
unchanged and now guarded more strongly: `recipients: 1` while `push.delivered: 0` for a customer
with no registered device, which proves the two numbers are independent rather than one derived
from the other.

## 32.8 Pre-existing failure, not from this step

`onboarding_screen_test.dart › slide one … brand header` expects
`'أهلاً بك في مجرة الأوتاكو'`; the code says `'أهلاً بك في متجر مجرة الأوتاكو'`. Documented in
STEP 31 §31.4, where it was isolated by reverting that step's change and observing the identical
failure. Someone's in-flight copy edit; the reference file agrees with the test.

## 32.9 Real-device push verification

**NO.** No notification was delivered to any device, and none could be: no Firebase project, no
credentials, no `google-services.json`, and the FCM access-token step throws by design. What was
verified is the code path up to the provider boundary — token registration, ownership, recycling,
deactivation, admin authorization, and that the in-app record is written independently of push.

## 32.10 Files changed

**Backend (new):** `migrations/038_device_tokens.sql`, `repositories/deviceTokenRepo.ts`,
`services/pushService.ts`, `services/push/index.ts`, `validators/push.ts`,
`controllers/pushController.ts`, `tests/push-devices.test.ts`.
**Backend (modified):** `config/index.ts`, `services/notificationsService.ts`, `routes/customer.ts`,
`vitest.config.ts`, `tests/admin-audience.test.ts`, `.env.staging.example`, `.env.prod.example`.

**Flutter (new):** `features/notifications/data/push_token_repository.dart`,
`features/notifications/data/push_registrar.dart`, `test/push_and_locale_test.dart`,
`test/cart_empty_state_test.dart`.
**Flutter (modified):** `core/di/injection_container.dart`, `app/view/app.dart`,
`core/l10n/app_strings.dart`, `core/design_system/components/feedback/anime_empty_state.dart`,
`features/cart/presentation/screens/cart_screen.dart`.

**Admin:** none — social settings already complete.

## 32.11 Promotion status

**DEV only.** No commit, push, merge, or deployment; no staging/prod configuration touched; no
provider credentials created or stored.

---

# STEP 33 — DEV: FORCED APP UPDATE + RESPONSIVE MOBILE/TABLET LAYOUT

**Date:** 2026-09-01. **Branch:** `dev`. No commit, push, merge, or deployment. `staging`/`prod`/
`master` untouched. No secrets created or committed.

Two features. The first is new end-to-end; the second extends existing code rather than adding a
parallel system — no new settings store, no new HTTP client, no new routing, no new responsive
framework.

## 33.1 Forced update — backend

**Extended, not duplicated.** `store_settings` already existed with a validated allow-list; five
text keys were added to it (`app_min_supported_version`, `app_latest_version`,
`app_android_store_url`, `app_ios_store_url`, `app_update_message`) beside the existing social and
business groups. No new table, no migration — the keys are rows.

| Piece | File |
|---|---|
| Semantic comparison | `utils/semver.ts` |
| Config + verdict + cache | `services/appVersionService.ts` |
| Server-side enforcement | `middleware/app-version.ts` |
| Public read | `GET /api/catalog/app-version` |
| Admin write | `GET\|PATCH /api/admin/settings/app-version` |

**The minimum is raised from the dashboard with no backend build and no app build.** That is the
whole point of putting it in the database; a constant in code would make every forced update a
server release.

**Caching:** the middleware reads this config on every protected request, so a 30-second TTL cache
sits in front of it; saving from the dashboard invalidates it immediately, so a change takes effect
at once rather than after the TTL.

## 33.2 Semantic version comparison — not string comparison

`'1.10.0' < '1.9.0'` is **true** as strings, because `'1' < '9'` character-wise. That single fact is
why this is its own tested module in both languages: the failure is silent — it either lets a dead
version through or locks out someone on the newest build, with nothing in the logs.

Implemented to SemVer 2.0.0 precedence: major → minor → patch → pre-release, where a pre-release
sorts **below** its stable counterpart, numeric identifiers sort below alphanumeric ones, and build
metadata (`+1`) is excluded from precedence — which is exactly where Flutter's `version: 1.0.0+1`
build number lands, so two builds of one version compare equal.

**Every "don't know" answers `false`.** An unparseable version, an unset minimum, a version the
platform channel could not read — none of them block. Blocking closes the whole app; it is only ever
decided on a comparison that actually happened between two valid values.

### The flavor-suffix trap

`android/app/build.gradle.kts` sets `versionNameSuffix = "-dev"` and `"-staging"`. So a dev build
reports `1.0.0-dev`, which by SemVer rule is **lower** than `1.0.0` — meaning the moment a minimum
equal to the current version were set, every dev and staging build would be blocked, correctly by
the spec and absurdly in practice.

`normalizeInstalledVersion()` strips exactly those two Gradle-added suffixes at the platform
boundary where Gradle added them. They are channel labels, not releases the team manages; the app's
real version is `version:` in `pubspec.yaml`. Genuine pre-release identifiers (`-beta.1`) are left
untouched and compared by the rules. Both behaviours are tested.

## 33.3 Forced update — Flutter

`Splash → load config → compare → block or continue`, with the check running **in parallel** with
the splash, never delaying it.

`ForceUpdateGate` sits in `MaterialApp.builder`, above `OfflineGate` and above the router.

**It replaces the tree; it does not cover it.** When an update is required the router is not built
at all. A layer painted over a live router is still bypassable — a deep link or a back press moves
what is underneath while you believe you are blocking. With no router in the tree there is no route
to reach:

| Bypass attempt | What stops it |
|---|---|
| Back button | `PopScope(canPop: false)` inside the gate's own `Navigator` — without a `Navigator` a `PopScope` never registers |
| Direct route / deep link | No router is built |
| Guest mode, logout/login | The gate never reads auth state |
| Restart the app | The last verdict is persisted and read before any network call |
| Return from background | Re-checked on every resume |
| Editing the APK | The server rejects the request — §33.4 |

**Network failure does not block, and does not unblock.** A dead server must not close the app on
every user at once; the app falls back to the last successful config, and if none exists, no block
at all. But once a **successful** response has said the version is below minimum, the verdict is
persisted and survives restart and airplane mode — otherwise turning off Wi-Fi would be a two-line
bypass. A later successful response saying otherwise clears it.

## 33.4 Server-side enforcement

`X-App-Version` is attached to every request by the `ApiClient` interceptor, read synchronously from
a value primed once during DI before the client is constructed (the interceptor cannot await a
platform channel, and deferring it would leave the startup requests — the ones that matter —
without the header). Requests below the minimum get **426 Upgrade Required** with code
`APP_UPDATE_REQUIRED`.

**A missing header passes, deliberately.** Blocking on absence would break every already-installed
client the instant this shipped — that is an API outage, not a forced update. So the effect on
existing clients is nil until a minimum is set. Mounted on `/api` customer routes only: `/api/auth`
stays open, `/api/catalog` is public and carries the version endpoint itself, and `/api/admin` is a
browser dashboard with no app version.

**The version endpoint is outside the check.** A blocked user needs precisely that route to learn
why they are blocked and where to go; gating it would make the block a closed loop.

## 33.5 Store URLs

Both are dashboard-configured; the client picks by platform and falls back to the other when only
one is set — a button that opens a slightly wrong store beats a dead button on a screen with no
other exit. When neither is set the screen says so instead of silently doing nothing.

## 33.6 The update screen

`features/app_update/presentation/screens/force_update_screen.dart` — branding row, illustration,
message, current/required versions, and one button.

**No "Skip", "Later", or "Continue".** Any of them voids the point: the block exists because the old
version no longer works against the server, so "later" means a broken screen, not a deferred
experience. A test asserts none of those labels can appear. The layout follows `OfflineGate` so the
app's two blocking screens share one visual language, and it scrolls so a small phone with enlarged
text cannot overflow it.

## 33.7 Responsive strategy

**The negative guarantee first: everything below 600 pt is pixel-identical to the reference.** The
phone layout was built against `Otaku Galaxy v2.dc.html` precisely; responsiveness is an addition
for wider screens, not a re-tuning of it. Every constraint added is a `maxWidth` — inert on phones.

`tokens/app_breakpoints.dart` is the single responsive utility (no `flutter_screenutil` in this
project, and none introduced):

| Token | Value | Why |
|---|---|---|
| `Breakpoints.compact` | 360 | below: small phone |
| `Breakpoints.medium` | 600 | the width at which a third grid column first fits at a readable card size |
| `Breakpoints.expanded` | 840 | two panes fit side by side |
| `kFormMaxWidth` | 480 | beyond this the caret drifts from its label |
| `kReadingMaxWidth` | 720 | line-length limit for comfortable reading |
| `kGridMaxWidth` | 1100 | grids are made of cards, not lines |
| `kSheetMaxWidth` / `kNavBarMaxWidth` | 560 | a sheet stays a sheet; a nav bar stays in thumb reach |

`context.screenClass` measures the **shortest side**, not the current width. A large phone in
landscape is 932 pt wide and would otherwise be treated as a tablet — tablet columns and tablet
padding on a 430 pt-tall screen. The short side is what stays constant through rotation.

## 33.8 Product grid

Column count is derived from the **card's usable width**, never from a device name, and from the
**available width**, not the screen width — the same grid may render inside a constrained frame.

```
phone 393 → 2 columns, card 172.0  ← identical to the reference, to the pixel
small 320 → 2 columns
large 430 → 2 columns, card 190.5
600      → 3 columns
tablet 834 → 4 columns
landscape 1194 → 5 columns
```

Bounded by `kProductCardMinWidth = 150` (below which names and prices break) and
`kProductCardMaxWidth = 230`, capped at 5 columns per spec. Above ~1200 pt of available width the
cap means cards widen instead of a sixth column appearing — reachable only outside `kGridMaxWidth`,
which frames content first. All four grid call sites and the loading skeleton inherit this from
`productGridDelegate`, so skeleton and real grid stay in lockstep and content does not jump when
data arrives.

## 33.9 Navigation

**The information architecture does not change: the same five destinations at every width**, with
the reference design intact. The only change is that the floating bar stops stretching — five items
spread across 1200 pt become lost icons in vast gaps, and far from the thumb. It is capped and
centred. On phones the bar is unchanged (screen width − 28, exactly the reference's 14 pt padding).

## 33.10 Shared components made responsive

`ProductGrid` (columns), `OtakuBottomNav` (max width), `OtakuSheet` and `LoginGateSheet` (max width,
with `heightFactor: 1` — an `Align` without it expands to the full available height and the sheet
grows a gap above its own content, a bug on **every** device, not just tablets), `AuthScaffold`
(form card and footer at `kFormMaxWidth`, gradient header still full-bleed), plus
`ResponsiveContentFrame` as the new shared primitive. No component was duplicated for tablets.

**Dialogs:** this design uses no `AlertDialog` anywhere — every confirmation is an `OtakuSheet`, so
capping the sheet covers the "dialogs become excessively wide" case entirely.

## 33.11 Screens framed

`MainNavigationScreen` (one frame covering all five tabs) plus, individually: orders, order detail,
notifications, galaxy points, settings, order data, order review, write review, rate order, product
detail — at `kReadingMaxWidth`; favorites, category products, search, collection detail — at
`kGridMaxWidth`, so the grid keeps room for more columns. Auth screens at `kFormMaxWidth`.

## 33.12 Tests

| Suite | Result |
|---|---|
| `backend: tsc --noEmit` | ✅ clean |
| `backend: vitest run` | ✅ **419 passed (38 files)** — 18 new in `app-version.test.ts` |
| `flutter analyze` | ✅ clean |
| `flutter test --exclude-tags integration` (CI's own command) | ✅ **609 passed, 1 failed** — pre-existing, §33.14 |
| `flutter test` integration tag | **9 passed, 2 skipped, 1 failed** — dev-data, §33.14 |
| `admin: tsc -b` / `oxlint` / `vitest` / builds | ✅ clean / 0 warnings / 26 passed / dev+staging+prod |

New: `backend/tests/app-version.test.ts` (18), `test/force_update_test.dart` (18),
`test/force_update_gate_test.dart` (10), `test/responsive_layout_test.dart` (36),
`admin/src/types/appVersion.test.ts` (4).

Covered explicitly: below minimum → blocked; equal → allowed; above → allowed; `1.10.0` vs `1.9.0`
in all three languages; response parsing; per-platform store URL; the screen offering no bypass;
`PopScope` blocking back; the verdict surviving restart with the network down; network failure not
blocking; a malformed minimum rejected before it can be written; only an admin able to set it; the
`X-App-Version` header present and absent.

Existing size-swept suites gained `tablet` (834×1112) and `tablet-landscape` (1194×834): auth
screens (48 pass), the design-system smoke sweep (290 pass, both themes), onboarding, splash,
personalize.

**Two existing tests were updated, both for intentional changes, neither weakened.**
`product_grid_parity_test` modelled 2 columns by hand at every width; it now derives the count from
`productGridColumns`, keeping its actual purpose (skeleton height == real grid height, so content
does not jump) and additionally asserting 3 columns at 600 pt. `api_integration_test` expected the
pre-E.164 phone format `07748366119` where the server now canonicalises to `+9647748366119`; it now
asserts the canonical contract — the old expectation measured "does the server echo my input"
rather than "does it return the same number in its canonical form", and breaks on any correct
normalisation.

## 33.13 Two defects found while testing

**`/health` was behind the global rate limiter.** Registered after `globalRateLimiter()`, it shared
the 300-per-15-minutes bucket with real traffic, so a burst made the liveness probe return 429 —
Docker and nginx read that as a dead container and restart a healthy server, turning load into an
outage. It surfaced here for real: back-to-back suite runs consumed the bucket and the integration
tests reported "server is down" while it was serving. Fixed by registering `/health` before the
limiter; confirmed by the `RateLimit-*` headers disappearing from its response.

**`api_integration_test` fails instead of skipping when the backend is down.** `setUpAll` calls
`markTestSkipped` and returns, but the tests still run and die on `LateInitializationError`. Left
alone — out of scope, and noted here so the next reader does not mistake it for a real failure.

## 33.14 Failures that are not from this step

**`onboarding_screen_test` — slide-one title.** Expects `'أهلاً بك في مجرة الأوتاكو'`; the code says
`'أهلاً بك في متجر مجرة الأوتاكو'`. Documented in STEP 31 §31.4, where it was isolated by reverting
that step's change and observing the identical failure. The reference file agrees with the test.

**`api_integration_test` — accessories subcategories.** The test requires every subcategory to
contain at least one product. Queried directly against the dev database: `أساور`,
`إكسسوارات أخرى`, `ساعة يد / ساعة جيب`, `قلائد`, `ميداليات` all hold **0** products. None exist in
`scripts/seed.ts` — they were added through the dashboard without products. This is dev catalogue
data, not code, and populating it is not this step's call.

**`db:seed` no longer creates an admin** (it requires `SEED_ADMIN_PHONE` / `SEED_ADMIN_PASSWORD` —
the correct hardening), so the seed-admin integration test asserted a credential the project
deliberately stopped creating. It now skips with a message naming those variables instead of
failing; no hardcoded credential was re-introduced.

## 33.15 Formatting churn — disclosed

`dart format` was run over the touched feature directories and reformatted **51 files**, most of
which this step did not otherwise change. The drift came from uncommitted edits in earlier steps
(the committed versions are format-clean); the changes are whitespace and line-wrapping only, they
cannot alter behaviour, and `flutter analyze` plus the full suite were re-run after. Noted because
it widens this step's diff beyond its scope.

## 33.16 What still needs a real device or store

Not verified, and not verifiable here:

- No run on a physical phone or tablet — no Android build was produced (the Kotlin compile daemon
  cannot start in this environment, STEP 31), and the Linux desktop target is missing `libsecret-1`.
  Everything above was verified through the widget-test renderer at the stated sizes.
- No real store listing: `androidStoreUrl` / `iosStoreUrl` are unset, so the button was tested
  through an injected opener, not by launching Play or the App Store.
- `package_info_plus` was added and reads `version:` from `pubspec.yaml` through the platform, but
  the platform channel itself was never exercised on a device — tests use an injected version
  source. Its Android side needs no configuration file (unlike Firebase), and the project's
  `compileSdk 37` / Java 17 satisfy it.
- No landscape rotation on real hardware, no notch/cutout device, no physical keyboard overlap.

## 33.17 Files changed

**Backend (new):** `utils/semver.ts`, `services/appVersionService.ts`, `middleware/app-version.ts`,
`tests/app-version.test.ts`.
**Backend (modified):** `app.ts`, `repositories/settingsRepo.ts`, `services/settingsService.ts`,
`validators/franchises.ts`, `controllers/publicExtrasController.ts`,
`controllers/adminExtrasController.ts`, `routes/catalog.ts`, `routes/admin.ts`.

**Flutter (new):** `features/app_update/domain/app_version.dart`,
`domain/app_version_config.dart`, `data/installed_version.dart`, `data/app_version_repository.dart`,
`presentation/force_update_gate.dart`, `presentation/screens/force_update_screen.dart`,
`core/design_system/tokens/app_breakpoints.dart`, `test/force_update_test.dart`,
`test/force_update_gate_test.dart`, `test/responsive_layout_test.dart`.
**Flutter (modified):** `pubspec.yaml` (+`package_info_plus`), `app/view/app.dart`,
`core/di/injection_container.dart`, `core/network/api_client.dart`,
`core/constants/api_endpoints.dart`, `core/design_system/design_system.dart`,
`components/layout/product_grid.dart`, `components/navigation/otaku_bottom_nav.dart`,
`components/sheets/otaku_sheet.dart`, `components/sheets/login_gate_sheet.dart`,
`features/auth/presentation/widgets/auth_scaffold.dart`, `main_navigation_screen.dart`, and the
14 screens listed in §33.11; five existing test files re-swept at tablet sizes.

**Admin (new):** `types/appVersion.ts`, `api/appVersionApi.ts`, `types/appVersion.test.ts`.
**Admin (modified):** `pages/SettingsPage.tsx` — a version card with semver validation and an
explicit warning that raising the minimum blocks every older install immediately, plus a check that
refuses a minimum above the declared latest version (the setting that would block everyone).

## 33.18 Promotion status

**DEV only.** No commit, push, merge, or deployment; `staging`, `prod` and `master` untouched; no
secrets created or stored.

---

# STEP 34 — DEV: SOCIAL ICONS · FAVORITES EMPTY STATE · HOME HEADER SURFACE · CLASSIC SEARCH ICON

**Date:** 2026-09-01. **Branch:** `dev`. No commit, push, merge, or deployment. `staging`/`prod`/
`master` untouched. Kurdish localization **not** touched — explicitly postponed.

Four items. One was already built and needed verifying, not rebuilding; three were real changes. The
third turned out to have a cause nothing in the code read like.

## 34.1 Social icons — the system already existed; it was verified, not duplicated

Inspecting first found the whole feature in place, so nothing was rebuilt:

| Layer | What already exists |
|---|---|
| Backend | Migration `032_social_icon_slots.sql` seeds `social_tiktok`, `social_instagram`, `social_whatsapp` into `visual_slots` (group `account`) |
| Admin | `VisualSlotsPage.tsx` (`/visuals`) lists every slot with upload, activate, reorder, delete |
| Flutter | `_SocialRow` in `account_screen.dart` renders `ManagedArtwork.orWidget(slot: …, fallback: Icon(…))` |
| Caching | `cached_network_image`, the project's existing image cache |
| Propagation | `VisualsRepository` refreshes on splash **and** on app resume (2-minute throttle), pushing a `ValueNotifier` revision that rebuilds only the affected artwork |

**Why no separate table was added:** the icon is a *managed image*, which is exactly what
`visual_slots` already is. `store_settings` holds the **URLs** (text), and the two stay separate on
purpose — merging them would mean clearing an icon could clear the link with it. A test now pins
that independence in both directions.

**Verified against the running dev backend, not by reading code** — `tests/social-icons.test.ts`
drives the real admin API: the three slots are listed for an admin; an admin sets an icon on each
and the public `/api/catalog/visuals` (the exact route the app reads) then serves those URLs; with
nothing configured the slots are **absent** from the payload, which is the app's "unconfigured"
signal and the path to the Material fallback; setting or clearing an icon leaves the social URL
untouched, and vice versa; a non-admin gets 403; a malformed URL is rejected before it is written.

Two facts the tests surfaced that reading the code would not have:
- The server refuses to bind a slot to a file that was never uploaded (`MEDIA_NOT_FOUND`), so the
  test has to upload first — a real guard against an icon pointing at a missing file.
- The dev database currently has all three slots present with **0** active images, i.e. every
  platform is on the fallback icon today.

**The one gap that was real — discoverability.** The icons are managed under «رسوم الشخصيات»
(character artwork); an admin looking for a TikTok icon has no reason to look there. Fixed with a
cross-reference on the Settings page pointing at the exact slots. Copying the upload UI into
Settings instead would have created a second parallel upload system.

## 34.2 Favorites empty state — the cart's centred pattern, reused

`favorites_screen.dart` passes `centered: true` to the shared `AnimeEmptyState` — the same opt-in
flag STEP 32 added for the cart. No new widget, no fork of the component.

**Opt-in, still not a default.** The component is shared by eleven screens; the side layout
(artwork breaking the panel edge, action pinned to the start) is what the reference specifies for
the rest. Flipping the default would silently redesign nine screens nobody asked about — a test now
asserts the side layout survives for a caller that does not opt in.

Verified by measurement at three widths — small phone (320), phone (412), tablet (834): the artwork
sits above the button, and both centre on the panel's centre within 6 px, under RTL. The measurement
is repeated rather than assumed because this is exactly where the RTL `Stack` trap bit last time: a
non-positioned `Stack` child aligns to `AlignmentDirectional.topStart`, which in Arabic is the
**right** edge, so a column can be "centred" inside a box that is itself glued to the edge.

## 34.3 Home header — the surrounding rectangle, and what actually caused it

**Found, and it was not a container.** The header's `Container` really did carry
`decoration: const BoxDecoration()` — empty, no colour, no surface. Reading the code stops there and
concludes there is nothing to remove. That conclusion was wrong.

The rectangle came from two lines working together:

```dart
Container(clipBehavior: Clip.hardEdge, …          // ← the hard edge
  child: Stack(children: [
    PositionedDirectional(top: -96, end: -70,     // ← a 250×250 radial glow,
      child: … RadialGradient(primary @20% → 0)   //   deliberately out of bounds
```

A soft circular glow, positioned outside its parent and then **clipped flat**. `Stack` clips its own
overflow by default, so the glow was cut to the Stack's bounds — which are precisely the header's
content box. A gradient meant to fade away became a hard-edged tinted rectangle around the logo,
store name, bell and search together.

**Both were removed**; the `Container` became a plain `Padding`. Nothing else moved: same padding
(18/18/18/0), same children in the same order, same 15 px gap before the search card. The bell keeps
its own 42×42 surface and the search card keeps its own — those are the two interactive controls,
not the parent surface, and removing them would strip Search and Notifications of their affordance.

### Proved by pixels, and proved to actually detect the fault

`test/home_header_surface_test.dart` renders the **real** `HomeScreen`, captures the frame through a
`RepaintBoundary`, and asserts that the band between the identity row and the search card (y 71–82,
where no widget is painted) is nothing but the background colour, in both light and dark.

The band was chosen by measuring row by row, not guessed — and the first attempt sampled the wrong
one. The top strip (above the 18 px padding) is clean in **both** versions, because the glow was
clipped by the `Stack`, which starts after the padding, not by the outer `Container`. A test built
on that strip would have passed on the broken code and proved nothing.

The finished test was then run against the original code with the glow and clip restored: it
**fails** there in both themes, and passes after the removal. Measured: 67 tinted pixels in that band
before, 0 after.

Two further pieces of test hygiene this needed:
- **The project's real fonts are loaded** via `FontLoader`. Without them `flutter test` measures text
  with a fallback font whose glyphs are all one width, which mis-measures Arabic badly — it reported
  a 44 px overflow that shrank to 3 px once the real fonts were in.
- **The home request is left pending**, so the `FutureBuilder` stays in its loading state and the
  header is measured alone, uncontaminated by an unrelated defect in the body (§34.6).

## 34.4 Classic search icon — one constant, applied globally

Audited every search representation in `lib/`. There were exactly two, both `Icons.search_rounded`:
the gradient circle in the home header, and the header action on the category-products screen. The
search screen's own field has no leading icon (only a clear button), and no other screen or shared
component draws one.

There was no shared icon constant, so the two were independent copies. Added
`core/design_system/tokens/app_icons.dart` with `AppIcons.search = Icons.search` — the standard
Material magnifying glass rather than the rounded-stroke variant — exported from the design-system
barrel and used at both sites. Size, colour, padding and hit area are unchanged at both.

A test walks every `.dart` file under `lib/` and fails if any writes `Icons.search` (or
`manage_search` / `travel_explore`) outside the constant's own file, so a third site cannot quietly
reintroduce a second search icon. Writing that check had its own trap worth recording: the naive
pattern `Icons\.search` matches `AppIcons.search` as a substring, so the check reported the fix as
the fault; it needs a `(?<![A-Za-z])` guard.

## 34.5 Tests

| Suite | Result |
|---|---|
| `flutter analyze` (lib **and** test) | ✅ clean |
| `flutter test --exclude-tags integration` | ✅ **625 passed, 1 failed** — pre-existing, §34.7 |
| `backend: tsc --noEmit` | ✅ clean |
| `backend: vitest run` | ✅ **425 passed (39 files)** — three consecutive clean runs, §34.7 |
| `admin: tsc -b` / `oxlint` / `vitest` / builds | ✅ clean / 0 warnings / 26 passed / dev+staging+prod |

New: `tests/social-icons.test.ts` (6), `test/home_header_surface_test.dart` (6),
`test/favorites_empty_state_test.dart` (4), `test/search_icon_and_social_icons_test.dart` (6).

Also fixed, both introduced by STEP 33 and caught here: an `oxlint` warning in
`admin/src/types/appVersion.test.ts` (a literal-vs-literal comparison written to demonstrate the
string-comparison trap — now via variables, same demonstration), and a
`curly_braces_in_flow_control_structures` info in `test/force_update_gate_test.dart`. STEP 33
reported `flutter analyze` clean having run it on `lib/` only; run over the whole project it was not.

## 34.6 A real overflow found in passing — reported, not fixed

Rendering `HomeScreen` in a test for the first time exposed a genuine `RenderFlex` overflow in
`home_compositions.dart` — the promo card's text column overflows its fixed 66 px content box by
**3.0 px** with the real fonts loaded (44 px with the test fallback font, which is the misleading
number). It reproduces on the ordinary path where no banners are configured, so it is not
test-only.

**Not fixed:** it is in a different widget on a screen this task only touched the header of, and the
brief says not to change unrelated screens. It is recorded here with its measurement so the next
person does not have to rediscover it. STEP 33's responsive audit did not catch it because no test
rendered `HomeScreen` at all.

## 34.7 Failures that are not from this step

**`onboarding_screen_test` — slide-one title.** Expects `'أهلاً بك في مجرة الأوتاكو'`; the code says
`'أهلاً بك في متجر مجرة الأوتاكو'`. Documented in STEP 31 §31.4, isolated there by reverting that
step's change and observing the identical failure. The reference file agrees with the test.

**Two red backend runs — cause identified, and it was self-inflicted.** One run reported 11 failures
across 2 files and another 6 across 5. Both happened while a *second* suite was running against the
**same dev database** — the Flutter suite in one case, a second `vitest run` in the other. The
backend suite shares test users, `store_settings` and `visual_slots` with whatever else is talking
to that database, so two concurrent runs delete each other's fixtures.

Run sequentially on identical code the suite is **green three times in a row: 425/425 (39 files)**.
So this is not test-order dependence and not a defect introduced here — it is that the suite is not
safe to run concurrently against a shared database, which is worth knowing before anyone wires it
into a parallel CI job.

## 34.8 Files changed

**Flutter:**
- `features/home/presentation/screens/home_screen.dart` — removed the clipped glow and the clipping
  container (§34.3); search icon now from the shared constant.
- `features/favorites/presentation/screens/favorites_screen.dart` — `centered: true`.
- `features/cart/presentation/screens/cart_screen.dart` — comment only; it claimed the cart was the
  only centred empty state, which is no longer true.
- `features/categories/presentation/screens/category_products_screen.dart` — shared search constant.
- `core/design_system/tokens/app_icons.dart` — **new**, the shared icon constant.
- `core/design_system/design_system.dart` — export it.
- `test/home_header_surface_test.dart`, `test/favorites_empty_state_test.dart`,
  `test/search_icon_and_social_icons_test.dart` — **new**.
- `test/force_update_gate_test.dart` — analyze fix.

**Backend:** `tests/social-icons.test.ts` — **new**. No production backend file changed; the social
icon system already existed and needed no extension.

**Admin:** `src/pages/SettingsPage.tsx` — cross-reference to where the icons are managed.
`src/types/appVersion.test.ts` — lint fix.

## 34.9 What could not be tested here

- **No real device or physical screen.** Every visual claim above is from the widget-test renderer
  at the stated sizes with the project's real fonts. No Android build was produced (the Kotlin
  compile daemon cannot start in this environment, STEP 31) and the Linux desktop target is missing
  `libsecret-1`.
- **No real social icon was uploaded through the dashboard UI.** The admin *API* path was exercised
  end to end, but the browser flow (file picker → `/api/uploads` → assign to slot) was not clicked
  through; the dev database still shows all three slots with 0 images.
- **Propagation was verified through the endpoint the app reads, not on a device.** That the app
  re-fetches on resume is established by `VisualsRepository`'s existing lifecycle listener, not by
  observing a running phone update its icon.
- **The classic search icon's appearance** is asserted as the correct `IconData`, not compared
  visually against a rendered glyph.

## 34.10 Promotion status

**DEV only.** No commit, push, merge, or deployment; `staging`, `prod` and `master` untouched; no
secrets created or stored. Kurdish localization untouched.

---

# STEP 35 — DEV: BOTTOM-NAV SURROUND · PROMO CARD OVERFLOW · CATEGORY HEADER SURFACE

**Date:** 2026-09-01. **Branch:** `dev`. No commit, push, merge, or deployment. `staging`/`prod`/
`master` untouched. Kurdish localization not touched.

Three UI fixes. In each case the visible symptom was not where it looked like it was, so each was
located by rendering the real screen and reading pixels — then each fix was re-verified by restoring
the old code and confirming the new test fails on it.

**No backend or admin change was needed or made.**

## 35.1 Bottom navigation — the surrounding light surface

**The nav bar was innocent.** `MainNavigationScreen` uses `Scaffold(extendBody: true)`, which makes
Scaffold report a bottom `MediaQuery` padding equal to the nav bar's height so the body can paint
behind it. Any tab that wraps its content in a default `SafeArea` **consumes** that padding — its
content then stops above the bar, and the empty strip left behind shows the scaffold background as a
light surface framing the floating bar.

Four of the five tabs already passed `bottom: false`:

| Tab | before |
|---|---|
| Categories, Community, Cart, Account | `SafeArea(bottom: false, …)` ✅ |
| **Home** | `SafeArea(…)` — default `bottom: true` ❌ |

Home alone was the outlier — which is exactly why the request described the goal as "match the
behaviour already implemented successfully on the Categories screen". One line, in the tab, not in
the navigation component: `bottom: false`.

**Verified by pixels.** `test/bottom_nav_surface_test.dart` builds the production shell
(`extendBody: true` + the real `OtakuBottomNav` + the real `HomeScreen`) and asserts that the left
margin beside the floating bar is **not** uniformly `scaffoldBackgroundColor` — i.e. screen content
reaches it. With `bottom: false` reverted, both light and dark fail; with it, both pass.

A first attempt asserted on `HomeScreen`'s own rect and **passed on the broken code** — `extendBody`
gives the body full height either way, so that measured nothing. The test now measures the content
column *inside* the `SafeArea`, which is what the padding actually moves.

The bar keeps its own surface, its five destinations and their labels — a test pins all five plus
the fact that the bar's own fill still differs from the page behind it.

## 35.2 Promo card — the 3 px overflow, and its arithmetic

Reported in STEP 34 §34.6, fixed here. The reference (`Otaku Galaxy v2.dc.html` line 609–615) says:

```
container: padding:14px 18px 0        ← the 14 is OUTSIDE the card
card:      width:196px; height:112px  ← the card itself is 112
inner:     padding:16px 16px 16px 76px
```

The implementation had `SizedBox(height: 112)` around the whole rail, and the `ListView` then took
14 of it as top padding. So the card got **98**, not 112, and its text box **66**, not 80 — while the
two lines of text need 69. Hence 3 px.

**The reference number had been applied to the row instead of the card.** The fix restores the
reference geometry literally: the rail is `card + 14`, and the card is given its own height. No
clipping, no smaller type, no `overflow: hidden`. A test asserts the card measures exactly
**196 × 112** with **14 px** above it, so a future "fix" that grows the rail while leaving the card
squeezed cannot pass.

**One more real case was found while testing:** at a 1.2× text scale the card still overflowed,
because a fixed height cannot hold growing text. The height now follows the text scale the same way
`productCardExtentFor` already does for product cards — padding stays fixed, only the text portion
scales, clamped at 1.6×. At scale 1.0 the result is exactly 112, so nothing about the design changes
for anyone who has not enlarged their font.

Covered at five widths (320 / 412 / 430 / 834 / 1194), both themes, with and without
dashboard-managed banners, and with only one card (no active discounts).

## 35.3 Category products — the header surface

The faded strip behind the category title was `OtakuScreenHeader.gradient`: a container filled with
the category's gradient, with a 28 % black scrim painted over it for text contrast. The scrim is what
made a vivid palette read as a dull, washed rectangle cutting across the page under the title.

Replaced with the plain `OtakuScreenHeader` variant, which paints **no background at all** — the
same architecture `CategoriesScreen` already uses (`.tab`). No new component, no screen-specific
workaround. The header's ink follows `colorScheme.onSurface` automatically once `_onGradient` is
false, so the back and search buttons stay legible without a per-screen colour. The now-unused
`_category` field and its assignment were removed.

**This deliberately departs from the reference design, on an explicit request.** Line 4345 of the
reference sets `catHeadStyle` to `background:${grad}` for this header. The category's identity colour
is therefore gone from this screen; it still distinguishes the category on its card and in the home
rail.

**Verified by pixels** across both themes and three title lengths — `حقائب`, `إكسسوارات`,
`ملابس وقمصان الأنمي المطبوعة` — plus a tablet width: the band above the title must contain nothing
but the page's own background colour. Restoring the gradient header fails 7 of the 8 cases. Title,
back navigation, search action and the product grid all still render.

## 35.4 Tests

| Suite | Result |
|---|---|
| `flutter analyze` (whole project) | ✅ clean |
| `flutter test --exclude-tags integration` | ✅ **653 passed, 1 failed** — pre-existing, §35.5 |
| backend / admin | **not run — nothing in either was changed** |

New: `test/bottom_nav_surface_test.dart` (6), `test/home_promo_rail_overflow_test.dart` (14),
`test/category_header_background_test.dart` (8), and `test/support/render_harness.dart` — the shared
font-loading and pixel-snapshot helper, extracted rather than copied a fourth time.

**Every one of the three fixes was verified against its own old code**: the previous implementation
was restored, the new test observed to fail, then the fix put back and the test observed to pass.
A pixel test that has never been shown to fail proves nothing.

`loadProjectFonts()` is used by all three. Without the project's real fonts `flutter test` measures
Arabic with a fixed-width fallback: the same promo card reported **44 px** of overflow under the
fallback and **3 px** under the real fonts.

## 35.5 Pre-existing failure, not from this step

`onboarding_screen_test` — slide one expects `'أهلاً بك في مجرة الأوتاكو'`; the code says
`'أهلاً بك في متجر مجرة الأوتاكو'`. Documented in STEP 31 §31.4, where it was isolated by reverting
that step's change and observing the identical failure. The reference agrees with the test.

## 35.6 Files changed

| File | Why |
|---|---|
| `features/home/presentation/screens/home_screen.dart` | `SafeArea(bottom: false)` so content passes behind the nav bar, as the other four tabs already do |
| `features/home/presentation/widgets/home_compositions.dart` | rail height = card + the reference's 14 px outer padding; card height follows text scale |
| `features/categories/presentation/screens/category_products_screen.dart` | plain header instead of the gradient one; removed the `_category` field it was the only user of |
| `test/support/render_harness.dart` | **new** — shared font loading + pixel snapshot |
| `test/bottom_nav_surface_test.dart` | **new** |
| `test/home_promo_rail_overflow_test.dart` | **new** |
| `test/category_header_background_test.dart` | **new** |

Nothing else was touched — no backend, no admin, no social icons, no favorites empty state, no home
header, no search icon.

## 35.7 What was tested, and how

**Actually executed:** `flutter analyze` over the whole project; the full Flutter suite; each of the
three new test files run individually against both the fixed and the pre-fix code.

**Verified through widget/pixel tests** (real widgets rendered, real fonts, frames captured through
a `RepaintBoundary` and read pixel by pixel): the absence of a surface around the nav bar in light
and dark; Home and Categories content reaching the bottom of the shell; the five destinations still
present; the promo card at five widths, two themes, both banner paths and two text scales, and its
196 × 112 geometry; the absence of a surface behind the category title in two themes, three title
lengths and two widths. All under RTL — Arabic locale with the localization delegates, or an
explicit `Directionality`.

**Verified by source guard, not by rendering:** that the Community, Cart and Account tabs pass
`bottom: false`. Building those three screens needs cubits unrelated to this change; the guard fails
if any tab reverts to a default `SafeArea`, which is the regression that matters.

**Not tested on a physical device:** nothing here ran on real hardware. No Android build was
produced (the Kotlin compile daemon cannot start in this environment, STEP 31) and the Linux desktop
target is missing `libsecret-1`. Specifically unverified on device: how the removed surfaces look on
a real display, behaviour with a real gesture-navigation home indicator or a notch, and the promo
card at system font scales set from Android/iOS settings rather than an injected `TextScaler`.

## 35.8 Promotion status

**DEV only.** No commit, push, merge, or deployment; `staging`, `prod` and `master` untouched.

---

# STEP 36 — DEV: CATEGORY HEADER KEEPS ITS COLOUR, LOSES THE BLACK SCRIM

**Date:** 2026-09-01. **Branch:** `dev`. No commit, push, merge, or deployment. `staging`/`prod`/
`master` untouched. Kurdish localization not touched.

Corrects STEP 35 §35.3, which removed the wrong thing.

## 36.1 Root cause

`OtakuScreenHeader` painted `ColoredBox(Colors.black, alpha: 0.28)` across the full header
(`Positioned.fill`, above the gradient and below everything else) whenever the gradient variant was
used. The category's identity gradient was intact underneath; the scrim on top is what made the same
colour look darker and duller inside its own header than on the category card or the home rail.

The scrim was not from the design. The reference sets `catHeadStyle` to `background:${grad}` alone
(line 4345) with `color:#fff` text; the white glow at 14 % and the `rgba(0,0,0,.24)` chips behind the
back and search buttons are in the reference and stay.

STEP 35 read the dull result and removed the **gradient**, leaving a plain header. That fixed the
dullness by deleting the colour — the opposite of the intent. This step restores the colour and
removes only the scrim.

## 36.2 What changed

**`core/design_system/components/navigation/otaku_screen_header.dart`** — deleted the
`Positioned.fill` scrim and the `_gradientScrim` constant. Nothing else: the gradient container,
the clip, the white glow, the padding, the ink colours, the variants and the buttons are untouched.
This is the only file where the scrim existed, and `OtakuScreenHeader.gradient` has exactly one
caller, so no other screen is affected.

**`features/categories/presentation/screens/category_products_screen.dart`** — restored
`OtakuScreenHeader.gradient` with `AnimeCategoryCard.gradientForCategory(...)`, the same function
the category card and the home rail already use. **No new colour is defined anywhere**; the palette
remains the five gradients in `AnimeCategoryCard.gradients`. The `_category` field is back so the
gradient uses the loaded category once it arrives, and a stand-in carrying the same **id** is used
before then — the derivation is by id, not list order, so the colour is right from the first frame
and cannot shift when an admin adds or disables a category.

Back button, search action, title, subtitle, padding, sizing, RTL and the responsive frame are all
as they were.

## 36.3 The cost, measured and recorded

The scrim was added for contrast, and removing it gives that back. White ink on the palette,
computed per WCAG:

| gradient colour | no scrim | with 28 % scrim |
|---|---|---|
| `#FFB02E` amber | **1.83:1** | 3.46:1 |
| `#FF9A5A` | 2.10:1 | 3.91:1 |
| `#4EA8FF` | 2.51:1 | 4.57:1 |
| `#FF6F91` | 2.65:1 | 4.80:1 |
| `#22B07D` | 2.77:1 | 4.99:1 |
| `#FF3D8F` | 3.32:1 | 5.86:1 |
| `#7C5CFF` | 4.35:1 | 7.24:1 |

WCAG AA for large text is 3:1. Without the scrim **eight of the ten palette endpoints fall below
it**, worst case 1.83:1. The decision to accept this is explicit and the reference agrees, so it is
implemented as asked — and pinned by a test asserting the worst case is 1.83:1 and below 3.0, so the
trade-off is tracked rather than forgotten.

If contrast is wanted later, the remedy that does not
re-dull the colour is a shadow on the title text, or a scrim confined behind the title line alone —
not a layer over the whole gradient.

> **Updated by STEP 46.** The palette changed in the brand refresh and this test fired, which is what
> it was built to do. The pinned worst case is now **1.66:1** on gold `#F6C144`; the aggregate improved
> from 7 to 5 of 12 endpoints below 3:1. The `lessThan(3.0)` assertion was **not** weakened. The
> table and figures above remain the STEP 36 record. See §46.7.

## 36.4 Tests

`test/category_header_gradient_test.dart` — **new, 10 tests**, replacing STEP 35's
`category_header_background_test.dart`, which asserted the opposite (that the header had no surface)
and was deleted rather than left to contradict this step.

The central test does not look for a `ColoredBox`: it renders the real screen, renders the **same
gradient alone** in a reference box measured to the header's own size, and compares the two at the
same pixel. Any layer over the gradient — black at any alpha, or anything else — makes them differ.

Covered: all five gradients (the sample set is derived by the app's own id-hash so it is proven to
reach every one), both themes, phone and tablet widths, three title lengths, RTL throughout, plus
guards that the header is still coloured rather than page-coloured, that the colour follows the id
and not the name, and that title, back and search survive.

Two measurement traps were hit and fixed while writing it, both of which would have made the test
lie: the reference box must be sized to the header's **measured** height, since a linear gradient
interpolates across its box and a 200 px reference gives a different colour at the same y than a
148 px header; and the `RepaintBoundary` keys must be created per render, since reusing a
`GlobalKey` across successive pumps captures an image from the previous build and compares one
category's colour with another's.

| Suite | Result |
|---|---|
| `flutter analyze` (whole project) | ✅ clean |
| `flutter test --exclude-tags integration` | ✅ **655 passed, 1 failed** — pre-existing, §36.5 |
| backend / admin | not run — neither was changed |

**Verified against the old code:** re-adding the 28 % scrim fails 4 of the 10 tests; removing it
again passes all 10.

## 36.5 Pre-existing failure, not from this step

`onboarding_screen_test` — slide one expects `'أهلاً بك في مجرة الأوتاكو'`; the code says
`'أهلاً بك في متجر مجرة الأوتاكو'`. Documented in STEP 31 §31.4, isolated there by reverting that
step's change and observing the identical failure.

## 36.6 Unrelated issue found, not fixed

The reference's own back/search chips use `rgba(0,0,0,.24)` behind white icons — an 8.6:1 contrast
for the icon, so those are fine. But the **subtitle** (`Colors.white` at 94 % alpha, 12.5 px) is
small text, which WCAG AA requires 4.5:1 for; on the amber gradient it is now well under. It was
under 3:1 even with the scrim for several colours, so this is pre-existing rather than caused here,
and it is not part of the requested change.

## 36.7 Promotion status

**DEV only.** No commit, push, merge, or deployment; `staging`, `prod` and `master` untouched.

---

# STEP 37 — DEV: SNACKBAR PARITY · 16-HOUR REVIEW WINDOW · SYSTEM BOTTOM AREA

**Date:** 2026-09-01. **Branch:** `dev`. No commit, push, merge, or deployment. `staging`/`prod`/
`master` untouched. Kurdish localization not touched.

## 37.1 Snackbar parity — root cause

The restock button built its **own** `SnackBar` rather than reusing the cart one. Every difference
was a real behavioural difference, not a styling one:

| | add-to-cart | restock (before) |
|---|---|---|
| duration | 1500 ms | framework default **4 s** |
| `persist` | `false`, explicitly | **unset** |
| tap to dismiss | yes | **no** |
| shape / border | radius + outline | none |
| background | `surface` | solid green fill |
| margin | `all(18)` | `all(screenHorizontalPadding)` |
| icon | check chip | none |

`persist` is the one that bites hardest. Since Flutter 3.29 it defaults to `action != null`, so any
snackbar carrying an action stays on screen forever: the timer runs, sees `persist == true` on
expiry, and returns without hiding. The cart snackbar was fixed for this once; the restock copy
never was, and would have inherited the bug the moment anyone added an action to it.

**Fix — one mechanism, not three.** `core/design_system/components/feedback/otaku_snack.dart`
now owns the entire configuration; `showAddedToCartSnack` and the restock button both call it and
pass only message, tone and (for the cart) the action. Nothing about behaviour is decided at a call
site any more, so a future caller cannot reintroduce the divergence — or the `persist` trap.

Tone changes the icon and its chip colour and nothing else, which is exactly the "only the
message/icon may differ" requirement.

## 37.2 Review eligibility — verified before it was changed

**The 24-hour rule was already enforced on the server.** Verified by reading the path and then by
running it:

- `orders.rating_available_at` is stamped when the order goes **out for delivery**, from the
  business setting, inside the same transaction.
- `ratingAvailable` is computed in SQL as `rating_available_at <= now()` — the **database's** clock,
  never the device's.
- `reviewsService.submit` refuses with `409 RATING_NOT_YET_AVAILABLE` when it is false.
- The tests call the HTTP API directly, so they *are* the bypass attempt: there is no Flutter in the
  path at all. Flutter merely reads `ratingAvailable` and shows «التقييم يُفتح قريباً»; it computes
  nothing.

No fix was required. The verification is now permanent rather than a one-off check.

## 37.3 16 hours

`config.orders.ratingDelayHours` default 24 → **16**, and the rejection message now says
«التقييم يُفتح بعد ١٦ ساعة من استلام الطلب».

The value stays a **default**, not a constant: `order_rating_delay_hours` in the business settings
overrides it from the dashboard, and it is read and frozen into `rating_available_at` at dispatch —
so changing the setting never moves the window of an order already on its way.

Boundary cases, all measured against the database clock:

| elapsed | result |
|---|---|
| 0 | rejected — `RATING_NOT_YET_AVAILABLE` |
| 15 h 59 m | rejected |
| exactly 16 h | **accepted**, review created as `pending` |
| 20 h | accepted |

A test also asserts `rating_available_at - dispatched_at == 16 h` in the database directly, so the
number is checked where it is actually enforced.

**Wording swept.** No user-facing "24 hours" remained in Flutter — the screen reads the server's
`ratingAvailableAt` and shows the real remaining time. Only a stale code comment said ٢٤; it now
describes the setting instead of a number. The two remaining ٢٤ mentions are inside migration
`022`, which documents what the rule was when that migration ran — history, not to be rewritten.

## 37.4 Review moderation state machine — verified, not rewritten

Already enforced on both sides; the task asked for tests rather than a rewrite, and that is what was
added.

| state | server | Flutter |
|---|---|---|
| none | `submit` allowed once eligible | «قيّم المنتج» |
| `pending` | second `submit` → `409 REVIEW_EXISTS`; `resubmit` → `400 REVIEW_NOT_REJECTED` | «تقييمك قيد المراجعة», no button at all |
| `approved` | both refused, same codes | «تقييمك منشور», no button |
| `rejected` | `resubmit` accepted, returns to `pending` | «عدّل وأعد الإرسال» |

**No duplicate pending review is possible** — `findForOrderProduct` blocks on *any* existing review
for that order+product, whatever its status, and resubmission goes through the review's own id.

**Survives restart** because there is no local flag: `RateOrderScreen` asks `/api/reviews/find` on
every open. The Flutter test proves this by rebuilding the screen from scratch with a fresh key and
asserting the repository was queried again — a rebuilt widget that reuses its `State` would have
passed while proving nothing, which is the trap that version of the test first fell into.

## 37.5 System bottom area

`bootstrap.dart` set `systemNavigationBarColor: Colors.white` — an **opaque white fill painted into
Android's navigation area**, which is precisely the light strip that looked like part of the app
below its own nav bar. Three faults in one line:

1. Opaque where it must be transparent. The app runs `SystemUiMode.edgeToEdge`, whose entire purpose
   is to let app content run under the system bars.
2. Set once at boot, so it stayed white in dark theme; `statusBarIconBrightness` was likewise pinned
   to `dark`, making status icons invisible on a dark background.
3. `systemNavigationBarContrastEnforced` left at its default, which lets Android paint its own
   translucent scrim behind the bar — another unwanted layer.

**Fix.** `core/design_system/system_overlay.dart` derives the whole style from a `Brightness`:
transparent bars, transparent divider, contrast enforcement off, icon brightness inverted from the
background, and `statusBarBrightness` (which iOS reads as the *background's* brightness) set
correctly too. It is applied through an `AnnotatedRegion` in `app/view/app.dart` **above the router,
the gates and every sheet and dialog**, so it covers every screen and follows theme changes — the
boot call is only the safe default before the tree exists.

**No fixed bottom padding anywhere.** Spacing still comes from `MediaQuery.viewPadding` via the
`SafeArea` inside `OtakuBottomNav`, so it adapts to gesture navigation, three-button navigation and
devices with no inset alike. A test proves it by rendering the bar at insets of 0, 24 and 48 and
asserting its height tracks each — a hardcoded pad would fail all three.

`SafeArea` was **not** removed anywhere. STEP 35 already settled which insets each tab consumes:
`bottom: false` on all five tabs so content paints through, while the nav bar itself consumes the
inset to stay above the gesture area.

## 37.6 Tests

| Suite | Result |
|---|---|
| `flutter analyze` (whole project) | ✅ clean |
| `flutter test --exclude-tags integration` | ✅ **674 passed, 1 failed** — pre-existing, §37.7 |
| `backend: tsc --noEmit` | ✅ clean |
| `backend: vitest run` | ✅ **437 passed (40 files)** |
| `admin: tsc -b` / `oxlint` / `vitest` | ✅ clean / 0 warnings / 26 passed |

New: `tests/review-eligibility-16h.test.ts` (12), `test/snackbar_parity_test.dart` (5),
`test/review_button_state_test.dart` (6), `test/system_bottom_area_test.dart` (8).

**Four existing backend tests were updated, all for the intended change** — they asserted the
24-hour constant (`toBe(24)`, `23 * 60 * 60 * 1000`, and a title naming "the 24h"). Their intent is
untouched: the window still opens in the future rather than at delivery, is still anchored to
dispatch, and is still not restarted by the customer's confirmation tap. Only the number moved.

The snackbar test compares the **built `SnackBar` objects'** fields — behaviour, shape, margin,
duration, `persist`, background — between the cart, subscribe and cancel paths, then separately
proves each disappears on its own and on tap. Comparing rendered appearance alone would have passed
a snackbar that looked identical and lingered for four seconds.

## 37.7 Pre-existing failure

`onboarding_screen_test` — slide one expects `'أهلاً بك في مجرة الأوتاكو'`; the code says
`'أهلاً بك في متجر مجرة الأوتاكو'`. Documented in STEP 31 §31.4, isolated there by reverting that
step's change and observing the identical failure.

## 37.8 Not verifiable here

- **No physical device.** Every claim about the system bottom area is from the declared
  `SystemUiOverlayStyle` and from inset-driven layout measurements in the widget-test renderer. What
  Android actually draws — gesture pill, three-button bar, cutouts, per-OEM behaviour, Android 15's
  forced edge-to-edge — was **not** observed on hardware. No Android build was produced (the Kotlin
  compile daemon cannot start in this environment, STEP 31), and the Linux desktop target is missing
  `libsecret-1`.
- **Landscape** was exercised only as a widget-test viewport; `bootstrap` locks the app to portrait,
  so landscape does not occur in the real app.
- **The 16-hour window was tested by moving database timestamps**, not by waiting 16 real hours —
  the correct method, but it does not exercise a genuine 16-hour-old row.
- The snackbar's real entry/exit animation was verified by frame pumping, not watched.

## 37.9 Files changed

**Flutter**
| File | Why |
|---|---|
| `core/design_system/components/feedback/otaku_snack.dart` | **new** — the single snackbar definition |
| `core/design_system/components/components.dart` | export it |
| `features/cart/presentation/cart_actions.dart` | delegate to it; keep message + action only |
| `features/restock/presentation/restock_notify_button.dart` | delete the private `SnackBar`, delegate to it |
| `core/design_system/system_overlay.dart` | **new** — theme-derived transparent system bars |
| `core/design_system/design_system.dart` | export it |
| `bootstrap.dart` | drop the opaque white nav bar; use the shared style as boot default |
| `app/view/app.dart` | apply the style app-wide via `AnnotatedRegion` |
| `features/orders/presentation/screens/order_detail_screen.dart` | comment: the delay is a setting, not 24 |
| `test/snackbar_parity_test.dart`, `test/review_button_state_test.dart`, `test/system_bottom_area_test.dart` | **new** |

**Backend**
| File | Why |
|---|---|
| `config/index.ts` | default rating delay 24 → 16 |
| `services/reviewsService.ts` | rejection message says ١٦ ساعة |
| `tests/review-eligibility-16h.test.ts` | **new** |
| `tests/order-rating-lifecycle.test.ts` | four expectations moved 24 → 16 |

**Admin:** none — no review or admin code was affected.

## 37.10 Promotion status

**DEV only.** No commit, push, merge, or deployment; `staging`, `prod` and `master` untouched.

---

# STEP 38 — DEV: ONBOARDING COPY · CANONICAL CATEGORY ORDER · DETERMINISTIC CATEGORY COLOURS

**Date:** 2026-09-01. **Branch:** `dev`. No commit, push, merge, or deployment. `staging`/`prod`/
`master` untouched. **Flutter only — no backend or admin change was needed.**

The Flutter suite is now **fully green (695/695)**; the long-standing onboarding failure carried
since STEP 31 is resolved at its root.

## 38.1 Onboarding — one real UI bug, three stale expectations

The single failing test bundled four assertions about slide one. They did not have one cause, and
treating them as one would have meant either patching a real bug away or rewriting correct copy.

**The title was a genuine UI defect.** The screen said `'أهلاً بك في متجر مجرة الأوتاكو'`. Three
independent sources disagreed with it: the reference (`obTitles[0]`), the test, and — decisively —
**the widget's own doc comment eleven lines above the string**, which reads
`«أهلاً بك في مجرة الأوتاكو»`. «متجر» was inserted into the literal and nowhere else. «متجر مجرة
الأوتاكو» is not a name the product uses anywhere. **The screen was fixed**, not the test.

**Three body/chip expectations were stale.** The copy has deliberately moved away from the reference:

| | reference / old test | current screen |
|---|---|---|
| body | «متجر **عربي** متكامل» | «متجر **عراقي** متكامل» |
| body tail | «بتصاميم مختارة» | «بتصاميم الانمي» |
| chip line 2 | «حقائب، اكسسوارات، ملابس» | «حقائب، اكسسوارات، ملابس**، وأكثر.**» |

«عراقي» is the correct terminology for this product, not a slip: the app takes Iraqi phone numbers,
ships to Iraqi governorates, prices in IQD and speaks Iraqi dialect on every screen. These
expectations were updated to the current contract **without weakening them** — the chip is still an
exact `find.text` on the full line, and the body still matches the whole distinctive phrase. The
group carries a note recording which divergence was intentional and which was the bug, so the next
reader does not have to re-derive it.

**Noted, not changed:** the body writes «بتصاميم الانمي» without the hamza while the rest of the app
writes «الأنمي». Copy correction, outside this task.

## 38.2 Canonical category order

The requested order is now enforced in one place for every screen:

```
قرطاسية · الحقائب · إكسسوارات · ملابس · مجسمات وهدايا · منتجات أنمي متنوعة
```

`features/products/domain/entities/category_order.dart` holds the list and
`sortByCanonicalOrder()`. It is applied at the **two points where category lists enter the app** —
`FetchCategoriesUsecase` (the door for the Categories screen, Community filters and the
category-products lookup) and `HomeData.fromJson` — rather than at each render site, so a screen
cannot be forgotten.

Not insertion order, not UUID order, not alphabetical: the sort is a table lookup, and a test proves
the same six come out in the same order from a reversed list, a shuffled list and an alphabetically
sorted list.

**The admin keeps its freedom.** This is a customer-facing presentation order, not a constraint on
the dashboard: `sort_order` still works, categories can still be added and removed, and anything
outside the six appears after them **keeping the server's relative order** (a stable sort). No
backend or admin change was required, so none was made.

## 38.3 Identity: why the name, not the id

The stable key is the **normalized name**, not the UUID.

`categories.name` is `UNIQUE` in the schema (migration 002) and identical across environments. The
UUID is generated per database — `حقائب` is `55871f9f…` in dev and something else in production — so
any table in Flutter keyed by id is correct in one environment and wrong in another.

Names are written inconsistently, so `canonicalCategoryKey()` normalizes: alef hamzas (أ إ آ ٱ → ا),
ta marbuta (ة → ه), alef maqsura (ى → ي), hamza carriers (ؤ ئ), diacritics and tatweel, the definite
article «ال», and whitespace. That is what makes «الحقائب» = «حقائب», «إكسسوارات» = «اكسسوارات» and
«متنوعة» = «متنوعه» resolve to one category.

**A trap this hit during implementation, worth recording:** the ordered list and the colour map were
first written with keys already normalized by hand. Normalizing the hamza carrier turns «حقائب» into
«حقايب», which no longer matched the hand-written key — so Bags silently dropped out of both the
order and the colour table with no error at all. Both tables now hold **natural spellings** and are
normalized through the same function at load, so the constants can never drift from the normalizer.

## 38.4 Category colours — the collision was guaranteed

`gradientForCategory` hashed the UUID into a **five**-entry palette. With **six** categories that is
the pigeonhole principle: some pair always collides. *Which* pair depends on the UUIDs, i.e. on the
environment — measured against the dev database the collision was **قرطاسية + ملابس**, while the
store owner reported **الحقائب + ملابس**. One defect, two faces.

Fixed by giving the six fixed slots keyed by identity, and adding a sixth gradient:

| category | gradient | source |
|---|---|---|
| قرطاسية | `#FF9A5A → #FF3D8F` | reference `CATS[stationery]` |
| الحقائب | `#22B07D → #4EA8FF` | reference `CATS[bags]` |
| إكسسوارات | `#FF3D8F → #7C5CFF` | reference `CATS[accessories]` |
| ملابس | `#4EA8FF → #7C5CFF` | reference `CATS[clothing]` |
| مجسمات وهدايا | `#7C5CFF → #22B07D` | **new** |
| منتجات أنمي متنوعة | `#FFB02E → #FF6F91` | reference `CATS[decor]` |

Five come from the design reference's own per-category gradients, so the app's colours match the
design where the design has an opinion. The reference defines only five categories; the real store
has six, so the sixth is composed from two colours **already in the palette** (violet + green) —
no invented colour, and no new worst case for the contrast figure recorded in STEP 36 §36.3.

Colour follows identity, so: reordering does not change it, restarting does not change it, a
different environment does not change it, and spelling variants do not change it. Categories outside
the six keep the id hash — deterministic per category, and documented as possibly sharing a colour
with one of the six, which is acceptable because the requirement is that the **six** be mutually
distinct.

**One colour source only.** `AnimeCategoryCard.gradientForCategory` was modified in place; no second
colour system exists. The category card and the category-products header both call it, and a test
pins that.

## 38.5 STEP 36's header fix is intact

The category header still carries its gradient, still reads it from the same function as the card,
and still has **no black scrim** — `category_header_gradient_test.dart` passes all 10 assertions,
including the pixel comparison against the bare gradient. Back button, search, title, subtitle, RTL
and responsiveness unchanged.

One test in that file was updated for an **intentional contract change**: it asserted "same id ⇒
same colour" when identity was the id. It now asserts the stronger property — the same category in
two different environments (different UUIDs) resolves to the same colour, and two different
categories sharing a UUID resolve to different colours.

## 38.6 Tests

| Suite | Result |
|---|---|
| `flutter analyze` (whole project) | ✅ clean |
| `flutter test --exclude-tags integration` | ✅ **695 passed, 0 failed** |
| backend / admin | not run — neither was changed |

New: `test/category_identity_test.dart` (20). It does not check that six strings exist: it asserts
the resolved order from reversed, shuffled and alphabetical inputs; that all six gradients are
mutually distinct; that Bags and Clothing differ specifically; that colours survive reordering and a
changed UUID; that spelling variants resolve identically; that the palette has ≥6 mutually distinct
entries; that four assignments match the reference exactly; and it renders all six cards in light
and dark at phone and tablet widths under RTL, asserting their **vertical order on screen** and that
the card starts from the right.

The category fixtures use the **real dev UUIDs**, because the old hash collided on those specific
values — invented ids might not have reproduced it.

## 38.7 Files changed

| File | Why |
|---|---|
| `features/onboarding/presentation/widgets/onboarding_slides.dart` | removed «متجر» from the slide-one title — the UI was wrong |
| `features/products/domain/entities/category_order.dart` | **new** — canonical key, canonical order, stable sort |
| `features/products/domain/usecases/fetch_categories_usecase.dart` | apply the order at the single door every screen uses |
| `features/products/domain/entities/home_data.dart` | apply the order to the home payload |
| `core/design_system/components/cards/anime_category_card.dart` | sixth gradient; identity-keyed slots replacing the colliding hash |
| `test/onboarding_screen_test.dart` | three stale copy expectations updated to the current contract |
| `test/category_header_gradient_test.dart` | identity contract updated from id to name |
| `test/category_identity_test.dart` | **new** |

**Backend:** none. **Admin:** none.

## 38.8 Not verified on a device

No physical device. All colour and ordering claims come from the widget-test renderer and from
direct assertions on the resolving functions. The dev database was read to obtain the real category
rows and UUIDs, but nothing was written to it. The store owner's own environment was not inspected —
the reported Bags/Clothing pair is inferred from the pigeonhole argument plus the measured dev
collision, not observed on their device.

## 38.9 Promotion status

**DEV only.** No commit, push, merge, or deployment; `staging`, `prod` and `master` untouched.

---

# STEP 39 — DEV: ARABIC COPY CONVERTED TO MODERN STANDARD ARABIC

**Date:** 2026-09-01. **Branch:** `dev`. No commit, push, merge, or deployment. `staging`/`prod`/
`master` untouched.

## 39.1 How the surface was audited

Not by eye and not by keyword substitution. Every Arabic **string literal** in `lib/` was extracted
programmatically with its file and line, comments excluded — **786 literals across 73 files** — and
read. A second pass flagged colloquial markers (شنو · شلون · هسه · راح · ما بيه · تكدر · اللي · لسه ·
تلكي · خلّينا · وياك · فاضي · يلا · كمّل …). The same extractor was re-run after editing as the
acceptance check.

**Result: 0 colloquial literals remain** in `lib/`. That is a measured claim, not an impression.

Excluded from rewriting, deliberately: governorate names (`locations.dart`), category names
(`category_order.dart`, which are **identity keys** — see STEP 38), brand names, and the Kurdish
map.

## 39.2 What changed — 70 strings across 31 screens and components

| area | before | after |
|---|---|---|
| Search empty | «ما لكينا شي» | «لا توجد نتائج» |
| Search hint | «دوّر على أي شي يخطر ببالك» | «ابحث عمّا يخطر ببالك» |
| Home CTA | «دوّر على أي منتج تحبه…» | «ابحث عن منتجك المفضّل…» |
| Cart empty | «خذ جولة بالمتجر واختار اللي يعجبك، السلة راح تنتظرك.» | «تصفّح المتجر واختر ما يعجبك — ستنتظرك السلة.» |
| Cart remove | «راح نشيل «X» من سلتك. تريد تكمل؟» | «سيُزال «X» من سلتك. هل تريد المتابعة؟» |
| Favorites | «مفضلتك لسه فاضية» · «وراح يستناك هنا» | «مفضلتك فارغة» · «ليُحفظ هنا» |
| Offline | «ما بيه اتصال بالإنترنت» | «لا يوجد اتصال بالإنترنت» |
| Category empty | «هذا القسم فاضي حالياً — جرّب قسم ثاني» | «القسم فارغ حالياً — تصفّح قسماً آخر» |
| Restock | «راح نعلمك أول ما يتوفر 🔔» | «سنُعلمك فور توفّره 🔔» |
| Review prompt | «شنو رأيك بالمنتج؟» | «ما رأيك في المنتج؟» |
| Rate rules | «تكدر تقيّم كل منتج مرة وحدة» | «لكل منتج تقييم واحد، ويُراجَع قبل نشره» |
| Order rejected | «ما تم قبول هذا الطلب. تقدر تتواصل معنا أو تسوي طلب جديد.» | «لم يُقبل هذا الطلب. يمكنك التواصل معنا أو إنشاء طلب جديد.» |
| Force update | «لازم تحدّث التطبيق» · «هذي النسخة ما عادت مدعومة» | «يلزم تحديث التطبيق» · «لم تعد هذه النسخة مدعومة» |
| Onboarding CTAs | «يلا نبدأ» · «كمّل» | «لنبدأ» · «متابعة» |
| Personalize | «خلّينا نضبط تجربتك» · «المظهر اللي يناسبك … تقدر تغيّرهم» | «لنُهيّئ تجربتك» · «المظهر المناسب لك … يمكنك تغييرهما» |

**A spelling correction, not a style change:** the stock pill said «نفذ المخزون». نَفِدَ means *ran
out*; نَفَذَ means *went through / was executed* — the wrong verb. Now «نفد المخزون» everywhere,
matching what the product card already used.

Sentences were rewritten whole where a word-swap would have read as translated dialect — e.g.
«راح نتواصل معك … وبعد الموافقة يصير الطلب قيد التجهيز» became «سنتواصل معك … وبعد الموافقة يبدأ
تجهيز الطلب»: the future particle and the verb both had to move, not just «راح».

## 39.3 Text removed because it had no customer value

**«المزايا يحددها المتجر من لوحة الإدارة.»** (Galaxy Points) — the example named in the brief. It
describes *who operates a dashboard*, which is of no use to a customer standing in front of a level
ladder. Replaced with what actually concerns them: **«كلما زادت نقاطك ارتفع مستواك، وتصبح مزايا
المستوى متاحة لك تلقائياً.»**

**«سيظهر هنا كل قسم فور إضافته إلى المتجر.»** (Categories empty) — describes store operations, not
the customer's situation. → «لا توجد أقسام متاحة حالياً — عد لاحقاً.»

**«تعذّر جلب تفضيلاتك — ما يظهر قد لا يطابق المحفوظ.»** (Settings) — leaks a cache-vs-server sync
detail the customer can neither act on nor understand. → «تعذّر تحميل تفضيلاتك، أعد المحاولة.»

**«تفضيلات الإشعارات محفوظة بحسابك في مجرة الأوتاكو.»** — kept but made useful rather than
tautological: **«تُحفظ تفضيلات الإشعارات في حسابك وتُطبَّق على كل أجهزتك.»** — that is a fact the
customer benefits from knowing.

Nothing was deleted merely for being a secondary line; in each case the slot was refilled with
information the customer can use.

## 39.4 Galaxy Points — rewritten against the real rules

The implementation was traced before a word was changed: `orderService` (award on `COMPLETED`),
`reviewsService` (award on approval, revoke on rejection), `businessConfigService`, `pointsRepo`,
`loyaltyRepo`, and the dev database rows.

**What the system actually does:**

| action | points | conditions |
|---|---|---|
| Order received | `points_order_received` — default **20** | once per order; a unique `(user_id, order_id)` index prevents a second award |
| Published review | `points_review_approved` — default **1** | awarded when the review is approved, not when submitted |
| Published review **with photo** | `points_review_with_photo` — default **5** | **instead of** the 1, not in addition |

Also true and now reflected: points are **revoked** if an approved review is later rejected; the
amount is written into the ledger at award time, so changing a setting never re-prices past entries;
and one review per product per order.

**There is no redemption.** Nothing in the codebase spends points on a purchase or discount. Points
raise the customer's level on the ladder, and each level carries a reward the store defines. The
screen now says exactly that and **does not invent a redemption feature**.

**The numbers are not written in the app.** All three amounts are admin-configurable, so
`pointsService.summary` now returns `earnRates` and the screen renders them. A screen with «٢٠ نقطة»
in its source becomes a lie the day the setting changes — and the customer would see a different
number in their own ledger. A rule showing `0` is hidden rather than displayed as a rule that gives
nothing.

Two other places hardcoded «٥ نقاط» for photo reviews (order detail, write review). Both now say
«نقاط مجرّة أكثر» — true regardless of configuration — because neither screen has the rates.

The generic «شرح لنقاط المجرة» / «تجمع نقاط من كل طلب…» block is replaced by: what the points are,
a labelled row per earning action with its real number, and the two real conditions (review is
awarded after moderation; one review per product per order).

## 39.5 Localization

`AppStrings` (ar/ckb) was **not** bypassed and no second mechanism was created. Its Arabic entries
were already Modern Standard Arabic and correct, so none needed changing; **the Kurdish map was not
touched at all** — verified: the only diff in `core/l10n/app_strings.dart` is the `keys` getter added
back in STEP 32, and no `_ckb` value differs.

The ~747 hardcoded Arabic literals were **not** migrated into `AppStrings` as part of this task. That
migration is its own multi-session job across ~40 screens (recorded as an open item in STEP 32
§32.1); folding it into a copy pass would have mixed a mechanical refactor with judgement-heavy
rewriting and made both harder to review. The copy is now correct where it lives, which is what a
future migration will carry across.

## 39.6 Consistency

Checked for competing phrasings of the same action: «اكتشف المنتجات» is now the single form (cart
said «استكشف المنتجات», favorites «اكتشف منتجات»); «مجموعاتك خاصة بك ولا تظهر لأحد» is one sentence
in both places that used to differ; «سجّل دخولك أولاً» was already uniform across all 8 sites and was
left alone. Correct wording was not churned for its own sake.

## 39.7 Tests

| Suite | Result |
|---|---|
| `flutter analyze` (whole project) | ✅ clean |
| `flutter test --exclude-tags integration` | ✅ **695 passed, 0 failed** |
| `backend: tsc --noEmit` | ✅ clean |
| `backend: vitest run` | ✅ **437 passed (40 files)** |
| admin | not run — not changed |

**Eleven tests failed on the new copy and were updated, none weakened.** Each was an exact-string
expectation on wording that changed intentionally: the home search CTA, the two onboarding CTAs, the
restock snackbar message, and the stock pill. The stock-pill test's *intent* — that the app says the
item ran out rather than «غير متوفر», which would suggest it is discontinued — is unchanged and now
carries a note explaining the نفد/نفذ correction. No test was deleted or loosened, and no failure was
a functional regression.

## 39.8 Left unchanged on purpose

- **Kurdish** — untouched, as required.
- **Proper nouns** — «مجرة الأوتاكو», «نقاط المجرّة», category names, governorate names, brand names.
- **Category names as identity keys** — `category_order.dart` and the gradient map key on these
  strings (STEP 38); editing them for style would silently break ordering and colours.
- **Developer-only output** — the placeholder-API warning in `main_common.dart` is `debugPrint`, never
  shown to a customer.
- **«رمز التجربة»** in OTP — gated to debug + dev builds, never in a release.
- **Order status labels** — already Modern Standard Arabic and matched to backend statuses; changing
  them would be churn.
- **Level names and reward text** — «مزايا خصم تُعلن عنها الإدارة.» sits in the dev **database**
  (`loyalty_levels.reward_description`), not in code. It has the same fault as §39.3 and should be
  edited from the dashboard; this step does not write to dev data.

## 39.9 Files changed

**36 files.** Flutter copy (25): notifications · order review · order success · order data ·
category products · categories · forgot password · register · collection detail · collections tab ·
add-to-collection sheet · community · personalize · settings · favorites · cart · restock button ·
offline gate · search · home · product detail · rate order · write review · product reviews section ·
force update · stock pill · onboarding · order detail.
Galaxy Points (3): screen, cubit, repository (`PointsEarnRates`).
Backend (1): `services/pointsService.ts` — `earnRates` added to the summary.
Tests (4): home header surface, onboarding, restock contract, snackbar parity.

## 39.10 Not verified on a device

No physical device. The copy was verified by reading every extracted literal, by the re-run of the
colloquial detector, and by the rendered widget tests that assert specific strings. How the new
sentences wrap on a real phone at a real font scale was not observed on hardware.

## 39.11 Promotion status

**DEV only.** No commit, push, merge, or deployment; `staging`, `prod` and `master` untouched.

---

# STEP 40 — DEV: GALAXY POINTS FIXED RULES · LEVEL REWARDS · GENDER-AWARE ARABIC

Galaxy Points stops being configurable and becomes a fixed business rule; the ladder gains one-time
rewards; and the app learns the customer's gender so Arabic copy agrees with them grammatically.

## 40.1 What was configurable, and why that was wrong

Three point values lived in `store_settings` (`points_order_received`, `points_review_approved`,
`points_review_with_photo`) and the whole level ladder lived in a `loyalty_levels` table with full
CRUD from the dashboard. That was the right answer to an earlier problem — a value baked into the
Flutter app needed a store release to change. But it made the *business rule itself* undefined:
what a customer earns depended on who last opened the dashboard, and there was no single place to
read the rule from.

Three concrete defects it also carried:

- **Order points were flat.** A 10,000 IQD order and a 1,000,000 IQD order both awarded the same 20
  points. Spend had no effect on reward.
- **Review points were either/or.** A written review with a photo earned 5, not 6 — the photo
  *replaced* the comment point instead of adding to it.
- **Repeat purchases re-opened reviews.** The uniqueness constraint was `(order_id, product_id)`, so
  buying the same cheap product twice let the same customer review it twice and earn twice.

## 40.2 Purchase points

**5 points per 10,000 IQD of eligible purchase value.**

```
eligiblePurchaseValue = max(0, products_total − discount)
purchasePoints        = floor(eligible / 10,000) × 5
```

| Eligible value | Points |
|---:|---:|
| 10,000 | 5 |
| 50,000 | 25 |
| 100,000 | 50 |
| 500,000 | 250 |
| 1,000,000 | 500 |
| 2,000,000 | 1,000 |

**Rounding: the remainder is discarded and never carried forward.** 19,999 IQD earns 5 points, not
10, and the leftover 9,999 does not accumulate toward a later order. Carrying it would require a
second balance beside the ledger that remembers fractions — exactly the duplicated state this system
avoids (the balance is the sum of the ledger, nothing else).

**Delivery is excluded entirely** — both the fee and the delivery promo discount. Delivery is a
service, not a purchase; awarding points on it rewards living far from the store.

**Discounts are subtracted** because the customer did not pay them, and because the level discount
reward is itself funded by points: including it would let points mint points.

Awarded once per order at `COMPLETED`, guarded by the existing `uq_points_order_received` index. An
order whose eligible value is under 10,000 writes no ledger row at all — the ledger rejects zero, and
a "+0" line in a customer's history means nothing.

## 40.3 Review points

| Situation | Points |
|---|---:|
| No comment, no photo | 0 |
| Written comment only | 1 |
| 1–5 photos, no comment | 5 |
| Comment + any number of photos | 6 |

**The photo reward is a flat 5, not 5 per photo.** One photo and five photos earn the same. The point
is to encourage attaching a photo at all, not to buy points by uploading the same shot five times.
Comment and photos now *add* rather than replace, so the maximum for one review is 6.

**Maximum 5 photos per review**, enforced in three places: the Zod schema, the service guard, and a
`CHECK (cardinality(photo_urls) <= 5)` constraint in the database. The Flutter cap is UX only.

Points are awarded **on approval only**. Resubmitting a rejected review returns it to pending and
awards nothing; rejection after approval deletes the ledger rows (it does not write negative
entries, so a review that never earned cannot "lose" anything).

## 40.4 The 20-point per-order review cap

Total review points for one order never exceed **20**. Purchase points are outside this cap and add
on top of it.

Without the cap, twenty cheap products in one order yield 120 review points — the reward stops
tracking the order's value entirely.

**Race safety.** Approving two reviews from the same order concurrently used to let each read
"awarded so far" before the other wrote. The moderation transaction now takes
`SELECT id FROM orders WHERE id = $1 FOR UPDATE` before reading the ledger, serialising them.

**Partial photo bonuses are never awarded.** The remaining allowance is filled with the comment point
first, then the flat photo bonus only if the full 5 fits. Four 6-point reviews on one order therefore
total **19**, not 20 — the cap is a ceiling, not a target, and awarding "2" of a 5-point flat bonus
would write a ledger line matching no published rule.

Revoking an approval frees its allowance again, because the cap is computed from the ledger rather
than from a counter.

## 40.5 One review per customer per product — forever

The constraint moved from `(order_id, product_id)` to a partial unique index on
`(user_id, product_id) WHERE product_id IS NOT NULL`.

Buying the same product again does not open a second review and does not pay a second reward. The
first review remains that customer's review for that product. `findForOrderProduct` still takes an
order id (the app asks from an order's context) but ignores it: "have I reviewed this product?" does
not change with the order.

The migration **refuses to run** if any customer already holds two reviews for one product, listing
the offending pairs. Deleting a customer's review to let a migration pass is destroying real data
over a decision that belongs to a person. *(Verified: the dev database had none.)*

## 40.6 The fixed ladder

Seven levels, in code (`backend/src/domain/galaxyPoints.ts`), not in a table. No badges.

| Key | Points | مذكّر | مؤنّث | محايد | Reward |
|---|---:|---|---|---|---|
| `beginner` | 0 | مبتدئ المجرة | مبتدئة المجرة | المستوى المبتدئ | — |
| `explorer` | 100 | مستكشف المجرة | مستكشفة المجرة | مستوى الاستكشاف | 3% discount, max 5,000 IQD |
| `voyager` | 250 | رحّالة المجرة | رحّالة المجرة | مستوى الترحال | Gift worth 5,000 IQD |
| `warrior` | 400 | محارب المجرة | محاربة المجرة | مستوى القتال | 5% discount, max 10,000 IQD |
| `champion` | 600 | بطل المجرة | بطلة المجرة | مستوى البطولة | Gift worth 10,000 IQD |
| `star` | 800 | نجم المجرة | نجمة المجرة | مستوى النجومية | 10% discount, max 20,000 IQD |
| `legend` | 1,000 | أسطورة المجرة | أسطورة المجرة | مستوى الأسطورة | Gift worth 25,000 IQD |

`رحّالة` and `أسطورة` are identical in both genders in Modern Standard Arabic; the forms are
deliberately the same rather than mechanically derived (appending a taa would produce «أسطورةة»).

**Existing balances are not rewritten.** No ledger row was touched and no history recalculated. A
customer holding 160 points — the old top level — now reads as `explorer` and can unlock the
100-point reward. Unlocked is not claimed: no historical reward was auto-marked as taken.

## 40.7 One-time rewards

`loyalty_reward_redemptions` with **`UNIQUE (user_id, level_key)`**. That constraint, not a check in
the service, is what makes a reward one-time: "read then insert" lets two concurrent requests through,
and a double tap or a network retry *is* two real requests.

A duplicate claim is **not an error**. It returns the row created the first time. The customer sees
success for something that already succeeded.

Claiming does **not** spend points — the balance is a threshold, not a currency, so no balance can go
negative through this path. What is recorded is that the reward was taken.

The customer sees three distinct states: **unlocked** (button shown), **claimed** (reserved — the
discount awaits the next order, the gift awaits the store), and **consumed/fulfilled** (finished).

## 40.8 Discount rewards

> **2026-09-26 — STEP 59 (CA-12, owner decision):** once an order is **created**, the level discount
> and the birthday discount it used stay consumed — also when the order is later rejected, pending
> or after approval, for any reason including stock running out at approval. Only a submit that
> creates no order (e.g. the stock gate at submit) leaves both available (§59.3).

Explicit claim, then automatic use at the next checkout — reusing the birthday-discount architecture
rather than building a coupon subsystem.

```
Unlock → customer taps "claim" → reserved → next order consumes it → consumed_order_id recorded
```

The amount is computed server-side as `min(floor(products_total × percent / 100), cap)`; no amount is
ever read from the client. Reservation happens *inside* the order transaction with `FOR UPDATE`, so a
concurrent order cannot take the same reward, and an order that fails for any later reason (stock ran
out, birthday discount already used) rolls the reservation back — a discount is never burned on an
order that was not created.

**Correction found by the test suite and fixed in migration 042.** `consumed_order_id` is
`ON DELETE SET NULL`, so deleting an order both violated the paired CHECK *and* — because "open" was
defined as "no order link" — would have returned an already-spent discount to the available pool.
`consumed_at` is now the single source of truth for consumption; the order link is audit provenance
that may legitimately go missing, exactly as `points_ledger.order_id` does.

## 40.9 Gift rewards

Gifts are real store gifts, not credit. Claiming records a one-time redemption and notifies the
customer; the administrator fulfils it by hand from the dashboard queue.

```
CLAIMED  →  (admin action)  →  FULFILLED
```

`fulfilled_at` stays `NULL` until an explicit click. Fulfilment is guarded by
`WHERE fulfilled_at IS NULL`, so two administrators clicking at once produce one fulfilment and one
409. Gifts never flow through the checkout discount path, and **no claim expires** — an unfulfilled
claim is a debt the store owes, and debts do not lapse because the customer did not order again.

A new notification type `rewardClaimed` carries both the claim confirmation and the delivery
confirmation. It is deliberately not `promotion`: that category is off by default in the customer's
preferences, and hiding a confirmation the customer asked for behind an advertising switch they
turned off is wrong.

## 40.10 Removed configuration

Deleted, not hidden:

| Layer | Removed |
|---|---|
| Backend | `POINTS_AWARDS`; the three `points_*` specs in `businessConfigService`; the same keys in `settingsRepo` and `EMPTY_SETTINGS`; the three fields in `adminBusinessSettingsSchema`; `loyaltyRepo` entirely; `pointsService` level CRUD; the four `/admin/loyalty-levels` routes and handlers; `loyaltyLevelCreate/Update/Id` schemas |
| Database | `loyalty_levels` table, `assert_base_loyalty_level()`, its two triggers, and the three `store_settings` rows |
| Dashboard | `LoyaltyLevelsCard.tsx` deleted; level CRUD removed from `pointsApi.ts` and `types/points.ts` |
| Flutter | `PointsEarnRates` — the summary no longer ships earn rates |

`GET /api/admin/galaxy-points/rules` replaces them with a **read-only** view. Showing the rules is
not a contradiction of fixing them: the administrator is asked about them daily, and hiding them
would leave them guessing.

**Kept deliberately:** `businessConfigService`, `settingsRepo` and `store_settings` still serve
`birthday_discount_percent` and `order_rating_delay_hours` — unrelated features that remain genuinely
configurable. Their card moved from the Points page to Settings and was renamed
`StoreBusinessSettingsCard`.

## 40.11 Galaxy Points screen order

The vertical order is now, and must remain:

```
LEVELS  →  SHORT EXPLANATION  →  POINTS HISTORY
```

Previously the history came first and the levels sat in the middle, so a customer began at a list of
transactions before knowing what they meant.

The explanation is short fixed MSA stating the real rules: 5 points per 10,000 IQD, 1 point for a
written review, 5 points for attaching photos, one review per product. The numbers are written in the
screen now **because they are fixed** — sending them from the server was the correct answer while
they were configurable.

The trailing sentence «المزايا يحددها المتجر من لوحة الإدارة» is gone: it described an internal
mechanism that never concerned the customer, and is now false besides.

## 40.12 Gender

`users.gender TEXT CHECK (gender IS NULL OR gender IN ('male','female'))`.

**Required for new registrations**, validated server-side by a closed Zod enum. **Nullable forever**
for existing accounts: no migration fills it and nothing infers it from a name. A wrong guess
addresses the customer in the wrong form in every sentence, while "unknown" is handled gracefully.

Selection is two icon cards (`GenderSelector`), never a text field — free text would accept «ذكر»,
«m» and «رجل», none of which conjugate. The register screen starts with **no** pre-selection: a
pre-filled choice would create half the accounts with a value nobody intended. The same widget is
reused in Settings → الجنس.

## 40.13 Gender-aware Arabic

One mechanism, `lib/core/l10n/gender.dart`: `AppGender { male, female, unknown }`, a `Gendered`
triple, and `context.g(...)`. Business logic never touches these strings; technical identifiers stay
English.

**Unknown gets neutral wording, not masculine.** Defaulting every unknown to masculine addresses half
the customers in a form that is not theirs merely because they were never asked. Where a natural
neutral exists it is written explicitly — usually the verbal noun instead of the imperative
(«إضافة إلى السلة» rather than «أضف»), and a level-describing phrase instead of a person-describing
one («مستوى البطولة» rather than «بطل المجرة»). Where no natural neutral exists, the masculine is
used as the least confusing fallback, and that is recorded in the field's documentation rather than
left as an unexamined default.

Converted where Arabic grammar actually requires agreement: imperatives (`أضف/أضيفي`, `اختر/اختاري`,
`أدخل/أدخلي`, `أكمل/أكملي`, `سجّل/سجّلي`, `قيّم/قيّمي`), level names, and second-person sentences
across auth, cart, favorites, checkout, orders, reviews, search, collections, settings and account.

**Left neutral on purpose:** `السلة`, `المفضلة`, `طلباتي`, `الإعدادات` and other nouns. Gendering
what Arabic does not gender damages the language without helping anyone.

Kurdish (Sorani) has no grammatical gender and is unaffected.

`context.gender` degrades to `unknown` when no `AuthCubit` is in the tree rather than throwing: this
is display text, and an isolated subtree should not crash over a label. No business decision passes
through it, so nothing is hidden by the leniency.

## 40.14 Tests

**Backend — 43 files, 513 tests, all passing.** New: `galaxy-points-rules` (29), `loyalty-rewards`
(29), `galaxy-levels` (10, replacing `loyalty-levels`), `gender` (16). Covers the purchase table and
remainder behaviour, delivery exclusion, the review matrix, the 6-photo rejection, duplicate and
repeat-purchase reviews, the 20-point cap including concurrent approvals, every threshold and its
boundaries, one-time claims under 10 concurrent requests, discount caps, failed-order rollback,
gift values and duplicate fulfilment, and gender validation and serialisation.

Crowbar coverage: client-supplied balances in the claim payload, manipulated level keys
(`../admin`, `godmode`, empty), manipulated redemption ids, another user's gift fulfilment, customer
access to the admin queue, oversized photo arrays, and threshold bypass.

**Flutter — 730 tests, all passing** (`--exclude-tags integration`). New: `gender_text_test` (19) and
`galaxy_points_screen_test` (13). The screen-order test mounts the **real** `GalaxyPointsScreen` and
measures actual vertical positions — an earlier draft asserted against a re-created copy of the
layout, which would only have confirmed the test's own ordering.

## 40.15 Pre-existing failure, not from this step

`api_integration_test.dart` › «أقسام الإكسسوارات والحقائب» fails against the dev server because the
`ميداليات` subcategory holds 0 products in the dev database. A catalog seeding gap, unrelated to
points or gender. The other 10 integration tests pass once the dev API is running.

## 40.16 Files changed

Backend (23): `domain/galaxyPoints.ts` (new); migrations 039–042 (new); `services/` — points,
loyaltyRewards (new), reviews, order, businessConfig, auth; `repositories/` — rewardRedemption (new),
points, reviews, order, user, settings, `loyaltyRepo` deleted; `controllers/` — community,
adminExtras; `routes/` — customer, admin; `validators/` — community, admin, auth; `types/index.ts`.

Flutter (25): `core/l10n/gender.dart` (new); `design_system/components/inputs/gender_selector.dart`
(new); points — `level_reward.dart` (new), `otaku_level`, repository, cubit, screen; auth — entity,
repository, impl, two usecases, cubit, register screen; reviews — entity, repository, impl, cubit,
write-review screen; settings, account, notifications entity + screen; and the copy sweep across
favorites, cart, checkout, orders, search, product detail, collections, login, forgot-password.

Dashboard (9): `GalaxyRulesCard.tsx` and `GiftClaimsCard.tsx` (new), `LoyaltyLevelsCard.tsx` deleted,
`PointsSettingsCard.tsx` → `StoreBusinessSettingsCard.tsx`, `pointsApi.ts`, `types/points.ts`,
`types/businessSettings.ts`, `PointsPage.tsx`, `SettingsPage.tsx`.

Tests (16): 4 new backend suites, 1 removed; 2 new Flutter suites, `support/auth_stub.dart` (new),
and updated stubs across 9 existing Flutter suites plus 5 backend suites.

## 40.17 Not verified on a device

No physical device. Layout was verified by widget tests at 320/390/430/834 px and by analyzer and
suite runs; how the new Arabic sentences wrap at a real font scale on hardware was not observed.

## 40.18 Promotion status

**DEV only.** No commit, push, merge, or deployment; `staging`, `prod` and `master` untouched.
Migrations 039–042 were applied to the local dev and test databases only.

---

# STEP 41 — DEV: BIRTHDAY DISCOUNT FIXED AT 5% · REVIEW OPENS ON RECEIPT

Two more business rules stop being dashboard settings, and the review delay is
removed outright rather than made fixed.

## 41.1 Birthday discount — fixed at 5%

The percentage was read from `store_settings.birthday_discount_percent` and
edited from the dashboard, so what a customer received on their birthday
depended on who last opened the settings page. It is now
`BIRTHDAY_DISCOUNT_PERCENT = 5` in `backend/src/domain/birthday.ts`.

**Only the source of the percentage changed.** Everything else is untouched:

- Eligibility (at least one completed order + a registered birth date).
- Once per calendar year, guarded by `UNIQUE (user_id, used_year)` on
  `birthday_discount_usage`.
- Applied to the product subtotal at order creation, inside the same transaction.
- `Math.round` rounding, kept literally — changing the rounding rule while fixing
  the percentage would have silently moved order totals nobody asked to move.
  *(Superseded 2026-09-27 by the owner's IQD discount rounding rule, §60.7.)*

The feature itself was **not** removed. `GET /api/birthday` still reports
`discountPercent: 5` and the discount still applies (verified live).

## 41.2 Review opens on receipt — the delay is gone, not fixed

The delay was not made a constant; it was **deleted**. There is no waiting period
between confirming receipt and reviewing.

| | Before | After |
|---|---|---|
| Eligibility | `rating_available_at <= now()`, where the timestamp was dispatch + an admin-set delay | `delivered_at IS NOT NULL` |
| API field | `ratingAvailable` + `ratingAvailableAt` | `canReview` |
| Configurable | `order_rating_delay_hours` in the dashboard | nothing |

The old rule asked customers for an opinion on a package they had already put
away. Confirming «استلمت طلبي» now opens the review in the same response — the
`confirm-receipt` payload itself carries `canReview: true`, so the app never
needs a second call to find out.

The `POST /api/orders/:id/confirm-receipt` endpoint was **reused**, not
duplicated. Its ownership check, its transition guard, its points award and its
idempotency (`ALREADY_CONFIRMED` on a repeat) are unchanged; only what
`markDelivered` writes changed.

## 41.3 Why `rating_available_at` was renamed, not dropped

[CRITICAL] The column served **two** jobs, and only one was being removed:

1. The review-eligibility gate — deleted.
2. The schedule for the «شلونها المنتجات؟» reminder — a live notification
   feature read by `dispatchDueRatingReminders`, `rescheduleReminder`, and the
   dashboard's "send now" button.

Dropping it would have taken the reminders with it. Keeping the name would have
left a column called "rating available at" that has nothing to do with when
rating is available — a name that lies, and the first thing a future reader
would wire eligibility back to. Migration 043 renames it to
`rating_reminder_at`, along with its two constraints.

The reminder delay survives as `config.orders.reviewReminderDelayHours`
(env `ORDER_REVIEW_REMINDER_DELAY_HOURS`, default 16) — an operational constant
for a notification, not a business setting in a browser. Rescheduling the
reminder provably does not change review eligibility.

## 41.4 The business-settings subsystem is gone

After this step no numeric business setting remained: the three Galaxy Points
values went in STEP 40, the birthday percentage is now fixed, and the review
delay no longer exists. An endpoint serving an empty list and accepting writes
would be a door with no room behind it, so the whole path was removed:

`businessConfigService.ts` · `BUSINESS_SETTING_KEYS` · `adminBusinessSettingsSchema` ·
`getBusinessSettings`/`updateBusinessSettings` · `GET|PATCH /admin/settings/business` ·
`StoreBusinessSettingsCard.tsx` · `businessSettingsApi.ts` · `types/businessSettings.ts`.

`settingsRepo` and `store_settings` remain — they still hold social links and app
version settings, which are text data, not business rules.

## 41.5 Per-order review action

The review action belongs to a specific order and nothing else. `AnimeOrderCard`
gained an `onReview` callback that renders «قيّم طلبك» **inside that order's
card**, shown only when `order.canReview` is true. There is no global review
button and no route that opens reviewing outside an eligible order.

`canReview` is computed by the server and sent ready. The app does not derive it
from status, timestamps, or the device clock — a regression test asserts that a
`COMPLETED` order with a `deliveredAt` still reads "closed" if the server says so,
and a source guard fails the build if `ratingAvailable`, `ratingAvailableAt`,
`timeUntilRating`, or a hard-coded delay reappears in the orders/reviews code.

Hiding the button is not the guard. `reviewsService.submit` reads `canReview`
from the order row and rejects `ORDER_NOT_COMPLETED` for anything else —
verified by calling the API directly with no UI involved.

## 41.6 Galaxy Points unchanged

`eligiblePurchaseValue = max(0, products_total − discount)` and
`floor(value / 10,000) × 5` are untouched. The birthday discount remains part of
`discount`, so a 100,000 IQD order with a 5,000 birthday discount still yields 45
points, not 50 — asserted directly. Delivery fees and delivery discounts remain
excluded. Review points, the 20-point per-order cap, one-review-per-product,
the fixed ladder, one-time rewards, gift claims and gender handling were not
touched and their suites still pass.

## 41.7 Tests

**Backend — 45 files, 519 tests, all passing.** New:
`birthday-fixed-discount` (8) and `review-delay-removed` (5).
`review-eligibility-16h.test.ts` → `review-eligibility-on-receipt.test.ts` (11),
its delay tests replaced with receipt tests and its review-lifecycle tests kept
untouched. `order-rating-lifecycle` (43) rewritten where the premise changed.
`fastForwardRatingWindow` was deleted from the shared helpers — there is no
window to fast-forward; the reminder suite keeps a local equivalent.

The removal tests are adversarial, not cosmetic: one inserts
`order_rating_delay_hours = 999` directly into `store_settings` and proves the
review still opens immediately — the difference between "removed from the UI"
and "removed".

**Flutter — 735 tests, all passing.** `rating_window_contract_test.dart` →
`review_eligibility_contract_test.dart` (13).

## 41.8 Files changed

Backend (13): `domain/birthday.ts` (new); migration 043 (new);
`businessConfigService.ts` deleted; `orderRepo`, `orderService`,
`reviewsService`, `birthdayRepo`, `settingsRepo`, `ratingReminderJob`,
`config/index.ts`, `types/index.ts`, `adminExtrasController`, `routes/admin.ts`,
`validators/admin.ts`.

Flutter (5): `orders/domain/entities/order.dart`, `order_detail_screen.dart`,
`orders_screen.dart`, `anime_order_card.dart`, `core/l10n/gender.dart`.

Dashboard (4): `StoreBusinessSettingsCard.tsx`, `businessSettingsApi.ts`,
`types/businessSettings.ts` deleted; `SettingsPage.tsx`.

Tests (8): 2 new backend suites, 1 renamed+rewritten, 2 rewritten, helpers
trimmed; 1 Flutter suite replaced, 1 stub updated.

## 41.9 Promotion status

**DEV only.** No commit, push, merge, or deployment; `staging`, `prod` and
`master` untouched. Migration 043 applied to the local dev and test databases only.

---

# STEP 42 — DEV: EXPECTED RESTOCK DATE · AUTOMATIC SUBSCRIBER NOTICES · READ-ONLY WAITING STATE

The admin could already record an expected restock date, but it was inert: no
customer was told, and the app showed it as a grey caption beside a button that
still invited a click. This step makes the date do its job.

## 42.1 No new column, no new subscription field

`products.restock_at TIMESTAMPTZ` has existed since migration 034 and means
exactly "expected back on…". It is reused as-is. Migration 044 adds nothing but a
notification type.

[CRITICAL] The date is **not** copied into `restock_subscriptions`. It is a
property of the product, not of a subscription: snapshotting it per row would
mean an admin editing the date leaves a hundred stale copies that keep being
shown to customers after the real date moved. `listMine` joins `products` on
every read, so the customer always sees the current date.

## 42.2 Notifications — only when the date actually changes

A new `restockScheduled` notification type. `backInStock` is left alone: "expected
to return" and "has returned" are different events, and reusing the latter would
tell customers a still-empty product is available — and would consume their
subscription, which the expected-date notice must not do.

| Transition | Behaviour |
|---|---|
| `NULL → 15 Sep` | notify subscribers — «متوقّع توفره بتاريخ 15 سبتمبر» |
| `15 Sep → 20 Sep` | notify subscribers — «تم تحديث موعد توفر … إلى 20 سبتمبر» |
| `20 Sep → 20 Sep` | **nothing** |
| `20 Sep → NULL` | nothing — clearing a date is not news |

Idempotency is decided by comparing **instants**, not strings:
`2026-09-15T00:00:00Z` and `2026-09-15T03:00:00+03:00` are the same moment, and
announcing a "change" between them would be a lie. Pressing Save on an unchanged
form notifies nobody — verified with six consecutive identical saves producing
one notification.

One type, two texts. "Set" and "updated" are distinguished by the sentence the
customer reads, not by a database category — both open the same product.

## 42.3 Subscribing to a product that already has a date

The subscribe endpoint was reused, not duplicated. When a date already exists and
the subscription is **new**, the notice is written in the same transaction that
creates it — no background job needed to tell the customer something already
stored.

[CRITICAL] Conditioned on `!alreadySubscribed`. A double tap, or a retry after a
dropped connection, reaches the server as genuine repeated requests; a notice per
request is noise. The `UNIQUE (user_id, product_id)` index already made the
subscription itself idempotent — verified with six concurrent subscribes yielding
one row and one notice.

## 42.4 The waiting state is read-only

| Product state | Customer sees |
|---|---|
| In stock | «إضافة إلى السلة» (existing cart path) |
| Out of stock, not subscribed | «أعلمني عند توفر المنتج» |
| Out of stock, subscribed, no date | «بانتظار التوفر — إلغاء التنبيه» (unchanged) |
| Out of stock, subscribed, date set | **«بانتظار توفيره بتاريخ 15 سبتمبر» — display only** |

The date state is not a disabled button; it is a surface with no `onTap` at all.
A disabled button invites a press and then refuses — this is a state with no
action in it. The customer cannot resubscribe, cancel by accident, change the
date, or provoke another notification by tapping. Marked `readOnly` for screen
readers.

The existing cancel affordance is preserved in the state that still has one
(subscribed, no date). No new cancellation flow was introduced.

## 42.5 Real availability wins

When stock returns, the existing path runs untouched: `backInStock` notices are
written and subscriptions consumed. Two additions:

- `restock_at` is cleared in the same transaction — the expectation was met, and
  a leftover "expected 15 Sep" on an in-stock product becomes false the next day
  and would resurface if it sold out again.
- A single save that both adds stock **and** sets a date sends only the
  back-in-stock notice. Telling someone a product they can buy right now is
  "expected on the 20th" is a contradiction.

The app never re-derives availability: `product.inStock` (`stock > 0`) is the one
definition, and `listMine` also reports `inStock` so a subscription lingering
against an available product cannot render a waiting state.

## 42.6 Concurrency

> **2026-09-26 — STEP 57 (CA-17a):** `subscribe` now reads the stock after `SELECT … FOR SHARE` on the
> product row, so a subscription racing a restock (admin save or rejection release) waits and is
> refused with `PRODUCT_IN_STOCK` instead of lingering or being consumed without a notice.

`updateProduct` now takes `SELECT id FROM products WHERE id = $1 FOR UPDATE`
before reading. Every decision in that transaction is a comparison against the
previous value — did stock return? did the date change? — and two admins saving
together would otherwise both read the same old value and either double-notify or
not notify at all.

Verified live: six concurrent identical saves → one notification; two concurrent
different dates → serialised, and the **last notification matches the stored
date**, which is the invariant that matters to the customer.

## 42.7 Date formatting

`formatShortArabicDate` in `lib/core/utils/formatters.dart` and
`formatExpectedRestockDate` in the backend service. Month names live in exactly
one place per side; writing them in the widget that needs them would guarantee a
second copy that drifts.

Both render in the store's timezone, not UTC: a date set at 22:00 UTC on the 14th
is the 15th in Baghdad, and the customer must read the day the admin meant.
No English month names, no per-screen string concatenation.

## 42.8 Dashboard

Already complete before this step — «التوفر المتوقّع» in طلبات التوفر supports
set, edit and clear through `PATCH /admin/products/:id`, with a past-date guard.
Left as-is rather than rebuilt; no second endpoint was added for a column the
product update route already accepts. Only tests were added.

## 42.9 Security

Setting, changing and clearing the date is admin-only (`requireAdmin` on
`/api/admin`) — a customer token gets 403, no token 401, and the stored date is
unchanged in both cases. Customers may read the date and subscribe for
themselves; the server derives the user from the token, so a `userId` in the body
is ignored. Malformed dates are rejected at the edge by the existing Zod
`datetime({ offset: true })` rule — `«15 سبتمبر»`, `2026-13-45`, `not-a-date`,
date-only `2026-09-15`, numbers and booleans all return 400.

## 42.10 Tests

**Backend — 46 files, 542 tests, all passing.** New `restock-schedule.test.ts`
(23) covers the date-change matrix, both subscription cases, idempotency under
repeat and concurrency, real-availability precedence, authorization and date
validation.

**Flutter — 747 tests, all passing.** New `restock_schedule_ui_test.dart` (12)
covers the three states, the read-only guarantee (no button, no `InkWell`, taps
change nothing), immediate transition after subscribing, date changes, and the
in-stock override.

**Dashboard — 6 files, 31 tests, all passing.** New `restockApi.test.ts` (5)
asserts set/edit/clear route through the product endpoint and that clearing sends
an explicit `null` rather than omitting the field.

## 42.11 Files changed

Backend (6): migration 044 (new), `restockService`, `restockRepo`,
`adminService`, `types/index.ts`.
Flutter (4): `formatters.dart`, `restock_repository.dart`,
`restock_notify_button.dart`, `core/l10n/gender.dart`.
Dashboard (1 test only — the UI already existed).
Tests (3 new files).

## 42.12 Promotion status

**DEV only.** No commit, push, merge, or deployment; `staging`, `prod` and
`master` untouched. Migration 044 applied to the local dev and test databases only.

---

# STEP 43 — DEV: OFFERS READ FROM THE ADMIN API · GENDERED SELECTOR COLOURS · ADMIN CUSTOMER GENDER & PHONE · GALAXY POINTS READABILITY

Six unrelated-looking reports turned out to share one shape: a screen was reading
from a source that was never meant to serve it. The offers screen read the public
catalogue, the level name read a single ellipsised line, and the explanation read
its text colour from a border token. This step fixes each at the source rather
than at the symptom.

## 43.1 Offers — the admin screen was served by the public catalogue

The reported error («تعذر تحميل المنتجات» over «تعذر الاتصال بالخادم») is the
status-0 branch of `admin/src/api/client.ts` and means exactly what it says: no
response arrived. The mapping was already correct — 401/403/404/422/500 each map
to their own message and the server's own `message` wins when present — so no
error-handling change was warranted (§16 verified, not altered).

Tracing the flow end to end surfaced two real defects underneath.

**Defect 1 — the tabs read a public endpoint.** «العروض» and «المختارة» called
`GET /api/catalog/products?offer=true`. That endpoint is the storefront: its
first WHERE clause is `p.is_active = TRUE`. So a **deactivated product still
flagged as an offer was invisible on the very screen that manages offers**, and
could not be removed from the offers list at all. The page documented this as a
caveat in an on-screen `Alert` rather than fixing it.

The fix strengthens authorization rather than weakening it: `offer` and
`selected` were added to `adminProductsQuerySchema`, `adminService.listProducts`
forwards them to the shared `productRepo.list` alongside `includeInactive: true`,
and all three tabs now call `GET /api/admin/products` — behind `authenticate` +
`requireAdmin`. The public endpoint is untouched and still hides inactive
products from customers.

**Defect 2 — flag toggling round-tripped through the public endpoint.**
`patchProductFlags` fetched the product from `/catalog/products/:id` and
re-sent its `images` and `options` alongside the flag. The comment above it
claimed the admin update route "fills images and options with [] on any update
sent without them". That has not been true since the product-save fix:
`adminService.updateProduct` only touches `images`/`options` when the key is
actually present. The workaround outlived its cause and cost three things — an
extra request, a DELETE-and-reinsert of every image and option row on each
toggle, and outright failure on inactive products, where the public route
returns 404 and the dashboard converted it into a fabricated 409 «لا يمكن تغيير
حالاته» describing a server rule that does not exist. It is now a plain
`PATCH /admin/products/:id` carrying the flag alone, and the switches are no
longer disabled for inactive products.

## 43.2 Gender selector — colour is per-option, from semantic tokens

`GenderSelector` (used by **both** registration and Settings — one widget, no
second copy) now takes an accent per card: male `colors.info` (blue), female
`colors.error` (red). The accent paints the selected card's border and icon plus
a 10% tint blended onto the surface. The unselected card stays neutral, and no
colour reaches the rest of the screen.

The values are semantic tokens, never literals, so both themes follow
automatically — `info` is `#2B79C2` light / `#4EA8FF` dark. Colour is not the
only signal: the selected border thickens (1.5 vs 1) and `Semantics.selected` is
set, so the state survives for anyone who cannot distinguish the two hues.

## 43.3 Galaxy Points — a border token was being used as a text colour

`colorScheme.outline` is defined as `Color(0x1F1C103A)` — **12% alpha**, because
it is a *border* token. Four texts in the Galaxy Points screen used it as their
colour. Blended over `surfaceContainerHighest` that measures **1.28:1**, which is
the reported "light text on a light background" precisely. They now use
`onSurfaceVariant`: **4.79:1** light, **6.38:1** dark.

Measuring the rest of the screen found a second, wider problem. `success`,
`error` and `info` are tuned as **indicators** — icons, badges, borders, where
the bar is 3:1. Used as text on a light surface they measure 2.52:1, 2.72:1 and
4.13:1, all below the 4.5:1 AA bar for text. Three text-weight tokens were added
to the design system — `successText`, `errorText`, `infoText` — dark enough to
pass while holding the same hue. The dark theme needs no darkening (its light
variants already measure 5.92:1 and 6.45:1 on dark surfaces), so it maps them to
the existing values.

| Where | Before | After |
|---|---|---|
| Explanation body & closing paragraph | `outline` · 1.28:1 | `onSurfaceVariant` · 4.79:1 |
| Rule badges `+٥` on `successPale` | `success` · 2.48:1 | `successText` · 4.77:1 |
| History amounts (+/−) | `success`/`error` | `successText`/`errorText` |
| Reward status pills | `success`/`info` | `successText`/`infoText` |

Dividers stay deliberately light (1.23:1 light, 1.35:1 dark): AA's 3:1 covers
non-text content that *carries meaning*, and a separator carries none.

## 43.4 The level name is no longer cut

The account card showed `المستوى ٢ — مستكشفة المج…` on small phones: one line
with `TextOverflow.ellipsis`. The level name **is** the reward being displayed,
so truncating it empties it. It now wraps to two lines with a 1.35 line height,
verified un-truncated via `RenderParagraph.didExceedMaxLines` — not merely
present in the tree — at 320, 390 and 834 px wide, for the longest feminine
names.

The 🌌 mark now sits beside the account name, reusing the identity already used
in the points header rather than introducing an icon. The name flexes and the
mark does not, so a long name shrinks before the mark moves, and
`Semantics(label: 'نقاط المجرّة')` gives the glyph a meaning a screen reader can
speak.

## 43.5 Admin customer management — gender and full phone

`GET /api/admin/users` now returns `gender` and accepts `gender=male|female|unknown`.
Filtering happens in SQL (`u.gender IS NULL` for `unknown`), and counts come from
one extra query computed over **everything matching the current search**, not the
page on screen:

```sql
COUNT(*) FILTER (WHERE u.gender = 'male')   AS male,
COUNT(*) FILTER (WHERE u.gender = 'female') AS female,
COUNT(*) FILTER (WHERE u.gender IS NULL)    AS unknown
```

[CRITICAL] `NULL` is displayed as «غير محدد» and counted in its own column. It is
never folded into «ذكر». *(Superseded in STEP 64/66: «غير محدد» is gone from the
dashboard and the API — `NULL` shows «—», is counted only in the total, and
`gender=unknown` is rejected. See the STEP 66 section.)* Accounts created before migration 040 have no gender and
the store does not get to invent one for them. No admin route writes the field —
gender is set at registration and edited by its owner in Settings.

The phone is shown in full (`+9647XXXXXXXXX`, copyable, LTR), with a «واتساب»
action that opens `https://wa.me/<digits>` — a chat window only, no prefilled
text and no message sent; contacting a customer stays an explicit human act, and
no messaging backend was added.

`toPublicUser` carries `phone` and `gender`, and an audit confirmed it is called
from `authService` only — register, login, verify, `/auth/me`, profile update.
Every one of those is the account's own owner reading their own row, so despite
the name it is a *self* DTO, not a public one. No catalogue, review, community or
notification payload carries either field.

## 43.6 Arabic audit

1,586 unique user-facing Arabic strings were extracted from Flutter, the
dashboard and the backend (string literals only — comments excluded) and checked
against 50 rules covering همزات, التاء المربوطة, الألف المقصورة, تنوين النصب,
verb/noun agreement, and punctuation. Two genuine errors were found and fixed:

| File | Was | Now | Why |
|---|---|---|---|
| `backend/src/validators/auth.ts` | «اختر ذكر أو أنثى» | «اختر ذكراً أو أنثى» | مفعول به منصوب — matches «اختر محافظة صالحة» and «اختر زبوناً واحداً» in the same file |
| `lib/core/constants/app_strings.dart` | «ابحث عن منتج...» | «ابحث عن منتج…» | Arabic ellipsis, as used everywhere else |

Everything else the scanner flagged was a false positive from the scanner's own
word boundaries (تنوين marks read as word breaks made «جداً» match a rule for
«جدا»). Correct text was not rewritten for style.

---

# STEP 44 — DEV: PRODUCT-LEVEL DELIVERY DISCOUNT · EXCESS RETAINED FOR THE STORE

The per-product delivery discount already existed and was already correct on the
customer's side. What was missing was the other half of the arithmetic: when the
promotion exceeded the delivery fee, `Math.min` discarded the difference and no
record of it survived anywhere.

## 44.1 What was already there

Migration 016 added `products.has_delivery_promo`; migration 019 turned it into a
real amount (`delivery_promo_amount NUMERIC(12,2)`, per unit) and snapshotted the
applied figure onto `orders.delivery_discount`, with
`CHECK (delivery_discount <= delivery_fee)`. The dashboard product form already
had the switch and the amount field, and the app already previewed the capped
value. **None of that was duplicated.**

## 44.2 The gap

```
rawDeliveryDiscount = Σ(quantity × delivery_promo_amount)
deliveryDiscount    = min(raw, deliveryFee)     ← kept
excess              = max(0, raw − deliveryFee) ← computed nowhere
```

Fee 5,000 · 1,000/unit · 6 units ⇒ raw 6,000, customer receives 5,000, delivery
becomes 0, **and 1,000 vanished**.

## 44.3 The split now happens in exactly one place

`orderService.create` stops pre-capping. It passes the **raw** sum, and
`orderRepo.create` performs the split:

```ts
const deliveryPromoRaw       = Math.max(input.deliveryPromoRaw ?? 0, 0);
const deliveryDiscount       = Math.min(deliveryPromoRaw, input.deliveryFee);
const deliveryDiscountExcess = Math.max(0, deliveryPromoRaw - input.deliveryFee);
```

Two values derived from one input cannot disagree. Had the service kept computing
the cap and the repo computed the excess, a future edit to either could credit the
store an excess while the customer still paid for delivery.

The customer total is untouched and remains:

```
total = max(0, productsTotal + (deliveryFee − deliveryDiscount) − discount)
```

`productsTotal` and `discount` never see the excess. It is not a product
discount, not a customer discount, and not loyalty, birthday or Galaxy Points.

## 44.4 Migration 045 — and the invariant the database enforces

`orders.delivery_discount_excess NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (>= 0)`,
following the per-order money-snapshot pattern already used by `products_total`,
`delivery_fee`, `discount`, `loyalty_discount` and `delivery_discount`.

[CRITICAL] The second constraint is the real guard:

```sql
CHECK (delivery_discount_excess = 0 OR delivery_discount = delivery_fee)
```

An excess can only exist once the fee is fully consumed. A row crediting the
store while the customer still pays delivery cannot be written at all — the
invariant does not depend on application code staying correct.

## 44.5 The excess is admin-only

`mapOrder` is an explicit whitelist read by **both** the customer and admin
paths, so the excess was not added to it. A separate `mapAdminOrder` /
`AdminOrderWithItems` carries it, reached only through
`orderRepo.findByIdForAdmin` from `adminService.getOrder` — i.e. `GET
/api/admin/orders/:id` behind `requireAdmin`. Verified: the field appears in no
customer order response, no order list, and no public catalogue payload.

The dashboard shows it **outside** the totals table, as a labelled notice —
«مبلغ محتفَظ به للمتجر — لم يُخصم من الزبون ولا يدخل إجمالي الطلب» — because
placing it in the totals column would read as one more discount, the opposite of
its meaning. The customer UI is unchanged: fee, capped discount, «توصيل مجاني»
when the charge reaches zero, and the total. No internal accounting term is
shown to customers.

## 44.6 Validation

`deliveryPromoAmount` now rejects negatives with a specific message, caps at
1,000,000, and allows at most two decimals (the column is `NUMERIC(12,2)`; a
finer value was being silently rounded, so the store saved a number the admin did
not type). A `superRefine` lifts the existing database invariant
(`products_delivery_promo_amount_positive`) to the edge so enabling with 0
returns «فعّلت خصم التوصيل — أدخل قيمة أكبر من صفر» instead of the generic
«قيمة غير صالحة لأحد حقول المنتج». The CHECK constraint remains the real guard.

An amount larger than any delivery fee is **accepted**: fees vary by governorate
and zone and change after the product is configured, so the cap is a decision
made at order time, not at configuration time.

## 44.7 Historical consistency

Nothing reads `products.delivery_promo_amount` after the order exists. Editing or
disabling a product's promotion later leaves `delivery_discount` and
`delivery_discount_excess` on past orders exactly as written — verified by
doubling the amount, then disabling the promotion entirely, and asserting the
whole financial row is byte-identical.

## 44.8 Store-side accounting — what exists and what does not

[CRITICAL] **This step records the excess per order. It does not introduce a
store ledger, and none exists.**

An audit of all 33 tables found no store revenue, wallet, balance, payout or
accounting model. The only ledger is `points_ledger`, whose `amount` is an
`INTEGER` scoped to a `user_id` under
`CHECK (reason IN ('order_received','review_approved','review_with_photo','manual'))`
— loyalty **points**, not money. Writing IQD into it would corrupt customer
balances and level placement.

So the excess is recorded the way every other money figure on an order is
recorded: an auditable `NUMERIC(12,2)` column on `orders`, tied to its order,
constrained, and queryable:

```sql
SELECT SUM(delivery_discount_excess) FROM orders WHERE status = 'COMPLETED';
```

A running store balance, a double-entry ledger, or a payout/settlement model
would be a **new financial subsystem**, and building one for a single figure is a
business decision — not one to make silently inside this task. What it would need
before implementation is listed in the report accompanying this step.

---

# STEP 45 — DEV: RESTOCK PHONE FOR AUTHORIZED ADMINS · `outline` RETIRED AS A TEXT COLOUR

Two leftovers from the previous audits, unrelated to each other except that both
were cases of a value being correct in one role and wrong in another.

## 45.1 Restock phone — the mask was never guarding a public surface

`restockRepo.adminDemand` masked the subscriber's phone in SQL:

```sql
substr(u.phone, 1, 5) || '****' || right(u.phone, 3)
```

Tracing the flow settled what it was protecting: `adminDemand` is called only by
`restockService.adminDemand`, reached only from `GET /api/admin/restock/demand`,
which is mounted under `app.use('/api/admin', authenticate, requireAdmin, …)`.
**It was never a customer-facing endpoint.** The mask was data minimisation
inside an already-authorized context, not a privacy boundary.

Its rationale has since expired: the whole point of the screen is that staff
contact people waiting on a product, and a number missing four digits cannot be
dialled. The field is now `phone`, full and unmasked — the same representation
`userRepo.listCustomers` already returns to admins (STEP 43), so there is one
admin phone shape, not two, and no second masking rule to drift.

**What did not change** is the boundary that actually matters. The customer-facing
restock routes never carried a phone at all — `listMine` does not join `users` —
and they still don't. The new suite asserts this by scanning the **entire
response body** for the subscriber's digits rather than checking a named field,
because the next leak will arrive in a field nobody thought to assert on.

The dashboard shows the number copyable in LTR with a WhatsApp icon that opens
`wa.me/<digits>` — reusing `admin/src/utils/phone.ts` from STEP 43. It opens a
chat and sends nothing.

## 45.2 `colorScheme.outline` is an outline token, not a text token

Light theme defines it as `Color(0x1F1C103A)` — **12% alpha**. Dark theme defines
it as `Color(0xFF7D739E)` — fully opaque. So the same token measured **1.29:1**
in light and 4.13:1 in dark: a bug that only existed in one theme, which is
exactly the kind that survives review.

29 occurrences were audited one by one:

| Role | Count | Verdict |
|---|---:|---|
| Text | 17 | **fixed** → `onSurfaceVariant` (5.28:1 light / 7.13:1 dark), one → `onSurface` |
| Meaningful icons | 9 | **fixed** → `onSurfaceVariant`; at 1.29:1 they were below the 3:1 bar of WCAG 1.4.11 |
| `BorderSide` on inputs | 2 | **kept** — correct token in its correct role, and the field's boundary is carried by `filled: true` + `fillColor`, not the border |
| Carousel dot fill | 1 | **kept** — decorative pagination; the active dot differs by colour *and* by being 3× wider |

The one `onSurface` exception is the "not yet rated" status pill: `OtakuStatusPill`
uses a single colour for its 14%-alpha background, its dot **and** its label, so
`onSurfaceVariant` lands at 4.40:1 — just under AA. `onSurface` gives 13.22:1
light / 11.28:1 dark without touching the shared component's alpha, which every
other pill colour depends on.

## 45.3 The same defect, found again in the status colours

Auditing for hard-coded and mis-roled text colours turned up 18 more places where
`success` / `error` — tuned as **indicators**, where the bar is 3:1 — were painting
text: field validation errors (`errorStyle` in both `app_theme.dart` and two field
widgets), rejection reasons, the error empty-state, "لم يتم قبول تقييمك", the
logout label, delivery confirmations, and the "✓ اشترى هذا المنتج" badge.

Measured on the surfaces they actually sit on, they ranged **2.39–3.00:1**. All 18
now use the `successText` / `errorText` tokens added in STEP 43, measuring
**4.61–5.68:1** in light and **5.38–8.88:1** in dark — every surface passing AA.

Four of them used `AppColors.error` / `AppColors.success` — the *static light*
constants — so the dark theme was being served light-theme values regardless of
mode. Those now read through the theme extension.

## 45.4 The rule, and the tripwire that enforces it

**`colorScheme.outline` is reserved for outline and border semantics. Text colours
come from the centralized semantic tokens** — `onSurface` for primary,
`onSurfaceVariant` for secondary, `onSurfaceDisabled` for disabled, and
`successText` / `errorText` / `infoText` for status text.

`test/semantic_text_colors_test.dart` enforces this at the system level rather
than per-screen, so it does not break when a screen is redesigned. It scans every
file in `lib/` and fails when a colour assignment inside a `TextStyle` /
`textTheme` / `hintStyle` / `labelStyle` context uses `outline`, uses a bare
`success` / `error` / `info` indicator token, or hard-codes a hex literal. It then
measures every text token against every surface it is drawn on, in both themes,
and asserts AA. It was verified to fail — naming the exact file and line — by
reintroducing the original defect, then verified to pass again once reverted.

# STEP 46 — BRAND: OTAKU GALAXY VISUAL REFRESH (STAGE 12 APPLIED)

The approved 14-stage brand system arrived with a prepared Flutter handoff
(`12_APP_BRANDING/flutter-patch/`). This step applies it. It is a **visual
rebrand, not an app redesign**: screen structure, navigation, IA, flows,
features, business logic, API contracts, `AppDimens`, `AppBreakpoints`,
`AppIcons` and the type scale are all unchanged, and no widget API moved.

The handoff was written against `@prod` with read-only access and no Flutter
toolchain. This repository had moved since. **The repository is the
implementation source of truth; Stage 14 is the brand source of truth.** Where
the handoff and the code disagreed, the code won and the deviation is recorded
in §46.6.

## 46.1 Commit boundary

| | |
|---|---|
| Baseline | `e2af2599f10475732a7c6cb022b196cee5f8980f` |
| Brand refresh | `a8f8369337dc17d4f4bc35f33d4d392c73e11b54` |

The baseline commit captures accumulated development work that was sitting
uncommitted; it contains **no** brand change. The refresh is the sole child of
that baseline, so `git revert a8f8369` undoes the entire rebrand and nothing
else. That separation was the reason for the baseline commit.

Scope: **50 files, +249 / −175** — 23 text files, 27 assets (1 added, 1 deleted,
25 replaced).

## 46.2 Palette

`app_colors.dart` was replaced with the approved Stage 02 palette: six brand
colours — magenta `#F0459B`, violet `#8B5CF6`, blue `#4FA3F0`, indigo `#3B2FA8`,
purple `#6D3BC0`, gold `#F6C144` — over the brand ground `#0B0718` and its
surfaces `#120C24` / `#16102E` / `#241A54`. Added: `indigo`, `groundDark`,
`surfaceDark*`, `onSurfaceDark*`, `onAccent`, `categoryGradients`.

`animeHeroGradient` and `bannerGradient` were writing their three colours as
literals; they now read the tokens, so they cannot drift from the palette again.
Every gradient's `begin`, `end` and `stops` are untouched — only colours moved.

**Deliberately unchanged:** every status colour (`success` / `warning` / `error`
/ `info` and their `*Text` variants) and every light surface and light ink value.
Status colours signal state, not identity; changing them would change meaning.

## 46.3 Decisions taken

**Decision 1 — category tiles: brand-pure remap accepted.** Pairs 2 (الحقائب)
and 5 (مجسمات وهدايا) used `#22B07D`, the functional success green, as a
*category identity* colour. They are now `[accentCyan, indigo]` and
`[primary, primaryDark]`. This visibly changes the hue of two tiles. `#22B07D`
remains in the palette and remains in use wherever it carries genuine success
semantics — see the order status card in §46.5.

**Decision 2 — splash: retinted, not redesigned.** The handoff instructed a flat
`AppColors.groundDark` ground. That instruction targeted an older splash. The
splash has since been rebuilt as a light, animated 1:1 reconstruction across
`splash_backdrop.dart` / `splash_brand.dart` / `splash_loader.dart`, with
near-black title ink `#1B1036`. A flat dark ground would have dropped the title
to roughly 1.1:1 — unreadable. **The stale instruction was superseded.** The
three backdrop stops were instead re-derived from the new brand: each old stop's
white-blend alpha was solved against the old brand colour and reapplied to the
new one. The screen stays light, every animation and the composition are intact.

| stop | before | after | title contrast before → after |
|---|---|---|---|
| 0 | `#FDF3F8` | `#FEF3F9` | 16.48 → **16.53:1** |
| 1 | `#F2EBFE` | `#F2EDFE` | 15.41 → **15.61:1** |
| 2 | `#E9E2FB` | `#EBE3FD` | 14.26 → **14.43:1** |

The halos already read `AppColors.secondary` / `.primary`, so they followed the
palette with no edit. Title, tagline and loader ink were left alone as neutral
values; readability is preserved to within 0.2 of the previous figures.

**Decision 3 — colour literals: brand-derived only.** Literals provably derived
from the old brand palette were moved onto tokens. Functional neutrals, ink,
scrims, overlays, white-alpha values and third-party brand colours were **not**
converted. `account_screen.dart` lines 228 / 237 / 246 hold `#1C1B22`,
`#E1306C` and `#25D366` — TikTok, Instagram, WhatsApp — and are untouched.

**Decision 4 — typography and iconography unchanged.** Cairo (body) + Tajawal
(headings) are kept: Stage 03 records this as an explicit implementation
exception, since Zen Kaku has no Arabic coverage and swapping the Arabic face
reflows every screen. Material Icons are kept: Stage 07 states the app's icon
migration is a separate job, so **zero icons changed** in this step.

## 46.4 Logo

The widget drew a JPEG with `BoxFit.cover` and `alignment: topCenter` inside a
`ClipRRect` — the artwork was **cropped**, and JPEG carries no transparency so
the mark dragged its own background. Both violate the Stage 01 lock. It is now
`assets/branding/otaku-mark.png`, `BoxFit.contain`, no crop, no rounded corner.
The asset is byte-identical (md5 `5bd5c07c…`) to the Stage 01 locked master
`mark-transparent-png/otaku-mark-512.png`, and 88% of its pixels are fully
transparent.

The splash additionally wrapped the logo in a `DecoratedBox` carrying a 34px
radius and a drop shadow. Stage 01 lists shadow and glow under NEVER; the plate
only ever looked right because the JPEG was opaque and clipped. With a
transparent PNG it renders as a rounded rectangle floating behind the artwork.
Both were removed.

Nine constructor parameters are now marked `@Deprecated` rather than deleted, so
no call site breaks. Eight of them had no effect on `build()` before this step
either — including `cupColor` and `steamColor`, left over from a previous
coffee-cup logo concept. The ninth, `cornerRadius`, did have an effect: it set
the radius of the `ClipRRect` that has now been removed.

> **Superseded twice — read the code, not this section, for the current rule.**
> 2026-09-09: the in-app asset became the **square mark with its baked ground**
> (`assets/branding/otaku-square-mark.png`, Configuration A); the transparent
> `otaku-mark.png` was deleted and the pixel guard inverted to assert opacity.
> 2026-09-14: the asset is unchanged, but `OtakuStoreLogo` now applies a
> **UI-level rounded clip** — `ClipRRect`, `Clip.antiAlias`, radius
> `AppDimens.logoCornerRatio (0.22) × size` (36→8, 46→10, 124→27 px), with
> `cornerRadius` un-deprecated as the per-surface override. The artwork sits
> inside the 19.1% safe area so the clip only ever removes ground; the page
> background shows through the corners, which is what makes it native on both
> themes. The tripwire in `test/splash_theme_and_logo_test.dart` now asserts:
> exact corners transparent, the pixel just past the arc opaque brand ground,
> no translucency outside the four corner squares, and a bright artwork centre —
> so `ClipOval`, `BoxFit.cover`, a transparent asset, or a dropped clip all fail.

## 46.5 What the sweep did and did not touch

| file | change | why |
|---|---|---|
| `otaku_sheet.dart` | `#0C0718` → `AppColors.groundDark` | brand ground |
| `community_screen.dart` | `#08050F` → `AppColors.groundDark` | brand ground |
| `personalize_cards.dart` | 3 dark values → tokens | it *previews* the theme, so it must read what it previews |
| `account_screen.dart` | 2 gradients → tokens | brand |
| `home_compositions.dart` | 4 promo pairs → tokens | decorative, no status meaning |
| `onboarding_slides.dart` | 6 alpha-tinted values | alpha byte preserved |
| `order_detail_screen.dart` | 4 status gradients → tokens | see below |

The order status card keeps its meaning. `#22B07D` stays on *confirmed* and
*completed* and `#FFB02E` stays on *pending*, now read as `AppColors.success`
and `AppColors.warningLight`; only the decorative halves moved to the new brand.
The *rejected* branch already read `colors.error` / `colors.errorLight`. The
card now reads functional tokens throughout instead of mixing tokens and hex.

Left unchanged as functional, not brand: `anime_product_card.dart:340` and
`product_detail_screen.dart:183` (`#180F30` ink at alpha), `splash_loader.dart`
(divider + caption ink), `splash_brand.dart` title/tagline/halo,
`auth_scaffold.dart` ink pairs, `otaku_bottom_nav.dart` `--txt3` ink and white
alphas, and `personalize_cards.dart` `ink` / `hairline`.

## 46.6 Deviations from the handoff — all confirmed against the code

1. **The JPEG had three call sites in `lib/`, not one.** The handoff states the
   widget was "the only reference … I grepped". `force_update_screen.dart:109`
   and `offline_gate.dart:123` also read it, each repeating the same crop.
   Deleting the asset first — as instructed — would have crashed both screens at
   runtime. All three were migrated first; the two inline copies now call
   `OtakuStoreLogoSimple(size: 38)`, so the crop cannot come back. Branding
   asset literals in `lib/` went from 3 to 1.
2. **The splash had been rebuilt**, so the flat dark-ground instruction and its
   `splash_screen.dart:113–196` line references were stale. See Decision 2.
   `splash_screen.dart` now holds no colour at all; it is pure composition.
3. **Six raster icon sizes did not exist in the brand set.** The handoff claims
   "20/29/40/60/76/152/180/1024 cover every slot" — those are *point* sizes. The
   required pixel sizes are 20 · 29 · 40 · 58 · 60 · 76 · 80 · 87 · 120 · 152 ·
   167 · 180 · 1024, plus Android 144. Android **144** and iOS **58 · 60 · 80 ·
   87 · 167** were absent and were rendered from the locked
   `otaku-square-mark.svg` via Inkscape. The pipeline was validated by rendering
   96px and diffing against the brand's own 96px PNG: mean channel delta
   **0.39/255**. `Contents.json` needed no edit.
4. **The predicted contrast failure was wrong.** The handoff warned
   `header_contrast_test.dart` "will very likely fail". It passes unchanged —
   measured worst case **3.18:1** against a 3.0 threshold. A different file
   failed instead; see §46.7.
5. **`home_compositions.dart:182` and `account_screen.dart:451`** were described
   in the handoff as dark panel tints. They are `Text` colours inside white
   pills, measuring 16.98:1 and 16.48:1. Left unchanged.
6. **`authGradientLight` needed retinting and the handoff missed it.** The patch
   retinted `AppColors.authGradient` — which is dead code, nothing references it
   — and `AppThemeColors.authGradientDark`, but left `authGradientLight`, which
   `auth_scaffold.dart:115` actually uses, on the old brand. The approved light
   values were applied to the live token.
7. **`otaku-mark-2x.png` was deliberately not shipped.** Flutter's
   resolution-variant convention is a `2.0x/` subdirectory, not a `-2x`
   filename, so as declared it would never have been selected. It is also
   unnecessary: the largest runtime render is 150 logical px, and 150 × 3 = 450
   < 512.

Also corrected: the handoff's verification grep matches `FFB02E` and `4EA8FF`,
which its own replacement file keeps as the functional `warningLight` and
`infoLight`. It could never have returned "no matches". The corrected grep is:

```
grep -rniE '0xFF(7C5CFF|FF3D8F|A08CFF|4A2FBF|ECEBFF|FF6FAE|B8195F|EC914E|191131|231A44|A79DC9|3D2B7A|1A152C)|0xFF(FFB02E|4EA8FF)' lib/ | grep -vE 'warningLight = |infoLight = '
```

It returns one hit: a doc comment in `app_colors.dart` quoting the old value
while explaining why `indigo` was added. That is documentation, not a live colour.

## 46.7 Known accessibility debt — NOT introduced by this refresh

`test/category_header_gradient_test.dart` carries a `[NOTE]` case that pins the
worst white-on-gradient contrast in the category palette. Its comment states
that any palette change must fail it so the trade-off is reconsidered
deliberately. **It fired, exactly as designed.**

| | worst bare contrast | palette colours below AA-large (3:1) |
|---|---|---|
| before (STEP 36 → baseline) | **1.83:1** on amber `#FFB02E` | 7 of 12 |
| after (this step) | **1.66:1** on gold `#F6C144` | **5 of 12** |

The single worst case is marginally worse because the approved gold is lighter
than the old amber. The aggregate improved: two fewer palette endpoints fall
below the threshold.

**The debt itself predates this step.** It was created in STEP 36, which removed
the 28% black scrim from the category header by explicit decision and recorded
the cost in §36.3. This refresh did not introduce it, did not widen the
decision, and did not reopen it. The pinned value and commentary were updated to
the measured figures; **the assertion was not weakened** — `lessThan(3.0)` still
stands, and the test still fails on the next palette change.

Scoped follow-up, if it is ever wanted: a shadow on the title text, or a scrim
confined behind the title line alone — not a layer over the whole gradient. That
remains the remedy STEP 36 identified and it is still the right one.

## 46.8 Verification

`flutter analyze` — clean, before and after.

`flutter test` — **814 passed, 2 skipped, 11 failed**, byte-identical to the
pre-change baseline. All 11 failures are `test/api_integration_test.dart`, which
targets `http://localhost:4000/api`; nothing is listening on 4000 or 4001, and
the failures are `LateInitializationError` from the unreachable setup. They are
**pre-existing and environmental**, not caused by this step. The brand, contrast,
identity, splash, header, onboarding, personalize and responsive-layout subset —
459 tests — passes in full.

Measured from the committed values, not assumed:

- category gradients, white title over the 28% scrim: worst **3.18:1** (≥ 3.0)
- `onSurfaceDark` on `groundDark`: **16.73:1**; `onSurfaceDarkVariant`: **5.91:1**
- `isDarkScheme` guard: `#0B0718` luminance **0.0029**, so the getter still
  returns true and the dark theme still resolves
- 19 iOS `Contents.json` slots and 5 Android mipmaps all present at the exact
  required pixel size; no stock Flutter icon remains (originals were 442–1443 B)
- every `assets/…` path referenced in `lib/` resolves on disk and is covered by
  a `pubspec.yaml` entry

Two changes were confirmed visually in the running app: the mark renders
transparent and uncropped in the onboarding header, and
`GET /assets/assets/branding/otaku-mark.png` returns 200.

## 46.9 Android launch window — a flash fixed in passing

`drawable-v21/launch_background.xml` used `?android:colorBackground`, which
resolves **black** on a device in dark mode. The Flutter splash is always light,
so dark-mode devices showed a black flash before it. Both launch backgrounds now
point at `@color/brand_launch_background` (`#FEF3F9`, the splash's first stop),
declared in the new `android/app/src/main/res/values/colors.xml`.

## 46.10 Known remaining items

- **iOS launch image is still a 1×1 placeholder.** All three
  `LaunchImage.imageset` files are 68-byte 1×1 PNGs and were not touched.
  `LaunchScreen.storyboard` paints pure white behind them, against the splash's
  `#FEF3F9` — a near-imperceptible gap, unlike Android's black. Left alone
  deliberately: changing it is a launch-screen change, not a brand token change.
- **`README.md` §13.2's "47 asset literals"** no longer matches the source. It
  did not match at the baseline either (52 by a plain literal count, 50 now), so
  this is pre-existing drift from the STEP 28 scan, not a consequence of this
  step. Re-deriving the 44-slot catalogue is out of scope here.

---

# STEP 46 — DEV: COMING SOON (STOCK 0 + EXPECTED DATE) · STARTUP CONTRACT · A CART STOCK BYPASS

Two unrelated requests, plus a genuine stock-overselling defect that the cart
security tests for the first one uncovered.

## 46.1 Coming Soon — nothing new was built on the server

`products.restock_at` has existed since migration 034, `restock_subscriptions`
and the `backInStock` / `restockScheduled` notifications since 034/044, and the
whole scheduled-restock flow was built in STEP 42. **No column, endpoint,
notification type or subscription mechanism was added.** The state is *derived*,
not stored:

| stock | restock_at | State | Cart | Action shown |
|---:|---|---|---|---|
| > 0 | anything | متوفر | ✅ | — |
| 0 | set | **قريباً يتوفر** + date | ❌ | «أخبرني عند توفره» |
| 0 | null | غير متوفر | ❌ | «أخبرني عند توفره» |

[CRITICAL] **Stock is the source of truth, never the date.** A product whose
goods arrive on the 12th for a date of the 15th becomes buyable immediately and
stops showing the date — the admin forgetting to clear it is the normal case, not
the exception. Equally, a date that passes with no goods leaves the product
unavailable. `Product.availability` reads `stock` first and only consults
`restockAt` when stock is zero; `displayRestockAt` returns `null` for anything
buyable.

The gap was entirely client-side: the Flutter `Product` entity never parsed
`restockAt`, so `ProductStockPill` only knew `stock` and said «نفد المخزون»
about a product the store had publicly dated. One derivation now lives in
`Product.availability` and every surface reads it — card, row, detail, search,
favourites and categories all render through the same pill.

A contradiction was found and fixed while auditing surfaces: the product card
drew its "sold out" chip and strip on `!inStock`, so a coming-soon product would
have shown «قريباً يتوفر» in its pill **and** «نفد المخزون» over its image at the
same time.

## 46.2 The dashboard could not set a date on a new product

`restockAt` was only editable from `RestockPage`, whose query is
`JOIN restock_subscriptions … WHERE stock = 0` — so a freshly published
zero-stock product with no subscribers yet **never appeared there**. Publishing a
product as "coming soon" was therefore impossible from the dashboard even though
the API had always accepted the field.

`ProductForm` now carries a «متوقع التوفر» date picker beside the stock field
(optional, clearable — clearing sends explicit `null`), plus a live panel telling
the admin exactly what the customer will see for the current stock/date pair,
including "المخزون يتقدّم على الموعد" when both are set. Same field, same
`PATCH /admin/products/:id` route — `RestockPage` keeps working unchanged.

## 46.3 Startup: one completion condition instead of two racing timers

The splash ran **two independent clocks**: an `AnimationController` of 2.3 s for
the bar, and a `Future.delayed(2300ms)` for navigation.

[CRITICAL] The timer starts at `initState`; the animation cannot start until the
**first frame**. Any first-frame delay — dependency injection, image decoding,
exactly what a cold start does — makes the animation finish *after* the timer, so
the app navigates while the bar is visibly short of the end. That is the reported
symptom, and it was deterministic, not flaky. The mirror case was equally
possible: a slow session restore left the bar sitting at 100% representing work
that had not finished.

`StartupProgress` replaces both. A finite list of required steps — `preferences`,
`session`, `brandMoment` — where `progress = done / total`, `isComplete` is true
only when every step is done, and **navigation happens on exactly one condition**:
the bar reached its end *and* `isComplete`. `SplashTiming.load` and `loadCurve`
were deleted as meaningless, and the smoothing duration (`progressEase`, 320 ms)
is explicitly not a startup duration.

Non-critical work is *excluded by name*: store settings and managed visuals stay
fire-and-forget, because a startup that waits on the network is a startup that
fails with the network. A test asserts they are not in the step list.

A failed required step sets `failure`, which forces `isComplete` to false no
matter how many steps had completed, freezes the bar at its last true value, and
shows a retry action — no false 100%, no navigation into a half-initialised app.

## 46.4 The white flash was `NormalTheme`, not the Flutter splash

`LaunchTheme` was fixed in STAGE 12 to use the brand colour. `NormalTheme` was
not, and it still read `?android:colorBackground` — **white** under
`Theme.Light.NoTitleBar`, black under `Theme.Black`. That theme is applied to the
window as soon as the process starts and sits *behind* the Flutter UI, while
`LaunchTheme`'s drawable is removed the moment the engine draws its first frame.
The gap between the two is the flash. Both `values/` and `values-night/` now use
`@color/brand_launch_background`, the same first stop of the splash gradient.

## 46.5 A real overselling defect, found by the cart security tests

Writing §8's "customer cannot exceed available stock" test produced a **200 where
409 was required**. Investigating it:

`cart_items` had `UNIQUE (cart_id, product_id, option_value)`. In PostgreSQL
**NULL is not equal to NULL inside a unique index**, so a product without options
(`option_value IS NULL`) never conflicted with itself: every add inserted a *new
row* and `ON CONFLICT … DO UPDATE` in `cartRepo.upsertItem` never fired.

The consequences compounded. `cartService.addItem` used `find` to locate one
matching line, so its guard undercounted; `orderService.create` validated **each
line separately**, and each line was individually within stock. Measured on the
dev database: **a product with stock 3 produced a 201 Created order for 5 units**,
and stock landed on 0 instead of −2. The store sold two items it did not have.

Fixed in three layers:

1. Migration 046 — merges any existing duplicate rows (summing quantities rather
   than deleting a customer's cart), then rebuilds the constraint as
   `UNIQUE NULLS NOT DISTINCT` (PostgreSQL 15+; this server is 16).
2. `cartService.addItem` sums **all** matching lines instead of the first.
3. `orderService.create` validates the **per-product total across lines**, not
   the line.

Verified after the fix: the same five single-unit adds now cap the cart at 3, and
a deliberately split cart written straight into the database — bypassing the API
entirely — is rejected with 409, leaving stock untouched.

---

# STEP 47 — DEV: STOCK CONSUMED AT ADMIN APPROVAL · REVIEW-PHOTO OWNERSHIP · PRODUCTION-READINESS PASS

Follow-up to the 2026-09-13 audit (§§ above) after an independent pre-commit
review. Twelve findings (F1–F12) were closed on 2026-09-14; the ones that change
a contract are recorded here so the code, the tests and this document say the
same thing.

## 47.1 Stock lifecycle — the business rule (F3)

> **2026-09-26 — STEP 59:** the dashboard's order detail shows the **current** stock next to the
> requested quantity (read when the order is opened, never a creation-time snapshot); approval still
> re-checks under the lock and never trusts the displayed number (§59.6).

Until now `orderRepo.create` deducted stock when the **customer submitted** and
`rejectOrderInTransaction` restored it on rejection. The owner's rule is:

| Event | Stock |
|---|---|
| Customer submits (cart → checkout → order) | **unchanged** — nothing deducted, nothing reserved |
| Admin rejects a pending order (repeatedly) | **unchanged** — there is nothing to restore |
| Admin approves (`PENDING_ADMIN_CONFIRMATION → OUT_FOR_DELIVERY`) | **consumed atomically, exactly once** |
| Admin approves again (same status) | no-op — no second deduction |
| Admin rejects an order that was **already approved** | consumed stock is **released once** (`releaseStockOnRejection`) — the pre-existing rule for accepted orders, kept because the goods are physically back on the shelf; a pending order never held any |

Implementation (`backend/src/services/orderService.ts`):

- `create` keeps a **request gate** — the aggregate per-product quantity across
  cart lines must fit the current stock (`409 INSUFFICIENT_STOCK`), but no product
  row is locked or written. Two pending orders may ask for the same units;
  approval decides.
- `applyStatusTransition` now runs its whole decision **inside** `withTransaction`:
  `SELECT … FROM orders WHERE id = $1 FOR UPDATE`, re-read the order, validate the
  transition against the *fresh* status, then `consumeStockOnApproval` when — and
  only when — the order leaves `PENDING_ADMIN_CONFIRMATION` for a non-rejected
  status. Products are locked `ORDER BY id FOR UPDATE` (deterministic order, no
  deadlocks), stock is re-read, every line is checked before anything is written,
  and the conditional `UPDATE … WHERE stock >= $2` is kept as a second guard. Any
  shortfall rolls the transaction back: no partial deduction, order stays pending,
  the admin sees `مخزون «…» غير كافٍ (المتاح: N)`.
- Concurrency is PostgreSQL's, not the process's. `tests/order-approval-stock.test.ts`
  proves stock 5 / two 3-unit approvals → exactly one 200 and one 409; five
  approvals on stock 1 → one winner; two approvals of the **same** order → one
  deduction. `scripts/oversell-multi-instance.ts` was rewritten for the new model
  (customers inserted directly — `/auth/verify` no longer exists — and approvals
  fired from **two independent server processes**): 10/10 rounds `200/409`,
  contention 3/6, stock 0, no failures (`docs/staging/multi-instance-oversell.md`).
- Migration `051_unreserve_pending_orders.sql` returns to stock the quantities of
  orders that were pending at deploy time — they were deducted under the old model
  and would otherwise be deducted twice on approval. Apply it **before** starting
  the new code, as the runbook already orders (`db:migrate` then `start`).
  `tests/migration-051-unreserve-pending.test.ts` runs the file inside a rolled-back
  transaction.

Deployment note: the request gate means the customer-visible stock is **not**
reduced by pending orders; the dashboard's stock column is the consumed stock.

## 47.2 Review photos — ownership and exposure (F4, F5)

- `assertOwnedPhotos` used to check only that a `media_files` row **existed**. A
  customer could attach another customer's community photo or an admin's product
  image and earn the photo points. It now requires `uploaded_by = the caller` and
  `purpose = 'review'`; the same message and code (`INVALID_PHOTO_URL`) are
  returned for "missing" and "not yours", so the response is not an existence
  oracle. On resubmission, refs already attached to that review are accepted
  without re-checking (they were checked when first attached; a media row that
  later lost its uploader — `ON DELETE SET NULL` — must not make a rejected review
  uncorrectable). `assertOwnedAvatar` applies the same ownership rule, with the
  unchanged current avatar passing through. Tests:
  `tests/review-photo-ownership.test.ts`.
- `/uploads` stays public **by reference**. Decision recorded after audit: storage
  keys are `purpose/YYYY/MM/<uuid v4>.<ext>` (unguessable), directories are not
  listed (`index: false`) and no longer redirect (`redirect: false`, so a folder
  request is not an existence oracle), and no public API lists a pending or
  rejected review's photo — community and product reviews are approved-only. A
  gated route would break the uploader's own preview and the dashboard's
  moderation view (image loads carry no token) for no real gain. Accepted residual
  risk: anyone who obtains a pending/rejected URL can open it while the file
  exists, and browsers cache it for 30 days. Tests: `tests/uploads-exposure.test.ts`.

## 47.3 Canonical photo references in the app (F2)

`Review` now carries `photoRefs` (what the server stores: `/uploads/…` or an
external absolute URL) next to `photoUrls` (resolved for display against the
current media origin). The write-review screen edits and **submits refs**; it only
resolves them for the thumbnails. The server still accepts absolute URLs on its
own `PUBLIC_BASE_URL` origin (tolerance for older clients) and still rejects every
other origin — including the emulator's `10.0.2.2`, which is exactly why display
URLs must never be used as identifiers (`review-lifecycle-contract.test.ts`,
`test/review_photo_refs_test.dart`).

## 47.4 `reviewableProductCount` across a mixed deployment (F7)

The field was added in step 46-audit; an app from the store may meet a backend
that does not send it yet. **Absent** now means "unknown → behave as before the
field existed" (`items.length`, CTA visible; the rate screen shows each product's
true state and the server rejects duplicates). **Present** — including `0` and
`null` — is the server's word. Backend-before-client remains the intended order.

## 47.5 Smaller items

- Admin API errors are pinned to Arabic (`pinLocale` on `/api/admin`, mounted
  before the `/api` layer so unauthenticated 401s are Arabic too); the customer
  chain (header → column → `ar`) is untouched (F6).
- Admin product search: the URL is the source of truth; an external `q` change
  (back/forward, category link, "show all") resets the input, a stale debounce can
  never overwrite a newer URL (F1).
- Public search declares `ESCAPE '\'` explicitly (F12). Birthday day/month share
  the phone field's digit normaliser (`lib/core/utils/digits.dart`) (F8). Address
  max length: client counts grapheme clusters, server UTF-16 units — documented,
  not unified (F9). Checkout countdown announces once at open, not every second
  (F10). `sorani-review-queue.md` is generated from `review-queue.json`
  (`tool/l10n/render_sorani_review_queue.dart`) and its totals are guarded (F11).

---

# STEP 48 — DEV: CHARACTER VISUAL SLOTS — RESTART FLICKER · SLOT MAP · FIXED SOCIAL ICONS

## 48.1 The restart flicker — root cause

`VisualsRepository` kept the published slot map only in memory, and the splash
deliberately does not await `GET /visuals`. So every cold start rendered each
`ManagedArtwork` with its **bundled** character first (the bundled asset was
briefly authoritative), then — when the config arrived — rebuilt it into a
`CachedNetworkImage` whose placeholder is the bundled asset again until the file
decoded from disk. Two visible swaps per slot, landing at different moments on
screens with several slots. On the home screen a third state exists by design:
the hero/promo panels prefer the **banner image** when the admin gave the banner
one, and show the character only otherwise (§48.3). No cross-slot mapping fault
exists: the server chooses per `slot_key` deterministically and image URLs are
per-upload UUIDs, so image-cache keys cannot collide.

## 48.2 The fix (no delay, fallback kept, architecture kept)

- The last successful config (`version` + `slotKey → currentUrl`) is persisted in
  `SharedPreferences` (`visual_slots_snapshot`) and **restored synchronously in
  the repository constructor**, so `urlFor()` is right from the first frame. The
  server stays the source of truth: the snapshot is its last word, and the first
  successful fetch replaces it. An unchanged `version` bumps no `revision` — no
  rebuild, no swap.
- `warmRestored()` decodes the restored URLs **from the disk cache only** (no
  network) into the in-memory image cache, bounded by a 1.2 s budget; it is a
  declared startup step (`StartupStep.visuals`) because it is real bounded work
  the first screen depends on, not a timer — zero work with nothing persisted.
  An image already in memory paints in the same build, so the bundled
  placeholder never shows for a cached server image.
- `ManagedArtwork` keys its remote widget per slot (`managed-artwork:<slot>`) so
  a host that swaps slots in place can never show the previous slot's frame, and
  uses `useOldImageOnUrlChange` so an admin replacement keeps the current server
  image until the new one is decoded (no bundled flash in between).
- Tests: `test/visuals_restart_test.dart` (restore before network, same-version
  no-op, snapshot rewrite, malformed snapshot ignored, disk-only warm-up within
  budget, first-frame URL per slot, twelve concurrent slots isolated, in-place
  slot swap gets a fresh element, URL change, removal → own fallback).
  `flutter_test` cannot load image bytes, so pixel-level "no flash" is not
  asserted; the resolution/state layer and widget structure are.

## 48.3 Slot → screen map (from the consumers in `lib/`)

Descriptions live in `visual_slots.label/location` (admin-editable, guarded by
`tests/visual-catalogue.test.ts`). Migration 053 rewrites only the still-seeded
text of the slots that are reused or conditional; the dashboard renders a
`تُستخدم في: … · …` value as one screen per line.

| Slot | Actual Flutter screen(s) | Note |
|---|---|---|
| `register_character` | Register (header) · Account-pending after a registration request | reused |
| `forgot_password_character` | Forgot-password (header) · Account-pending after a reset request | reused |
| `auth_cta_character` | Login · Register · Forgot-password — bottom panel of `AuthScaffold` | reused |
| `guest_prompt_character` | Cart tab · Favorites tab — guest login prompt | reused |
| `home_hero_character` | Home hero panel — **only when the hero banner has no image** | conditional |
| `home_promo_primary/secondary_character` | Home promo rail card 1 / cards 2+ — only when that banner has no image | conditional |
| the other 34 | one screen each (`login`, `home_delivery`, `empty_cart`, `cart_checkout`, `empty_favorites`, categories ×4, `product_detail` ×2, `search` ×2, orders ×3, `delivery_confirmation`, `points`, community ×3, `product_reviews`, `write_review`, `rate_order`, `review_submitted`, collections ×2, `account`, `notifications_header`, onboarding ×3, `personalize`) | seeded text accurate |

Everything in `VisualSlots` is consumed; nothing configurable lacks a slot.
Intentionally fixed (no slot): store logo, splash artwork, offline-gate artwork
(shown before/without network) — and, since this step, the social icons.

## 48.4 Social icons are fixed assets (decision 2026-09-15)

TikTok/Instagram/WhatsApp icons on the account screen are no longer visual
slots. Migration `053_retire_social_icon_slots.sql` deletes the three rows
(images cascade; `media_files` and disk untouched — the dev DB had no configured
icons), `VisualSlots` lost the three constants, `_SocialRow` draws its `Icon`
directly, and `ManagedArtwork.orWidget` (whose only use was these icons) was
removed. Links stay in `store_settings` and the settings page. The dashboard
shows them in a separate "أصولٌ ثابتة" table with no image control. The fixed
glyphs are the existing Material icons: no brand logos exist in the bundle and
adding trademarked artwork is a product/legal decision, not taken here.

---

# STEP 49 — DEV: UI/UX FIXES · CATEGORY CARDS WITHOUT IMAGES · STALE-RESPONSE RACE · FULL-OPACITY CHARACTERS

Owner-reported presentation issues, fixed across the app and the admin dashboard on
2026-09-15. No API contract changed; no database row was modified or deleted.

## 49.1 Empty states share the Cart composition

`AnimeEmptyState(centered: true)` (image → centered text → centered button) is now
used by **Search — no results** (`search_screen.dart`, action «تصفّح الأقسام»),
**Favorites — empty** (already centered) and **My Groups — no collections**
(`collections_tab.dart`, previously a start-aligned `OtakuEditorialPanel` with no
action; the new «مجموعة جديدة» button focuses the create-collection field below).
The explanatory line «مجموعاتك خاصة بك ولا تظهر لأحد.» was removed from the My
Groups tab (the key stays; the add-to-collection sheet still uses it). Other
screens keep the side layout the prototype specifies. Tests:
`test/empty_states_centered_test.dart`, `cart_empty_state_test.dart`,
`favorites_empty_state_test.dart`.

## 49.2 Iraqi phone field — fixed `07` prefix + nine digits

The server contract is unchanged (`normalizeIraqiPhone`, `^7[5-9]\d{8}$`, stored
`+9647XXXXXXXX`). The four phone fields (login, register, forgot-password,
order-data) now show a fixed `07` prefix inside the field (`prefixText`), accept
only digits (both scripts) and at most **nine** of them, and `IraqiLocalDigitsFormatter`
maps whatever is typed or pasted (`07701234567`, `+9647701234567`, `٠٧٧٠…`,
spaces/dashes) to the nine digits after `07`; an accidental tenth digit is dropped
and never shifts the others. Validation and submission run the existing
`isValidIraqiPhone` / `normalizeIraqiPhone` on `'07' + digits`. The hint is guidance
(«أدخل الأرقام التسعة الباقية»), not a mask — the earlier `07** *** ****` was an
example that had been taken literally. The name hint is «أدخل اسمك».
Tests: `test/iraqi_phone_test.dart` (group «حقل الهاتف ببادئة 07 ثابتة»), plus the
auth/checkout flow suites which type full numbers and still submit E.164.

## 49.3 Category switching "flicker" — root cause and fix

There is no product cache and subcategory pills are a local `PageView` filter, so
the stale list did not come from images or caching. The screens that refetch **in
place** — `CategoryProductsScreen._load()` (sort / language), `CommunityScreen._load()`
(category chips) and `SearchScreen._search()` — wrote **whatever response arrived**
into state. When a user moved from A to B while A's request was still in flight, A's
response landed after B's and overwrote it: B's chip/header with A's items, then a
later response "corrected" it. A second defect on the same path: after a refetch
the screen reset `_selectedPage = 0` while the `PageController` stayed on its page,
so the highlighted pill and the visible products diverged.

Fix: `lib/core/utils/request_sequence.dart` (`RequestSequence.next()/isCurrent()`);
each `_load`/`_search` takes a token before its first `await` and bails after every
`await` when a newer request exists. `CategoryProductsScreen` keeps the current
subcategory page (clamped) and re-syncs the controller after the grid is rebuilt.
No delays, no extra requests, no cache changes, no image-cache tampering.
Tests: `test/category_switch_stale_test.dart` (older response after newer for
category products, community chips and search; pill/page alignment after a refetch).

## 49.4 Main category cards — text only, centered (app + admin)

`AnimeCategoryCard` (wide) no longer reserves an art area: no admin image, no
watermark letter, no placeholder; the name and «N قسم فرعي» are centered
horizontally and vertically on the existing gradient/radius/shadow. The admin
`CategoriesPage` dropped the «الصورة» column and the optional image upload from the
editor, and centers «القسم» and «الأقسام الفرعية». `categories.image_url` and the
`imageUrl` fields of the API remain; the admin simply stops sending the field, so
stored values are **not** nulled by an edit. Tests: `test/category_and_chips_test.dart`,
`admin/src/pages/CategoriesPage.test.tsx`.

## 49.5 Character artwork is never faded

The prototype fades only *bundled decorative* art (`opacity: .16/.22/.13`); the same
fade had been applied to admin-managed slots (`OtakuScreenHeader` artwork,
community gallery, personalize, product detail, auth CTA), so uploaded characters
looked broken. `ManagedArtwork` lost its `opacity` parameter and every `Opacity`
wrapper around slot artwork was removed; halos, glows and shadows are untouched.
Splash backdrop art (not a slot, pre-network) keeps its decorative fade. Tests:
`test/artwork_opacity_test.dart` (light + dark; source tripwire),
`test/managed_artwork_test.dart`.


# STEP 50 — DEV: CHARACTER SLOTS — ONE LOCATION = ONE SLOT = ONE FIXED IMAGE

Working tree `dev` @ `39e68bd`, uncommitted, 2026-09-20. Product decision:
character artwork is a set of **fixed, location-specific images**. Each location
has exactly one image. Daily/multiple-image rotation is **not supported**.
Locations that shared a slot are intentionally split into independent slots.
Instagram/TikTok/WhatsApp remain static assets (STEP 48.4).

> **Superseded in part by STEP 51 (same day):** a location keeps exactly one
> *permanent* image, but the admin may now place one *temporary* image on top
> of it until a chosen moment (migration 055). "No temporary image" below
> describes the state between 054 and 055; everything else in this step holds.

## 50.1 Inventory before the change (audit, read-only)

- DB: `visual_slots` (40 rows, all `rotation_mode = 'fixed'`, all `is_active`) +
  `visual_slot_images` (14 rows: 10 active — one per configured slot — and 4
  inactive leftovers of earlier «replace» operations). The only FK to
  `media_files` was `visual_slot_images.media_id … ON DELETE SET NULL`; nothing
  references the images table, so dropping it cannot touch a media row or a file.
- Backend: `chooseIndex(rotationMode, count, storeDay)`, admin API with
  create/update/delete slot and append/toggle/reorder/delete image.
- Flutter: 40 `VisualSlots` constants, all consumed; **four served more than
  one location** — `register_character` (register header + pending screen),
  `forgot_password_character` (forgot header + pending screen),
  `auth_cta_character` (`AuthScaffold` corner art on login/register/forgot),
  `guest_prompt_character` (default value inside `AnimeGuestPrompt`, used by the
  cart and favorites tabs). `VisualSlot` still parsed `urls/rotationMode/validUntil`.
- Admin: `VisualSlotsPage` exposed rotation (ثابتة/يومية), «إضافة صورة إلى
  مجموعة التدوير», reorder arrows, per-image active switches, slot active switch,
  «فتحة جديدة», «حذف الفتحة»; `SettingsPage` still told the admin that social
  icons are uploaded from «رسوم الشخصيات» (retired in 053).
- Three seeded descriptions contradicted the code: `category_products_header_character`
  (the gradient header has no art — the slot is the whole-category empty state),
  `collections_tab_character` (now the My-Collections empty state, STEP 49),
  `product_reviews_character` (the no-reviews panel).

## 50.2 Database — migration `054_fixed_single_image_slots.sql`

Order, with in-file assertions (`RAISE EXCEPTION` rolls the whole file back):

1. `ADD COLUMN image_url TEXT`, `ADD COLUMN media_id UUID REFERENCES media_files ON DELETE SET NULL`.
2. Copy the **currently served** image into the row (`DISTINCT ON (slot_id) … ORDER BY sort_order, created_at` among active images; a `daily` slot keeps its first image; a hidden slot stays without one). Assert: no active slot with an active image was left without `image_url`.
3. Split: rename `register_character → register_header_character`,
   `forgot_password_character → forgot_password_header_character`,
   `auth_cta_character → login_cta_character`, `guest_prompt_character → cart_guest_prompt_character` (rows keep id and image; label/location rewritten unconditionally because their meaning changed) and insert `register_pending_character`, `forgot_password_pending_character`, `register_cta_character`, `forgot_password_cta_character`, `favorites_guest_prompt_character` copying `image_url, media_id` from their origin. Guest prompts move to group `shopping`; `auth`/`shopping` `sort_order` renumbered. Assert: all nine keys exist, the four old keys are gone, every sibling carries its origin's image, no duplicate keys.
4. Fix the three wrong descriptions (only when the seeded text is still there).
5. `DROP COLUMN rotation_mode, is_active`; `DROP TABLE visual_slot_images` (no `CASCADE`).
6. Assert `COUNT(media_files)` unchanged; notice (not abort) for pre-existing dangling `/uploads/` refs.

Data intentionally lost: the **inactive** image rows (replaced images — never
shown to anyone; their `media_files` rows and files remain). Verified on dev:
45 slots / 45 distinct keys / 11 with an image (the 10 served before + the copy
on `register_pending_character`), `media_files` count unchanged, 22 slot
uploads intact. `mediaRepo.MEDIA_REFERENCE_COLUMNS` and `findUnreferenced`
now point at `visual_slots.image_url / media_id` (coverage test still green).

> Repo behaviour worth knowing: `scripts/migrate.ts` **used to** run `main()`
> whenever it was imported (`import.meta.url.includes('scripts/migrate')` was
> always true), so `npm test` migrated **`DATABASE_URL` as well as the test DB**.
> That is how 054 reached the dev DB during the first test run. Fixed since:
> the runner now compares `process.argv[1]` against its own path and migrates
> only when invoked directly (`db:migrate` / `db:reset` / compose `migrate`);
> importing it is inert. `tests/migrate-entry-point.test.ts` guards both sides
> of that boundary (import → no connection; CLI → migrates, non-zero on failure,
> connection closed either way).

## 50.3 API contract

Public (unchanged wire names for released clients): `GET /api/catalog/visuals →
{ version, slots: [{ slotKey, currentUrl }] }`; `urls`, `rotationMode`,
`validUntil`, `timezone` are gone; `version` is an MD5 over the ordered
`(slot_key, image_url)` pairs (content hash: same content ⇒ same version).

Admin (all behind `authenticate` + `requireAdmin`): `GET /admin/visual-slots`
(`{ items: [{ id, slotKey, label, location, groupKey, sortOrder, imageUrl, mediaId, updatedAt }] }`),
`PUT /admin/visual-slots/:id/image { url }` (replace; `url` must be a
`/uploads/…` reference that exists in `media_files` with `purpose = 'slot'` —
external URLs → 400, unknown → `MEDIA_NOT_FOUND`, customer uploads →
`MEDIA_NOT_SLOT_UPLOAD`), `DELETE /admin/visual-slots/:id/image` (back to the
bundled asset). Removed (now 404): create/update/delete slot, append/toggle/
reorder/delete image. Concurrency: a single atomic `UPDATE`; last write wins.

## 50.4 Flutter

- `VisualSlot(slotKey, currentUrl)` only; `VisualSlots` = 45 constants (new:
  `loginCta`, `registerHeader`, `registerCta`, `registerPending`,
  `forgotPasswordHeader`, `forgotPasswordCta`, `forgotPasswordPending`,
  `cartGuestPrompt`, `favoritesGuestPrompt`; removed: `register`,
  `forgotPassword`, `authCta`, `guestPrompt` — stale references fail to compile).
- `AuthScaffold` requires `ctaSlot` (each auth screen passes its own);
  `AnimeGuestPrompt` requires `artworkSlot` (cart/favorites pass theirs);
  `account_pending_screen` uses the two pending slots. Rule: no `VisualSlots.`
  reference inside `lib/core/design_system` — a shared component never owns a location.
- Image loading (STEP 48 kept, re-verified — see 50.6): persisted snapshot,
  disk-only warm-up, per-slot `ValueKey`, `useOldImageOnUrlChange`. No delays,
  no global cache clearing.
- Offline gate (§12 of the brief): card content centred — art `a-i17.png` on
  top, wifi-off icon, title, body — status row centred; `offlineBody` →
  «تحقّق من اتصالك وحاول مرة أخرى.» (ckb shortened alike). `OfflineGateScreen`
  made public for the widget test; detection/retry untouched. Still not a slot.
- Favorites (§15): «مجموعاتك خاصة بك ولا تظهر لأحد.» removed from the
  add-to-collection sheet too; key `collectionsArePrivate` deleted from both
  maps and the review queue (523 keys; MEDIUM 249; MD regenerated).

## 50.5 Admin dashboard

`VisualSlotsPage`: grouped tables with الشخصية ومكان ظهورها (label · location ·
key) · النوع («شخصية قابلة للتغيير») · الصورة الحالية (thumb or «مضمَّن») ·
الحالة («صورة ثابتة مرفوعة» / «الرسم المضمَّن») · one action («استبدال الصورة»
/ «رفع صورة»). Drawer: current image, one dropzone (replace), «إزالة الصورة —
العودة إلى الرسم المضمَّن». Removed: «فتحة جديدة», «حذف الفتحة», rotation
segment, «إضافة صورة إلى مجموعة التدوير», reorder arrows, active switches,
image list. Fixed-assets card kept. `SettingsPage` alert rewritten: icons are
fixed; only links are managed there. Data-driven from `GET /admin/visual-slots`.

## 50.6 Flicker — root cause re-verified

The STEP 48 analysis holds against the current code: the configuration used to
live in memory only, so every cold start rendered the bundled asset as truth
and swapped twice when `GET /visuals` arrived. The fix in the tree is
deterministic (snapshot restored synchronously → `urlFor` correct in the first
build; disk warm-up puts the decoded image in `ImageCache` under the **same
provider key** the widget uses, so `Image` gets its frame synchronously and
`OctoImage` never shows the placeholder; per-slot keys forbid element reuse
across slots). New evidence: `test/visuals_restart_test.dart` decodes a real
PNG from a "disk" cache manager with no network and asserts the first pumped
frame of `ManagedArtwork` has `RawImage.image != null` and no bundled
placeholder; a slot whose file is *not* on disk shows **its own** fallback; an
unreachable server leaves the snapshot untouched. Remaining transition by
design: admin changed an image while the app was closed and the network is
slower than the 2.3 s splash → the previous image of that slot until the
refresh lands (never another slot's, never the bundled asset).

## 50.7 Tests

Backend: `tests/visual-slots.test.ts` (schema, single-image lifecycle, replace,
content-hash version, purpose/external/traversal rejection, removed routes →
404, legacy fields ignored, concurrency, authz, clear keeps media),
`tests/visual-preview-parity.test.ts`, `tests/visual-catalogue.test.ts`
(Flutter == DB == dashboard, retired += 4 keys, split keys, one consumer file
per constant, no «تُستخدم في:», description fix), `tests/helpers.ts`
`registerUploadedSlotImage`. Flutter: `test/visual_slot_contract_test.dart`,
`test/visuals_restart_test.dart` (+3), `test/visual_slots_screens_isolation_test.dart`,
`test/offline_gate_test.dart`, `test/managed_artwork_test.dart` (contract).
Admin: `src/pages/VisualSlotsPage.test.tsx` rewritten (12).


# STEP 51 — DEV: TEMPORARY CHARACTER IMAGE, OFFLINE SLOT, EMPTY COLLECTION

Working tree `dev` @ `39e68bd`, uncommitted, 2026-09-20 (after STEP 50).
Brief: per-location character audit; a dashboard-managed **temporary** image
that falls back to the permanent one automatically; clear location names;
static social images; empty-state composition; rapid category switching;
phone/name fields. Most of it was already in the tree from STEPS 48–50 and was
re-verified; this step records what was **added**.

## 51.1 Audit result (what already held)

Per-location slots (054, 45 keys, one consumer file each), register header vs
pending-approval split, static Instagram/TikTok/WhatsApp (053 + `FIXED_ASSETS`
card, no rows), centred Search/My-Collections empty states, category cards
text-only in app and admin, `RequestSequence` for in-place refetch, no opacity
on slot art, snapshot + disk warm-up for the restart flicker, `07` prefix +
nine digits with server-mirrored validation, «أدخل اسمك» hint. Baselines were
green before any edit (Flutter 95, admin 15, backend 52/53 — the one failure is
`media.test.ts › يميّز الملف المربوط` which assumes a product row seeded by
another suite and passes in the full run).

Gaps found: (a) no temporary image; (b) `collection_detail_screen` empty state
still side-aligned with no action; (c) offline gate not configurable (the brief
lists it as a required location); (d) no rapid A→B→C→A test.

## 51.2 Migration `055_temporary_slot_image.sql`

- `visual_slots` + `temporary_image_url TEXT`, `temporary_media_id UUID → media_files ON DELETE SET NULL`,
  `temporary_until TIMESTAMPTZ`; `CHECK ((temporary_image_url IS NULL) = (temporary_until IS NULL))`.
- Insert `offline_gate_character` (group `connectivity`, «شخصية عدم الاتصال بالإنترنت»).
- Tighten three seeded labels to «شخصية <الشاشة> <الحالة>» (search/orders/categories
  empty) — only when the seeded text is untouched (053/054 pattern).
- Assertions: the offline row exists, no temporary image appeared from nowhere,
  no duplicate keys. Nothing is dropped; no data is moved.
- `mediaRepo.MEDIA_REFERENCE_COLUMNS` += `visual_slots.temporary_image_url`
  (the coverage test in `media.test.ts` would fail otherwise).

## 51.3 Resolution rule — written once, in SQL

`visualsRepo.ts`: `ACTIVE_URL = COALESCE(CASE WHEN temporary_until > now() THEN temporary_image_url END, image_url)`.
Used by `listAll` (dashboard) and by `published` (app), one statement that
returns the published slots, the content hash over `(slot_key, active)`,
`now()` and `MIN(temporary_until) WHERE temporary_until > now()` from a single
snapshot (§51.9, F4 — it replaced the separate `listPublished` /
`publishedVersion` / `publishedClock` reads). An expired
override is reported as `null` everywhere and the permanent image returns
without any write, job or timer on the server. Neither client re-implements
the rule.

## 51.4 API

Public: `GET /catalog/visuals → { version, now, nextChangeAt, slots:[{slotKey, currentUrl}] }`
(`currentUrl` = active image; wire name unchanged for released clients).

Admin (behind `authenticate` + `requireAdmin`), `VisualSlotDto` gains
`temporaryImageUrl / temporaryMediaId / temporaryUntil / activeImageUrl / activeMode`:
- `PUT /admin/visual-slots/:id/image { url }` / `DELETE …/image` — permanent (unchanged, never touches the override).
- `PUT /admin/visual-slots/:id/temporary-image { url, until }` — `until` ISO-8601 with offset
  (`z.string().datetime({ offset: true })`, same as `restockAt`). Service rejects
  `until ≤ now` (`TEMPORARY_UNTIL_PAST`) and `until > now + 366 d`
  (`TEMPORARY_UNTIL_TOO_FAR`) by the **database** clock, inside the writing
  `UPDATE` (§51.10, F6 — was Node's `Date.now()`); the media check
  (`/uploads/` + `media_files.purpose = 'slot'`, no external URLs, no customer
  uploads) is the same function as for the permanent route.
- `DELETE /admin/visual-slots/:id/temporary-image` — ends the override now.
- Concurrency: each route is one atomic `UPDATE` on its own columns; a permanent
  and a temporary write arriving together both persist (tested).

## 51.5 Flutter

- `VisualsRepository.refresh()` reads `now`/`nextChangeAt` and arms **one**
  `Timer(min(nextChangeAt − now, 1 day))` → `refresh()`; every response cancels
  and re-arms; `dispose()` cancels. Delay computed from server values only, so
  device clock skew is irrelevant; if the timer still fires early the response
  re-arms with the right value. The one-day cap (§51.8, F3) means an expiry
  farther away is reached through intermediate refreshes that re-read the
  server clock, while an expiry closer than a day is scheduled for its exact
  moment. No delay is ever added to rendering.
- `VisualSlots.offlineGate = 'offline_gate_character'`; `_OfflineCard` renders
  `ManagedArtwork(slot: offlineGate, fallbackAsset: 'assets/art/opt/a-i17.png')`.
  Safe without network because `prefetch()`/`warmRestored()` keep the image on
  disk and every failure path renders the bundled art.
- `collection_detail_screen`: empty state now `centered: true` with
  «تصفّح الأقسام» (same navigation as the search empty state).

## 51.6 Admin dashboard

`VisualSlotsPage`: «الصورة الحالية» shows `activeImageUrl`; «الحالة» shows
«صورة دائمة» / «مؤقّتة حتى <date>» + «ثم تعود الصورة الدائمة/الرسم المضمَّن
تلقائياً» / «الرسم المضمَّن»; header counts «… منها N بصورة مؤقّتة». Drawer:
«ما يظهر للزبون الآن» (active + mode), a `Radio` «صورة دائمة | صورة مؤقّتة حتى
يوم» (temporary shows a `DatePicker`, today…+366 d; dropzone disabled until a
day is picked; sends the end of that day in the **store timezone** announced
by the server (`timezone` in the admin list — §51.10, F5; was the browser's
zone); the server compares the absolute instant), the live
temporary card with «إنهاء الصورة المؤقّتة الآن», and the permanent card
(with its thumbnail when hidden by an override) with «إزالة الصورة الدائمة».
`GROUP_LABELS/ORDER` += `connectivity` («انقطاع الاتصال»); `FIXED_ASSETS` no
longer lists the offline gate. Social icons remain in the fixed-assets card
only.

## 51.7 Tests

Backend: `tests/visual-temporary-image.test.ts` (19: schema + pair constraint,
override hides but never overwrites, single active image on the wire, `now`/
`nextChangeAt`, content-hash version follows the active image, expiry returns
the permanent image with no write, permanent edits during an override, end
early, clear permanent during override, one override at a time, past/too-far/
malformed `until`, external/unknown/customer media rejected, 403/401/404/400,
concurrent permanent+temporary writes, media delete → `SET NULL`);
`visual-preview-parity.test.ts` now compares `activeImageUrl` with
`currentUrl` (+ temporary case); `visual-catalogue.test.ts` forbids
`splash/logo/brand/force_update` (offline allowed) and asserts the offline row;
`visual-slots.test.ts` authz extended to the new routes;
`media.test.ts › صورة الفتحة — الدائمة والمؤقّتة — ليست يتيمة` (§51.8, F2:
permanent and temporary slot images are both referenced in `findUnreferenced`,
an expired `temporary_until` alone changes nothing, an explicit end makes the
file unreferenced — the real query against the real routes).
Flutter: `test/visual_temporary_override_test.dart` (10: exact-moment refresh,
no timer without an override, past `nextChangeAt`, re-arm cancels, dispose
cancels, server-clock proof with a 2031 server clock, `ManagedArtwork` swaps
temporary → permanent in place with `useOldImageOnUrlChange`; §51.8, F3:
40-day and 366-day expiries produce one intermediate refresh per day and never
a timer of the full length, an expiry closer than a day still fires at its
moment); `splash_screen_test.dart › عطب ← «إعادة المحاولة» ← إقلاعٌ تامّ ← انتقال`
(§51.8, F1: after a failed session restore, retry completes all four steps and
leaves `SplashRoute`);
`offline_gate_test.dart` (slot + keyed remote + bundled placeholder);
`visual_slot_contract_test.dart` (offline slot allowed, splash/update still
forbidden); `empty_states_centered_test.dart` (+ collection detail);
`category_switch_stale_test.dart` (+ rapid A→B→C→A with replies in reverse order).
Admin: `VisualSlotsPage.test.tsx` (17: temporary row/drawer, day picker → end
of day ISO, end early, permanent upload during an override, offline row in its
group and absent from fixed assets).

## 51.8 Three defects fixed after the STEP 51 review (F1 · F2 · F3)

Same working tree (`dev` @ `39e68bd`, uncommitted, 2026-09-20). Each was
reproduced by a failing test first; the tests are listed in §51.7. Items F4–F10
of that review are **not** addressed here.

**F1 — splash retry could never finish.** `StartupProgress.reset()` clears all
four required steps, but `StartupStep.visuals` (§48.2) was completed once from
`initState` and nobody completed it again — after «إعادة المحاولة» the bar sat
at 75 % forever. Retry now re-runs every required step: preferences, session,
the brand moment **and** the disk-only visuals warm-up (`warmRestored()`), so
`isComplete` can become true and the screen leaves `SplashRoute`. The one-shot
network work (`refresh()` + `prefetch()`) is not repeated — it never was a
required step and still runs in the background from the first attempt.

**F2 — a live temporary slot image looked orphaned.** §51.2 added
`visual_slots.temporary_image_url` to `MEDIA_REFERENCE_COLUMNS`, but
`mediaRepo.findUnreferenced` only checked `image_url` / `media_id`, so the
temporary image and its `temporary_media_id` were reported as unreferenced
while the customer was looking at them. The query now treats the four slot
columns alike. Contract: a stored temporary reference is a live reference
**regardless of `temporary_until`** — expiry alone changes nothing; the file
becomes unreferenced only when the override is ended or replaced. Detection
stays read-only; nothing deletes.

**F3 — Flutter Web timer overflow.** The single `Timer(nextChangeAt − now)`
was armed for the whole override period; a browser `setTimeout` past
2³¹−1 ms (~24.8 days) fires immediately, and the immediate `refresh()` re-armed
the same delay — a request loop against the server for any override longer
than ~25 days (the API allows 366). One timer is now never longer than **one
day**; a farther expiry is reached through intermediate refreshes, each
re-reading `now` / `nextChangeAt` from the server and re-arming for at most
another day. Shorter periods still fire at their exact moment, every response
cancels the previous timer, and `dispose()` cancels the pending one. The
server remains the only clock.

**Documentation clarified alongside (no behaviour change):** offline /
reconnect — the restored snapshot is used immediately, the snapshot or bundled
art stays in use while offline, and a fresh fetch happens at the next launch,
on resume (2-minute throttle) or when the scheduled timer fires; a
connectivity change by itself triggers no fetch. Temporary-image day picker —
at that point the dashboard sent the end of the chosen day in the admin
browser's local zone; superseded by F5 (§51.10): it is now the store timezone.

## 51.9 F4 — the public visuals payload is one database snapshot

`visualsService.published()` read the slots, the content-hash `version` and
the clock (`now`, `nextChangeAt`) with **three independent statements** joined
by `Promise.all` — three snapshots. A write committed between them (an admin
ending an override, or an override expiring by the database clock) produced a
payload that never existed: slots still carrying the temporary image, a
`version` hashed over the permanent state, and `nextChangeAt = null` — so the
app would not schedule the swap-back and kept an expired image until the next
resume or launch.

Fix: `visualsRepo.published(db)` — **one** `WITH published AS (…) SELECT …`
statement that returns all four values. PostgreSQL evaluates a single statement
against one snapshot (taken when the statement starts, `READ COMMITTED`), and
`now()` is one value throughout it — the same instant that decided which
overrides are live is the instant sent to the app. `ACTIVE_URL` is still the
only place the rule is written; the version and next-change expressions are
now written once as well. No transaction, no lock, one round trip instead of
three. Wire shape, admin API, Flutter contract and the F2 media-reference
behaviour are unchanged; the old and new `version` hashes are byte-identical
for the same state (verified on a mixed permanent / live / expired / empty set).

Guard: `tests/visual-published-snapshot.test.ts` — a deterministic seam on
`pg.Client#query` lets the first `visual_slots` read execute, commits a real
`clearTemporaryImage` the moment it completes, and holds every later
`visual_slots` read at dispatch until that commit (promise ordering, no sleep).
The test asserts the payload's `version` equals the hash of its own `slots`
and that `nextChangeAt` matches the image it shows. Verified RED on the old
three-statement shape and on three sequential statements in a `READ COMMITTED`
transaction; GREEN on the single statement and on a `REPEATABLE READ`
transaction — it asserts the property, not the implementation.

## 51.10 F5–F10 — timezone, one clock, picker bound, retention, search failure, dashboard freshness

**F5 — the override day is a store-calendar day.** The dashboard converted the
chosen day with `dayjs(day).endOf('day')` in the admin browser's zone. The
repository's convention for calendar questions is `config.storeTimezone`
(§26.5: "today is the customer's calendar, not the server's clock"; the old
visuals rotation used Baghdad midnight, §27). `GET /admin/visual-slots` now
returns `timezone` (additive, like the birthdays endpoint), and
`admin/src/utils/storeDay.ts` (dayjs `utc`/`timezone` plugins, no new
dependency) resolves the end of the chosen day in that zone; the helper text
names the zone. Guards: `storeDay.test.ts` (Baghdad, +14, −11, New York
across DST, month/year ends) and the page test pinned to `Pacific/Kiritimati`.

**F6 — one clock.** `setTemporaryImage` validated `until` with Node's
`Date.now()` while liveness is `temporary_until > now()` in SQL. Verified by
skewing Node's `Date` alone: a moment already past by the database was
accepted (and never shown), a live one was rejected. The verdict is now
computed inside the `UPDATE` that writes the override (`past` / `too_far` /
`ok`, `now()` evaluated once in that statement), so acceptance and liveness
share one clock; error codes and the 366-day limit are unchanged.
`tests/visual-temporary-clock.test.ts`.

**F7 — the picker cannot offer a day the server rejects.** The last enabled
day was `today + 366` calendar days, whose end-of-day exceeds 366 × 24 h, so
the upload succeeded and the `PUT` failed, leaving an unreferenced upload. A
day is selectable iff its store-zone end-of-day instant is `> now` and
`≤ now + 366 × 24 h`; the same predicate is re-checked immediately before
uploading. The server's validation is untouched and re-asserted with a direct
request at the old worst case.

**F8 — INTENTIONAL RETENTION / NO CODE CHANGE.** Expired override columns
remain stored. Migration 055 chose read-time expiry precisely so that "no
timer and no cleanup task can be late"; README §13.4b says "Nothing runs";
`findUnreferenced` is read-only with no callers; the only scheduler is the
order-state reminder job; and F2's contract (§51.8) makes a stored temporary
reference live until replaced or ended — a job that nulls expired columns
would flip media to "unreferenced" by the passage of time, which F2's test
forbids. Nothing wrong is served: `ACTIVE_URL`, `version`, `nextChangeAt` and
the admin DTO all filter on `> now()`. Documented in README §13.4b *Expiry*.
Observation only: the dashboard shows no control for an already-expired
override (the DTO hides it); `DELETE …/temporary-image` clears it via the API.

**F9 — search failure exits loading.** `_search` awaited the request with no
failure path, so a thrown error left `_loading = true` — an endless spinner.
Failure now clears loading and renders `AnimeErrorState` with retry (same
pattern as the categories screen); success is unchanged; a stale failure is
ignored by the existing `RequestSequence`. `test/search_failure_state_test.dart`
(failure → error + retry; retry → results; old failure after newer success;
empty query; empty results).

**F10 — the dashboard reflects expiry without «تحديث».** With
`refetchOnWindowFocus: false` and no expiry-time refetch, the table kept
saying «مؤقّتة حتى …» after the customer already saw the permanent image.
`VisualSlotsPage` now schedules **one** query invalidation at the earliest
`temporaryUntil` (+1 s), capped at one day and re-armed on every response
(`dataUpdatedAt`), cleared on unmount — no polling; the refetch shows the
server's own verdict. Guards (fake timers): normal expiry, manual end,
replacement, unmount, remount, two slots, a 3-day expiry reached by daily
re-arms.

---

# STEP 52 — DEV: API CONTRACT & DATA INTEGRITY AUDIT (AUDIT #3, 2026-09-21)

Read-only audit of the request → validator → service → repository → PostgreSQL
→ response chain, then RED → minimal fix → GREEN → mutation for each confirmed
defect. Guard suite: `backend/tests/api-contract-audit.test.ts` (51 tests) plus
`admin/src/pages/ProductEditPage.test.tsx` and two assertions in
`ReminderControls.test.tsx`. Nothing here touches F1–F10 (§51).

## 52.1 CD-1 — expected database rejections were `500 INTERNAL_ERROR`

Eleven reachable paths surfaced a *domain* failure as a server fault: a
duplicate category / subcategory / governorate / zone / franchise name on
create **or rename**, renaming a collection to a sibling's name, a manual
notification to a non-existent user, and `GET /admin/products/:id/franchises`
with a non-UUID id. Each masked the PostgreSQL detail (no leak) but logged a
stack trace and told the dashboard «حدث خطأ غير متوقع» for a name typed twice.

Fix — two layers. Trust-boundary handling where a precise message exists:
`collectionsService` maps `23505` on create/rename to the existing
`409 COLLECTION_NAME_TAKEN`; `notificationsService.createForUser` checks the
target (`404`); the franchises route parses its param. Then a **central
translation** in `error-handler.ts` (`pgErrorToAppError`) for the integrity
classes only — `23505 → 409 DUPLICATE_VALUE`, `23503 → 404 RELATED_NOT_FOUND`
(«is not present») or `409 HAS_DEPENDENTS` («still referenced»),
`23514`/`22P02 → 400 INVALID_VALUE`, `22003 → 400 VALUE_OUT_OF_RANGE`,
`22001 → 400 VALUE_TOO_LONG`. Deadlock, serialization, connection and syntax
codes stay `500` (unit-pinned). A translated rejection logs one
`[db-reject]` line (method, path, SQLSTATE) so a missing validator is findable.
Messages are registered in `domain/errorMessages.ts` (Sorani drafts, same
review status as the rest).

## 52.2 CD-2 — a product could carry a subcategory of another category

No constraint links `products.subcategory_id` to `products.category_id`
(independent FKs), and neither create nor update checked it; a product with
`categoryId = A` and a subcategory of `B` was persisted. `adminService` now
asserts the **effective** pair (create; update with either field changed):
`400 SUBCATEGORY_MISMATCH`. Moving a product to another category therefore
requires sending its new subcategory or `subcategoryId: null` in the same
request — the dashboard form always sends both. Omitting `subcategoryId` still
means "unchanged". A composite FK
(`(category_id, subcategory_id) → subcategories(category_id, id)`) would make
PostgreSQL enforce this too; left as a follow-up decision (schema change).

## 52.3 CD-3 — `z.coerce` on JSON bodies turned `null`/`""`/`[]` into `0` and `true` into `1`

`PATCH /admin/zones/:id {deliveryFee: null}` made delivery **free** instead
of being rejected; `rating: true` was a one-star review; `day: true` was
1 January (a birthday is set once, forever); `remindAt: null` was the Unix
epoch (reminder due immediately). Body fields no longer coerce (query strings
still do — they are strings by nature): zone `deliveryFee` (bounded like the
governorate fee, `≤ 10 000 000`) and `sortOrder`, franchise `sortOrder`
(`≤ 1000`, the admin convention; an int4 overflow was a `500`), review
`rating`, birthday `day`/`month`, reminder `delayHours` and `remindAt`
(ISO 8601 with offset, like `restockAt` and `until`). All clients already send
numbers / ISO strings.

## 52.4 CD-4 — the customer's «birthday today» used the process clock

`birthdayRepo.status` compared `new Date().getDate()` (Node's zone) and
`consume` used `EXTRACT(YEAR FROM now())` (the session zone), while every
admin birthday query uses `config.storeTimezone` (§26.5) and the container
runs UTC. Between 00:00 and 03:00 Baghdad the customer was told it was not
their birthday (no discount), and got it during the same three hours the day
after; the admin list disagreed. Both functions now take the store timezone and
compute day/month/year in SQL with `now() AT TIME ZONE $tz`. Tests use two
zones 25 hours apart (`Pacific/Kiritimati`, `Pacific/Pago_Pago`) so the
assertion never depends on the machine clock; the two existing birthday tests
now ask `storeToday()` (helpers) instead of `new Date()`.
Contract ambiguity kept as-is: the customer check is an exact day/month match,
so a 29-February customer never sees «today» in a non-leap year, while the
admin list (`next_birthday()`, §26.5) celebrates on the 28th.

## 52.5 CD-5 / CD-6 / CD-7 — dashboard contract drift

- **CD-5** `ProductEditPage` sent `options: []` for an inactive product (whose
  options the dashboard cannot load) behind a confirm dialog that blamed a
  server default that no longer exists — wiping the product's options on
  reactivation. `PATCH` semantics are "omitted = unchanged", so the field is
  now omitted; the dialog is gone and the form alert says the options are kept.
- **CD-6** The dashboard read `ratingAvailableAt` / `ratingAvailable`, fields
  the server stopped sending when reviews started opening on receipt (§47);
  the reminder controls showed «—» for a scheduled time that was on the wire
  as `ratingReminderAt`. `AdminOrder` now mirrors the server (`ratingReminderAt`,
  `canReview`, `reviewableProductCount`); the order page shows «التقييم للعميل»
  from `canReview` and the reminder time from `ratingReminderAt`.
- **CD-7** `notifications.type` has ten values in the DB and in
  `NOTIFICATION_TYPES`; the admin list and the admin query validator had eight,
  so filtering by `rewardClaimed` / `restockScheduled` was a `400`. The
  validator uses the canonical constant; the dashboard list and labels carry
  all ten (guarded by a backend test that reads the admin file).

## 52.6 CD-8 — product name limit

The validator accepted 150 characters while `products_name_check` allows 120,
so a 121–150-character name failed with the generic «قيمة غير صالحة لأحد حقول
المنتج». Both product schemas now cap at 120 with a field-specific message.

## 52.7 Verified and left unchanged

Server-owned fields (order totals/status/owner, `role`, `isPhoneVerified`,
device `userId`, product `rating`/`reviewCount`) are stripped by the schemas —
pinned by mutation. PATCH null-vs-omitted semantics for products, banners and
the profile (`avatarUrl: null` clears, `""` is rejected — the app sends
`null`). Money: decimal prices round once in `NUMERIC(12,2)` and the delivery
promo split satisfies the order CHECKs. DB CHECK enums equal the TypeScript
constants literally (orders, reviews, notifications, media, gender, banners).
Sensitive columns never serialize. Pagination bounds are enforced at the edge.

---

# STEP 53 — DEV: FAILURE / RETRY / IDEMPOTENCY AUDIT (AUDIT #4, 2026-09-21)

Failure-semantics audit of every mutation across the backend, PostgreSQL, the
dashboard, the app and the external boundaries (push, disk). The question
asked at every point: if the request is interrupted, retried, duplicated,
delayed, partially succeeds, or fails immediately before/after `COMMIT`, can a
business effect duplicate, an intended effect be lost, state become
inconsistent, or a safe retry become impossible? Method: deterministic fault
injection at the real transaction (`vi.spyOn` on the repository call that sits
at the chosen point; a pool client that throws on `COMMIT` only; a response
prototype that throws or drops the socket once — the client-timeout-after-commit
case) plus `pg_locks` barriers for concurrency (row locks and uncommitted
inserts on a unique key, observed via `pg_stat_activity`). No sleeps, no
probabilistic races. Guard suites: `backend/tests/failure-retry-audit.test.ts`
(60 tests) and `test/api_client_retry_semantics_test.dart` (10 tests). Nothing
here touches F1–F10 (§51).

## 53.1 RF-2 — a reward claim could lose its notification for ever

`loyaltyRewardsService.claim` wrote the redemption row and the «سُجّلت
مطالبتك» notification as two autocommitted statements. A failure between them
(injected at the notification insert) left the row without a notification, and
every retry found the row (`created = false`) and — correctly — did not notify
again: the effect was lost with no path to recover it. Both writes now run in
one `withTransaction`; the `UNIQUE (user_id, level_key)` guard is unchanged, so
sequential and concurrent duplicate claims still yield one row and one
notification, and a retry after any failure is safe.

## 53.2 RF-3 — two concurrent approvals of one review notified the customer twice

`reviewsService.moderate` read the review, then locked the order row, then
computed «same decision → no side effects» from the **pre-lock** read. Two
admins approving at once both read `pending`; the second, after waiting for the
lock, saw its decision as a change and inserted a second `reviewApproved`
notification (points were already protected by `uq_points_review`). The status
is now re-read under the lock; the second approval is a no-op, as the code's
own comment promised. Sequential repeats were already safe.

## 53.3 RF-4 — a resubmit racing an approval flipped an awarded review back to `pending`

`reviewRepo.resubmit` was `UPDATE … WHERE id = $1`; the «only a rejected
review can be edited» rule lived only in the service's unlocked pre-check. A
customer resubmitting while the admin's approval was committing passed the
check on the committed `rejected`, blocked on the row lock, then overwrote the
freshly approved row to `pending` — with the `review_approved` points still in
the ledger. The condition is now part of the statement
(`AND status = 'rejected'`); zero rows → `404` if the review is gone, otherwise
the existing `400 REVIEW_NOT_REJECTED`. The customer's edit is refused and the
approval stands; nothing else changed.

## 53.4 Retry / idempotency contract (verified, unchanged)

| Operation | Mechanism | Retry after timeout-after-commit |
|---|---|---|
| `POST /orders` | one transaction; the **cart row lock** + `EMPTY_CART` gate make the cart the idempotency token | `400 EMPTY_CART`, one order, the order is in `GET /orders` |
| `PATCH /admin/orders/:id/status` | status re-read under the order lock; same status = no-op (`dispatched_at`, stock, notification once; history row appended — CA-4 of Audit #2) | `200`, nothing repeated |
| rejection | pending → no stock change; post-approval → restored once, guarded by the locked status | `200`, no second restoration |
| `POST /orders/:id/confirm-receipt` | pre-check `409 ALREADY_CONFIRMED`; under the lock the same status is a no-op; `uq_points_order_received` | `409`, points once |
| reward claim | `UNIQUE (user_id, level_key)` + `ON CONFLICT DO NOTHING`, now with the notification in the same transaction (§53.1) | `200` same row, no second notification |
| reward consumption / birthday consumption | inside the order transaction; `consumed_at IS NULL` / `UNIQUE (user_id, used_year)` re-checked in the write | rolled back with the order; a retry consumes exactly once |
| review submit | `uq_reviews_user_product`; the race is caught and mapped to `409 REVIEW_EXISTS` | `409`, one review, photos attached once |
| `POST /devices` | `ON CONFLICT (token) DO UPDATE` (ownership moves) | same row, `created = false` |
| product update | row lock; restock notifications only on an actual change | no-op |
| visual-slot image set/clear | single idempotent `UPDATE` | no-op |
| `POST /api/uploads` | none — each call stores a new blob + row; orphans (blob without row, or row nobody references) are **retained by design** (§8.5, §S-6); both count against the daily quota | a second blob + row |
| `POST /admin/notifications`, `…/broadcast` | none — **at-least-once**; the multi-user insert is one `UNNEST` statement (all or nothing); push is best-effort after the commit and never fails the request | a second record (and push) per recipient — CA-7 |

Notifications created by order transitions, receipt, review moderation, gift
fulfilment and restock are **transactional** (inside the same `withTransaction`
as the state change): a notification insert failure rolls the whole operation
back, and a retry redoes it once. Push delivery is not attempted for these
(only for admin manual/broadcast notifications).

Clients: the app's `ApiClient` (Dio) and the dashboard's axios client have
**no retry interceptor**; every mutation is sent exactly once and a timeout,
connection reset, `5xx` or unparsable body surfaces as an error to the screen
(pinned by `test/api_client_retry_semantics_test.dart`). Retrying is a user
action. The app's cart cubit re-syncs from the server after a failed add, so a
second tap after a timeout is informed, not blind.

## 53.5 Contract ambiguities recorded (no code change)

> **2026-09-26 — STEP 57:** CA-6 and CA-9 were closed as defects (fixed); CA-7 is documented
> at-least-once with an FCM tripwire. CA-8/CA-10/CA-11 were out of that step's scope.

- **CA-6** A `POST /cart` **increment of a line already in the cart** that
  commits while the same user's checkout is in flight is lost: `ON CONFLICT …
  DO UPDATE` inserts nothing, so it takes no FK `KEY SHARE` on the locked cart
  row and commits at once; the checkout's final `DELETE FROM cart_items`
  (fresh snapshot) removes the line with its new quantity. A **new** line waits
  for the checkout (its insert needs `KEY SHARE`) and survives. Same user, two
  devices, sub-second window; pinned as a documented observation.
- **CA-7** Admin notifications have no idempotency key; the dashboard's
  timeout message («انتهت مهلة الاتصال — أعد المحاولة») invites a retry that
  duplicates the broadcast. Latent today (push is instant with the current
  provider); relevant once FCM is wired (sequential per-token sends inside the
  request). Options: an idempotency key on `…/broadcast`, or responding after
  the insert and pushing asynchronously.
- **CA-8** In the app, a checkout retry after a timeout-after-commit shows the
  server's «العربة فارغة» while the local cart still lists the items; the state
  reconciles on the next cart load / orders refresh. Whether `EMPTY_CART` after
  an uncertain submit should be treated as «probably placed — open my orders»
  is a product decision.
- **CA-9** `POST /auth/register` writes the pending user and the account
  request as two autocommitted statements; a failure between them leaves an
  unverified user the dashboard cannot see until the customer registers again
  (the documented resume path repairs it). Recoverable, but only by the
  customer's retry.
- **CA-10** `POST /cart` is an increment by design (`quantity + N`), not an
  absolute set; a blind retry adds again. `PATCH /cart/:id` is absolute and
  idempotent, and the app uses it for ±1.
- **CA-11** Two **concurrent** receipt confirmations both return `200` (the
  second becomes a same-status no-op under the lock) while a **sequential**
  repeat returns `409 ALREADY_CONFIRMED`; effects are identical (completion,
  points and notification once).

---

# STEP 54 — DEV: HEALTH AUDIT #5 (2026-09-26)

## 54.1 Personalize white screen
The description line under the Personalize title sat in a `FractionallySizedBox`
(`widthFactor: 0.84`) that had been moved into a `Row` (text · accent line ·
`personalize_character`). A `Row` gives non-flex children unbounded width → `0.84 × ∞`
→ layout assertion → the whole screen unpainted. Now `Flexible(flex: 5)`; the
composition is unchanged. Onboarding `_finish()` routes first-run users through
Personalize, so this is on the critical path. Tests: `test/personalize_screen_test.dart`
(the real screen, 5 sizes × light/dark — the older cases built a copy of the body only)
and `test/first_run_flow_test.dart` (Onboarding → Personalize → Main via a real router).

## 54.2 Migration 061 / perf fixtures — test identity, never a phone prefix
`061_purge_perf_reviews.sql` deleted by `phone LIKE '+96479%'` alone — real Zain
numbers (the dev DB had three real matches, two with orders). Never deployed (applied
only to the disposable test DB; the runner has no checksum), so the file itself was
corrected. A perf user is now **all three**: `username ~ '^perf-user-[0-9]+$'`,
`phone ~ '^\+96479[0-9]{8}$'`, `password_hash = 'x'` (unreachable for a real account —
every path stores bcrypt). Orders/products are scoped to those users / `perf-cat`;
rows still referenced by real data are skipped, not failed. No embedded
`BEGIN/COMMIT` (the runner owns the transaction). `tests/fixtures/perf-dataset-purge.sql`
carries the identical body; `perf-dataset.sql` links its rows to perf users by
username + hash, not by phone. Dev dry run (rolled back): 0 users / 0 orders /
0 notifications affected. Test: `backend/tests/migration-061-perf-purge.test.ts`.

## 54.3 Migration 047 restored
29 statements of `047_kurdish_catalog_backfill.sql` had been edited after it was
applied (`IS NULL.` instead of `IS NULL;`), so every **fresh** database stopped at 047.
Restored byte-for-byte to the generator's output (terminators only; 0 other
differences). Test: `backend/tests/migration-fresh-chain.test.ts` applies the whole
chain into an empty schema with the real runner.

## 54.4 Phone field back to §49.2
The four phone fields had been switched to an undocumented 11-digit formatter that
truncated before dropping the country code (`+9647701234567` → `96477012345`). No later
decision superseded §49.2, so the fields again use the fixed `07` prefix,
`IraqiLocalDigitsFormatter`, nine digits, and submit `normalizeIraqiPhone('07' + digits)`;
the full-number formatter was removed. `phoneHintExample` is again
«أدخل الأرقام التسعة الباقية» / «نۆ ژمارەی ماوە بنووسە» (the reviewed text).
Test: `test/admin_managed_account_flows_test.dart` (paste formats → field and payload).

## 54.5 Other corrections
- Account tab: the extracted screen had been overwritten by an older copy (26 hardcoded
  Arabic strings); restored to its `AppStrings` keys. Avatar «+» badge moved inside the
  hit-testable box (taps no longer fall through to Galaxy Points) and labelled.
- Checkout zone range uses `priceIqd` for both bounds.
- Dashboard: the fixed-assets card (§48.4) was restored; theme tokens antd ignores were
  removed (no visual change); `testTimeout: 20_000` (jsdom + antd under parallel workers).
- PERF-4: a bulk seed leaves the trigram GIN index's pending list unmerged (316 pages)
  and `ANALYZE` does not merge it, so the planner rightly scanned. The perf fixture now
  runs `VACUUM ANALYZE` (the steady state autovacuum keeps in production); no plan is
  forced and the assertion is unchanged.

# STEP 55 — DEV: PERFORMANCE / RESOURCE / SCALABILITY AUDIT (2026-09-26)

Measured on the test DB seeded with a year-of-trading dataset
(`backend/tests/fixtures/perf-dataset.sql`: 10k products, 30k images, 10k orders,
10k notifications, 10k reviews, 3k customers; purged afterwards with the §54.2 identity).
Suite: `backend/tests/performance-audit.test.ts` (20 tests). Every verdict is a statement
count, an `EXPLAIN (ANALYZE, FORMAT JSON)` of the statement the repository actually sent,
or pool state — never "looks faster".

## 55.1 Confirmed and fixed
| ID | Path | Before | After |
|---|---|---|---|
| PERF-1 | `POST /orders` (under the cart lock) | one product read **per cart line** (12 lines → 12) | `productRepo.findByIds` — one `= ANY` read |
| PERF-2 | every `/api/admin/*` request | `authenticate` ran twice (`/api` layer + `/api/admin` layer) → 2 `findAuthState` reads | the second pass returns early when `req.auth` is set (only `authenticate`/`optionalAuthenticate` set it, after the same checks) |
| PERF-3 | `GET /admin/account-requests`, customer detail | 2 reads **per row** (user + balance), all racing the pool via `Promise.all` | `userRepo.findByIds` + `pointsRepo.balances` — 2 reads per page |
| PERF-4 | `GET /catalog/products/search` (page + count) | `name ILIKE … OR EXISTS(correlated)` blocked the trigram index → full catalogue scan, and the inflated cost (>100 000) triggered **JIT on every search** (~80 ms extra per statement; 65–190 ms vs 5–25 ms) | `OR p.id = ANY(ARRAY(<matching franchise products>))` → `BitmapOr` of `idx_products_name_trgm` + pkey; result sets identical (checked on 4 queries) |
| PERF-6 | `withTransaction` (every transactional endpoint) | pg-pool drops its `error` listener at checkout; a DB-side connection drop during a transaction (restart, failover, `pg_terminate_backend`, network reset) was an **unhandled `error` event → uncaught exception → `server.ts` fatal exit**, killing every in-flight request. The `pool.ts` listener only covered idle clients | a per-transaction `error` listener; the client is released with the error and destroyed. The transaction rejects with the original error; the process lives |
| PERF-5 | admin orders list, admin notifications list, review-points cap read / revoke under the order lock | full scan + sort of every row for page 1 (~70–100 ms at 10k orders, linear); ledger seq scans inside a locking transaction | migration **056**: `idx_orders_created_at`, `idx_notifications_created_at`, partial `idx_points_ledger_order`, `idx_points_ledger_review` (page 1 ≈ 1 ms) |

PERF-4 needs **both** this rewrite and the §54.5 `VACUUM ANALYZE` in the fixture: the
correlated-EXISTS mutant fails even on a vacuumed dataset.

## 55.2 Verified invariants (guards, no defect)
- Pool: 15× each failure path (throw before/after a query, SQL error, nested repo throw,
  `COMMIT` failure) → every client idle again, 0 `idle in transaction`, `max`
  concurrent transactions still served. PERF-6 is proven in a child process
  (`tests/fixtures/tx-connection-killed.ts`): the backend is terminated during
  `pg_sleep`, the process exits 0, the pool keeps serving.
- Every paginated endpoint rejects `limit=10000` (400); the customer notification feed is
  capped at 100 server-side.
- Rating-reminder scheduler: one tick at start, one per interval, no overlap while a
  tick is pending, a failed tick is logged and the next runs, `stop()` leaves 0 timers.
- No network, bcrypt or file I/O inside any transaction (bcrypt runs before
  `setCustomerPassword`'s transaction; uploads write the file before the row, outside
  any transaction; broadcast push runs after the commit).
- Admin `VisualSlotsPage` (F10) and Flutter `VisualsRepository` keep exactly one expiry
  timer, re-armed per response and cancelled on unmount/dispose; the search screen's
  `RequestSequence` drops stale results/failures. Existing tests; mutants killed.

## 55.3 Intentional non-optimizations (observations)
- Offset pagination evaluates the image/franchise sub-selects for skipped rows
  (page 500 of 12 ≈ 290 ms); at realistic depth (≤ page 50) it is < 30 ms. Linear by
  nature; not changed.
- `GET /admin/stats`: 22 sub-selects, ~145 ms at 10k orders — one admin screen load.
- Customers sorted by `points_desc` aggregate the ledger for every customer (~65 ms at
  3k); balances stay derived from the ledger by design (§ points).
- `mediaRepo.findUnreferenced` is O(media × reviews) (6 s at 1.9k media / 10k reviews);
  diagnostic only — no route or job calls it.
- `GET /catalog/products/:id/reviews` returns every approved review of a product, no
  limit; bounded by that product's reviews. Paging it would change the app contract.

## 55.4 Contract ambiguities — unchanged, decisions still required

> **2026-09-26 — STEP 57:** superseded — see §57.1 for the final classification of CA-6, CA-7, CA-9.
- **CA-6** (cart increment during checkout): the code and §53.5 describe *what*
  happens; nothing states whether checkout consumes "the cart at commit" (Model A) or
  "the cart as locked" (Model B). No code changed.
- **CA-7** (admin notifications): documented **at-least-once** (§53.4). The in-app row
  is the authoritative record; push is best-effort. The performance finding makes it
  sharper: the FCM provider sends **sequentially per token inside the request**
  (timeout 10 s each), so once FCM is wired a large broadcast outlives the dashboard's
  timeout, the admin sees «أعد المحاولة», and a retry duplicates every row and push.
  Options: (a) idempotency key covering the insert (push then naturally once);
  (b) commit, respond, push asynchronously; (c) both. No code changed.
- **CA-9** (register = two autocommits): the documented resume path (§ auth register)
  repairs the gap; no document requires atomic user + request. No code changed.

---

# STEP 56 — DEV: BUSINESS STATE MACHINE / DOMAIN INTEGRITY AUDIT (AUDIT #6, 2026-09-26)

Question asked of every operation: does it move the system from one valid state to
another — also across subsystems (order × stock × «أعلمني عند توفره», order × points ×
rewards, account × dashboard), under retries, stale dashboards and unusual event
order? Audits #1–#5 and F1–F10 were not re-run as audits; their suites were re-run as
regression. Suite: `backend/tests/domain-integrity-audit.test.ts` (64 tests) plus
`admin/src/pages/CustomersPage.test.tsx` (2 new) and `admin/src/api/customersApi.test.ts`
(2). Deterministic only: every verdict is database state read right after the event.

## 56.1 State machines verified

| Domain | States | Guard | Evidence |
|---|---|---|---|
| Order | PENDING → OUT_FOR_DELIVERY/REJECTED; legacy CONFIRMED → PREPARING/REJECTED; PREPARING → OUT_FOR_DELIVERY/REJECTED; OUT_FOR_DELIVERY → COMPLETED/REJECTED; COMPLETED, REJECTED terminal | status re-read under the order row lock; same status = no-op | all **36** (from, to) pairs: refused pairs change nothing (status, stock, ledger, notifications, history); allowed pairs have exactly the documented stock (−1 approval, +1 post-approval rejection), points (+1 row on completion) and notification (+1, none for CONFIRMED → PREPARING) effects. `ORDER_STATUS_TRANSITIONS` is compared with the contract table by the test; the dashboard's `STATUS_ACTIONS` matches it (inspected) |
| Review | pending → approved/rejected; approved ↔ rejected (moderation); rejected → pending (resubmit only) | RF-3 re-read under lock; RF-4 conditional resubmit; `uq_points_review` | Audit #4 suite (unchanged) |
| Account request | pending → approved/rejected (terminal) | `WHERE status = 'pending'` in the resolving statement; one pending per (kind, phone) | `account-requests.test.ts` |
| Reward redemption | claimed → consumed (discount) / fulfilled (gift) | `UNIQUE (user_id, level_key)`; `consumed_at IS NULL` / `fulfilled_at IS NULL` in the write | `loyalty-rewards.test.ts`, Audit #4 |
| Customer account | active ↔ suspended; unverified → verified (admin approval only) | see D1 | new D1 tests |
| Restock subscription | waiting → consumed on stock 0 → n | see D2 | new D2 tests |

No OTP/SMS path survives (`auth.test.ts` «old OTP endpoints are gone» still green).

## 56.2 D1 (Medium) — «حظر» could unblock a customer

`PATCH /admin/users/:id/active` carried no intent: the server flipped whatever was
stored. Two admins who both saw «نشط» and pressed «حظر», or one admin re-pressing after a
timeout, ended with the customer **active**; a repeated «تفعيل» suspended them and killed
the session they had just opened. The dialog promised the opposite of the result.

Fix: the body carries the admin's decision, `{ isActive: boolean }` (`z.boolean()`, no
coercion — `"false"`, `0`, `null` → 400). Setting the current state is a no-op: no write,
no second `token_version` bump, the fresh session survives. The dashboard sends
`!customer.isActive` from the row the admin confirmed (`setUserActive`). A request
**without** a body still flips (an older dashboard build during a mixed deployment).

## 56.3 D2 (Low) — stock returned by a rejection bypassed «أعلمني عند توفره»

§42.5 defines the contract on the stock transition 0 → n: `backInStock` to every
subscriber, subscriptions consumed, `restock_at` cleared. Only the admin save honoured it.
Rejecting an approved order (`releaseStockOnRejection`, e.g. the customer refused the
parcel) put the unit back silently: nobody was told, the subscription lingered on an
in-stock product (invisible in «طلبات التوفر», which lists stock = 0 only), and the
expected date stayed — then resurfaced as «متوقَّع توفره» the moment the unit sold out
again. Both paths now call one definition, `restockService.stockReturned(tx, …)`, inside
their own transaction; the rejection path calls it only when the pre-release stock was 0.
A retried rejection is a same-status no-op, so the notice is sent once.

The same class of gap was found in data: on the dev database two in-stock products still
had waiting subscribers (one with a stale date); their `updated_at` equals the
`applied_at` of migration 051, the one-time stock return of 2026-09-14. See CA-17.

## 56.4 Cross-subsystem and temporal interactions verified (no defect)

- Catalog + delivery + order + points: price, name and promo edits and a governorate fee
  or name change **after** checkout leave the order's items, totals, delivery fee and
  discount unchanged, and purchase points are computed from the snapshot (30, not 50).
- Receipt confirmation after the admin rejected the dispatched order → 409, no points,
  stock restored once.
- Customer suspended while the order is out for delivery: the customer's confirmation is
  refused (403); the admin completes it; points once; after reactivation the order is
  reviewable.
- An order approved after its product was deactivated consumes stock (Audit #2 OBS).
- Terminal orders stay terminal through every admin target and the customer's
  confirm-receipt.
- Media: no code path deletes an upload, so no still-referenced file can be removed;
  F2/F8 retention stands. Notifications from order/review/receipt/restock/reward flows are
  written in the business transaction; push stays best-effort after commit (CA-7).
- Delivery: fee, zone name and province are snapshotted; governorates with orders cannot
  be deleted (`RESTRICT`); a deleted zone leaves `zone_name`.

## 56.5 Invariant sweep

Thirty SQL invariants (`total` identity, Σ line totals, COMPLETED ⇔ `delivered_at`,
last history row = status, ledger rows ⇔ their event, review ⇒ own completed order
containing the product, redemption/birthday usage ⇒ own order, `loyalty_discount` ⇔ a
consumed redemption, subcategory ⊂ category, in-stock ⇒ no restock date and no waiting
subscriber, account-request pairs, temporary-slot pair …) in
`backend/scripts/domain-invariants.sql` (read-only). The suite runs ten of them over
every row it creates. Run read-only against the **dev** database: 27 hold; I22/I23
(migration 051 residue, above) and I26 — five unverified customers with no registration
request, all created 2026-08-25 under the retired OTP flow (they had verification codes),
before migration 048. Not CA-9. No data was changed.

## 56.6 Contract ambiguities (no code change — decisions required)

> **2026-09-26 — STEP 57:** every CA below is classified in §57.1. Fixed: CA-16 (and CA-17a, found
> while answering CA-17). Documented contract: CA-13. Decisions still required: CA-12, CA-14,
> CA-15, CA-17 (dev residue), CA-18.

Revisited: **CA-6** (cart increment during checkout), **CA-7** (admin notifications
at-least-once), **CA-9** (register = two writes) — none violates a documented invariant;
unchanged. New:

- **CA-12** A rejected order keeps its one-time level discount and the year's birthday
  discount consumed. §40.8 promises a discount is not burned when "stock ran out"; since
  2026-09-14 stock runs out at approval, and the only exit from `INSUFFICIENT_STOCK` is
  rejection. Options: keep; return both on rejection from PENDING; return on any
  rejection (birthday only within the same store year). Pinned by `[CA-12 observation]`.
- **CA-13** A reward claimed on review points stays reserved after those points are
  revoked (balance below the threshold). Consistent with "threshold, not currency";
  unstated. Pinned.
- **CA-14** Checkout uses the cart as the server sees it at commit: a line deactivated
  after the customer reviewed the cart is dropped without an error (it is hidden from
  `GET /cart`, so the customer could not remove it) and deleted with the cart; the success
  screen shows no items. Same family as CA-6. Pinned.
- **CA-15** Stale dashboard on *legal* transitions is last-write-wins: a stale «رفض» rejects
  an order another admin already dispatched; a stale «اعتماد» approves a resubmitted review
  the admin never saw. Same family as CA-5. Option: an expected-state token → 409.
- **CA-16** The rating reminder is sent even when every product of the order is already
  reviewed (its text promises points); the code comment says "for whoever has not
  reviewed". Option: skip when `reviewable_product_count = 0`.
- **CA-17** Migration 051 residue (56.3): whether to notify those subscribers now or
  silently clear the subscriptions/date is a product decision; staging/prod may carry the
  same residue if 051 ran there while products had subscribers.
- **CA-18** Deactivating a category or subcategory does not hide or block its products
  (listing, search, cart and checkout check `products.is_active` only). No document states
  the intended meaning.
- Informational: `PATCH /admin/users/:id/active` accepts any role, so an admin can suspend
  another admin (or themselves); `setCustomerPassword` is customer-only.

## 56.7 Mutation evidence

| # | Mutant | Result |
|---|---|---|
| M1 | rejection release skips `stockReturned` | killed (3 D2 tests + I22/I23) |
| M2 | decide on post-release stock (`RETURNING stock`) | killed (5) |
| M3 | `stockReturned` keeps `restock_at` | killed (3 D2) and, via the shared definition, 2 in `restock-schedule.test.ts` |
| M4 | admin save no longer calls `stockReturned` | killed (4 in `restock*.test.ts`) |
| M5 | COMPLETED → REJECTED allowed | killed (map-vs-contract + matrix + terminal test) |
| M6 | transition guard removed | killed (every refused pair) |
| M7 | rejection restores even when already REJECTED | killed (REJECTED → REJECTED) |
| M8 | purchase points on same-status COMPLETED | survives — equivalent: `uq_points_order_received` is the guard |
| M8b | M8 + index dropped | killed (second `order_received` row); index restored identically |
| M9 | server ignores the target (toggle) | killed (3 D1) |
| M10 | no same-state short-circuit | killed (second token bump) |
| M11 | `z.coerce.boolean()` | killed (`"false"` read as true) |
| M12 | dashboard sends the current state | killed (2) |
| M13 | dashboard API drops the body | killed (2) |

Every mutant restored byte-exact (`cmp`).

## 56.8 Files

Production: `backend/src/services/orderService.ts` (`releaseStockOnRejection`),
`restockService.ts` (`stockReturned`), `adminService.ts` (`setUserActive`, save path uses
`stockReturned`), `controllers/adminController.ts`, `routes/admin.ts`,
`validators/admin.ts` (`adminUserActiveSchema`); `admin/src/api/customersApi.ts`,
`admin/src/pages/CustomersPage.tsx`. Tests: `backend/tests/domain-integrity-audit.test.ts`,
`admin/src/api/customersApi.test.ts`, `admin/src/pages/CustomersPage.test.tsx`.
Tooling: `backend/scripts/domain-invariants.sql` (read-only sweep).
No migration, no Flutter change, no data change.

---

# STEP 57 — DEV: CONTRACT AMBIGUITIES CLOSURE BEFORE STAGING (2026-09-26)

Scope: the ten contract ambiguities left open by Audits #4–#6 (CA-6, CA-7, CA-9, CA-12 … CA-18).
Audits #1–#6 were not re-run as audits; their suites ran as regression. Prime integration is out
of scope. Rule applied to every CA: a behaviour that contradicts the spec, an explicit domain
invariant or a clearly implied safety/idempotency requirement is a **defect** (proved RED, fixed
GREEN, mutation-tested); a behaviour with two or more legitimate product readings is a **decision**
(current behaviour documented and pinned by a test, nothing chosen on the owner's behalf).
Suite: `backend/tests/contract-closure.test.ts` (20 tests) plus four CA-6 tests in
`backend/tests/failure-retry-audit.test.ts` (Audit #4's barrier harness). This is contract cleanup
before Staging, **not** a production-readiness statement.

Classes: **A** existing documented contract · **B** safety/idempotency defect · **C** genuine
business decision · **D** historical data.

## 57.1 Decision matrix

> **2026-09-26 — STEP 59:** the owner decided CA-12, CA-14, CA-15 and CA-18; the tests pinned here
> became contracts. See §59.1 for the final table (CA-14's price-after-review `409` closed by option A, §59.4).

> **2026-09-26 — STEP 58:** CA-12, CA-14, CA-15, CA-17 and CA-18 were re-derived from the code; every
> classification below stands. Refinements (CA-12 cases, a CA-15 instance on the product form, CA-17
> reproduced on a synthetic database, the CA-7 gate made explicit) are in §58.

| CA | Class | Current behaviour (after this step) | Contract source | Decision | Implementation status | Blocks Staging? |
|---|---|---|---|---|---|---|
| CA-6 | **B** | A cart increment committed during an in-flight checkout now waits for it and lands in the next cart. PATCH/DELETE of a locked line: state = checkout-then-edit | Cart-row lock (`listItemsForCheckout`, §session contracts); serializability of acknowledged writes | None needed — both "cart at commit" and "cart as locked" readings coincide once every cart write takes the cart lock | **FIXED** (`cartRepo.upsertItem`) | DOES NOT BLOCK STAGING |
| CA-7 | **A** | Admin manual/broadcast notifications are at-least-once; the in-app row is authoritative; push is best-effort after commit. FCM cannot deliver yet (`obtainAccessToken` throws) | §53.4 (at-least-once, documented) | None for the current build. Before FCM delivery is implemented: idempotency key on `…/broadcast`, or respond-then-push | Documented; tripwire test added | DOES NOT BLOCK STAGING — must be resolved **before real FCM delivery is enabled** |
| CA-9 | **B** | Registration writes the pending user and its request in one transaction | Invariant I26 (`domain-invariants.sql`); login promises «سنتواصل معك» only for a request an admin can see | None | **FIXED** (`authService.register`) | DOES NOT BLOCK STAGING |
| CA-12 | **C** | A rejected order keeps the one-time level discount and the year's birthday discount consumed — including a stock-out at approval and a post-approval rejection | §40.8 promises no burn only for an order "that was not created"; silent on rejected orders | **DECISION REQUIRED** | Pinned (3 tests) | DOES NOT BLOCK STAGING · **MUST RESOLVE BEFORE PRODUCTION** (decides real customers' discounts; "keep" is a valid answer but must be made) |
| CA-13 | **A** | A claim survives the revocation of the points that unlocked it; a claimed gift is still fulfilled | §40.7 (threshold, not currency; claimed → consumed/fulfilled), §40.9 (no claim lapses) | Follows the documented state machine | Pinned as contract (2 tests) | DOES NOT BLOCK STAGING |
| CA-14 | **C** | The order is the server cart at commit: a line deactivated after the customer's review is dropped silently; a price change is applied | §2.9 (server-authoritative, app sends no lines/totals); §2.8 step 4 "reject if inactive" is honoured in the sense that no inactive product is ever sold | **DECISION REQUIRED** (keep, or a confirmed-cart fingerprint → 409) | Pinned (2 tests) | DOES NOT BLOCK STAGING · MUST RESOLVE BEFORE PRODUCTION (customer can pay a price different from the one reviewed) |
| CA-15 | **C** | A stale dashboard action on a *legal* transition is last-write-wins (stale «رفض» of a dispatched order; stale «اعتماد» of resubmitted review content) | No expected-state contract anywhere; requests carry the target only (same family as CA-5) | **DECISION REQUIRED** (expected-state token → 409) | Pinned (2 tests) | DOES NOT BLOCK STAGING · MUST RESOLVE BEFORE PRODUCTION if more than one admin operates concurrently |
| CA-16 | **A** | The rating reminder is sent only while the order still has a reviewable product; otherwise withdrawn at its due time; «أرسل الآن» answers `409 NOTHING_TO_REVIEW` | `config.orders.reviewReminderDelayHours` («لمن استلم ولم يقيّم بعد»), §40.5, §47.4 / `hasReviewableProducts` | None | **FIXED** (`ratingReminderJob`, `orderService.sendReminderNow`) | DOES NOT BLOCK STAGING |
| CA-17 | **D** (+ **B** found: CA-17a) | Dev carries two 051-residue products (waiting subscribers on in-stock products, one stale date). Current code can no longer create a waiting subscriber on an in-stock product | §42.5; invariant I23 | **DECISION REQUIRED** for the dev residue (notify now vs clear silently). CA-17a fixed | Diagnostic added; CA-17a **FIXED** (`restockService.subscribe`); no data changed | DOES NOT BLOCK STAGING (a fresh staging/prod database cannot carry 051 residue) |
| CA-18 | **C** | Deactivating a category/subcategory hides it from the category list only; its products stay listed, searchable, cartable and orderable | None (§21.5 "nothing cascades" concerns deletion) | **DECISION REQUIRED** | Pinned (2 tests) | DOES NOT BLOCK STAGING · MUST RESOLVE BEFORE PRODUCTION (an admin who "hides" a section still sells it) |

## 57.2 CA-6 — cart increment during checkout (B, fixed)

**Evidence.** Checkout locks the `carts` row `FOR UPDATE`. A *new* line waits for it (its INSERT
takes the FK `KEY SHARE`) and survives; an *increment* of an existing line is
`INSERT … ON CONFLICT … DO UPDATE`, which inserts nothing, takes no FK lock, commits at once with
`200`, and is then deleted by the checkout's `DELETE FROM cart_items`. The outcome (order with the
old quantity, empty cart, `200` to the customer) matches **no serial order**: checkout-then-add
leaves the added unit in the cart; add-then-checkout orders it. That is a lost acknowledged write,
not a product choice — the Model A / Model B question of §55.4 dissolves once every cart write
takes the cart lock, because nothing can then commit between the checkout's read and its clear.

**Fix.** `cartRepo.upsertItem` takes the lock its new-line sibling already takes implicitly:
`WITH locked AS (SELECT id FROM carts WHERE id = $1 FOR KEY SHARE) INSERT … SELECT … FROM locked`.
`KEY SHARE` conflicts only with the checkout's `FOR UPDATE`; concurrent cart writes still run in
parallel. The INSERT must read from `locked` — an unreferenced non-modifying CTE is never evaluated.

**Pinned, unchanged:** a `PATCH`/`DELETE` of a locked line during checkout commits at once; the
final state equals checkout-then-edit (the order keeps the locked quantity / still contains the
line; the cart is empty). Only the edit's `200` body describes the pre-checkout cart.

## 57.3 CA-7 — admin notifications (A, documented)

> **2026-09-26 — STEP 58:** the gate's full content — what "resolved" must cover (in-app rows **and**
> push on a replay), push delivery state and retry semantics, and its scope — is §58.7.

§53.4 already documents manual/broadcast admin notifications as **at-least-once**, the in-app row
as the record, and push as best-effort after the commit; the multi-user insert is one statement.
Nothing requires exactly-once, idempotency keys or asynchronous delivery today, and nothing was
redesigned. What makes CA-7 latent is that FCM cannot deliver: `FcmPushProvider.obtainAccessToken`
throws immediately, so no broadcast outlives the dashboard's timeout. A **tripwire test**
(`[CA-7 tripwire]`) fails the day FCM delivery is completed; before editing it, resolve CA-7 —
(a) an idempotency key covering the insert, (b) commit → respond → push asynchronously, or both —
because the FCM provider sends **sequentially per token inside the request** (10 s timeout each).
The at-least-once behaviour itself stays pinned by Audit #4 (`failure-retry-audit.test.ts`).

## 57.4 CA-9 — registration atomicity (B, fixed)

The pending `users` row and its `account_requests(kind = registration)` row were two autocommits.
A failure between them left an unverified user with no request: the dashboard could not see it,
and login answered «حسابك بانتظار موافقة الإدارة — سنتواصل معك عبر واتساب» about a request no
admin could ever resolve (invariant I26). On the resume path the new name and password were
written without a request carrying them. Both writes now run in one `withTransaction`; bcrypt
still runs before the transaction (§55.2: no CPU-heavy work under a lock).

RED → GREEN: failure at the request write → no user, no request, login `401`, the retry creates
both; failure at `COMMIT` → nothing written; failure on the resume path → name, password hash and
`token_version` unchanged, the first password still answers `ACCOUNT_PENDING_APPROVAL`.

Not changed (CA-1 family, product decision pending): `findByPhone` runs before the transaction, so
a resume racing the admin's approval is still decided on the pre-approval read.
Historical data (D): the five unverified customers from 2026-08-25 behind I26 on dev predate
migration 048 (OTP era) — not CA-9; what to do with them is an owner decision; nothing was changed.

## 57.5 CA-12 — discounts on rejected orders (C, decision required)

**Current behaviour, pinned:** the level discount (`loyalty_reward_redemptions.consumed_at`) and
the yearly birthday discount (`birthday_discount_usage`) are consumed when the order is **created**
and are never returned — on a pending rejection, on a rejection after the approval failed with
`INSUFFICIENT_STOCK` (the §40.8 "stock ran out" scenario since 2026-09-14), and on a rejection
after approval (parcel refused; stock alone returns, §47.1).

**Why it is not derivable:** §40.8's promise — "a discount is never burned on an order that was
not created" — was written when stock ran out at creation. Its literal condition (order not
created) still holds; its motivating example now produces a created-then-rejected order. Whether
to return the discount, on which rejections, and how the birthday discount behaves across the
store-year boundary are commercial choices.

**Decision needed:** (1) keep; (2) return both on rejection from `PENDING_ADMIN_CONFIRMATION`
only; (3) return on any rejection (birthday only if the rejection falls in the same store year,
`UNIQUE (user_id, used_year)`). Affected code if (2)/(3): `applyStatusTransition` rejection branch,
`loyaltyRewardsService` (clear `consumed_at` / `consumed_order_id`), `birthdayRepo` (delete the
usage row), ledger-free — no points move. Implementation is **not** required for Staging.

## 57.6 CA-13 — claimed reward after points revocation (A, documented)

§40.7: claiming does not spend points, the balance is a threshold not a currency, and a claim is
**reserved** (claimed → consumed for a discount, claimed → fulfilled for a gift). §40.9: "no claim
expires — an unfulfilled claim is a debt the store owes". The state machine has no transition
out of *claimed* other than consumption/fulfilment, so a review revocation that drops the balance
below the threshold leaves the claim reserved. Pinned for both reward kinds: the discount is still
applied to the next order (Audit #6) and a claimed gift is still fulfilled by the admin (new).
A withdrawal-on-revocation rule would be a new policy; none is implied.

## 57.7 CA-14 — the order is the server cart at commit (C, decision required)

§2.9: the app sends only `{governorateId, fullAddress, phone, zoneId?}`; lines, prices and totals
are the server's, read at commit. Consequences, pinned: a line whose product was deactivated after
the customer reviewed the cart is dropped silently (hidden from `GET /cart`, so the customer
could not remove it) and deleted with the cart; a price change between review and submit is
applied. The success screen shows no items or total, so the customer sees the difference only in
«طلباتي». §2.8 step 4 ("reject if inactive") is satisfied in the sense that matters for integrity
— no inactive product is ever ordered; a `409` for an invisible line would be a dead end
(the customer cannot remove what they cannot see).

**Decision needed:** keep server-authoritative-at-commit, or send a confirmed-cart fingerprint
(line ids + quantities + unit prices) and answer `409` with the fresh cart on mismatch — which is
cart versioning and a new app ↔ server contract. Not required for Staging.

## 57.8 CA-15 — stale dashboard on legal transitions (C, decision required)

Order status and review moderation requests carry the **target** only; the target is validated
against the fresh state under the row lock, so illegal transitions are refused, but a *legal* one
issued from a stale view wins. Pinned: a «رفض» sent from a view that still showed "pending"
rejects an order another admin already dispatched (stock returns, the customer receives
`orderAccepted` then `orderRejected`); an «اعتماد» sent from a view of the rejected review approves
the content the customer resubmitted since. D1 (§56.2) was different: that request carried no
intent at all. **Decision needed:** an expected-state token (`expectedStatus` / review
`updatedAt`) answered with `409` — a new API contract on two admin endpoints plus the dashboard.

## 57.9 CA-16 — rating reminder eligibility (A, fixed)

The reminder («شلونها المنتجات؟ … شاركنا رأيك واكسب نقاط المجرّة») is documented as the notice
"for whoever received and has not rated yet" (`config.orders.reviewReminderDelayHours`). An order
whose every product already has a pending/approved review offers nothing to rate and no points to
earn (§40.5), and the app hides every rating invite for it (`hasReviewableProducts`, §47.4).

**Fix.** `REVIEWABLE_ITEMS_OF_ORDER` (`orderRepo.ts`) is now the **one** definition of "reviewable"
— the order DTO's `reviewableProductCount`, the scheduler and «أرسل الآن» all read it.
- Scheduler: the due batch is locked once (`FOR UPDATE SKIP LOCKED`, unchanged); in the same
  statement a reviewable order is marked sent and notified, a fully reviewed one is **withdrawn**
  (`rating_reminder_at = NULL`, `rating_reminder_sent_at` stays `NULL`). Withdrawn means: no
  notification, the dashboard does not claim «أُرسل التذكير», no permanently-due row rescanned
  every tick, and no reminder revived days later if a review is rejected afterwards (the customer
  gets `reviewRejected` for that). A rejected review still counts as reviewable.
- «أرسل الآن»: the eligibility is in the statement; a refusal on an order with nothing left to
  review is `409 NOTHING_TO_REVIEW` («قيّم العميل كل منتجات الطلب — لا تذكير يُرسل»);
  `REMINDER_ALREADY_SENT` keeps precedence once a reminder went out. The dashboard shows the
  server message; no dashboard change.

## 57.10 CA-17 — migration 051 residue (D) and CA-17a (B, fixed)

**Read-only evidence (dev database, `BEGIN READ ONLY` + `default_transaction_read_only=on`):**
`domain-invariants.sql` — 27 of 30 hold; I22 = 1, I23 = 2, I26 = 5 (as in §56.5). The new
`backend/scripts/restock-residue-diagnostic.sql` lists the two in-stock products with waiting
subscribers: both have `updated_at` = 051's `applied_at` (2026-09-14 20:22:05.76), subscriptions
from 2026-09-01, one with a stale date (18 Sep). Provenance is migration 051 (a one-time stock
return that predates §42.5 on that path).

**Can current code still produce it?**
- Stock 0 → n: admin save and rejection release both call `restockService.stockReturned` (D2).
  No other path raises stock. 051 is a one-time delta and never re-runs.
- **CA-17a (found here, fixed):** `restockService.subscribe` read "in stock?" without a lock. A
  subscription that read `0` just before a restock committed was inserted after it — lingering
  on an in-stock product (admin save path), or silently deleted by `clearForProduct` with no
  notice (rejection path: the release is an `UPDATE`, whose `NO KEY UPDATE` lock does not block
  the subscription's FK check). The check now runs after `SELECT … FOR SHARE` on the product row,
  which conflicts with both; the late subscriber waits and gets `409 PRODUCT_IN_STOCK`.
- I22 alone (in-stock product with a date) is **not** an invariant: the dashboard lets the admin
  pre-set a date on an in-stock product («المخزون يتقدّم على الموعد: لن يُعرض التاريخ ما دام المنتج
  متوفراً»). The sweep now labels I22 `INFO`; I23 remains a hard invariant.

**Reach:** staging and production databases do not exist yet; a database migrated from empty has
no pending orders when 051 runs, so it cannot carry this residue. It exists on dev only, and in any
environment later populated from dev data — run the diagnostic first there.

**Remediation (designed, not applied — decision required):**
- *Notify now* — for each `residue` row, inside one transaction per product, call
  `restockService.stockReturned(tx, id, name)`: localized `backInStock` to each waiting subscriber,
  subscriptions consumed, date cleared — exactly what §42.5 would have done on 2026-09-14.
- *Clear silently* — `DELETE FROM restock_subscriptions WHERE product_id = ANY($residue)` and
  `UPDATE products SET restock_at = NULL WHERE id = ANY($residue) AND stock > 0`, in one
  transaction.
Either is a one-off operator action on a named environment after a read-only diagnostic run —
**never a migration**, which `db:migrate` would apply everywhere automatically.

## 57.11 CA-18 — category/subcategory deactivation (C, decision required)

No document gives deactivation a meaning beyond the section itself: the subcategory switch reads
«ظاهر للعملاء», the category page says «إن كان القسم مستعملاً فعطّله بدل حذفه», and §21.5 "nothing
cascades" concerns deletion. Current behaviour, pinned: an inactive category disappears from
`GET /catalog/categories`; its products — and an inactive subcategory's products — stay in
listings (including `?categoryId=` / `?subcategoryId=` filters), product detail, search, cart and
checkout (`products.is_active` is the only gate). **Decision needed:** keep, or cascade the gate to
catalogue reads only (hide), or to cart/checkout as well (stop selling).

## 57.12 Mutation evidence

| # | Mutant | Result |
|---|---|---|
| M1 | CA-6: upsert without the cart lock | killed (`[CA-6]`) |
| M2 | CA-6: lock CTE kept but not referenced (never evaluated) | killed |
| M3 | CA-6: CTE without `FOR KEY SHARE` | killed |
| M4 | CA-9: no transaction (both writes on the pool) | killed (3) |
| M5 | CA-9: request written outside the transaction | killed (3) |
| M6 | CA-16: scheduler ignores eligibility | killed (2) |
| M7 | CA-16: ineligible reminder marked sent instead of withdrawn | killed (2) |
| M8 | CA-16: ineligible reminder left due (re-evaluated every tick) | killed (2) |
| M9 | CA-16: «send now» statement ignores eligibility | killed |
| M10 | CA-16: refusal always reported as `REMINDER_ALREADY_SENT` | killed |
| M11 | CA-16: a rejected review counts as reviewed | killed |
| M12 | CA-17a: no lock before the stock check | killed (2) |
| M13 | CA-17a: `FOR KEY SHARE` instead of `FOR SHARE` | killed (rejection path only — `KEY SHARE` does not conflict with the release's `NO KEY UPDATE`) |
| M14 | CA-17a: lock taken after the stock read | killed (2) |

Every mutant was restored and verified byte-exact (`filecmp`). No equivalent mutant survived.

## 57.13 Files

Production: `backend/src/repositories/cartRepo.ts` (`upsertItem`),
`backend/src/services/authService.ts` (`register`), `backend/src/repositories/orderRepo.ts`
(`REVIEWABLE_ITEMS_OF_ORDER`), `backend/src/jobs/ratingReminderJob.ts`,
`backend/src/services/orderService.ts` (`sendReminderNow`), `backend/src/services/restockService.ts`
(`subscribe`), `backend/src/domain/errorMessages.ts` (one glossary entry — draft Sorani, same status
as its neighbours). Tests: `backend/tests/contract-closure.test.ts` (new, 20),
`backend/tests/failure-retry-audit.test.ts` (CA-6 observation replaced by the contract test; two
pins added). Tooling: `backend/scripts/restock-residue-diagnostic.sql` (new, read-only),
`backend/scripts/domain-invariants.sql` (I22 → INFO). No migration, no admin or Flutter change,
no data change (dev database read only).

---

# STEP 58 — CLOUD: CA-12/14/15/17/18 FINAL EVIDENCE PASS · CA-7 GATE MADE EXPLICIT (2026-09-26)

Branch `dev-cloud-ca12-18` (snapshot `5654aff` of local `dev` at `39e68bd`). Every STEP 57 verdict
was re-derived from the code, not from §57's text. Tests ran on a local PostgreSQL 16 in the cloud
container; **the dev database was not reachable**, so no dev data was read or changed. Rule as in
STEP 57: a contradiction of the spec or of an explicit invariant is a defect; two or more
legitimate product readings are a decision, pinned and left to the owner. **No correctness defect
was found in CA-12/14/15/17/18; no production code changed.**

## 58.1 Result

| CA | Class | Result | Change |
|---|---|---|---|
| CA-12 | C (+A for "never created") | Decision stands; the §40.8 case is contract and now pinned | 1 contract test |
| CA-14 | C | Decision stands | none |
| CA-15 | C | Decision stands; one more instance found (product form) and pinned | 1 pin test |
| CA-17 | D | Dev residue; mechanism reproduced; fresh database proven clean | none (no data) |
| CA-18 | C | Decision stands | none |
| CA-7 | A (future gate) | Gate incomplete on replay/push semantics → documented (§58.7) | docs only |

## 58.2 CA-12 — where the promise is kept and where it is open

The stock can run out at **two** points, and they are different cases:

| Case | What happens | Contract |
|---|---|---|
| A — out of stock **at submit** | `create`'s request gate answers `409 INSUFFICIENT_STOCK` **before** the level reward is reserved, inside the create transaction; no order, no reservation, no birthday usage. The next order gets both discounts | §40.8 — kept. Pinned: `[CA-12 contract §40.8]` |
| A′ — any later failure inside `create` | the transaction rolls back reservation and usage (`REWARD_ALREADY_USED`, `BIRTHDAY_DISCOUNT_USED`, injected failures) | §40.8 — kept; pinned in `failure-retry-audit.test.ts` Phases 8–9 |
| B — pending order rejected | both stay consumed | silent |
| C1 — stock ran out between submit and approval → approval `409` → rejected | both stay consumed | silent (the §40.8 *example*, not its condition) |
| C2 — approved, then rejected (parcel refused) | stock returns once (§47.1); both discounts stay consumed | silent |

Refinement for the decision: `rewardAvailable` requires **today = birthday** (store calendar) and no
usage in the store year. Deleting the usage row after the birthday date has passed gives the
customer nothing usable. "Return the birthday discount on rejection" therefore only has an effect
for a rejection on the birthday itself; anything wider (carry-over) is a new mechanism.

## 58.3 CA-14 — refinements

- The cart read (`LINE_SELECT`, used by `GET /cart` and by checkout) has filtered
  `p.is_active = TRUE` since the initial commit. The inactive check in `create` fires only if a
  product is deactivated between the cart read and `findByIds` of the same transaction (`409`,
  no error code); otherwise the line is dropped and deleted with the cart (§57.7).
- Product "delete" is soft (`is_active = FALSE`), so deleting and deactivating are the same case.
  A pending order whose product is deactivated after submit is still approvable:
  `consumeStockOnApproval` checks existence and stock only.
- Not governed by any document: option values are free text (≤ 80 chars) and are not checked
  against `product_options` at add or submit. Recorded only; not part of the CA-14 decision.

## 58.4 CA-15 — endpoint inventory and a product-form instance

| Endpoint | Stale-request behaviour |
|---|---|
| `PATCH /admin/orders/:id/status` | target + status re-read under the lock: illegal refused, **legal → last write wins** (pinned) |
| `PATCH /admin/reviews/:id/moderate` | target + re-read under the lock: **legal → last write wins** (pinned) |
| `POST /admin/account-requests/:id/approve·reject` | `WHERE status = 'pending'` — the second resolver is refused |
| `POST /admin/loyalty-rewards/:id/fulfil` | `WHERE fulfilled_at IS NULL` — `409 ALREADY_FULFILLED` |
| `PATCH …/reminder`, `POST …/reminder/send-now` | conditions in the statement |
| `PATCH /admin/users/:id/active` | target (D1); same state = no-op; opposite targets → last write wins |
| `PATCH /admin/products/:id` | absolute set of every field sent → **last write wins per field** |
| categories, subcategories, banners, governorates, zones, franchises, settings | absolute set of the fields sent → last write wins |

**New instance (pinned, `[CA-15 pinned] a product form …`).** `ProductEditPage.handleSubmit`
sends **every** form field as loaded — `stock`, `isActive`, `restockAt` included (pinned as intended
by `ProductEditPage.test.tsx`: «بقية الحقول تُرسَل كالمعتاد»). A form opened before an approval and
saved afterwards to fix the description writes back the pre-approval stock: the units the approval
consumed become sellable again. The same save re-activates a product deactivated in the meantime,
and reverts a restock date another admin changed — which, being a change, notifies the waiting
subscribers again with the old date (both effects executed with a temporary test that was not
kept: soft-deleted product → `is_active` true again; subscriber notices 1 → 2 (new date) → 3 (old
date), stored date back to the old one). This is CA-15 (and CA-5's absolute stock set), not a defect:
no document defines whether a form save asserts all displayed values.

The decision now has three shapes: keep; an expected-state token answered with `409` (new API
contract on the affected endpoints + dashboard); or, for the product form only, send the fields
the admin changed (no API change — the `PATCH` is already partial). A stock *edit* from a stale
form remains CA-5 in all three.

## 58.5 CA-17 — evidence separated by source

- **Repository:** 051 is one `UPDATE products SET stock = stock + reserved`; as SQL it cannot run
  §42.5 (`stockReturned`). The runner applies each file in its own transaction and
  `schema_migrations.applied_at` defaults to `now()` there, so `origin_051` in the diagnostic
  (`products.updated_at = applied_at`) is a sound provenance test.
- **Fresh database (executed):** all 63 files applied from empty; 051 found no orders; the
  diagnostic returned 0 rows.
- **Synthetic old-model database (executed):** migrated to 050, seeded with one product at stock 0
  held by a pending order, a waiting subscriber and a date; the real runner then applied 051–062.
  The diagnostic returned exactly the dev pattern (stock 1, 1 waiting, date kept,
  `origin_051 = true`, `residue`); the sweep reported I22 INFO = 1, I23 = 1.
- **Dev database:** not accessible from the cloud. The two rows of §57.10 are the owner's earlier
  local reading, not re-verified here.
- Both remediations of §57.10 were executed on disposable copies of the synthetic database: *clear
  silently* → 0 residue, 0 notifications; *notify now* (`restockService.stockReturned` per product,
  one transaction each, guarded to `APP_ENV=dev`) → one `backInStock` in the subscriber's language,
  subscription consumed, date cleared, 0 residue. Neither was run on any real database; the choice
  is still the owner's.

## 58.6 CA-18 — confirmed

Only `categoryRepo.list` reads `categories.is_active` / `subcategories.is_active`. Listing,
filters, detail, search, favourites, cart, checkout and approval gate on `products.is_active` alone.
The dashboard labels are «نشط / معطل» (category) and «ظاهر للعملاء» (subcategory); the delete alert
says «إن كان القسم مستعملاً فعطّله بدل حذفه» without saying what deactivation does to products. Pinned
behaviour unchanged.

## 58.7 CA-7 — the gate, complete

Before real FCM delivery is enabled (completing `FcmPushProvider.obtainAccessToken` trips
`[CA-7 tripwire]`), CA-7 is resolved only when all of the following hold for
`POST /admin/notifications` and `POST /admin/notifications/broadcast` — today the only two callers
of `pushService.pushToUsers`:

1. **Duplicates.** A replay of the same admin action (dashboard retry after a timeout, double
   submit) creates no second in-app row **and sends no second push**. Established rule: a retried
   or duplicated request must not notify twice (RF-2, RF-3, reward claim — §53).
2. **Retry.** Clients do not retry automatically (§53.4); a retry is a person repeating the action,
   and item 1 must hold for it.
3. **Delivery state.** The in-app row is the record (§32.5). Push is best-effort: no per-recipient
   push status is stored; FCM `400/404` deactivates the token; a network error or timeout is
   neither recorded nor retried.
4. **Request duration.** FCM sends sequentially per token inside the request (`PUSH_TIMEOUT_MS`
   each); the design must keep the dashboard below its timeout or move push after the response.

Any new push call site (e.g. order-status notifications, which today do not push — §53.4) is
outside what CA-7 analysed and needs the same review. Staging cannot run `console`/`noop` push
providers; with `fcm` configured, push fails fast and broadcasts are in-app only until then.

## 58.8 Tests and mutation

- `backend/tests/contract-closure.test.ts`: 20 → 22 (`[CA-12 contract §40.8]`, `[CA-15 pinned] a
  product form …`). Both describe existing behaviour and passed on first run (no defect ⇒ no RED).
- Mutant: request gate disabled in `create` (`if (false && maxQty < …)`) → `[CA-12 contract §40.8]`
  **killed** (`201` instead of `409`). Restored byte-exact (SHA-256 identical, empty diff).
- Baseline in the cloud: 81 files / 1228 tests, 1227 passed, 1 failed —
  `api-contract-audit.test.ts` «POST/PATCH /admin/governorates باسمٍ مكرّر → 409» assumes a
  governorate named «بغداد» already exists (it comes from `scripts/seed.ts`, not from the suite). On
  an empty test database the POST creates it (`201`); on re-run the file passes 51/51. Test-fixture
  dependency, not a product regression; left unchanged (outside this step's scope). **It blocks the
  dev → staging pull request:** CI runs `npm test` on a fresh `postgres:16` with no seed
  (`.github/workflows/ci.yml`) and `staging` requires the CI checks (§24.2).

## 58.9 Files

Tests: `backend/tests/contract-closure.test.ts` (+2). Documentation: this step, and cross-reference
notes in §2.8, §57.1 and §57.3. No production code, migration, admin, Flutter or data change.

## 58.10 Out of scope, recorded

`admin/src/api/productsApi.ts#adminProductToDraft` (the edit draft of a product the public API does
not return, i.e. an inactive one) omits `restockAt`, and `ProductEditPage.handleSubmit` sends
`restockAt: values.restockAt ?? null` — saving an inactive product clears its stored restock date.
Same class as the `options` wipe already fixed on that page. Not changed here (not a CA of this
step).

> **2026-09-26 — STEP 59:** fixed (§59.2); the fresh-database governorate test of §58.8 is fixed too
> (§59.2).

---

# STEP 59 — CLOUD: OWNER DECISIONS CA-12/14/15/18 IMPLEMENTED · PRE-STAGING BLOCKERS CLOSED (2026-09-26)

Branch `dev-cloud-ca12-18` (snapshot `5654aff`), uncommitted for review. The owner decided the four
open contracts; this step implements them, closes the two pre-staging defects found in STEP 58, and
adds the dashboard's current-stock column. Nothing here is a production-readiness statement. The
dev database was **not** reachable from the cloud; every database in this step was a throwaway one.

## 59.1 Final contract table

| CA | Decision (owner) | Status |
|---|---|---|
| CA-12 | A created order consumes its discounts for good; only a submit that creates no order leaves them available | Implemented (behaviour already matched) and made contract — 4 tests |
| CA-13 | Documented in §57.6 | Unchanged |
| CA-14 | Server authoritative; active carts synchronize price and inventory; one consolidated notice; checkout is the final safety net (`409`, no order); a price that changed after the customer's review is refused (option A) | Implemented — including `409 PRODUCT_PRICE_CHANGED` (§59.4) |
| CA-15 | Last write wins; no optimistic concurrency; an unsent field is never nulled | Implemented as contract — the one data-loss path (inactive product `restockAt`) fixed |
| CA-16 | Fixed in §57.9 | Unchanged |
| CA-17 | Dev-only residue; no real database touched | Unchanged (§58.5) |
| CA-18 | Option A — deactivating a category/subcategory hides the section only | Implemented as contract (behaviour already matched) — 3 tests |
| CA-7 | Documentation gate before real FCM (§58.7) | Unchanged — still the gate |

## 59.2 Pre-staging defects closed

- **Fresh-database test fixture** (`api-contract-audit.test.ts`, duplicate governorate). The test
  assumed «بغداد» from `seed.ts`; on the empty database CI uses it failed (`201` instead of `409`)
  and passed only on reruns. It now creates its own uniquely named governorate, asserts both
  duplicate paths (`POST` → `409 DUPLICATE_VALUE`, `PATCH` rename → `409 DUPLICATE_VALUE`) and
  deletes what it created. RED on a fresh database; GREEN twice on a fresh database. No seed or
  production change.
- **Inactive product lost its restock date on save** (dashboard). `adminProductToDraft` — the draft of
  a product the public API does not return — dropped `restockAt`, and the save sends
  `restockAt: values.restockAt ?? null`. It now carries `restockAt` exactly as
  `publicProductToDraft` does. RED (`expected null to be '2026-10-15T09:00:00.000Z'`) → GREEN;
  two mutants (field dropped / forced `null`) killed. Test: `ProductEditPage.restock.test.tsx`.

## 59.3 CA-12 — discounts stay consumed once the order exists

The implementation already matched the decision: consumption happens inside the create transaction
after the submit stock gate, and no rejection path restores either discount. Contract tests
(`contract-closure.test.ts`): stock ran out at submit → no order, both discounts intact and applied
to the next order (§40.8); pending order rejected → both consumed, next order gets neither; stock ran
out at approval → rejected → both consumed; approved then rejected → both consumed, stock alone
returns (§47.1). Mutant «restore both on rejection» killed (4 tests).

## 59.4 CA-14 — active cart synchronization and the checkout safety net

**Mechanism (the smallest that fits the existing architecture).** `cart_items` stores no price —
every cart read already joins the live product. `GET /cart` therefore *is* the synchronization
point: under the same `FOR UPDATE` cart lock the checkout takes, `cartService.sync` removes a line
whose product is inactive or out of stock, reduces a quantity above the stock (measured per product
across option lines; the oldest line keeps its units), never raises a quantity, and returns
`{ items, adjustments }` (`domain/cartSync.ts#planCartSync`). One request covers the whole cart —
no per-product polling, no catalogue fetch, no WebSocket/SSE/event bus: prices and stock change a
few times a day from the dashboard, and the final check at submit bounds any gap.

**App.** `CartCubit.sync()` applies the snapshot atomically (one state per synchronization), shares
one request between concurrent callers, never lets an older snapshot overwrite a newer customer edit,
and emits one consolidated `CartSyncNotice` (price change detected by comparing with what was shown;
removal and reduction reported by the server). `CartAutoSync` (mounted in `MainNavigationScreen`)
synchronizes on app resume, every 60 s while the app is in the foreground and the cart is not empty
(no timer in the background), and when the cart tab opens; «إتمام الطلب» synchronizes first and
stays on the cart if anything changed. The notice is one `showOtakuSnack` with the lines
`cartSyncItemRemoved` / `cartSyncQuantityReduced` / `cartSyncPriceChanged` (Arabic; Sorani drafted
and queued for native review — `review-queue.json`, 526 keys).

**Checkout safety net.** Checkout now reads every line, inactive ones included, and refuses with
`409 PRODUCT_UNAVAILABLE` instead of dropping the line silently; a quantity above the stock is
`409 INSUFFICIENT_STOCK` (unchanged gate). No order is created and the cart is left for the next
synchronization. On either code the review screen synchronizes the cart and returns the customer to
it — it never resubmits from a review showing stale lines.

**Price consistency at checkout — option A (owner decision).** Checkout sends the unit price
currently represented by the synchronized customer cart: `POST /orders` carries
`expectedPrices: [{ productId, unitPrice }]` — the two fields of a `GET /cart` line — built from the
lines the review screen shows (`OrderData.items`, taken from `CartCubit` when the customer left the
address step; never re-read when «تأكيد» is pressed). Inside the checkout transaction, after the cart
lock, the server compares each expected price with the product price of the **same read** the order
snapshot is built from; any mismatch (higher or lower, any line) returns
`409 PRODUCT_PRICE_CHANGED` («تغيّر سعر «…» — راجع سلتك قبل الإرسال», Sorani in
`errorMessages.ts`). The check precedes the discount reservation and the order insert, so a refusal
leaves no order, no order items, no stock change, no level-reward or birthday consumption and an
intact cart. The expected price is a check, never a price source: the snapshot and every total stay
the database's. The app then synchronizes the cart, returns the customer to it and shows the existing
consolidated price notice (`cartSyncPriceChanged` — also when a background synchronization had
already refreshed the price before the submit); a retry is an ordinary checkout.

A request without `expectedPrices` (an app build from before this step) is not checked and keeps the
price at submit — the mixed-deployment rule of §47.4; forcing the new build is a `minVersion`
decision. A malformed expected price is `400`. No schema change: the expectation travels in the
request. This is a **customer checkout consistency check**, independent of the dashboard's
**Last Write Wins** (CA-15): no ETag, version or admin-side `409` exists.

## 59.5 CA-15 — last write wins

The last submitted values win on every legal admin action (order status, review moderation, product
save — stock included); illegal transitions stay refused under the lock. No ETag, version column or
expected-state token was added. «Last write wins» covers what an admin **sends**: a field absent
from `PATCH` is never nulled (server test) and the dashboard no longer turns a field it failed to
load into an explicit `null` (§59.2).

## 59.6 Dashboard order detail — requested quantity and current stock

`GET /admin/orders/:id` (`orderRepo.findByIdForAdmin`) adds `currentStock` to each line: the
product's stock read when the order is opened (`null` for a product deleted from the database). The
customer's order never carries it. `OrderDetailPage` shows «الكمية المطلوبة» and «المخزون الحالي»,
and tags a **pending** line whose request exceeds the current stock «غير كافٍ». The number is
information only: approval still locks the products, re-reads the stock and consumes it atomically
(§47.1). Example proven end to end: stock 1, orders A and B pending → approve A → B shows 0 (never
the old 1), B's approval is `409 INSUFFICIENT_STOCK` with no deduction, rejecting B leaves stock 0,
rejecting A after approval returns its unit once.

## 59.7 CA-18 — category-only deactivation

Deactivating a category or subcategory removes it from `GET /catalog/categories` only. It does not
deactivate, delete or restock products, does not touch cart lines (the synchronization reports
nothing), does not refuse checkout, and leaves pending orders approvable. Three cascade mutants
(product deactivation, cart gating, checkout gating) killed.

## 59.8 CA-7 and CA-17

CA-7: documentation only — the gate of §58.7 (duplicates and replay covering in-app rows and push,
retry by a person only, push delivery state and retry semantics, request duration, new push call
sites) must be closed before real FCM delivery; no FCM code was added. CA-17: nothing new; no real
database was read or written (§58.5 lists the verified remediation procedures, still the owner's
choice).

## 59.9 Tests and mutation (this step)

New: `backend/tests/cart-sync.test.ts` (18, +10 for option A), `backend/tests/admin-order-current-stock.test.ts` (5),
`test/cart_sync_test.dart` (21, +7 for option A), `admin/src/pages/ProductEditPage.restock.test.tsx` (2); added to
`contract-closure.test.ts` (CA-12 pending rejection, CA-15 partial save, CA-18 no cascade),
`OrderDetailPage.test.tsx` (4) and the live harness `test/api_integration_test.dart` (2, skip without a
server). `delivery_discount_excess_test.dart`'s body-shape test now expects `expectedPrices` beside
the address fields (still no total, discount, fee or `items`); the option-A-less price pin in
`contract-closure.test.ts` became the mixed-deployment contract. Converted from pinned to contract: CA-12 (4), CA-14 inactive line
(`domain-integrity-audit.test.ts`), CA-15 (3), CA-18 (2). Every mutant below was killed and its file
restored byte-exact (SHA-256):

Regression (cloud, 2026-09-26, after option A): backend `tsc` clean, **83 files / 1266 tests** on a
freshly created, freshly migrated database (was 81 / 1228); dashboard `tsc -b` clean, lint 0 errors
(5 warnings in untouched `main.tsx` / `ThemeProvider.tsx`), **21 files / 157 tests** (was 20 / 151),
production build clean; `flutter analyze` clean; `flutter test --exclude-tags integration` (the CI
command) **1233 passed, 0 failed**; the live harness against a seeded throwaway server on `:4000`
**+12 ~1 −1** — both CA-14 live scenarios pass; the one failure needs dev-only catalogue data
(accessories/bags sections) and predates this step. Without a server the harness's 11 failures are
the same set as before this step.

| Area | Mutant | Killed by |
|---|---|---|
| CA-14 | snapshot not applied / price change never reported | cubit, UI and checkout tests |
| CA-14 | zero-stock removal disabled / removals not applied | cart-sync stock tests |
| CA-14 | quantity may exceed stock / reductions not applied | cart-sync reduction tests |
| CA-14 | checkout reads the filtered cart again / stock gate removed | safety-net and authority tests |
| CA-14 | stale client price reaches the order | server-authority test |
| CA-14 | sync without the cart lock / adjustments not returned | lock and report tests |
| CA-14 | no sync on resume / timer in background / stale sync overwrites an edit / checkout skips the last sync / 409 leaves the stale review | Flutter tests |
| CA-12 | discounts restored on rejection | 4 contract tests |
| CA-15 | omitted `restockAt` nulled (server) / draft drops or nulls `restockAt` (dashboard) | partial-save and dashboard tests |
| CA-18 | category → product cascade / cart gated by category / checkout gated by category | CA-18 contract tests |
| Current stock | requested quantity shown as stock / approval recheck bypassed / tag never shown / tag after approval | current-stock tests |
| CA-14 option A | comparison removed / mismatch tolerated / validation moved before the transaction (killed by the cart-lock barrier test) / discounts committed before the check | option-A backend tests |
| CA-14 option A | success shown after a price `409` / no cart synchronization after it / expected prices not sent / expected prices re-read from the live cart at confirm / price `409` not treated as a cart conflict | Flutter option-A tests |
| CA-14 option A — **equivalent, survived** | client price written into the snapshot (the guard admits it only when equal to the database price) / discounts consumed before the check inside the same transaction (rolled back with it) | none possible — both are behaviour-identical by construction |

## 59.10 Files

Backend: `src/domain/cartSync.ts` (new), `src/repositories/cartRepo.ts`, `src/services/cartService.ts`,
`src/controllers/cartController.ts`, `src/services/orderService.ts` (error code; option-A price check),
`src/validators/orders.ts` (`expectedPrices`), `src/domain/errorMessages.ts` (one Sorani template),
`src/repositories/orderRepo.ts` (`findByIdForAdmin`). Dashboard: `src/api/productsApi.ts`,
`src/pages/OrderDetailPage.tsx`, `src/types/orders.ts`. App: `lib/features/cart/domain/entities/cart_sync.dart`
(new), `lib/features/cart/presentation/cart_auto_sync.dart` (new), `cart_repository.dart`,
`cart_repository_impl.dart`, `cart_cubit.dart`, `cart_screen.dart`, `order_review_screen.dart`,
`lib/features/orders/domain/entities/order_data.dart` (`expectedPrices`),
`main_navigation_screen.dart`, `lib/core/l10n/app_strings.dart`. Localization records:
`docs/localization/{review-queue.json, sorani-review-queue.md, status.json, README.md}`.
No migration, no schema change, no data change.

# STEP 60 — DEV: PHONE FIELD · CHECKOUT REWARD · KURDISH SEARCH/LAYOUT · UPDATE SCREEN · CHARACTER ART AS ASSETS (2026-09-27)

Owner-requested changes. Each bug below was traced to its root cause and carries a regression test.

## 60.1 Phone field — no fixed «07» prefix; the Iraqi mobile rule is unchanged

The field used to show `07` as a fixed prefix (§49.2) and take the nine digits after it. The customer
now types the whole number, `07` included (`07701234567`): nothing is pre-filled, inserted or
reserved in the field. The validation rule is the project's existing one, identical in every layer —
an Iraqi mobile number, national `7[5-9]` + 8 digits (075–079), stored E.164 `+9647XXXXXXXXX`:
- App (`lib/core/utils/iraqi_phone.dart`): `isValidIraqiLocalPhone` checks the field (`^07[5-9]\d{8}$`
  after Eastern-digit normalisation), `IraqiPhoneInputFormatter` keeps digits only (max 11, never adds
  or removes a prefix), submission goes through the server mirror `normalizeIraqiPhone`.
- Backend: `normalizeIraqiPhone` — unchanged (the same number is also accepted as `7…`/`964…`/`+964…`/`00964…`).
- Database: the three migration-037 constraints `^\+9647[5-9][0-9]{8}$` — unchanged.
- Dashboard login: `IRAQI_MOBILE_PATTERN = ^07[5-9]\d{8}$` (was `^07\d{9}$`, which let 070–074 through
  to a server rejection), max 11, placeholder «أدخل رقم الهاتف».

Hint `phoneHintExample` = «أدخل رقم الهاتف» / «ژمارەی مۆبایل بنووسە». A first draft of this step
misread the request and widened the rule to landlines and foreign numbers (a migration 063); it was
reverted before any shared environment ran it, so there is no migration 063 — the gap 062 → 064 is
intentional (the runner orders files by name). Tests: `test/iraqi_phone_test.dart`,
`test/admin_managed_account_flows_test.dart` (real register/forgot screens: no prefix, «7» stays «7»,
landline/foreign/070/no-07 rejected), `backend/tests/phone-normalization.test.ts`,
`admin/src/utils/phone.test.ts`.

## 60.2 Claimed reward discount visible before the order is placed

Root cause: order creation reserved and consumed the claimed loyalty discount correctly and
persisted it (`orders.loyalty_discount`), but nothing showed it: both checkout screens previewed only
the birthday discount (computed in the app), and neither the app's `Order` nor the dashboard read
`loyaltyDiscount`. Fix: `GET /orders/checkout-quote?governorateId&zoneId` returns the server's numbers
for the saved cart — birthday and reward discounts from the same `orderDiscounts` helper that
`create` uses (`preview` mode reads the same candidate without `FOR UPDATE` and never consumes), and
totals from `domain/orderPricing.ts#priceOrder`, which `orderRepo.create` now also uses. «بيانات الطلب»
loads the quote and re-fetches it on «متابعة» (a failure keeps the customer there with
`orderSummaryLoadFailed`); «مراجعة الطلب» shows «خصم عيد الميلاد» and «خصم مزيّة المستوى» separately
with the server total. Order details (app) and the dashboard order page show the persisted reward
line. The consumption rules are unchanged: consumed only inside a successful creation transaction.
Tests: `backend/tests/checkout-reward-visibility.test.ts`, `test/checkout_flow_test.dart`,
`test/checkout_quote_test.dart`, `admin/src/pages/OrderDetailPage.test.tsx`.

## 60.3 Kurdish search

Root cause: `productRepo.search` compared the query only with `products.name` (Arabic) and franchise
names — `name_ckb` was never searched — and compared raw code points, so equivalent Arabic/Kurdish
letter forms failed silently. Migration `064_bilingual_search_fold.sql` adds `search_fold(text)`
(NFKC; strips harakat, tatweel, ZWNJ/ZWJ/bidi marks and leftover combining marks; folds
ي/ى/ې/ێ→ی, ك→ک, ه/ە/ھ/ة→ه, أ/إ/آ/ٱ→ا, ؤ/ۆ→و, ڵ→ل, ڕ→ر, Eastern digits→Western; `lower`),
`search_like_pattern(q)` and a trigram index on `product_search_text(name, name_ckb)`. The query now
matches the Arabic **and** Kurdish product name, active category/subcategory names (both languages)
and franchise names, as one `UNION` of id sets so every branch uses its index (PERF-4 updated to
`idx_products_search_trgm`). No keyword lists. Tests: `backend/tests/kurdish-search.test.ts`,
`performance-audit.test.ts` (PERF-4). Open: two Kurdish suggestion chips (`پەیکەر`, `ئێکسسوارات`) use
words the catalog does not (`فیگەر`, `ئەکسسوارات`) — already flagged in the Sorani review queue.
**Superseded by STEP 61.3 (migration 066):** search is now scoped to the UI language and also matches
descriptions; the mixed `product_search_text(name, name_ckb)` document and `idx_products_search_trgm`
are dropped. `search_fold` / `search_like_pattern` are unchanged.

## 60.4 Kurdish auth headers (login, register, forgot password)

Measured with the real fonts: Kurdish glyphs fall back to Noto Sans Arabic (taller lines), the three
Kurdish sentences need two lines at 13px, and «وشەی نهێنی لەبیرچوو» wraps to two lines at 26px — which
pushed the forgot-password subtitle under the form card (bottom 206 vs card edge 186). `AuthScaffold`,
Kurdish only: subtitle 11.5px / height 1.55, title on one line scaled down **only when it would not fit**.
Arabic is untouched (13px / 1.7, two-line title). Test: `test/kurdish_auth_subtitle_layout_test.dart`.

## 60.5 Blocking update screen

Already present and state-enforced (`ForceUpdateGate` replaces the router tree). Completed: no
character art on the screen (text/UI only); the admin message per language (`app_update_message_ckb`,
dashboard field «رسالة التحديث (كردي)»; empty → the Kurdish default text, never the Arabic message);
the server's `426 APP_UPDATE_REQUIRED` for any request now makes the gate re-check immediately
(`ApiClient.onUpdateRequired` → `AppVersionRepository.serverRejections`) instead of waiting for the
next resume. Tests: `test/force_update_test.dart`, `test/force_update_gate_test.dart`,
`backend/tests/app-version.test.ts`.

## 60.6 «رسوم الشخصيات» removed from the dashboard — characters are static assets

Removed: dashboard page/route/menu item/API client/types (`VisualSlotsPage`, `visualsApi`,
`types/visuals`, `utils/storeDay`), backend routes `/admin/visual-slots*` and `/catalog/visuals`
with their controller/service/repository/validators, upload purpose `slot`, the media-reference
entries, invariant I30, and the table (migration `065_retire_visual_slots.sql`; uploaded files and
`media_files` rows are kept). App: `VisualsRepository`, the splash `visuals` step, `ManagedArtwork`
→ `CharacterArtwork` (`Image.asset`).

**Numbered assets (repaired 2026-09-27).** Every character image the app displays is one file in
`assets/art/characters/`, named `1.png` … `38.png` with no gaps — **N = 38 = the number of unique
images in use**. Locations that show the same picture reference the same number (no duplicate
copies). The only mapping is `CharacterArt` (`lib/features/visuals/domain/visual_slot.dart`):
`CharacterArt.assets` (every `VisualSlots` key → its file) plus five named constants for art that is
not a slot location (splash backdrop ×2, the onboarding product photo, the empty-categories and
empty-collection states). `CharacterArtwork(slot:)` renders the mapped file and nothing else — the
old per-screen `fallbackAsset`/`artwork`/`ctaArtwork` paths were never displayed once every slot was
mapped, and they pointed at files that no longer exist, so they were removed (the shared components
now take either a slot or, for non-slot art, a direct path). `pubspec.yaml` declares only
`assets/art/characters/`; `assets/art/opt/` and `assets/art/a-l-detective.png` are gone, and images
that were only ever fallbacks (`a-i1`, `a-i3`, `trio-l`, `a-l-detective`) or unreferenced (`l`,
`mikasa-l`) were not carried over. **To change a character, replace `N.png` with another image of the
same name** — every location that references `N` changes; no code, dashboard, API or database
change. Numbers are never reassigned; new art takes `N+1`. `7.png` and `9.png` contain JPEG data, as
their sources did (Flutter decodes by content). Guards: `test/character_art_test.dart` (1…N without
gaps, every file used and every mapped path present, fixed location→number table, shared images share
a number, nothing left under `assets/art/` outside `characters/`, every pubspec asset exists, no stale
path or descriptive name anywhere in `lib/`/`test/`, every file decodes — deliberately no content
fingerprints), `test/visual_slot_contract_test.dart`, `test/offline_gate_test.dart`,
`backend/tests/visual-slots-retired.test.ts`, `admin/src/layouts/nav.test.ts`.

> **Superseded in part by STEP 63 (2026-09-28):** numbers 2, 4, 9, 10, 14, 22, 27, 36, 37 were
> deleted and are now documented gaps (numbers are stable addresses, never reassigned or refilled);
> the "1…N without gaps" rule became "no gap except a documented retired number". The table below is
> the historical numbering record; the current mapping is in STEP 63.1.

Mapping (source = the image copied at numbering, with the md5 of its bytes then):

| N | Used by | Source | md5 |
|---|---|---|---|
| 1 | `VisualSlots.login` | `characters/login.png` | `ee997a7bb9cf82d7f86041a677913eb2` |
| 2 | `VisualSlots.loginCta` | `opt/a-i4.png` | `a4330a327288469a4f350a44d669327b` |
| 3 | `VisualSlots.registerHeader` | `characters/register-header.png` | `71b0e4e3e7a35fc1e562ca8ba1a76c2d` |
| 4 | `VisualSlots.registerCta`, `VisualSlots.homePromoPrimary`, `VisualSlots.cartGuestPrompt`, `VisualSlots.favoritesGuestPrompt`, `CharacterArt.splashBackdropSmall` | `opt/a-i0.png` | `1b6656ea34790d3b22024c3a28578b85` |
| 5 | `VisualSlots.registerPending` | `characters/register-pending.png` | `1c9b9a655bbec0099e79b79e0695e137` |
| 6 | `VisualSlots.forgotPasswordHeader` | `characters/forgot-password-header.png` | `d789554a164ece07f8031af83d0952dd` |
| 7 | `VisualSlots.forgotPasswordCta`, `CharacterArt.onboardingProductPhoto` | `opt/a-luffy-kid.png` | `d5b407cc52417a109f549dea615550ab` |
| 8 | `VisualSlots.forgotPasswordPending` | `characters/forgot-password-pending.png` | `828ca53a3e7f6303d617777ca1d69cea` |
| 9 | `VisualSlots.homeHero` | `characters/home-hero.jpg` | `2273d4ab98c37031e662a95f08060fa8` |
| 10 | `VisualSlots.homePromoSecondary` | `opt/a-i6.png` | `fe4dd728d17b19c2a5551ff93096f0b3` |
| 11 | `VisualSlots.homeDelivery` | `characters/home-delivery.png` | `0cefaa222f2005a8146a3b95f7a11586` |
| 12 | `VisualSlots.emptyCart`, `VisualSlots.searchHeader` | `characters/empty-cart.png` | `57ec7a4e607531ce00fef6db9d6f04af` |
| 13 | `VisualSlots.emptyFavorites` | `characters/empty-favorites.png` | `81fb626d0fdd69ba9cf0d146f0439613` |
| 14 | `VisualSlots.categoriesHeader` | `characters/categories-header.png` | `f1fd629dc678ad396fea781e463f3842` |
| 15 | `VisualSlots.categoryProductsHeader`, `VisualSlots.emptyCategoryProducts` | `characters/category-products-header.png` | `a8cc82a9c9bdb26fec61a0aa9f68a2ce` |
| 16 | `VisualSlots.productDetail` | `characters/product-detail.png` | `ded8f233437572adc1f536fb49aef841` |
| 17 | `VisualSlots.productDetailReviews` | `characters/product-detail-reviews.png` | `0757b2089daed72c9f38f3db8652ab14` |
| 18 | `VisualSlots.emptySearch` | `characters/empty-search.png` | `0d868e17617b91ed40fff2f7b2b9b0f2` |
| 19 | `VisualSlots.ordersHeader`, `VisualSlots.onboardingSlideThree` | `characters/orders-header.png` | `d03e35476ad370638f91e557a90047ba` |
| 20 | `VisualSlots.emptyOrders` | `characters/empty-orders.png` | `398054d1dfdb1fbba92a7d4b140fa04c` |
| 21 | `VisualSlots.orderSuccess` | `characters/order-success.png` | `0972cabe5e5cd3a1f11e54a3011597b0` |
| 22 | `VisualSlots.deliveryConfirmation` | `characters/delivery-confirmation.png` | `789a8600c1c682ab5c121202c29a88b3` |
| 23 | `VisualSlots.points` | `characters/points.png` | `cf9691de8eb021b83a791705cf499aee` |
| 24 | `VisualSlots.communityHeader` | `characters/community-header.png` | `783341a4e54e9252b99374dd1330d10b` |
| 25 | `VisualSlots.communityEmpty`, `VisualSlots.communityGallery` | `characters/community-empty.png` | `dcc29e986139b94e52bf5905953b4a65` |
| 26 | `VisualSlots.productReviews` | `characters/product-reviews.png` | `bdbd6b61e0f7913c66a83497b373ac35` |
| 27 | `VisualSlots.writeReview` | `characters/write-review.png` | `edf6885c7546f3d83514b19182a3300d` |
| 28 | `VisualSlots.rateOrder` | `characters/rate-order.png` | `0456df3138ff692a8f82fb9ad7418abf` |
| 29 | `VisualSlots.reviewSubmitted` | `characters/review-submitted.png` | `b345017780bdf8801547145fe6a40795` |
| 30 | `VisualSlots.collectionsTab` | `characters/collections-tab.png` | `603c589d588c690136df99ef4be08ef3` |
| 31 | `VisualSlots.notificationsHeader` | `characters/notifications-header.png` | `38fa49d78e785ed377a04ac9d006b8db` |
| 32 | `VisualSlots.onboardingSlideOne` | `characters/onboarding-slide-one.png` | `7c2283913fe339d6c59b55f033293928` |
| 33 | `VisualSlots.onboardingSlideTwo` | `characters/onboarding-slide-two.png` | `dafbfedf193b94b59f9898d22358fc3b` |
| 34 | `VisualSlots.personalize` | `characters/personalize.png` | `275e9979f77171e6dc6fedac68cb3eaa` |
| 35 | `VisualSlots.offlineGate` | `opt/a-i17.png` | `804109de07834c5bac2177df116296a0` |
| 36 | `CharacterArt.splashBackdrop` | `opt/gojo-l.png` | `b1b875a8d1056c30323a8968582d733b` |
| 37 | `CharacterArt.emptyCategories` | `opt/a-i2.png` | `799587c0a199ecbfb88949d4f123c76b` |
| 38 | `CharacterArt.emptyCollection` | `opt/a-i5.png` | `dd457b707ee6f8844e2bb7c32ff47ee6` |

## 60.7 Discount amounts rounded to 250 IQD (owner rule)

**Rule.** Every *calculated* discount amount is `max(250, round(calculated / 250) × 250)` — nearest
multiple of 250 IQD, half up, with 250 as the minimum resulting discount. A discount that does not
exist (0) stays 0. Examples: 89/124/125/249/250/251/374 → 250; 375/499/500/501/624 → 500;
625/650/749/750 → 750; 876 → 1 000. (The owner's example list read "374 → 500", which contradicts the
stated formula and "500 only when mathematically closer"; 374 is 124 from 250 and 126 from 500, so the
formula's 250 is implemented. Flip only with a new owner decision.)

**One helper.** `backend/src/domain/discountRounding.ts` — `roundDiscountIqd` (the rule),
`discountCeilingIqd` (largest multiple of 250 ≤ an amount), `DISCOUNT_STEP_IQD = 250`. It is applied to
the *raw* calculated value, never to a value already rounded to the dinar (double rounding moved
374.75 → 375 → 500):

| Discount | Where | Before | Now |
|---|---|---|---|
| Birthday 5% | `domain/birthday.ts#birthdayDiscountAmount` | `Math.round` to 1 IQD | `roundDiscountIqd(total × 5 / 100)` |
| Level reward (3/5/10%, capped) | `domain/galaxyPoints.ts#discountRewardAmount` | `Math.floor`, then cap | `roundDiscountIqd(min(raw, cap))`, never above `discountCeilingIqd(cap)` (every cap is a multiple of 250, so the cap is unchanged) |

There is no coupon/promo-code system. Not in scope, unchanged: product prices, `previous_price` and
the display-only `discountPercent`, delivery fees, the delivery promo (an admin-set amount capped at
the fee, not a calculated discount), and the order total (still `products + payable delivery − discount`,
unrounded).

**Fitting (new, `domain/orderPricing.ts#fitProductDiscounts`).** With a 250 minimum a very cheap cart
can receive more discount than its products total. Both discounts are therefore fitted into the
largest multiple of 250 ≤ the products total: the birthday discount first (it is valid only on the
day), the level reward takes what remains (claims never lapse, §40.9). A discount fitted to 0 is
neither applied nor consumed — the reward stays claimed and the birthday discount stays available.
A 250 IQD cart with both gets the birthday 250 and keeps the reward; a cart under 250 IQD gets no
discount. `priceOrder`'s own clamp is unchanged and is now a no-op safety net. The birthday usage row
records the amount actually applied (invariant I20 holds).

**Quote = creation.** `orderService.orderDiscounts` (shared by `GET /orders/checkout-quote` in
`preview` mode and `POST /orders` in `reserve` mode) returns the fitted, rounded amounts; creation
persists exactly those (`orders.discount`, `orders.loyalty_discount`, `birthday_discount_usage.amount`),
and the app's order screens and the dashboard display the persisted values (no client computes a
discount). Orders created before this rule keep their snapshotted amounts — history is never recomputed.

**Unchanged contracts.** CA-12: discounts are consumed only inside a successful creation transaction;
a submit that fails (stock, validation, price) consumes nothing; a later rejection does not restore them.
CA-14: `expectedPrices` mismatch → `409 PRODUCT_PRICE_CHANGED` before any discount is reserved.

**Tests.** `backend/tests/discount-rounding.test.ts` (65): the boundary table; zero/negative/NaN; the
stated formula and an exact BigInt oracle for every integer 1…200 000; every half-step boundary and the
next double below it up to 100 000 125; birthday and every level against the oracle for every integer
total (300 000 / 250 000), every birthday boundary total up to 1e9 ± 1, two-decimal totals around 41
boundaries; caps; fitting; `priceOrder` not rounding the total; and over the API, quote vs creation
vs persisted row vs customer order vs dashboard order vs birthday usage for boundary carts
(birthday + reward, each alone, the 250 and <250 carts), a CA-12 failed submit and a CA-14 price change.
Updated to the rule: `contract-closure.test.ts` and `domain-integrity-audit.test.ts` (3% of 20 000 =
600 → 500), `checkout-reward-visibility.test.ts` (3% of 120 000 = 3 600 → 3 500),
`birthday-fixed-discount.test.ts` (comment). Mutation: 9/9 mutants killed (double rounding, no minimum,
half-down, ceiling rounding, no cap guard, fitting skipped, reward-first fitting, zero → 250, old floor).
No migration, no schema change, no app or dashboard change.

---

# STEP 61 — BILINGUAL PRODUCT CONTENT: ARABIC + KURDISH NAME AND DESCRIPTION (2026-09-28)

Every new product carries **four separate fields written by the admin**: Arabic name, Arabic
description, Kurdish (Sorani, `ckb`) name, Kurdish description. No machine translation, no field that
holds both languages. The server stays the source of truth; the app picks by its active language.

## 61.1 Data model (migration `066_bilingual_product_content.sql`)

- **No new Arabic columns.** `products.name`/`description` have been the Arabic columns since 046, with
  `name_ckb`/`description_ckb` beside them. Copying Arabic into `name_ar` would create two sources for
  one text; renaming `name` would touch every query, snapshot, search function and test insert for no
  behaviour. The columns stay; their meaning is now written in the database (`COMMENT ON COLUMN`) and
  explicit in the API (`nameAr`/`descriptionAr`/`nameCkb`/`descriptionCkb`).
- **"Missing" has one form: `NULL`.** Blank `description_ckb` values were normalised to `NULL`, and
  `products_description_ckb_not_blank` forbids blanks from now on (`name_ckb` was already guarded by 046).
- **Existing products are not given invented Kurdish.** Whatever 047/the seed/the admin did not write
  stays `NULL`. The requirement for all four fields sits at the API on **create**. A table CHECK was
  rejected because a CHECK (even `NOT VALID`) is re-checked on every `UPDATE`: approving an order would
  fail on the stock decrement of any legacy product without Kurdish.
- `idx_products_missing_ckb` now covers `name_ckb IS NULL OR description_ckb IS NULL` (the dashboard filter).
- **Order and review snapshots in both languages:** `order_items.product_name_ckb` and
  `reviews.product_name_ckb` (nullable). They are frozen at order time like `product_name`; old rows are
  **not** back-filled (copying today's Kurdish name into a past order would write history that did not
  happen). `NULL` = no Kurdish snapshot, and the Arabic snapshot is shown.

## 61.2 API contract

- **Admin write** (`POST/PATCH /api/admin/products`): `nameAr`, `descriptionAr`, `nameCkb`,
  `descriptionCkb`. Create requires all four (trimmed, non-empty; names 2..120, descriptions ≤3000; any
  Unicode). Update: each field is independent — an absent field is untouched, a present one must be
  non-empty (content can't be cleared; `null` is rejected). The retired keys `name`/`description` are
  **rejected with a message naming the replacement**, not silently dropped (zod strips unknown keys, so
  a cached old dashboard bundle would otherwise report "saved" while changing nothing).
- **Product responses** (catalog list/home/search/detail, favorites, admin list): the four explicit
  fields (`nameCkb`/`descriptionCkb` = `null` when missing) plus `kurdishMissing`. `name`/`description`
  stay, resolved by the request language for older clients; they always equal the explicit pick.
  Favorites are now language-resolved too (they returned Arabic to everyone).
- Cart lines, cart-sync adjustments, order items, reviews, and restock subscriptions carry
  `productNameAr`/`productNameCkb` (`nameAr`/`nameCkb`) next to the legacy Arabic `productName`/`name`.
- Language transport is unchanged: `Accept-Language` → `resolveLocale` (no `?lang=`).
- Restock ("back in stock", expected date) and review-approved notifications name the product in each
  recipient's language. Checkout rejection messages (unavailable / price changed / stock) name it in
  the request language.
- Admin list: `missingKurdish=true` filter. The admin search also matches the Kurdish name.

## 61.3 Search

`language=ar` (Accept-Language) searches the Arabic name **and description**; `ckb` searches the
Kurdish name and description. A Kurdish field that is missing on a legacy product is replaced by its
Arabic text in the Kurdish document, because that is exactly what the Kurdish UI shows for it. Arabic
and Kurdish text for the same field never share a document. Category/subcategory names match in the UI
language (with the same fallback); franchise names (proper nouns, no Kurdish column) match in both.
Ranking: displayed name matches first, then the displayed name, then id (stable pagination). One
`UNION` of id sets, so a product matching by name + description + category appears once. Indexes:
`idx_products_search_ar_trgm` / `idx_products_search_ckb_trgm` (GIN trigram on
`product_search_text_ar(...)` / `product_search_text_ckb(...)`), the same strategy as 064 and asserted
per language by PERF-4. The search endpoint still has no sort or category parameters (none existed).

## 61.4 Dashboard

Create/edit form: a «العربية» card (اسم المنتج بالعربي · وصف المنتج بالعربي) and a «الكردية» card
(ناوی بەرهەم بە کوردی · وەسفی بەرهەم بە کوردی). Create: all four required (whitespace counts as empty),
values trimmed. Edit: a field that already has content is required; a field missing on a legacy product
is optional with a visible warning and is **not sent** while empty, so it stays `NULL`. The edit draft
reads only the explicit fields (it used to read the public, language-resolved `name`, which a Kurdish
browser could have saved into the Arabic column). The dashboard client sends `Accept-Language: ar` on
every request (product options still come from the public detail endpoint). The product list shows
both names, a «الكردية ناقصة» tag, and a «الكردية ناقصة فقط» filter.

## 61.5 App

`Product` has `nameAr`/`nameCkb`/`descriptionAr`/`descriptionCkb` (no single `name`); `BilingualText`
(`lib/core/l10n/bilingual_text.dart`) is the one selection rule, exposed as
`localizedProductName(product, context.language)` / `localizedProductDescription(...)`. It uses the
same rule as the server's `pickLocalized`. `context.language` comes from `LocaleScope` (the app's
chosen language, not the device's), so cards, rows, detail, cart, checkout, order details, the rating
screen, community reviews and collections switch immediately on a language change without a refetch.
`AnimeProductCard` and the rating card take a typed `Product` (they were `dynamic`, which hid
`product.name as String` from the analyzer). Search re-runs on a language change because the match set
depends on the language. Product detail shows `productKurdishMissingNote` (Kurdish UI only) when it
displays Arabic in place of missing Kurdish. Product content never enters `AppStrings`; only that
note does (queue + status counts updated to 529, still `NEEDS_NATIVE_REVIEW`).

## 61.6 Tests

- Backend: `tests/bilingual-product-content.test.ts` (43 tests): create with four fields, each missing /
  blank field rejected with its own message, Unicode/ZWNJ round trip, retired keys rejected, per-language
  updates isolated (and from price/stock), no clearing, explicit fields and `name` parity on
  detail/list/favorites, legacy `null` + `kurdishMissing`, admin filter, Arabic/Kurdish name +
  description search (full and partial), no cross-language matches, legacy fallback, no duplicates,
  stable pagination, category branch per language, cart → order → review snapshots frozen across a
  rename, checkout error and restock notification in the recipient's language.
- Updated: `localization.test.ts` (new contract; DB rejects blank Kurdish), PERF-4 per language,
  CD-8 for both names, and the create/patch payloads in six suites.
- Mutation: backend 8/8, app 7/7, dashboard 4/4 mutants killed.
- App: `test/bilingual_product_content_test.dart` (20). Dashboard: `ProductForm.test.tsx`,
  `ProductNewPage.test.tsx`, `ProductEditPage.test.tsx`, `ProductsPage.test.tsx`, `productsApi.test.ts`.

**Open.** Option names/values are still single-language on the admin form and are wiped of their
Kurdish on every product save (pre-existing API-audit CA). Old app builds see `name` resolved as before.
No Kurdish content has had native review.

---

# STEP 62 — DEV: HOME BANNER OVERFLOW · BANNER ART INSIDE THE CARD · «موسم المدرسة» REMOVED (2026-09-28)

**Branch:** `dev`. No commit, push, merge, or deployment. **No backend, database or dashboard change** —
none was needed (see 62.3).

## 62.1 Banner architecture (as found)

Backend-driven. `banners` (`placement` `hero`|`promo`, migration 030/035) → `GET /catalog/home`
(`heroBanner` = first active hero, `promoBanners` = every active promo, admin order) → `HomeData` →
`HomeHeroCard` / `HomePromoRail` (`home_compositions.dart`). The dashboard lists every row. The dev DB
holds exactly one banner: a **hero** «اكتشف، اجمع، واستمتع!» with an uploaded transparent PNG
(514×597), and **no promo banners**.

## 62.2 The 13 px bottom overflow — root cause

`_PromoCard`'s text `Column`. The card is fixed at `32 + 80 × textScale` (112 at 1.0), the text box
is 104 wide (196 − 16 − 76) and 80 tall, and neither `Text` had a line limit. The dev banner's title
in the promo rail wraps to **three** lines (3 × 24 = 72), plus the 4 px gap, plus an **empty
subtitle `Text` that still lays out one 17.25 px line** = 93.25 → overflow 13.25, printed as
"13 pixels". Reproduced exactly with the project fonts. The hero card cannot overflow (its height is
content-driven); the promo card's Column is the only bounded flex in the banner UI.

Fix, inside the card only: title `maxLines: 2`, subtitle `maxLines: 1` (both ellipsis), the
subtitle and its gap are omitted when blank, and the text is clamped with
`MediaQuery.withClampedTextScaling(maxScaleFactor: HomePromoRail.maxTextScale)` — the same 1.6 the
height formula stops at, so text can no longer grow past the height reserved for it. Worst case
(2 title lines + 1 subtitle line) is 69 px Arabic / 76 px Kurdish of the 80 available. The card
geometry (196 × 112, 14 above) is unchanged. No scrolling, no clipping, no global padding change.

## 62.3 «موسم المدرسة» — origin and removal

**Not data.** A full `pg_dump --data-only` of the dev DB has zero matches; the dashboard never had
it. It was a hardcoded fallback `_PromoCard` in `HomePromoRail`, shown whenever there were no
`promo` banners — which is the dev DB's state, hence "in the app, not in the dashboard".

Removed: the card, its keys `promoSchoolSeason` / `promoSchoolSeasonSub` (ar + ckb) and their two
review-queue entries (queue 529 → 527, LOW 155 → 153 in `status.json` and `README.md`,
`sorani-review-queue.md` regenerated). With no promo banners the rail now shows only the
«خصومات فعّالة» card derived from real discounts, and with neither it collapses to nothing
(`SizedBox.shrink`) instead of leaving a 126 px gap. Managed banners are untouched.

Kept on purpose: migrations `029` and `053` mention the text as the old *location label* of the
`home_promo_primary_character` slot row. They are applied history, and `065` drops `visual_slots`,
so no live row carries it. `homePromoPrimary` stays — managed promo banner #1 still uses it.

> **Superseded by STEP 63.1 (2026-09-28):** `homePromoPrimary` was removed with image 4. Managed promo
> banner #1 now has no fallback character (it shows only its uploaded image); banners #2+ and the
> «خصومات فعّالة» card still use `homePromoSecondary` (now image 29).

## 62.4 Banner art — right and up, fully inside the card

Before: `PositionedDirectional(bottom: -12, end: -34)` (hero) and `(bottom: -8, end: -18)` (promo),
no width bound. In RTL `end` is the left edge, so the art hung 34/18 px past the left and 12/8 px
past the bottom and the card's clip cut it off — the owner's PNG lost its cloak and hand.

Now one `_BannerArt` (both cards) places the image in a box inset by **r·(1 − 1/√2)** on all four
sides (hero r = 38 → 11.13 px; promo r = 30 → 8.79 px): the smallest equal inset that keeps the
image's corner inside the rounded corner. `Align(bottomEnd)` gives loose constraints, so the requested
height (168 / 110) is capped to what fits and the aspect-derived width to the card. Result: hero art
moves ~45 px right and ~23 px up, keeps its 168 px height on phones (card 197 px), and only shrinks
when a card is shorter (151.7 px on a 174 px tablet card) — it is never cropped. The promo art is
capped at 94.4 px (card 112 − 2 × 8.79). The admin-image and fallback paths share the same box.

## 62.5 Tests

- `test/home_promo_rail_overflow_test.dart` (40): existing geometry/size/theme checks retargeted to
  the discount card; the reported banner at 1.0/1.3/1.6/2.0 in both languages; blank subtitle not
  laid out; line limits; full text at 1.0–1.3; promo art inside the rounded card at five sizes.
- `test/home_hero_art_bounds_test.dart` (34, new): hero art inside the card and screen at six sizes
  × two languages × fallback/dev banner; anchored at the inset (right/up of the old spot) with
  168 px kept; shorter card shrinks, narrow card width-caps, 1.3× text, failed admin image.
- `test/home_school_season_removed_test.dart` (12, new): dev `/catalog/home` payload renders without
  the card in both languages; hero/promo banners parse and render in admin order; discount card and
  empty-rail behaviour; no key/value in `AppStrings`; repo-wide scan (lib, test, tool,
  docs/localization, admin/src, backend src/scripts/tests) finds no reference, and only migrations
  029/053 mention it.
- `test/visual_slot_contract_test.dart`: `homeHero` and `homePromoPrimary` left the two-line
  exception list (each now consumed on one line).
- Mutation: old art offsets (34 + 5 failures), unbounded text (12), no text clamp (4), card restored
  (8 + 1) — every mutant killed, sources restored byte-for-byte.

## 62.6 Validation

- `flutter analyze`: no issues.
- Banner suites: 40 + 34 + 12 pass; slot/art/l10n/home-screen guards (7 files): 96 pass;
  `render_sorani_review_queue.dart --check`: in sync (527).
- Full `flutter test`: 1322 passed, 4 skipped, 11 failed — all 11 in `api_integration_test.dart`,
  which needs the backend on `:4000` (not running; its `setUpAll` skips without initialising its
  `late` repositories, so each test throws `LateInitializationError`). Nothing else fails.
- `flutter build apk --flavor dev -t lib/main_dev.dart`: built `app-dev-release.apk` (75.5 MB).

# STEP 63 — DEV: CHARACTER ART CORRECTIONS · DUPLICATES MERGED · NINE IMAGES DELETED (2026-09-28)

Owner-requested Flutter-only corrections to character art. No backend, database, API, orders or
discounts change. `CharacterArt` (`lib/features/visuals/domain/visual_slot.dart`) stays the only
mapping.

## 63.1 Assets — 38 → 29 files, numbers kept

Numbers are addresses the owner uses ("replace 14 with 38"), so nothing was renumbered; deleted numbers
are **documented gaps** (`_retired` in `test/character_art_test.dart`), never refilled. New art takes
the next number after the highest.

- **Duplicates merged** (the same picture saved twice at different resolutions — byte-different, so the
  2026-09-27 numbering kept both): 14 → **38** (`categoriesHeader`), 36 → **32** (`splashBackdrop`),
  9 and 10 → **29** (`homeHero`, `homePromoSecondary`; 9 was a JPEG with a baked checkerboard), 2 → 34
  (moot: 2's only location, the login form-card corner, was removed — §63.2).
- **Deleted by the owner:** 4, 22, 27, 37 — with every location that showed them (§63.2).
- **Remaining (29):** 1, 3, 5, 6, 7, 8, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 28,
  29, 30, 31, 32, 33, 34, 35, 38. Shared: 12 (emptyCart, searchHeader), 15 (category products ×2),
  19 (ordersHeader, onboarding slide 3), 25 (community ×2), 29 (homeHero, homePromoSecondary,
  reviewSubmitted), 32 (onboarding slide 1, splash backdrop), 38 (categoriesHeader, emptyCollection).
  `CharacterArt.fixed` = splashBackdrop (32), onboardingProductPhoto (7), emptyCollection (38).
- **Removed slots:** `loginCta`, `registerCta`, `forgotPasswordCta`, `cartGuestPrompt`,
  `favoritesGuestPrompt`, `homePromoPrimary`, `deliveryConfirmation`, `writeReview`; removed constants
  `splashBackdropSmall`, `emptyCategories`. All listed as retired keys in
  `test/visual_slot_contract_test.dart`.

## 63.2 Screens

| Request | Change |
|---|---|
| Image 1 slightly lower | Login `artworkBottom` −18 → −29. The square image is drawn `contain` inside its 138×196 box and floated 29 px above the box bottom, so the bust ended 11 px above the header's bottom edge; it now sits on it. Box size and x unchanged. |
| Characters beside buttons | Removed: the form-card corner art on login/register/forgot password (`AuthScaffold.ctaSlot`/`ctaArtWidth` gone) and the guest-prompt art behind the login button (`AnimeGuestPrompt.artworkSlot` gone). **Kept:** the product-detail bottom-bar character above-left of «أضف للسلة» (17). Empty-state illustrations were not treated as "beside buttons". |
| «طلباتي» | Header art 126 → 100.8 (`OrdersScreen.artScale` 0.8), `artworkEnd` 0 (was −40: 40 px past the left edge), and below the status bar (it was cropped at the top under the battery/network icons). |
| «قيّم منتجات طلبك» | Header art 126 → 107.1 (`RateOrderScreen.artScale` 0.85), end offset scaled the same (−34) so the same share stays behind the left edge; top = status-bar inset (was −14, under the icons). New opt-in `OtakuScreenHeader.artworkBelowStatusBar`; other headers unchanged. |
| «قيّم المنتج» | Header art (27) removed. |
| «لنهيئ تجربتك» | Order is now title → divider → character → «اختر لغتك…» → language/appearance → continue. The character is the first list item under the divider (touching it), in a fixed 126×129 box, `topCenter` (new `CharacterArtwork.alignment`), so there is no layout jump before decode; everything is inside `SafeArea`. |
| «الأقسام» | The screen-level `SafeArea` is removed for this screen only: header and art extend into the status-bar region; the header's internal `SafeArea` still keeps the title below the icons; the body gets `MediaQuery.removePadding(removeTop)`. Global `edgeToEdge` untouched. Empty state without art (37). |
| Image 16 | Product detail: the PNG has ≈27 px of transparent margin at width 132 and the `Stack` clipped at the 18 px padding. `Stack(clipBehavior: none)` + `end: -18 - 23`: only transparent pixels overhang; the character starts ≈4 px from the edge. Size and top unchanged. |
| 22 | Delivery-confirmation sheet: title row without art. |
| 4 | Also removed from the first promo banner's fallback (no art when that banner has no uploaded image) and the small splash backdrop. |

## 63.3 Tests

- `test/character_art_test.dart`: gaps only at documented retired numbers; retired numbers absent and
  unreferenced; new location→number tables; shared groups; replacement checks; stale-reference scan of
  `lib/`, `test/`, `pubspec.yaml`; **no byte-identical files and no near-duplicates** (16×16 dHash,
  threshold 40/256 — the four owner-found pairs measure 7/14/22/37, the closest distinct pair 51).
- `test/character_art_placement_test.dart` (16, real screens, 24 px status bar): image 1 geometry; no
  form-card/guest-prompt art; add-to-cart exception; «طلباتي» size/left/top; rate-order size/top/end
  and default headers unchanged; write-review and delivery sheet without art; personalize hierarchy;
  categories status-bar use, readable title, body padding, scoped system-UI; image 16 drawn inside
  the edge (reads the PNG's alpha).
- Updated: `visual_slot_contract_test`, `home_promo_rail_overflow_test`, `favorites_empty_state_test`,
  `design_system_smoke_test`.
- Mutation: each screen fix reverted in turn (login offset, orders end, rate-order status bar, image-16
  overhang, categories `SafeArea`) — every one fails its test; a planted copy of 36/2/14/10 fails the
  duplicate guard; a restored retired file and a stale reference fail their guards. Sources restored
  byte-for-byte.
- `test/bottom_nav_surface_test.dart`: the Categories tab has no `SafeArea` any more, so its two
  guards now measure the screen's root column (still reaches the bottom behind the nav bar) and allow
  "no SafeArea" for Categories only; re-adding a default `SafeArea` there still fails both.

## 63.4 Validation

- `flutter analyze`: no issues.
- Focused: `character_art_test` 16, `character_art_placement_test` 16, `visual_slot_contract_test` 12,
  `home_promo_rail_overflow_test` 40, `bottom_nav_surface_test` 6 — all pass.
- Full `flutter test`: 1342 passed, 4 skipped, 11 failed — all 11 in `api_integration_test.dart`
  (needs the backend on `:4000`; `LateInitializationError`, same as STEP 62). Nothing else fails.
- `flutter build apk --flavor dev -t lib/main_dev.dart`: built `app-dev-release.apk` (73.7 MB, was 75.5);
  the bundle holds exactly the 29 character files listed in §63.1.

# STEP 64 — DASHBOARD + FLUTTER IMPROVEMENTS · HIERARCHICAL ADMINS · AUDIT LOG · PUSH OUTBOX/FCM · STAGING (2026-09-30)

Owner request in 31 items, executed as one gated run (Gates 0–10). Migrations **068–070**. Unrelated
working-tree changes (`android/gradle.properties`, `assets/art/characters/11.png`, `17.png`) were never
staged. `force_update_gate.dart` and its test are untouched; the unpushed Force-Update race fix
`ceda7bc` was re-applied on top of STEP 64 in a throwaway worktree and its tests pass (§64.9).

## 64.1 Admin hierarchy and permissions (items 7–10, 28)

- **Model** (068): `users.is_super_admin`, `users.admin_permissions TEXT[]`, `users.admin_created_by`.
  Every admin that existed before 068 is backfilled to **Super Admin** (nobody loses access; the
  default for new rows fails closed). CHECKs: super ⇒ admin; permissions ⊆ the 17 known sections;
  permissions only on admins; a super admin carries no list.
- **Sections** (`backend/src/domain/adminPermissions.ts`, mirrored in `admin/src/types/adminPermissions.ts`):
  dashboard, orders, delivery, products, categories, franchises, offers, restock, customers,
  account_requests, points, birthdays, reviews, notifications, banners, settings, admins.
- **Enforcement is server-side.** `requirePermission(...sections)` / `requireSuperAdmin` /
  `requireAnyAdmin` on **every** one of the 77 `adminRoutes` lines; a source-scan test fails on any
  unguarded route, and a pinned route→guard map fails on any silent widening. Permission state is
  read from the DB on every request (revocation is immediate). Denial = 403
  `ADMIN_PERMISSION_DENIED` «لا تملك صلاحية هذا القسم».
- **Narrow endpoints instead of widening:** `PATCH /admin/restock/:id/schedule` (restock|products),
  `PATCH /admin/offers/:id` (offers|products); account-request password reset without the Customers
  section requires a pending `requestId` for that customer.
- **Role scoping fix:** customer endpoints (`setUserActive`, `customerDetail`, `customerPoints`)
  return 404 unless `role='customer'` — a sub-admin with Customers cannot read, suspend or reset an admin.
- **Management API:** `GET/PATCH /admin/me` (own name/phone/password; phone and password need the
  current password; password change bumps `token_version` and returns a new token; any
  `permissions`/`isSuperAdmin` key → 400), `GET/POST/PATCH/DELETE /admin/admins` (super only; targets
  are sub-admins only — the super row and customers are 404), `GET /admin/audit` (super only).
  The admin-set password is permanent (no temp state), consistent with admin-managed accounts.
- **Audit log** (`admin_audit_log`): semantic rows written inside the action's transaction (admin
  created/updated/deleted with a permission diff, password changed as an event only, anime deleted,
  settings/app-version before→after); every other successful admin mutation is recorded by
  `auditAdminMutations` with route, id and **field names only** — secret-looking keys are dropped. A
  test proves no audit row ever contains a submitted plaintext password.
- **Dashboard:** new «المسؤولون» section — «ملفّي» (everyone with Admins), «المسؤولون» and «سجلّ النشاط»
  (super only); the menu and routes are filtered by the profile (`/admin/me`); a direct URL to a
  forbidden section shows a 403 page; home falls to the first permitted page.

## 64.2 Anime (franchises) — item 6

- Images removed from the dashboard (upload field and column); the nullable column stays.
- Delete is always allowed: one transaction locks the franchise, deletes its `product_franchises`
  links, deletes the franchise and writes an audit row with `unlinkedProducts`. Products, their
  images, categories and other franchises' links are untouched (tested, incl. fault injection).
  `GET /admin/franchises/:id/usage` feeds the confirm dialog («سيُزال هذا الأنمي من N منتج…»).

## 64.3 Forced update — item 16 (069)

Three settings: enabled, minimum version (semver), update URL. The public endpoint returns the
**effective** minimum (empty when disabled) plus legacy fields for installed 1.0.0 apps; the 426
middleware uses the same effective minimum; malformed/unset data never blocks. The app reads
`updateUrl` (falling back to the legacy per-platform store URLs of cached/old responses), honours an
explicit `forceUpdateEnabled: false`, and shows only its localized default text plus installed/minimum
versions — no admin message, no «latest version». Semver cases 1.9.9 < 1.10.0 < 2.0.0, malformed,
missing URL («رابط التحديث غير متوفر») and server-down (last successful verdict persists; never a
first-run block) are tested.

## 64.4 Product sharing — item 19

`share.storeUrl` (setting `store_share_url`, dashboard «رابط المتجر للمشاركة», validated http(s)) is
served by `/catalog/settings`. The app's only share entry point (product detail) sends
`{name}\n{storeUrl}` — the name alone when the URL is unset — and never the price. A source scan pins
that every share call in `lib/` goes through `productShareText`. `shareProductText` became a
placeholder-only template (added to `AppStrings.localeInvariantKeys`; review-queue entry updated).

## 64.5 Push notifications — items 13, 14

- **Outbox** (070): an `AFTER INSERT ON notifications` trigger enqueues every customer notification
  into `push_outbox`; admin events (new order → Orders, account request → Account Requests, restock
  subscription → Restock) are enqueued in the business transaction for each admin holding the section
  with a device and the event enabled. `pushOutboxJob` claims rows with `FOR UPDATE SKIP LOCKED` and a
  lease, retries at 30 s/2 min/10 min (3 attempts), deactivates rejected tokens, checks customer prefs
  at send time (`promotion` → `offers`, off by default), and marks rows `skipped: push_not_configured`
  when FCM is not configured. Requests no longer push in-line.
- **FCM HTTP v1** without new dependencies: RS256 service-account assertion → OAuth token, cached to
  60 s before expiry; 401 clears it.
- **Admins' phones = dashboard web push** (owner's choice): Firebase JS SDK loaded lazily, service
  worker `/admin-push-sw.js`, manifest for iPhone Home-Screen install (iOS 16.4+); per-admin device
  registration and event preferences (bell → «إشعارات هذا الجهاز»).
- **Flutter:** `firebase_core`, `firebase_messaging`, `flutter_local_notifications`; configuration only
  from `--dart-define` (`FIREBASE_API_KEY/APP_ID/PROJECT_ID/MESSAGING_SENDER_ID`) — no
  `google-services.json`, no Gradle plugin, builds work without it (`UnconfiguredPushTokenSource`).
  `FirebasePushTokenSource` (permission incl. Android 13 `POST_NOTIFICATIONS`, token, refresh),
  foreground display on channel `otaku_default` (also the manifest default and the server's
  `channel_id`), background handler, taps routed like the in-app list (order → product), a cold-start
  tap deferred until the main shell is ready. Core-library desugaring enabled.
- **Device revocation (from the security review):** an admin's push devices are a data channel
  independent of the session (bodies carry customer names/phones), so every `token_version` bump for
  an admin — own password change, super-admin reset, disable — deactivates their devices in the same
  transaction; dashboard logout unregisters the browser **before** clearing the session (as the app's
  `PushRegistrar.onLogout` already did), and each session re-links the browser's saved token.
- **Not claimed:** real delivery. No Firebase project/credentials exist in this environment; code paths
  are proven with stubbed `fetch` (backend) and fakes (Flutter/dashboard). Staging reports push
  «not configured» until the owner adds the variables (deploy/README.md §11).

## 64.6 Dashboard (items 1–5, 11, 12, 15, 23, 25)

- **Shared building blocks** (`admin/src/components/ui/`): `ResponsiveTable` (antd table from `md`,
  card list with `data-row-key` below it), `SearchField` (one search control, full width on phones),
  `ProductLink` (image/name → `/products/:id/edit`, plain text without the Products section),
  `WhatsAppButton` (`whatsappUrl` normalizes Iraqi `07…`/`+9647…`, disabled with a tooltip for
  missing/masked/invalid numbers).
- **Responsive:** Account Requests (cards, short mobile segment labels), Restock (cards, explicit
  Save, narrow endpoint), Birthdays (§64.7), Products search toolbar (`Flex` wrap instead of a fixed
  360 px input). Found live at 375 px and fixed: the Account Requests segment label was truncated, a
  long Restock product name pushed its tag out of the card.
- **Pagination / selected states (items 5, 25):** the active page number was purple on purple in the
  dark theme. `selectionTokens` gives Pagination and Segmented a white label on `primaryActive`
  (#6A47F5, contrast ≈ 5.5:1; the old #7C5CFF was 4.36:1) in both themes; `theme/contrast.test.ts`
  computes WCAG contrast for every active pair (≥ 4.5).
- **Clickable products (item 3):** `ProductLink` in Products, Offers, Order detail, Dashboard home,
  Restock, Reviews, Customer detail and Banners (product destination).
- **Orders WhatsApp (item 23):** list row and order detail; the customer's phone, falling back to the
  order's contact phone for a deleted account.
- **Customers gender (item 12):** filter «الكل / ذكور / إناث»; «غير محدد» removed from the UI; legacy
  `NULL` rows show «—». Registration already requires male/female; the column stays nullable (no
  destructive migration). Dev DB at execution time: **125 of 184 customers have NULL gender**.
- **Info boxes removed (item 2):** Delivery (the no-zones state keeps «أضف منطقة» as a compact row),
  Birthdays, Offers, Banners, Categories, New product, Product form, Galaxy rules, Gift claims,
  Broadcast composer, and Settings' permanent update warning (now a confirm). Kept, as operational:
  errors, the WhatsApp-verification step of the password modal, status-transition confirms, the
  customer pending-reset warning, the delivery-discount excess on order detail, live form validation.
- **Anime (item 6):** no image field/column; delete always enabled with a usage-aware confirm.
- **Settings:** three-field update card with a confirm when enabling or raising the minimum;
  «رابط المتجر للمشاركة».
- **Admins section, permission-aware shell, device notifications** (§64.1, §64.5): logout unregisters
  this browser **before** clearing the session; each session re-links the browser's saved token.

## 64.7 Birthdays «last option not saved» — reproduced (item 15)

Owner: "not sure — reproduce it". Traced UI → state → request → validator → DB → response → reload
on the running dev stack (built-in browser at 375 px and desktop) for three candidates:

| Candidate | Result |
|---|---|
| (a) Dashboard Birthdays — the **last** tab «الكل» / window options | **FAILS.** At 375 px the tab `Segmented` (497 px) sat in a 309 px row inside `.ant-layout-content { overflow-x: hidden }`: «المسجَّلون» and «الكل» were clipped and untappable; and any choice reset on reload (component state only). |
| (b) App birthday at day 31 / month 12 | persists end to end (`POST /api/birthday` → `users.birth_day/month` → status + admin list) |
| (c) App pref «عيد الميلاد», the last of six | persists end to end (PATCH → `user_notification_prefs` → GET after reload) |

Fix at the failing layer: tab, window and page live in the URL (`useTableState`, like Products/Orders,
so they survive reload and back/forward), and below `md` the tabs are a full-width `Select`. Regression
tests in `BirthdaysPage.test.tsx`; (b)/(c) are pinned by `backend/tests/birthday-last-option.test.ts`.

## 64.8 Flutter visuals and screens (items 17, 18, 20, 21, 22, 24; staging config)

| Request | Change |
|---|---|
| Staging build reported `dev` | `bootstrap()` passes the flavor `AppConfig` into `di.init(config:)`; staging API `https://staging-api.otakugalaxystore.com/api`; Settings shows `v<version> · <env>` (env hidden in prod) |
| Banner «اكتشف، اجمع، واستمتع!» art too low (17) | Root cause measured: the art was bottom-anchored in a card that grows with text (197/210/263 px for ar ×1/1.15/1.3; 239–280 ckb), leaving up to 101 px empty above it. The shared `_BannerArt` now centres vertically (`centerEnd`) inside the same r·(1−1/√2) inset box — every hero/promo banner inherits it; never cropped, never outside the card |
| Character 16 slightly left (18) | Layout, not asset. The first visible pixel was 4.1 px from the screen edge; the requested ~8 px would have clipped 3.9 px of the character and broken the existing "never crosses the edge" invariant, so it moves the full 4 px available (`_productArtShiftLeft = 4`, box −23 → −27): it now touches the edge, unclipped. Only 16 moves |
| Character 1 +20% (20) | Login art box 138×196 → ×1.2 (165.6×235.2) and its bottom offset −29 → −34.8, so the painted bust still sits on the header's bottom edge; painted top stays below the status bar. PNG untouched |
| Language & Appearance (21) | [logo + title \| character] share one row whose bottom is the divider: the character stands **on** the line (`bottomCenter`), the line is directly under it, the description starts 14 px below. Removes the character's full height from under the divider. Reverses STEP 63's order at the owner's request |
| My Orders empty (22) | `AnimeEmptyState(centered: true, fitContent: true, artworkHeight: 195)` — character → title → body → button on one axis, character +30 % (150 → 195). New `fitContent`: the panel hugs its content (no dead space) and the art is capped at 40 % of the available height (min 110) so short phones shrink it instead of overflowing |
| Community empty (24) | The frameless `_EmptyCategoryState` (a second empty-state design) is deleted; both empty states use `AnimeEmptyState(centered, fitContent)` with the framed panel, and scroll clear of the floating nav bar (`bottomClearance: 104`) |
| Sharing (19), forced update (16), FCM (13) | §64.4, §64.3, §64.5 |

## 64.9 Verification

Every number below was observed in this run (the host rebooted twice mid-run; `/tmp` evidence was
rebuilt and the Gate 1 dev-DB `pg_dump` backup was lost — the dev DB itself was migrated 058→070
through `npm run db:migrate` and is intact).

| Stack | Check | Result |
|---|---|---|
| Backend | `npm run typecheck` | clean |
| Backend | full `vitest` on an **empty** `postgres:16-alpine` (CI conditions, migrations only, no seed) | 88 files / 1665 tests passed |
| Backend | migration chain 001→070 on an empty DB | 70 files applied |
| Dashboard | `npx tsc -b` · `vitest` · `build:staging` | clean · 30 files / 208 tests · built |
| Flutter | `flutter analyze` | no issues |
| Flutter | `flutter test --exclude-tags integration` | 1438 passed, 0 failed |
| Flutter | `flutter build apk --flavor staging -t lib/main_staging.dart` | `app-staging-release.apk` 74.7 MB; package `…otaku_galaxy.staging`, `1.0.0-staging`, `POST_NOTIFICATIONS`, default channel `otaku_default`; binary contains the staging API host |
| ceda7bc | cherry-picked onto the STEP 64 HEAD in a throwaway worktree; `force_update_test` + `force_update_gate_test` | applied without conflict onto `83b02a9`; 41/41 pass; the gate test repeated 3× — 13/13 each |

**Mutation checks** (fix reverted → its test must fail → source restored byte-for-byte, sha256-checked):
backend authz/audit M1–M11, features MB1–MB10, dashboard MA1–MA9, Flutter MF1–MF10, device revocation
MS1–MS2 and MD1–MD2 — all killed. MF11 survived as an **equivalent** mutant (a loose `Flexible` in a
`min` column with unbounded height lays out as a plain child) — the branch it targeted was removed.

**Reviews:** code review (medium) — no findings. Security review — no finding at the reporting bar;
the one candidate (admin push devices outliving revoked sessions, filtered to 4/10 because it needs a
valid admin token) was hardened anyway (§64.5) with tests and mutation checks. `git diff --check`
clean; secret scan: only test-fixture passwords in test files, no keys, no service-account or
`google-services.json`, no real `.env`.

**Regressions** covered by the full suites: bilingual banners (backend 41 + Flutter 20 tests), offline
Retry (`home_offline_retry_test`), character #38 categories (`character_art_placement_test`).

**Not verified:** real push delivery (no Firebase project); installing the staging APK on a device
(none attached — `adb devices` empty); anything on the VPS beyond what the owner's pasted output shows.

## 64.10 Deployment and blockers

- **Staging** is deployed by the owner (no SSH from the session): first read-only VPS facts, then one
  pinned `set -euo pipefail` block — fetch → verify the pushed SHA → clean tree → detached checkout →
  `docker compose build` → `migrate` (068–070) → `up -d api` on host port 4001 → `ps` → `/health`
  (deploy/README.md §2, §11). No source is edited on the VPS; **Production is untouched**. The
  deployed SHA and the HTTPS smoke results are recorded from the owner's pasted output in the STEP 64
  report, not asserted here.
- **Push on staging stays «not configured»** until the owner provides a Firebase project: `FCM_*` in
  `backend/.env.staging` (server only), `VITE_FIREBASE_*` for the dashboard build, the four
  `--dart-define`s for the app (deploy/README.md §11).
- **Dev DB only:** two test admins were created for live checks — Super Admin `+9647800009990`
  «مسؤول اختبار STEP64» and sub-admin `+9647800009991` «مشرف طلبات اختبار» (orders + admins).
  Disable or delete them from «المسؤولون» when no longer needed.
- **Open for the owner:** a real device for the staging APK (none was attached), and whether a
  sub-admin holding only «طلبات الحساب» should be able to reset any customer's password once that
  customer files a forgot-password request (today: yes, after the manual WhatsApp check — the role's
  purpose; flagged by the security review as a design question, not a code defect).

---

# STEP 65 — IMAGE UPLOAD AUDIT: EVERY FLOW, END TO END (2026-09-30)

Reported: «image uploading appears broken across the project» (app and dashboard). Work on `dev` only;
no server was touched.

## 65.1 What was actually broken

On `dev`, an ordinary JPEG/PNG uploaded fine in all four flows (reproduced live over real HTTP: curl,
the real Flutter `ApiClient`, the real dashboard in a browser). There was **no single commit that broke
multipart** — STEP 64 did not touch multer, storage or the media service, and its audit hook
(`fieldNames`, `Object.keys`) is safe on multer's null-prototype body. The failures were independent
defects that only real clients and real networks hit; every existing test sent a `Content-Type`
matching ideal bytes over localhost.

| # | Defect | Who it broke | Fix |
|---|---|---|---|
| U1 | multer `fileFilter` and `mediaService` accepted only the **declared** `image/jpeg`, `image/png`, `image/webp` | Android: `image_picker` re-encodes a HEIC/GIF source to JPEG but keeps the extension (`scaled_x.heic`) → Dio declares `image/heic`; any extension-less file / `application/octet-stream` | the filter only rejects *honestly declared* non-images; the magic-byte sniff alone decides, and the stored extension follows it |
| U2 | `MultipartFile.fromFile(path)` is `dart:io` only | **every** Flutter-web upload (`dio_web_adapter` throws) | `ApiClient.uploadImage(bytes:)` from `XFile.readAsBytes()`; source guard forbids `fromFile` in `lib/` |
| U3 | 15 s timeouts: Dio `sendTimeout` bounds the **whole body** on IO; axios 15 s for unresized originals up to 5 MB | slow uplinks (never localhost) — dashboard needed ≥ 2.8 Mbit/s up | app uploads 60 s (`ApiClient.uploadTimeout`), dashboard 120 s (`UPLOAD_TIMEOUT_MS`) |
| U4 | avatar: a success body without `url` passed `null` to `_applyAvatar` = «remove photo» | a failed replacement deleted the existing avatar | `uploadImage` returns a validated `/uploads/…` ref or throws `errUnexpectedResponse` |
| U5 | avatar errors shown via `e.message` | timeouts showed Dio's English sentence; a proxy 413 showed `http_413` | `localizedMessage` |
| U6 | iOS `Info.plist` had no `NSPhotoLibraryUsageDescription`/`NSCameraUsageDescription` (target 13.0) | iOS 13 crashes on the gallery; App Store processing flags the binary (ITMS-90683) | both purpose strings (Arabic) + guard test |
| U7 | dashboard: no pre-validation; `data!.url` on a bad body; 413 (nginx HTML) → «تعذر إكمال الطلب» | admins saw English JS errors or generic text | local size/signature checks, response validation, 413 message; file relabelled with its real type + neutral name |
| U8 | `ImagesEditor` appended to the list captured at upload start | an image deleted during a slow upload came back | append to the current field value |
| U9 | storage write failure → generic 500; failed row insert left a blob with no row | operator/customer could not tell a disk/permission fault; invisible disk leak | 500 `STORAGE_FAILED` (path only in the server log); the just-written blob is removed |

**U9 and the retention rule (§8.5):** media with a `media_files` row is still never deleted. The blob
removed here was written in the same failed request and its URL was never returned, so nothing can
reference it. `failure-retry-audit` Phase 13 was retitled accordingly.

**Security:** validation is not weaker — non-images are rejected whatever their label (HTML, SVG, a PE
executable named `.jpg`, empty file), client filenames never reach the path (UUID keys; a traversal
name is ignored), served `Content-Type` comes from the sniffed extension with `nosniff`. Trade-off: junk
labelled `application/octet-stream` is now buffered (≤ 5 MB, authenticated, rate-limited) before the
signature check rejects it.

## 65.2 Audited and found correct (no change)

Routes/guards (`POST /api/uploads` customer: review/avatar only; `POST /api/admin/uploads`:
`can('products','banners')`), multer size limit → `FILE_TOO_LARGE`, UUID storage keys, relative
`/uploads/…` refs and their validators, `express.static` (`index:false`, `redirect:false`), CORS,
helmet CORP `cross-origin`, the dashboard SW (no `fetch` handler), media-origin resolution in both
clients (strips `/api`, HTTPS on staging), nginx (`client_max_body_size 8m`, `/uploads/` proxied —
staging and prod files identical), Docker (`UPLOADS_DIR=uploads` → `/app/uploads` = named volume,
chowned to `node` in the image). Categories and anime have no image field by decision (§64.2).

## 65.3 Verification (observed in this run)

| Stack | Check | Result |
|---|---|---|
| Backend | `tsc --noEmit` | clean |
| Backend | full `vitest` (local reused test DB) | 89 files / 1686 tests: 1685 passed, 1 failed — `push-outbox` «password-reset … account_requests»: its helper sorts `id::text`, so the newest row depends on the sequence crossing a digit boundary; passes 25/25 alone; not an upload path (filed separately) |
| Backend | re-run of the upload/fault files after the last edit | 6 files / 133 passed |
| Dashboard | `tsc -b` · `vitest` · `build:staging` | clean · 32 files / 225 passed (3 of 4 full runs; one run failed `ProductEditPage` «options» — no upload involved, passes 3/3 alone) · built |
| Flutter | `flutter analyze` · `flutter test --exclude-tags integration` | no issues · 1458 passed |
| Live | curl, real Flutter `ApiClient`, real dashboard vs `npm run dev` | HEIC-labelled JPEG, extension-less and octet-stream images → 201 with the content's extension, served back 200 with the right type; HTML-in-`.jpg` → 400; customer → `product` 403; dashboard product image saved, survived a reload and rendered; avatar upload → `PATCH /auth/me` → `GET /auth/me` returned it |

New tests: `backend/tests/upload-pipeline.test.ts` (21), `admin/src/api/uploadsApi.test.ts` (11,
real axios with a stub adapter), `admin/src/components/ImageUpload.test.tsx` (6),
`test/image_upload_client_test.dart` (11), `test/ios_media_permissions_test.dart` (2).

**Not verified here:** staging itself (no access from the session), a physical Android/iOS device, and
the Flutter-web upload in a browser (proved by construction: bytes API + source guard).

---

# STEP 66 — STAGING 0 REVIEW: TABLES, GENDER, POINTS HISTORY, BIRTHDAYS, ADMINS (2026-09-30)

Reported by the owner on Staging 0 (dev @ `e1f5f05`). Work on `dev` only; no server, database or
deployment was touched. Every root cause below was measured in a real browser (the real dashboard code
driven by typed fixtures — see 66.8), not inferred.

## 66.1 Orders and Account Requests tables — one shared root cause

| Page | Measured before (1024 px, sidebar open) | Cause |
|---|---|---|
| Orders | `scroll.x = 1100`, container 660 → **440 px of columns off-screen** (total, status, date, actions — the left side in RTL); the table's only horizontal scrollbar sat under row 12, **484 px below a 768 fold** | a scrollable table whose scrollbar is unreachable, with the actions on the hidden side |
| Account Requests (and Birthdays, Admins, Audit, Restock — every `ResponsiveTable`) | no `scroll` at all: `.ant-table-content` `overflow-x: visible`, table 693 px in 660 → the flexible «ما أرسله الزبون» column crushed to ~40 px (name broken letter by letter, phone «+9647 / 71234 / 5678»), overflow clipped by `main` | a table with no width budget and no scroll container |

Shared contributor: `<Content>` had `overflow-x: hidden`. That silently clipped every overflow **and**
made `main` a scroll container (`overflow-y` computes to `auto`), so any `position: sticky` inside it
could never stick.

**Fix (shared, `ResponsiveTable` + `AppLayout`):** table mode sets `scroll.x` = the sum of the column
widths (`tableScrollWidth`, `components/ui/tableLayout.ts`) and `sticky` = header under the 64 px app bar
plus rc-table's **sticky horizontal scrollbar at the bottom of the viewport**. `<Content>` clips with
`overflow-x: clip` (no scroll container). Orders moved onto `ResponsiveTable` (cards below `md`), with a
width on every column, the order number pinned at the start and the actions pinned at the end
(`fixed: 'start' | 'end'`, logical → RTL-correct). Account Requests got widths for its two flexible
columns and pinned actions. Measured after: at 1366/1024/992/768 every table is its own scroll container
(`overflow-x: auto`), nothing overflows its card or the page, pinned cells stay on screen, and a real
mouse drag of the sticky scrollbar in RTL scrolled Orders by −408/740 px with the header in sync. At 390
both pages are cards with every field and every action.

Also found while measuring: phones rendered «…9647+» — antd's `.ant-typography-rtl` sets CSS
`direction: rtl`, which beats a `dir="ltr"` attribute. New `PhoneText` (direction in `style`,
`unicode-bidi: isolate`) on Orders, Account Requests, Birthdays, Admins, the customer file and Points.
«١ منتجات» → `productCountLabel` (منتج واحد / منتجان / ٣–١٠ منتجات / ١١–٩٩ منتجاً).

## 66.2 Customers — «غير محدد» is not a gender

The store has exactly two genders. The column has allowed only `male | female` since migration 040;
`NULL` marks accounts created before 040 that were never asked (dev: 125, all created ≤ 2026-09-01,
040 applied 2026-09-02). The dashboard UI stopped showing «غير محدد» in `457bd8a` (STEP 64); the
**API** still exposed a third category: `GET /admin/users?gender=unknown` and `genderCounts.unknown`.
Now `gender` accepts `male | female` only (`unknown` → 400 `VALIDATION_ERROR`) and `genderCounts` is
`{ total, male, female }`. No migration: nothing to migrate, and back-filling legacy rows would invent
data; the customer sets it in the app's Settings (two options). No route can write `NULL` back.

If «غير محدد» is still visible on Staging, that dashboard bundle predates `457bd8a` (see 66.7).

## 66.3 Galaxy Points — «35 points, empty history»

The balance is `SUM(points_ledger)`; there is no stored balance, so a balance cannot exist without
ledger rows and **no backfill is needed or possible** — the rows were there. Three read-path defects
produced the empty history:

1. «أعلى الأرصدة» / summary / by-reason aggregated **every** ledger row, including admin accounts
   (admins can shop in the app — dev «مدير المتجر» holds 152), while `GET /admin/customers/:id/points`
   has 404'd non-customers since STEP 64. The row was listed; its ledger opened empty with balance 0.
   The same row exposed an admin's name and phone to a sub-admin holding only «النقاط».
2. The customer file (`/customers/:id`) showed the balance with **no history at all**.
3. Both points modals rendered a failed request as an empty table with balance 0.

Fix: aggregates are customer-only; the admin ledger returns `balanceAfter` (running balance, a window
over the customer's **whole** ledger before the 200-row cut) and `orderNumber`; one shared
`PointsLedger` (date, movement, reason, ±points, balance after, order link for admins with «الطلبات»;
an error state with retry instead of an empty ledger) in the customer file, the Customers modal and
the Points modal. Every future change is already a ledger row (awards insert; there is no balance
column). **Open decision:** revoking an approved review *deletes* its award rows — the balance still
equals the visible history, but the revocation leaves no line of its own. Making it append-only needs
the per-review unique index and the per-order cap redesigned.

## 66.4 Birthdays — the fourth option off-screen

The six-option bar was chosen by **viewport** breakpoint (`screens.md`), not by the width actually
available, and antd's Segmented never wraps. One bar at every width now, with `og-segmented-wrap`
(`max-width: 100%`, wrapping group, thumb hidden because it only animates horizontally): 390 px → 3+3
rows, 992 px with the sidebar → one row, larger labels forced at 992 → 4+2 rows; no option clipped at
any width, no page overflow. The Account Requests kind bar uses the same class.

## 66.5 Admin Management — audit

| Layer | Existed before STEP 66? |
|---|---|
| DB (068: `is_super_admin`, `admin_permissions`, `admin_audit_log`; 070 admin devices) | yes |
| API (`/admin/me`, `/admin/admins` CRUD + `/admin/audit` behind `requireSuperAdmin`; `PATCH /admin/me` behind `can('admins')`) | yes |
| Dashboard page `/admins` («ملفّي», «المسؤولون», «سجلّ النشاط»), route guard, menu item «المسؤولون» under «الإعدادات» | yes |

What was missing was **reachability**: «المسؤولون» is the last menu item; at 1366×768 it sat 365 px
below the sidebar's visible area, and the sidebar scrollbar was dark-on-dark (invisible). Added: a
visible sidebar scrollbar (≥ 3:1), the open item scrolled into view (container only), and a
«المسؤولون والصلاحيات» shortcut in the always-visible user panel — shown only when the profile holds the
`admins` section. A sub-admin with `admins` sees «ملفّي» only; without it, no shortcut, no menu item, and
`/admins` shows 403. Backend unchanged.

## 66.6 Verification (observed in this run)

| Stack | Check | Result |
|---|---|---|
| Backend | `tsc --noEmit` | clean |
| Backend | full `vitest` (local test DB) | **90 files / 1692 passed**, exit 0 — incl. `authz-matrix` 173, `admin-permissions` 233 (route→guard map and unguarded-route ratchet unchanged: no route added or re-guarded) |
| Backend | new/changed | `admin-points-ledger.test.ts` 5 (all RED before the fix: admin holder listed, aggregates incl. admin points, no `balanceAfter`/`orderNumber`, admin phone leaked to a `points` sub-admin); `admin-customer-gender-phone.test.ts` 22 (2 RED before: `gender=unknown` accepted, `unknown` count present) |
| Dashboard | `tsc -b` · `vitest` · `build:staging` · `oxlint` | clean · **35 files / 247 passed** (225 + 22 new) · built · 7 warnings, all pre-existing, none in changed files |
| Dashboard | mutation check (patch → targeted tests → restore, `cmp` byte-exact) | 12/12 killed: no `scroll.x`, no sticky, `overflow-x: hidden`, shortcut removed / shown to everyone, Birthdays wrap class removed, CSS wrap rule removed, ledger error swallowed, `balanceAfter` column blanked, ledger card removed from the customer file, `PhoneText` back to `dir="ltr"`, Orders actions unpinned |
| Browser | real dashboard code + fixtures at 1366×768, 1024, 992, 800, 768, 390 | numbers in 66.1/66.4/66.5; RTL sticky-scrollbar drag verified; sub-admin menu/shortcut/403 verified for `super`, `orders+admins`, `orders` |

**Not verified here:** Staging itself (no access from the session), the owner's actual data (the
35-point account), and real login — the harness replaces the API with fixtures.

## 66.7 Remaining manual Staging checks

1. Before judging the fixes, confirm Staging serves the current dashboard: view the page source of
   the staging dashboard — `<link rel="manifest" href="/manifest.webmanifest">` exists only since
   `457bd8a`. Its absence means a pre-STEP-64 bundle (which would also explain «غير محدد» and a
   missing «المسؤولون»).
2. On the owner's own screen: Orders and Account Requests — drag the sticky scrollbar at the bottom of
   the window; actions stay visible on the left.
3. Points: open the 35-point account — if it is an **admin** account (e.g. the owner's number used in
   the app), it no longer appears in «أعلى الأرصدة» by design; its ledger is not a customer ledger.

## 66.8 How the rendering was verified without credentials

Minting a session token, seeding a login admin and capturing API fixtures with a token were all refused
by the session's permission policy. A scratchpad-only Vite harness ran the **real** `admin/src/main.tsx`
with the axios client answered in memory from hand-written fixtures typed from `admin/src/types/*`
(long Arabic names, full phones, a 35-point ledger) — no server, no credential. Nothing of it is
committed.

---

# STEP 67 — HISTORICAL ANALYTICS · FCM HARDENING · GENDER INTEGRITY (2026-10-03 → 2026-10-05)

Implements the approved plan (Revision 2, decisions D1–D5) on `dev`. Local commits only: nothing was
pushed, nothing was deployed, no VPS, Cloudflare, Staging or production state was touched. Gates M–P
(Staging deployment, verification, regression, sign-off) are owner actions and were not performed.

## 67.1 Decisions as built

| | Decision | Where it lives |
|---|---|---|
| D1 | Purchase cost: append-only `product_cost_entries`; a write-once snapshot (`order_items.unit_cost`, `cost_entry_id`, `cost_captured_at`) taken inside `consumeStockOnApproval` under the product row locks. No backfill. Profit only at 100 % snapshot coverage, super admins only | 078, `productCostsRepo`, `orderService`, `reports.ts` (`includeProfit`) |
| D2 | Excluded = `orders.placed_by_role <> 'customer'` (trigger snapshot at insert) OR the account's `is_internal_account` (super admin, audited, reason required). One view pair: `analytics_business_orders` / `analytics_business_customers`; a source scan forbids analytics SQL reading `orders`/`users` directly. Operational lists stay unscoped | 073, 076 |
| D3 | Seven aggregate signals, **off by default in every environment** (`ANALYTICS_TRACKING_ENABLED=true` literally to enable). Daily counters with no user id, except `user_daily_activity(user_id, date)` purged after 400 days; search terms filtered (digit runs, ≥9 digits in total, Arabic-Indic digits normalised, e-mails) and kept daily for 400 days; monthly top-50 (count ≥ 2) frozen at close. Epochs in `analytics_tracking_epochs`, synced at boot. No raw event log | 079, `trackingService`, app `TrackingSignals` |
| D4 | Home KPIs stay under `dashboard`; revenue = business `products_total − discount` (no delivery), Baghdad month; explanatory text removed. `analytics` gates only the new section | `statsRepo.dashboard`, `DashboardHome` |
| D5 | Gender is mandatory and exactly two-valued (male/female); NULL is an integrity anomaly, never a category. Trigger 072 blocks new/cleared/promoted/approved customers without gender; approval returns 409 `GENDER_REQUIRED`; the app gates a legacy account until it chooses; the dashboard completes it once after a WhatsApp check (`PATCH /admin/customers/:id/gender`, only while NULL). Analytics has exactly two series. A validated CHECK is a later, separate release | 072, `adminService`, `GenderRequiredGate`, `gender-integrity-diagnostic.sql` |

## 67.2 Database — migrations 071–080

`071_analytics_permission` · `072_customer_gender_guard` · `073_business_scope` ·
`074_notification_campaigns` · `075_notification_daily_stats` · `076_analytics_core` ·
`077_order_item_snapshots` · `078_purchase_costs` · `079_behaviour_tracking` · `080_inventory_snapshot`.
All additive; each has `backend/scripts/rollback/0xx_*.down.sql` with its data-loss note, exercised by an
up → down → up test. After real data exists, recovery is "redeploy the previous build, keep the tables".
Closed months are immutable (`analytics_guard_closed`); only `npm run analytics:rebuild` with
`--include-closed --reason` bypasses it, logged before/after in `analytics_rebuild_log`. No HTTP rebuild.

## 67.3 Backend

- **Analytics:** `domain/analyticsDefinitions.ts` (definitions v1, 7-day close grace, 3-day lookback),
  `services/analytics/{calendar,aggregator,reports}.ts`, `jobs/analyticsJob.ts` (hourly, advisory lock,
  watermark + dirty months), `scripts/analyticsRebuild.ts`. All buckets `AT TIME ZONE config.storeTimezone`.
- **API** (all GET, `can('analytics')`, aggregates only; profit fields only when `req.auth.isSuperAdmin`):
  `/admin/analytics/{periods,overview,compare,sales,customers,products,inventory,categories,governorates,marketing,behaviour,notifications}`.
- **Costs:** `GET/POST /admin/products/:id/costs` (`requireSuperAdmin`, audited).
- **Integrity:** `PATCH /admin/customers/:id/gender` (`can('customers')`, row-locked, only while NULL),
  `PATCH /admin/customers/:id/internal` (`requireSuperAdmin`, reason, marks open months dirty).
- **Push:** settle guard (`status='pending' AND attempts=$claimed`), per-device counts, bounded concurrency 4,
  dispatch time budget, `Retry-After`, de-duplicated OAuth exchange; every customer `token_version` bump
  deactivates that customer's devices in the same statement; stale tokens (60 days) deactivated by the
  hourly maintenance; permanent daily roll-up into `notification_daily_stats` **before** purge (purge
  deletes rolled-up rows only); event-dated engagement (`notification_daily_engagement`); campaigns with a
  required `Idempotency-Key` on broadcasts (optional on manual sends), a per-admin broadcast limiter and
  `GET /admin/notifications/campaigns[/:id]` (counts, never recipients). Wording everywhere: «مقبولة لدى
  FCM», «قُرئت داخل التطبيق», «فُتحت بالنقر» — never "delivered".
- **Tracking endpoints:** `X-OG-Track: view|search` on the catalog GETs, `POST /api/tracking/share`,
  `POST /api/notifications/:id/opened` (own notification, first write wins, 204 always), `POST /cart`
  counted server-side; `/catalog/settings` exposes `tracking.enabled`.

## 67.4 Dashboard

New «التحليلات» group (`/analytics/:tab?`, lazy chunk with Recharts): نظرة عامة · المبيعات · الزبائن ·
المنتجات · المحافظات · التسويق · الإشعارات · المقارنات · الفترات; presets, custom range, compare
(previous / same period last year), partial-month tag, table fallback for every chart, validated palette in
light and dark, exactly two gender series. Notifications page: campaigns table + drawer, composer
idempotency key. ProductEditPage: «تكلفة الشراء» card (super only, append-only history). CustomerDetail:
«إكمال جنس الحساب» (only on an affected account) and the internal flag (super only). Home: all KPIs kept,
precise revenue labels «(بدون التوصيل)», tutorial text removed from Home and 13 pages.

## 67.5 Flutter

- `GenderRequiredGate` (ForceUpdateGate → OfflineGate → GenderRequiredGate → app): a signed-in customer
  with no gender sees two options and a save button — no skip, no third option, logout allowed. It
  **covers** the tree (Offstage + TickerMode + ExcludeFocus) so the login screen's post-login navigation
  still runs. «لم يُحدَّد» / `genderNotSet` removed; two new strings (ar + ckb) in the review queue.
- `TrackingSignals` (off unless the server says otherwise): view header on screen open only, search header
  for user-initiated searches only, share-sheet result, push-open reporting from `PushTapRouter` (promo taps
  and the cold-start tap included). A self password change re-registers the device's push token.

## 67.6 Never fabricated — shown as unavailable

Coupons; returns/refunds; delivery expense; profit/COGS/margin for any order without a cost snapshot (every
order approved before 078, and any period below 100 % coverage); promotional markdown before 077;
category at sale time for pre-077 items (current category, disclosed); push "delivered/displayed";
sessions/time in app; conversion and cart-abandonment rates; TikTok/Instagram/campaign attribution;
customer residence; any tracking metric before its epoch; campaigns before 074.

## 67.7 Findings fixed during the security and performance gates

- **Gate J — search-term PII (`805f9e0`):** `\d` without the `u` flag matches ASCII only, so a phone typed
  in Arabic-Indic (٠–٩) or Extended Arabic-Indic (۰–۹) digits, or separated by `/`, `_`, `,`, passed the
  filter. Digits are normalised for the check, separators widened, ≥ 9 digits rejected. Tracking was off
  everywhere, so nothing was stored.
- **Gate J — secrets (`51f9682`):** repo-wide scan for service-account files, PEM keys and service-account
  bodies; env examples ship `FCM_PRIVATE_KEY=` empty; push start-up warnings name variables, never values.
- **Gate K — PERF-6 (`0dc1abb`):** the bounds CTE was materialized, hiding the day's range from the planner
  (~556 estimated completed orders per day vs ~12 real) and choosing full scans of `orders` and
  `order_items` for every recomputed day. `NOT MATERIALIZED` restores index nested loops; a Phase B plan
  guard captures the aggregator's real SQL on the year-of-trading dataset.
- **Bottom-inset guard (`63bdc25`):** the gate's scroller registered with the force-update screen's
  `SafeArea` reason.

## 67.8 Verification (observed in this run)

| Stack | Check | Result |
|---|---|---|
| Backend | `tsc --noEmit` | clean |
| Backend | full `vitest` on an **empty migrated** `postgres:16-alpine` (no seed) | 109 files / 1899 tests: 1898 passed. The 1 failure was the new secrets scan matching its own fake key once committed (fixed, `5197aec`); `performance-audit`'s `afterAll` dataset purge timed out at 120 s while the Flutter suite ran in parallel. Both files re-run on the same database: 2 files / 28 passed (purge well inside its limit when idle) |
| Backend | oversell multi-instance harness (two independent server processes), empty DB | 10 racing approval rounds 200/409, stock 3 → 0; contention 3 of 6; 0 faults (harness admin fixed for 068, `3e4f187`) |
| Dashboard | `tsc -b` · `vitest` · `build:staging` | clean · 42 files / 291 passed · built; `AnalyticsPage` lazy chunk 423.7 kB (120.5 kB gzip), main bundle 241.6 kB |
| Flutter | `flutter analyze` | 3 warnings, all unused imports in other sessions' test files (`community_gallery_art_test`, `delivery_overlay_test`) |
| Flutter | `flutter test --exclude-tags integration` in a clean worktree (HEAD + the unit-19 patch only) | 1922 passed, 7 failed. 1 was this STEP's (bottom-inset guard, fixed `63bdc25`). The other 6 fail identically on HEAD without this STEP's patch: 2 Sorani review-queue entries for the level-gift keys (`4a8d2c8`); `character_art_test` gaps 40/42/44, `character_art_placement_test` «الأقسام» and `empty_states_centered_test` (art commits whose PNGs are still untracked in the main tree); `kurdish_geometry_test` «لم تُبنَ الشاشة» on every screen (depends on another session's uncommitted harness and fonts) |
| Mutation | gate overlay → replacement, gate admin exemption, search re-run tracked, re-fetch tracked, header ignoring the flag, start-up log leaking the client email | every mutant caught; PERF-6 failed before its fix; the phone filter test was red before its fix |
| Dev copy | `pg_dump` of dev (read-only) → container; diagnostic → migrate → rebuild | diagnostic A=0, B=5, C=120, D=0, E=3; 071–081 applied on real legacy data; backfill 2026-08 → 2026-10. Hand totals from raw tables = aggregates exactly: completed 10/5, gross 357,998/332,000, discounts 0/10,000, revenue 357,998/322,000 (delivery charged 46,000/23,500 excluded), excluded admin/internal 4 → 552,000 / 1 → 149,000, placed 90/44, rejected 2/1. Customers end Sep 170 = 45 male + 5 female + 120 legacy NULL (absent from both series, in the total). Report layer: Sep vs Aug revenue −35,998 (−10.1 %), AOV 64,400, exactly two gender keys, profit unavailable (0 of 6 lines with cost), no `profit` key for non-super, tracking off with no epochs. Dev itself stayed at 070 |

**Not verified here:** a visual walk of the Analytics tabs in a browser against real data (logging in
needs a credential the session's policy does not mint; the tabs are covered by component tests and the
report layer was exercised on the dev copy), real FCM delivery (no Firebase project), a physical device.

## 67.9 Owner actions and open items

- **Gates M–P (not performed):** run the diagnostic on Staging (class A must be 0) → deploy → migrate →
  `analytics:rebuild:staging` → the Staging checklist in the plan (§19) → regression → sign-off; then the
  same for production. Tracking stays off until the owner enables it per environment.
- **Future release:** the validated `users_customer_gender_required` CHECK, only when the diagnostic
  reports zero class B and C rows in dev, Staging and production.
- **Limits accepted by design:** guest product views and searches are counted from public endpoints, so
  only the global rate limit bounds inflation; search terms are free text shown to admins (React-escaped,
  count ≥ 2 for the monthly list); push opens are a lower bound; CA-12 (discounts used on rejected orders)
  stays open and is shown separately.

---

# STEP 68 — COMMERCE INTEGRITY GAP CLOSURE · RESPONSIVE ARABIC WEB STORE (`web-store/`) (2026-10-18)

Branch `claude/clever-brown-b00tod`, based on `dev` @ `d3fd23c`; small verified commits pushed to that
branch only — no PR, no merge, no deployment, no server, staging/production database or infrastructure
touched. Every result below was observed in this run against a throwaway local PostgreSQL 16 cluster
(test + dev databases, seeded with the repo's own seed); nothing was mocked.

> **Numbering at integration (2026-10-24).** Written on its branch as «STEP 67» with migration
> `071_order_idempotency.sql`. Local `dev` had already used STEP 67 (analytics, FCM) and migrations
> 071–082, so on `integration/step-68` this section is STEP 68 and the migration is
> `083_order_idempotency.sql` (never applied outside throwaway test databases). See STEP 69.

## 68.1 Gate 0 — the earlier audit's targets, re-read on `d3fd23c`

| Target | Status | Evidence |
|---|---|---|
| Admin subcategory create / rename / delete | **already implemented** — backend, dashboard API and UI | `routes/admin.ts` POST/PATCH/DELETE `/subcategories`; `admin/src/api/categoriesApi.ts`; `CategoriesPage.tsx` wires rename and delete |
| Admin notifications | **already implemented** (manual, broadcast, audience) | `routes/admin.ts` `/notifications`, `/notifications/broadcast`; `NotificationsPage.tsx` |
| Franchise images | **obsolete by decision** (§64.2, anime without images) | `FranchisesPage.tsx` has no image field |
| Najaf zone fees | **owner data, not a defect** — seeded at the governorate fee, editable in «التوصيل» | migration `015_delivery_zones.sql` |
| Kurdish | 527/527 strings provisional, 0 native-reviewed — needs a human reviewer | `docs/localization/status.json` |
| «Misleading subcategory/product test» | **not reproduced**; the closest is a weak `[200, 409]` assertion in the governorate delete test (noted, not changed) | grep + run of the category/subcategory/product suites |
| FK index audit | 18 FKs without a *leading* single-column index, all covered by composite indexes for the real query patterns → **no migration** | catalog query on the migrated schema |
| Push-notification delivery | **out of scope by decision** for this phase | — |

## 68.2 Commerce and security defects fixed (backend + dashboard)

All changes are additive: every new field/header is optional, so the installed Flutter app and cached
dashboard bundles keep their exact previous behaviour.

| # | Defect (before) | Fix | Commit |
|---|---|---|---|
| P1-1 | The product edit page resent `stock` from page load on every save; the server wrote it as an absolute value → an order approved meanwhile had its deduction erased (**oversell**), and a stale value fired false «عاد إلى المخزون» notifications | optional `expectedStock` compare-and-set under the existing row lock → 409 `STOCK_CHANGED` before any write; the dashboard sends stock only when the field changed | `176d3b7` |
| P1-4 | Re-registering a phone whose request was still pending **overwrote the pending password** → anyone knowing the number set their own password, then the admin approved the real owner's WhatsApp check | a pending resume never writes the password; decision re-made under a row lock; bcrypt only when a password is written | `b40d538` |
| P1-2 | No idempotency on `POST /api/orders`: a retry after a lost response got `EMPTY_CART`, and any refilled cart produced a **second order** | optional `Idempotency-Key` (migration 083: key + fingerprint on the order row, partial unique index per user). Same key + same payload → the committed order, 201, `Idempotency-Replayed: true`; different payload → 422 `IDEMPOTENCY_KEY_REUSED`; the cart lock opens the transaction so concurrent duplicates wait and replay | `216706c` |
| P1-3 | The submit was bound only to unit prices: a line added from another device, a quantity or zone-fee change, a different destination or a lost discount passed silently between review and submit | `checkout-quote` returns `lines`, `issues`, `fingerprint`; `POST /orders` accepts optional `expectedQuote`, recomputed from the values about to be persisted → 409 `QUOTE_CHANGED` before any write | `51b32ed` |
| P1-5/6 | Every limiter keyed on `req.ip`: behind a server-side website all shoppers would share one bucket (the 300/15 min global limit would close the site). The API bound all interfaces | signed shopper IP (`X-OG-Client-IP` + HMAC `X-OG-Client-Signature`, ±60 s, `BFF_SHARED_SECRET` ≥ 32 chars; unsigned/forged/stale → `req.ip` exactly as before). Every limiter keys on `ipKeyGenerator(clientIp(req))`. `HOST` defaults to `127.0.0.1` in staging/prod (Docker sets `0.0.0.0`; compose publishes on host loopback); invalid `HOST` or short secret fails boot | `5a42448` |

## 68.3 `web-store/` — the customer website

New Next.js 16 app (`9c1ebc1`; `web-store/README.md`): Arabic, `dir="rtl"`, mobile-first from 320 px. `/` **is the
catalog** — no landing/welcome page, no hero, **no character artwork** (only product images from the API;
the app's assets are untouched). Routes: `/`, `/categories`, `/c/[id]`, `/p/[id]`, `/search`, `/cart`,
`/checkout`, `/orders`, `/orders/[id]` (with «تأكيد الاستلام»), `/login`, `/register` and
`/forgot-password` (account **requests** approved by the admin — no SMS/OTP), `/account`, 404, error.

- **Same data as the app:** the real API supplies catalog, the shared server cart, quotes and orders.
  The website never computes a total; cash on delivery; no customer cancellation (rejection with a
  reason stays the admin's action).
- **BFF:** the browser talks only to `/bff/*` on its own origin. The API JWT is sealed (AES-256-GCM) in
  `__Host-og_session` (HttpOnly, Secure, SameSite=Lax), minted fresh at every login; admin accounts are
  refused (`WEB_CUSTOMERS_ONLY`); mutating routes require `Origin == SITE_ORIGIN`; `returnTo` is
  path-only; an allowlist of customer endpoints — nothing proxies arbitrary API paths, `/api/admin` is
  unreachable. An expired session redirects to «سجّل الدخول» with the page to return to.
- **Per shopper end to end:** every API call — catalog reads included — is made per request with the
  shopper's signed IP and is never stored in Next's fetch cache, so each shopper has their own API
  limits (R1 in 68.5). Link prefetching is off (`components/Link.tsx`), so a page view costs what the
  page reads — one to three API calls, like a screen in the app (R2-1 in 68.5).
- **Checkout:** submit carries `Idempotency-Key` (a lost response still yields one order) and
  `expectedQuote` (a changed cart gets `QUOTE_CHANGED` and a re-review). The reviewed lines are shown.
- **Headers:** per-request nonce CSP (`src/proxy.ts`), `X-Frame-Options: DENY`, `nosniff`,
  `Referrer-Policy`, `Permissions-Policy`, COOP; no `X-Powered-By`. HSTS is left to nginx.
- **Hydration gate:** buttons stay disabled until hydrated and credential forms are `method="post"`, so
  an early tap neither does nothing nor puts a password in a URL.
- **CI:** new `web-store` job (`npm ci`, typecheck, lint, unit tests, build).

## 68.4 Verification (observed in this run)

| Stack | Check | Result |
|---|---|---|
| Backend | `tsc --noEmit` | clean |
| Backend | full `vitest` (local test DB) on the final head `beb856b` | **94 files / 1735 passed**, exit 0 (baseline on `d3fd23c`: 90 / 1692; before the review fixes: 94 / 1727) |
| Backend | red-before-fix | admin-stock-cas 3/6 red · auth-security 2 red · order-idempotency 6/9 red · checkout-quote-binding 6/8 red (2 compatibility guards) · rate-limits: 3/7 fail with the key reverted to `req.ip` (mutation check). Review fixes, run against the previous commit: process-lifecycle + rate-limits 3 red, auth-security 2 red (approval / rejection injected between read and lock), order-idempotency 1 red; second round: auth-security 2 red (rejection inside the lock → the rejected password logs in; approval inside it → `deadlock detected`), rate-limits 1 red |
| Dashboard | `tsc -b` · `vitest` · `oxlint` · `vite build --mode prod` (final head) | clean · **35 files / 258 passed** (247 + 2 + 4 + 5; the 9 stale-form cases red on their previous commits) · 7 warnings, all pre-existing (§66.6), none in changed files · built |
| Web store | `npm ci` · typecheck · lint · `vitest` · `next build` | exit 0 · clean · clean · **10 files / 41 passed** (10 red on the commit before the first review fixes) · built (all routes dynamic, proxy registered) |
| Web store | Playwright vs production build + real dev API/DB (re-run after both review rounds) | **18/18 passed**: one shopper (one IP) viewing 42 pages scrolled to the bottom — no prefetch request, no failed page; 8 widths (320, 360, 390, 414, 768, 1024, 1280, 1440 px) × every public and signed-in page — no horizontal overflow, touch targets ≥ 44 px, no CSP violation, no app artwork, catalog first; purchase flow incl. a **lost response → exactly one order** and a **post-review cart change → `QUOTE_CHANGED` → re-review → order**; CSRF 403 (foreign/`null`/missing Origin), admin/API paths 404, admin login refused, off-site `returnTo` → `/` (incl. dot-segment forms), a cross-site hit on the «session expired» route keeps a valid session, deny-all CSP under `/bff/`, cookie flags, no JWT in HTML, nonce on every script, per-shopper login limit end to end |
| Web store | live per-shopper catalog limit (dev API with `RATE_LIMIT_GLOBAL_MAX=30`, random searches through the site) | shopper A: 30 × 200, then error pages; shopper B on the same web server: 200 on every page |
| Web store | screenshots 320 px and 1280 px | reviewed by eye — layout, Arabic text, amounts on one line |
| Web store | `npm audit --omit=dev` | **0 vulnerabilities**; full tree: 5 high, all in the dev-only `eslint-config-next` → `@next/eslint-plugin-next` → `fast-glob` → `micromatch` → `braces` chain (lint tooling, not shipped; the suggested fix is a downgrade to v14 — not applied) |
| Repo | secret scan of committed files | 0 hits |

**Not verified here:** real phones/tablets (browser emulation only — see 68.7), the Flutter app (no SDK
in the session; it sends neither new field and is unaffected by construction), staging/production,
nginx, a Docker image build (no daemon), and real-interface binding (the sandbox forces every bind to
loopback; evidence is the requested address in the boot log plus the config tests).

## 68.5 Independent security review of this branch — and what it changed

A read-only review in four dimensions (web session and redirects; BFF surface, CSP and caching; signed
IP, limits and boot; orders, stock and registration), each finding re-examined by a separate verifier
told to refute it, with scratch reproductions (pure functions, the real `createApp()`, the real
dashboard page). Findings and outcome:

| # | Finding | Verdict | Outcome |
|---|---|---|---|
| R1 | Catalog reads went to the API **unsigned** and through Next's fetch cache, so every cache miss counted against **one** API bucket — the web server's own address. One visitor at ~1 request / 3 s (random searches, unknown product ids) made every other shopper's uncached pages fail with 429; ordinary traffic on ~10 hot keys could trip it alone | **high** (found by two reviewers, both confirmed) | **fixed** `0c55bd6` (its per-view cost completed in `d832c1c`, R2-1): every API call is per request, `no-store`, with the shopper's signed IP. Live: global limit 30 → shopper A 30 × 200 then error pages; shopper B on the same web server 4 × 200 |
| R2 | `safeReturnTo` checked only its input: `/.//evil.example` normalises to `//evil.example` — an off-site redirect after login (phishing) | medium, confirmed | **fixed** `0c55bd6` (the result is checked too; e2e covers 4 encodings) |
| R3 | Admin stock compare-and-set compared the **live** query with a form built at mount: a reconnect, reopening a product after an approval, or reopening it after one's own save wrote the stale stock and passed the check | medium, confirmed (+ the own-save path found by the verifier) | **fixed** `fb9c938`, completed in `ec3cfcf` (R2-4, R2-5): the form and `expectedStock` always come from the same frozen draft; `STOCK_CHANGED` writes the current stock into the field |
| R4 | `register` kept two decisions made before its row lock: an approval in between let an unauthenticated request write its password onto the now-active account; a rejection in between opened a new request on the rejected applicant's password | low, confirmed | **fixed** `4bdffa7` (re-decided under the lock), completed in `5cde685` (R2-2) |
| R5 | A pending registration keeps the **first** registrant's password — the mirror of the old "last writer wins" flaw | low, confirmed | **open decision** (68.8) |
| R6 | `GET /bff/session/expired` signed out anyone a link sent there | low | **fixed** `0c55bd6` (drops the cookie only when the API rejects the token) |
| R7 | Signed IP headers reaching an API without `BFF_SHARED_SECRET` were dropped silently | low | **fixed** `287bce7` (throttled warning) |
| R8 | Custom limiter keys switched off express-rate-limit's proxy-misconfiguration checks | low | **fixed** `287bce7` (one warning per process) |
| R9 | A failed bind printed «running» and exited 0 | low (verifier) | **fixed** `287bce7` (exit 1) |
| R10 | Random searches grew `.next/cache/fetch-cache` without bound | low (verifier) | **fixed** by R1 (nothing is fetch-cached) |
| R11 | `?sort=constructor` broke catalog pages | low | **fixed** `0c55bd6` |
| R12 | The idempotency fingerprint ignored `expectedQuote` | low | **fixed** `4bdffa7` (fingerprint unchanged when the field is absent) |
| R13 | The site signs whatever `X-Real-IP` it receives; safety depends on an nginx site config the repo does not ship | plausible, low | **documented**: `web-store/README.md` has the nginx block that overwrites both headers; the site config itself is deployment work (68.6) |
| R14–R18 | GCM accepted 4-byte tags · `SITE_ORIGIN` not required in production · HTML under `/bff/` had no CSP · another customer's order showed the error page (403) · compose did not pin `HOST` | info | **fixed** (`0c55bd6`, `287bce7`) |
| R19 | A signed IP header can be replayed for ±60 s by whoever sees the web → API hop | info | **documented**: that hop must be loopback or TLS |
| R20 | Migration 083 holds `ACCESS EXCLUSIVE` on `orders` across two scans | info | **accepted**: milliseconds at this store's volume; `CONCURRENTLY` would need a change to the migration runner |

Every first-round fix has a test that fails on the previous code: web 10, API 3 + 3, dashboard 4.

### 68.5.1 Second round — review of the fixes themselves

The same method applied to the fix commits (`0c55bd6`…`4bdffa7`), told to look for incomplete fixes,
regressions and new defects; verifiers re-ran each claim against the old and the new code.

| # | Finding | Verdict | Outcome |
|---|---|---|---|
| R2-1 | R1's fix had a blind spot: Next prefetches every `<Link>` that scrolls into view, and each prefetch is a server render. A listing view cost **11–32 API calls** charged to the shopper (measured 23–32 at 1280 px), so about a dozen listings exhausted 300 / 15 min for that shopper and everyone on their IP (app included) | **high**, confirmed | **fixed** `d832c1c`: every link goes through `components/Link.tsx` with `prefetch={false}` (guard test). Verifier's own builds against a stub enforcing 300 / IP: 42 views on `4bdffa7` → failures from view 21; on HEAD → 0 failures, 63 calls, 1–2 per view, 0 prefetch requests |
| R2-2 | R4's fix was incomplete: reject did not take the user lock, so a rejection inside registration's lock window still opened a request on the rejected password | low, confirmed | **fixed** `5cde685` (approve and reject lock the user first) |
| R2-3 | Approve and a concurrent re-registration locked in opposite orders and deadlocked (40P01 → 500) | info — **pre-existing** (reproduced on `9c1ebc1` and `4bdffa7`) | **fixed** `5cde685` (one lock order: users, then requests) |
| R2-4 | Admin: `expectedStock` still came from the live query — the error «إعادة المحاولة» button or an invalidation moved it while the field stayed old | medium, confirmed | **fixed** `ec3cfcf` (the form's starting draft, stock baseline and `optionsLoaded` are frozen per editor) |
| R2-5 | Admin (regression in `fb9c938`): the page-level form survived a product-id change; a jump through the browser's history list showed product B's values on A's page, and saving overwrote A | medium, confirmed | **fixed** `ec3cfcf` (the whole editor is keyed by id) |
| R2-6 | Admin: a re-read after `STOCK_CHANGED` flipped `optionsLoaded` for a product activated elsewhere → the next save sent `options: []` and deleted its options | low — pre-existing | **fixed** `ec3cfcf` |
| R2-7 | Admin: a late `STOCK_CHANGED` after leaving re-created the cache entry; the re-read replaced a value typed meanwhile | low | **fixed** `ec3cfcf` |
| R2-8 | Proxy diagnostics: the `trust === true` branch was dead (`TRUST_PROXY=true` already fails boot); one shared flag let a reset connection silence the real `TRUST_PROXY=false` warning; any client can trigger the missing-secret line before the site exists | info | **fixed** `5cde685`, `beb856b` (branch removed, one flag per problem, message says the header may come from any client; still one line per 10 min) |
| — | A hop count larger than the real proxy chain (e.g. `TRUST_PROXY=5` behind one nginx) is not warned about | info | **documented**: the same limit as express-rate-limit's own check; set `TRUST_PROXY=1` behind the one nginx |

Each second-round fix again has a test that fails on the previous commit: API 2 + 1, dashboard 5. The
prefetch fix's e2e (`budget.spec.ts`) was not run against the old build here — a temporary edit to
re-enable prefetching was refused by the session's permission policy; the verifier's 42-view run on
`4bdffa7` above is the red evidence.

Checked and found sound by the reviewers (with evidence in their runs): `safeReturnTo` against 2,693,613
generated inputs on three origins (0 off-site or unstable results); React `cache()` shares nothing
across requests; every upstream call is signed (including `generateMetadata` and route handlers); 2000 of
2000 cookies sealed before the GCM change still open; the «session expired» route cannot loop and HEAD
behaves like GET; `next build` with an empty environment; the idempotency fingerprint is byte-identical
without `expectedQuote`; a web retry after a lost response always replays.

## 68.6 Before the website can go live (not done in this phase)

1. Run migration **083** before deploying the API (catalog-only; the previous release ignores the
   columns).
2. API env: `BFF_SHARED_SECRET` (≥ 32 chars, different per environment); `HOST` per `deploy/README.md`.
3. Web env: `API_INTERNAL_URL`, `MEDIA_ORIGIN`, `SITE_ORIGIN=https://otakugalaxystore.com`,
   `SESSION_SEAL_KEYS`, the same `BFF_SHARED_SECRET`. `npm start` listens on 127.0.0.1:3000 only.
4. nginx (a web-store site config does not exist in `deploy/nginx/` yet): overwrite `X-Real-IP` **and**
   `X-Forwarded-For` with `$remote_addr` (block in `web-store/README.md`), `www.otakugalaxystore.com` → 301
   `https://otakugalaxystore.com`, HSTS once HTTPS is verified. With Cloudflare in front, `real_ip` for
   Cloudflare's ranges first — otherwise every shopper is one Cloudflare address.
5. Backups and restore drill for the database (still open from the earlier audit).

## 68.7 Manual real-device QA checklist

Run on the deployed HTTPS domain (the `__Host-` cookie needs HTTPS):

1. **Small phones** — iPhone SE (Safari) and a 360 px Android (Chrome): `/` opens on products; no
   sideways scroll on any page; Cairo/Tajawal render; amounts («30000 د.ع», Western digits as in the app) stay on one line.
2. **Keyboard** — login, register and checkout: the phone field opens the numeric pad; the focused
   field and «تأكيد الطلب» are not hidden by the keyboard; iOS does not zoom on focus.
3. **Purchase** — sign in with a real customer, add a product with options and one without, check out
   to a governorate with zones and one without: the order appears in the app on the same account
   (shared cart emptied) and in the dashboard with the right option, zone fee and total.
4. **Lost connection** — enable airplane mode right after tapping «تأكيد الطلب», restore, tap again:
   exactly one order in the dashboard.
5. **Changed cart** — keep checkout open on the phone, add an item from the app, then submit on the
   phone: «تغيّر ملخّص طلبك» and the new total, then a successful order.
6. **Session** — after logout, the browser back button shows no account data; an expired session
   returns to «سجّل الدخول» and then to the same page.
7. **Account requests** — register and «نسيت كلمة المرور» create requests the admin sees; approval lets
   the customer sign in; an admin number is refused on the website.
8. **Desktop** — Chrome, Safari, Firefox, Edge at 1280/1440 px.
9. **Accessibility** — VoiceOver/TalkBack read the Arabic labels and buttons; system text size at its
   largest does not break the layout.
10. **Slow network** — throttled 3G: images load lazily without layout jumps.

## 68.8 Deferred and open

- **Server-side sessions / logout revocation** — the API has no per-token revocation; logout drops the
  cookie (password change or suspension still revokes every token). Needs its own approval (auth model).
- **Cart `optionValue` is not validated** against the product's options (pre-existing, outside this
  diff): a product with options can be ordered with none, or with free text. Queued as a separate
  task; not changed here because the app's format could not be verified without the Flutter SDK.
- **Open decision — who owns a pending registration (R5).** The admin verifies the phone's owner on
  WhatsApp, but nothing ties that person to whoever typed the password. Before this branch the last
  submission's password won (anyone knowing a pending number could replace it); now the first one wins
  (someone must register a number *before* its owner, and the owner must then register too and confirm).
  Both are closed only by binding the request to the person verified — e.g. a short request code shown
  after submitting, which the admin asks for on WhatsApp — a product-flow change for the owner to
  decide. Recovery is phone-bound either way (forgot-password → admin sets a new password, which revokes
  every token).
- A shopper over the API limit sees the generic error page; a dedicated «حاول بعد قليل» page would be
  kinder (cosmetic).
- Carrier NAT: the API's per-IP limits (`RATE_LIMIT_GLOBAL_MAX`, 300 / 15 min) are shared by everyone
  behind one carrier address — app and site alike (pre-existing for the app). Watch real 429 rates after
  launch before raising it.
- Flutter adoption of `Idempotency-Key` and `expectedQuote` (a later app release).
- nginx/Cloudflare `real_ip`, backups; optional DB `lock_timeout`/`statement_timeout`.
- Kurdish native review; Kurdish on the website (later, by decision).
- Najaf real zone fees (owner data); product image licensing.
- Push-notification delivery (deferred by decision).

# STEP 69 — INTEGRATION OF THE THREE HISTORIES · RUNBOOK ISOLATION (R-17) · «COMING SOON» UNPRICED PRODUCTS · TWO-PIECE PRICE (2026-10-24)

Branch `integration/step-68`, made from local `dev` @ `e3def17`. It has small local commits and is
pushed to `origin/integration/step-68` at the owner's request. There is no PR, no merge and no
deployment; `origin/dev`, `staging` and `prod` are unchanged (`d3fd23c` / `73a2736` / `64c09bb`).
Every result below was observed in this session against a throwaway PostgreSQL 16 container that
starts empty and is migrated only. No server, staging or production database was touched.

## 69.1 Integration — one history from three

Three histories had split from `origin/dev` `d3fd23c`:

- **local `dev`** — 56 commits that existed only on this machine: STEP 67 analytics and FCM,
  migrations 071–082;
- **`claude/clever-brown-b00tod`** @ `4bfaefb` — the web store, idempotency and quote binding;
- **`claude/compassionate-mayer-61v1pc`** @ `25d1fb0` — cart option validation.

`integration/step-68` merges both cloud branches into local `dev`.

- **Renumbering:**
  - The cloud migration `071_order_idempotency.sql` became `083_…`. The rollback suite pins 071–080
    to ten files, and 071 was already taken.
  - The cloud spec's «STEP 67» became STEP 68.
- **Not recoverable anywhere:** the cloud session's own integration commit (`744767a`), its STEP 68,
  its `session-handoff.md`, and its old deploy §12. The work they described was rebuilt by
  auditing the files the cloud branches actually shipped.
- **Merge drift fixed:** `OrderData.withIdempotencyKey` dropped `loyaltyGiftActivated`. It is fixed
  and covered by a regression test, which was shown red without the fix.
- **A dashboard test that was already red on the cloud branch:** antd keeps a help node in the DOM
  while it leaves. The assertions now ignore leaving nodes.

## 69.2 R-17 — staging and production runbooks cannot touch each other

`deploy/README.md` was rewritten under these isolation rules:

- **Separate checkouts:** `/srv/otaku-galaxy-staging` and `/srv/otaku-galaxy`.
- **Compose:** `-p staging` / `-p production`, with `ENV_FILE`, `HOST_PORT` and `IMAGE_TAG`
  all required (staging 4001, production 4000).
- **PM2:** each app has its own `cwd`, and there is a web-store app per environment (3001 / 3000).
- **Every block** is a `( set -e … )` subshell that first checks the branch.
- **Clean environment:** migrations and PM2 run under `env -i`, and compose runs `build api migrate`.
- **TLS:** the certificate is issued before nginx is enabled, and a failed `nginx -t` rolls back.
- **Web store:** it fails closed when `API_INTERNAL_URL` is missing in production.

The guard is `backend/tests/deploy-runbook.test.ts`, with 13 static tests. It caught 20 of 20
mutations, and the unchanged runbook passes. Two independent review rounds were run, and their
findings are fixed. §13, the web store on staging, stays «لا تُشغَّل» until it has run once on a
real server.

## 69.3 Feature A — announced before its price («قريباً — السعر يُعلن لاحقاً»)

**Owner decision (2026-10-24):**

- A price that is not set yet is **NULL, never 0**. Zero is a price; reading NULL as 0 would sell
  the product for free.
- The catalog hides unpriced products from any client that does not opt in with
  `X-OG-Unpriced: 1`. The web store and the dashboard opt in. Installed apps parse `price ?? 0`,
  so they must never see one.

| Layer | Behaviour |
|---|---|
| DB (084) | `products.price` is nullable. `products_previous_price_needs_price` rejects a «was» price when there is no price. Order prices (`order_items.price`) are unchanged |
| Catalog | `pricedOnly()` filters home, list, discover, search, detail, favorites and franchise counts unless the request opts in. Admin lists always include unpriced products |
| Cart / quote / order | Cart add → 409 `PRODUCT_NOT_PRICED`. If the price is withdrawn after the add: the displayed cart drops the line, sync reports it, the quote lists the issue `PRODUCT_NOT_PRICED`, and create refuses the whole submit before any write |
| Dashboard | The switch «السعر يُعلن لاحقاً» sends `price: null` and clears «سعر قبل الخصم» and «سعر قطعتين». Tables show «يُعلن لاحقاً», never «0 د.ع» |
| Web store | Sends `X-OG-Unpriced: 1` on every call. Card and product page show «قريباً — السعر يُعلن لاحقاً» with no add-to-cart and no stock state. Checkout names the issue |

## 69.4 Feature B — «قطعة بـ٤٠٠٠، قطعتان بـ٧٠٠٠»

**Owner decision (2026-10-24):**

- The pair price is an optional field the admin sets per product. It covers two pieces of the
  **same product**, even with different options. Products without it keep their current pricing.
- Pairs repeat: each pair is charged the pair price and a leftover piece the unit price
  (3 = 11,000; 4 = 14,000).
- Birthday and level discounts apply to the resulting products total, as today.

**Database (085):**

- `products.pair_price`, with the CHECK `products_pair_price_offer`:
  `pair_price IS NULL OR (price IS NOT NULL AND pair_price >= price AND pair_price < 2 * price)`.
  So every stored value is a real offer, and no line can be negative.
- Changing the unit price later also goes through this CHECK. A new price that makes the old pair
  price no offer is refused with `INVALID_PAIR_PRICE`, not accepted silently.
- `order_items.pair_price` is a snapshot. Existing orders are NULL and are never recomputed.

**One function: `domain/orderPricing.ts` `pairPricedLineTotals`.**

- A product's pieces are counted across its cart lines in the order they were added (`createdAt`,
  then `id`). The saving (2 × price − pair price) goes on the line that completes each pair: red
  then blue = 4,000 + 3,000.
- The cart (`listItems`, `listAllItems`, `listItemsForCheckout`), the checkout quote and order
  creation all call it. Order creation calls it inside the transaction, on the same product read it
  validates. `products_total` = Σ `line_total`, as before.
- No amount is ever read from the client. The quote fingerprint already covers `productsTotal`, so a
  pair-price change between review and submit → `QUOTE_CHANGED`.

**Stock is unchanged:** it is still deducted only when the admin approves, by quantity, under row
locks. A rejection while pending is a no-op; a rejection after approval restores the stock.

**What each surface shows:**

| Surface | Change |
|---|---|
| Dashboard | Form field «سعر قطعتين», checked against the price (≥ price, < 2 × price). It shows what the customer pays: unit / two / three pieces and the saving. Product, offers and low-stock tables show it. Order lines carry «عرض قطعتين» when the line total is below price × quantity |
| Web store | Product page: «قطعتان بـ… بدل …». The card names the offer. Cart lines show the **server's** line total and «عرض قطعتين». Order detail tags the line |
| Flutter app | `CartItem.lineTotal` is the server's `lineTotal` (cart and order snapshot); it falls back to price × quantity only for a line with no server total. The app shows no offer label yet (that needs new ar/ckb strings) |
| Analytics | Gross sales already come from `products_total` and per-product sales from `line_total`, so they are net of the saving. The saving itself is not reported as a separate figure |

## 69.5 Verification (observed in this session)

Backend tests ran on a throwaway `postgres:16-alpine` container that started empty and was
migrated only, as CI does.

| Suite | Result |
|---|---|
| Backend, full | First run 2037 / 2038: the one failure was the exact shape of a quote line, updated for the additive `pairPrice` field. After the review fixes: **2040 / 2040**, including the performance-audit `[POOL]` tests that failed under CPU load earlier in the session |
| `pair-price.test.ts` | 12 / 12. Five code mutations each caught (creation total, quote total, cart totals, order-item snapshot, pair price in `expectedPrices`); the unchanged code passes |
| `unpriced-products.test.ts` | 10 / 10, including deferred restock notices (red without the guard) |
| `migration-rollback.test.ts` | Up → down → up through 085 |
| Dashboard, full | 369 / 370. The failure is the known load-timing `ProductEditPage` case, which passes 22 / 22 three times when run alone. `ProductForm.pricing.test.tsx`: 10 / 10 |
| Web store | 51 / 51. Two mutations caught (header dropped; add-to-cart shown for an unpriced product). `tsc`, `eslint` and `next build` pass |
| Flutter, related files | 127 / 127. `pair_price_line_total_test.dart`: 3 / 3, red when the server line total is not mapped |
| Flutter, full | 1998 passed, 4 skipped, 17 failed. The failures are `api_integration` ×11 (it needs a live API on :4000; none was running, by design) plus exactly the six recorded as failing before this work on dev `9fe61f3`: character_art, character_art_placement, empty_states_centered, responsive_layout, sorani_review_queue ×2 |

**Browser check against a local API on its own throwaway database:**

- Without the header the API omits the unpriced product; with `X-OG-Unpriced: 1` it returns it
  with `price: null`.
- At 320 px:
  - the unpriced product's card and page show «قريباً — السعر يُعلن لاحقاً», no price figure and
    no add area (the signed-out priced page shows «سجّل الدخول للإضافة إلى السلة»);
  - the pair-priced page shows «قطعتان بـ7000 د.ع بدل 8000 د.ع».
- There is no horizontal scroll at 320, 768 or 1440 px.
- The database refused a pair price below the unit price (`products_pair_price_offer`).

**Not checked in a browser:**

- the dashboard form and tables (component tests only);
- the web store's cart and checkout, which need a signed-in shopper (covered by the API
  integration tests).

### Independent review (read-only agent, after the commits)

No path sells an unpriced product, treats NULL as 0, or pairs across products. The review's
findings were checked against the code, and all four are fixed:

| Finding | Check | Fix |
|---|---|---|
| **The app could not detect a pair-price change between review and submit.** It sends `expectedPrices` (unit price only), not `expectedQuote`, so removing an offer let the order save at 8,000 after the customer reviewed 7,000 | Confirmed in `orderService.create` and `order_data.dart` | `expectedPrices[].pairPrice` (optional; `null` = no offer) is compared when sent → 409 `PRODUCT_PRICE_CHANGED`. The app sends it from the cart line. Older apps don't send it and stay unchecked (§69.6). The idempotency fingerprint is unchanged for requests without it. The test fails without the check |
| **The `084` rollback was not atomic under `psql -f`.** When `SET NOT NULL` failed on NULL rows, the constraint was still dropped and the migration record deleted | Reproduced on a throwaway database: the old script left `constraint 0, record 0` with the NULL price still there | Both `084.down` and `085.down` now run inside `BEGIN … COMMIT`. On the same data the new script leaves everything unchanged. Deploy §14 gives the `ON_ERROR_STOP=1` command |
| **«عاد للتوفر» went out for an unpriced product** (restock while «قريباً»), and the subscriptions were consumed | Confirmed in `restockService.stockReturned`, which has two callers | `stockReturned` does nothing while the price is NULL, and the subscriptions stay. An admin save that announces a price on a product in stock notifies them once. The test fails without the guard |
| The app's review screen did not treat `PRODUCT_NOT_PRICED` as a cart conflict | Confirmed | Added to `_isCartConflict`, which returns the customer to the synced cart |

## 69.6 Open

- **Owner decision — installed apps and pair prices (UNRESOLVED).** Current app releases
  have two gaps with a pair price:
  - they compute cart lines locally (price × quantity), so they show 8,000 for a pair the server
    charges 7,000;
  - they do not send the reviewed pair price, so an offer change between review and submit goes
    unnoticed.

  Either raise «أدنى إصدار مدعوم» to the release with this STEP's Flutter changes before setting
  any pair price in production, or accept both gaps for older apps (deploy §14).
- **Missing displays.**
  - The Flutter app shows no «قطعتان بـ…» label; that needs new ar and ckb strings.
  - Analytics has no separate figure for the pair-offer saving.
- **Not done on a real server:**
  - the staging runbook, including §13, the web store on staging;
  - migrations 083–085 on staging.
- **`next dev` agent files.** Next 16 `next dev` writes `web-store/AGENTS.md` and `CLAUDE.md` on
  every run; `agentRules: false` in `next.config` would stop it (owner's call).

# STEP 70 — APP UPDATE POLICY FROM THE DASHBOARD · PAIR PRICE AND INSTALLED APPS · BROWSER VERIFICATION (2026-10-25)

Branch `integration/step-68` (worktree `.claude/worktrees/step-68-integration`), on top of `c04064f`.
Local commits only: nothing pushed, merged or deployed, and no migration.

## 70.1 Owner decisions (2026-10-25, chosen in chat)

- **Update policy fields.** The STEP 64 model (on/off, minimum, one link) gains «أحدث إصدار» and a
  mode, optional or mandatory. Builds below latest but at or above the minimum get a dismissible
  prompt, once per version. There is still no admin message (the app's own ar/ckb wording) and no
  build-code field: versions compare as semver on `versionName`.
- **Pair price vs installed apps.** Try a server-authoritative fix first; if the installed app
  cannot show the server's pair total safely, use the minimum-version gate. Result: §70.3.

## 70.2 App update policy

**Backend** (`services/appVersionService.ts`, `utils/playStoreUrl.ts`, `validators/franchises.ts`):

- New `store_settings` keys: `app_update_mode`, `app_latest_version`, `app_update_revision`. A
  key/value table needs no migration. An empty mode, as saved before STEP 70, reads as mandatory,
  so an existing block keeps blocking.
- The link must be our app's Google Play page: `https`, host `play.google.com`, path
  `/store/apps/details`, exactly one `id` from the three flavor ids. It is stored canonical. A test
  pins the id list to `android/app/build.gradle.kts`, and the same rules exist in the web store
  (`app-link.ts`), the dashboard and the app (`store_url.dart`).
- The public config stays "no block when in doubt". An enabled policy with a non-Play link, an
  unknown mode or an invalid version publishes `updateMode: none`. A minimum is required for
  mandatory, latest for optional, and minimum ≤ latest is checked on write.
- **Publish:** `PATCH /admin/settings/app-version` (permission «الإعدادات»), one transaction:
  - lock the revision row;
  - a stale `revision` returns 409 `APP_UPDATE_POLICY_CHANGED`;
  - write the keys;
  - write an audit row (`settings.app_version_updated`) with the full policy snapshot. An audit
    failure rolls everything back.

  Omitted fields keep their stored values, so `{enabled:false, revision}` (rollback) always
  succeeds. A save that changes nothing is a no-op.
- `GET /admin/settings/app-version` returns: the saved policy, the effective config, the reason
  if any, who changed it and when, and the last 10 snapshots.
- `GET /catalog/app-version` is `Cache-Control: no-store`. The per-process 30 s cache is cleared on
  save.
- The 426 middleware is unchanged: it blocks only the effective mandatory minimum.

**Dashboard:** a new section «تحديث التطبيق» (`/app-updates`, same «الإعدادات» permission); the
card leaves «إعدادات المتجر». The page has:

- status: what apps see now, the revision, last change, and «إيقاف السياسة»;
- the form, with the package id shown and a warning when it is not the production id;
- a live preview using the app's Arabic strings (a test reads `app_strings.dart`);
- the affected version ranges;
- a confirmation before every publish (danger wording for mandatory);
- history with «استعادة هذه القيم»;
- the workflow card, stating that nothing is published on Google Play.

**App:** it reuses `ForceUpdateGate`, so there is no second update system.

- `OptionalUpdatePrompt` floats over the live app; a `GlobalKey` keeps the router mounted.
  «لاحقاً» or a scrim tap dismisses it and is persisted per latest version.
- Mandatory is unchanged and never shows the prompt.
- `openStoreListing` opens only a trusted store link; anything else shows
  «رابط التحديث غير متوفر». A failed launch, or a `PlatformException`, shows «تعذّر فتح المتجر».
- A check that did not reach the server retries at 15 s, 30 s, 1 min, 2 min, then every 5 min.
- Cherry-picked `ceda7bc` (gate race: a 426 during an in-flight check is no longer lost).

## 70.3 Pair price and installed apps — the server cannot fix the old display

The pre-STEP 69 app code (`e3def17`, builds report `1.0.0+1`):

- maps `unitPrice` from the cart line to `product.price` (`cart_repository_impl.dart:94`);
- shows `price × quantity` on cart, order-data, review and order lines (`cart_item.dart:18`) and
  ignores `lineTotal`;
- echoes `unitPrice` in `expectedPrices` (`order_data.dart:76-78`);
- flags any `unitPrice` change between syncs as «تغيّر السعر» (`cart_sync.dart:75`).

A server-sent "effective unit price" (7,000 / 2 = 3,500) would fix the sum but fails in four ways:

- the CA-14 check compares `expected.unitPrice !== unitPrice` exactly, so the order fails with 409
  `PRODUCT_PRICE_CHANGED`;
- the price-changed banner fires on every quantity change;
- two option lines get different effective prices (4,000 + 3,000) under one product id;
- old and new builds cannot be told apart.

`pair-price.test.ts` («تطبيق 1.0.0 المثبَّت…») pins each fact. The old client sees 8,000 and is
charged 7,000. An admin pair-price change reaches `lineTotal` without a release, but not the old
display. Both "effective" bodies get 409. The gate's 1.0.0 → 426 / 1.1.0 → 200 and the rollback are
covered too.

**Path taken: the minimum-version gate.** No mandatory update was added only for this mismatch:
the gate is the release order in deploy §14, and nothing is enforced automatically.

The release order:

1. Build the STEP 69–70 app above 1.0.0.
2. Publish it on Play and verify it.
3. Publish a mandatory minimum from «تحديث التطبيق».
4. Only then set pair prices.

A warning beside «سعر قطعتين» says the same. The app also shows «قطعتان بـ{price}» on product
detail.

**Limit of the gate (re-verified 2026-10-25, STEP 71):** the gate blocks only a *present*
`X-App-Version` below the minimum; an absent header passes by design
(`middleware/app-version.ts`, asserted in `pair-price.test.ts`). The header exists since STEP 64.
App code on `origin/prod` `64c09bb` and `origin/staging` `73a2736` never sends it, so a build made
from either cannot be gated and would show 8,000 for a pair. Today such builds cannot reach a real
server (their staging/prod flavors point at `.example` hosts). Condition added to deploy §14: the
Play build must come from STEP 64+ code, and no pair price is set in production while an older
build is distributed.

## 70.4 Verification

The full record is in `docs/staging/staging-readiness-2026-10-25.md`.

**Tests:**

- **Backend**, full suite on an empty migrated DB: 2066/2067. The one failure, CA-17a, is
  intermittent: 26/26 ×3 and 2/2 ×5 on reruns. Its lock-count barrier is not specific to the
  session under test.
- **Pool safety:** 7/7 ×3. **Quote binding:** 8/8 ×3.
- **Dashboard:** 385/387. The failures are the known `ProductEditPage` load flake, the same at
  `939b20b`. `tsc -b`, `oxlint` and `build:staging` are clean.
- **Web store:** 51/51, with typecheck, eslint and build clean.
- **Flutter:** `flutter analyze` reports no issues (the four test-file issues were fixed). The
  tests leave only the six failures from before this session.

**Mutation checks:** backend 6/6 and Flutter 5/5 killed.

**Real browser** (local throwaway stack):

- **App updates:** validation; mandatory publish with confirmation; read-back; 426 for 1.0.0;
  rollback; restore; two-tab 409; 375/768/1440 px. The rollback button was moved after the
  375 px check.
- **Product form:** pair line plus warning; unpriced saves NULL.
- **Web store:** pair and unpriced pages; register → approve → login; cart 4,000 / 7,000 /
  11,000; checkout 16,000; the order persisted with the same amounts.

## 70.5 Open

- **Staging verdict: NOT READY.** The causes are not STEP 70 code:
  - CI's required Flutter job still has six failures from before this work: character art
    ×2, empty states, responsive button, Sorani queue drift ×2;
  - the staging infrastructure is unprovisioned;
  - CI has never run on these commits.
- **Owner:**
  - push the commits;
  - decide on the six tests;
  - before any production pair price: the pair-aware release above 1.0.0, then the mandatory
    minimum;
  - `agentRules: false` for `next dev`.
- **Not verified:** the Flutter UI on a device, the real Google Play intent and listing, and
  anything on a server.
- **Known limitations:**
  - no per-version install counts;
  - an app that has not reached the server does not know the policy;
  - Android back is not intercepted by the optional prompt (it is dismissible);
  - pre-STEP 64 builds show `latestVersion` as their "required" line;
  - no iOS listing.

# STEP 71 — PRE-STAGING CLOSURE: CI FLUTTER FAILURES · PAIR-PRICE GATE RE-CHECK · STAGING AUDIT (2026-10-25)

Local commits on `integration/step-68` after `e0a3ddc`; nothing pushed, merged or deployed.
Full record: `docs/staging/staging-readiness-2026-10-25.md` («STEP 71 update»).

## 71.1 The six Flutter failures

All six predate STEP 69–70. Five fixes already existed as owner-approved commits on local
branches that never reached `dev`, and were cherry-picked:

- `e18f07a` → `376288f`: character numbers 40/42/44 documented as retired (never committed
  anywhere; owner decision 2026-10-10).
- `220ffe8` → `cfd04b0`: «الأقسام» art back to `top: 0`, as §63.2 documents; `a83fdf9` had
  contradicted it.
- `4672296` → `3c27b6c`: `38.png` restored for the empty collection state (owner decision
  2026-10-10).
- `363b7b8` → `9dd52de`: `AnimePrimaryButton` may take a second centred line inside its fixed
  height; `BoundedText` growth capped by the parent's height (fixes the regression from `9fe61f3`).
  Only the height cap was taken from that branch.
- `2716272` ported as `1fe4c79`: Sorani queue tracks the six level-gift keys (536 keys;
  `native_approved_count` stays 0).

## 71.2 Pair price on 1.0.0

Re-verified against `e3def17`: 1.0.0 cannot display the 7,000 pair total (every total is
`unitPrice × quantity`; `lineTotal` is never read). §70.3 stands. Added there and in deploy §14:
header-less builds (pre-STEP 64, e.g. from `origin/prod`/`origin/staging`) cannot be gated.

## 71.3 Staging audit

- `backend/.env.staging.example` named the old placeholder host; now
  `staging-api.otakugalaxystore.com` like the app and dashboard, guarded by
  `backend/tests/env-templates.test.ts`.
- `order-concurrency-audit` plan test: accepts either id-ordered plan (Sort on id, or forward
  `products_pkey` scan); the planner switches with table statistics in a full run.
- `performance-audit` purge hook 120 → 300 s (`7dbde63`): an overrunning purge kept a pooled
  client busy and failed the five Phase C pool checks. Final full run on a fresh DB: 2069/2069.
- Android staging release APK builds locally (debug-signed; only the staging API host compiled in).
- Open, needs the owner: staging server/DB/DNS/TLS/secrets; staging dashboard and web-store
  hosts (undecided); the first CI run on these commits; web-store as a required check.

**Verdict: NOT READY FOR STAGING** (environment and CI, not code).

# STEP 72 — MIGRATION 086: BACKUPS RESTORE WITH THE SEARCH INDEXES (2026-10-25)

Branch `fix/search-fold-schema-qualified`, from `origin/dev` `7ffacb1`. Code commit `24097d7`.
Local commits only: nothing pushed, merged or deployed, and 086 is applied to no real server.

## 72.1 The defect

In the pre-staging migration rehearsal (2026-10-25), `pg_restore` of a real backup failed on two
indexes only, `idx_products_search_ar_trgm` and `idx_products_search_ckb_trgm`:
`ERROR: function search_fold(text) does not exist`.

- `pg_restore` runs with `search_path = ''`. `pg_dump` qualifies everything it writes itself, but
  the **body** of a SQL function is stored text.
- The 066 helpers `product_search_text_ar` and `product_search_text_ckb` called `search_fold`
  unqualified. `CREATE INDEX` inlines them, so the body was parsed with the empty path.
- Effect: every backup from every environment taken before 086 restores without the two search
  indexes, or stops entirely with `--exit-on-error`. No other test saw it: they all run with the
  application's search path.

## 72.2 The fix (`086_search_fold_schema_qualified.sql`)

- `CREATE OR REPLACE` of both helpers with the 066 bodies verbatim, except `public.search_fold(...)`.
  Same signatures, `RETURNS TEXT`, `LANGUAGE sql`, `IMMUTABLE`, `PARALLEL SAFE`. The 066 comments,
  grants and dependent indexes stay attached.
- **No `SET search_path`** on the functions: a SQL function with `SET` is not inlined, and search
  would lose its trigram index.
- 066 is not edited (it is recorded in every environment). Forward-only; no table or data change.
- `CREATE INDEX IF NOT EXISTS` for both indexes (the path for restoring a pre-086 backup), then
  `REINDEX` of both. The catalogue is small; the write lock on `products` is brief.
- Checked and left unchanged (`pg_depend`): these two indexes are the only objects that depend on
  our functions. `franchise_search_text` (025) is not indexed and calls only `pg_catalog`.
  `search_like_pattern` (064) calls `search_fold` at query time with the application's path, not
  during a restore.
- Rollback: `backend/scripts/rollback/086_search_fold_schema_qualified.down.sql`, one transaction.
  It loses no data but **brings the defect back**.
- Operators: deploy §16 covers applying, rollback, a read-only check, and restoring a pre-086 backup
  (exactly two expected errors → apply 086 → both indexes rebuilt).

## 72.3 Verification (observed in this session)

Throwaway `postgres:16-alpine`, started empty and migrated only, `CI=1`.

| Suite | Result |
|---|---|
| `migration-086-dump-restore.test.ts` | 6 / 6. Function attributes (`public.search_fold` only, no `proconfig`, `IMMUTABLE`/`PARALLEL SAFE`); both helpers under `search_path = ''` and `pg_catalog` give the same Arabic and Sorani folding as under the app path, including the Kurdish → Arabic fallback; real `pg_dump -Fc` → `pg_restore --exit-on-error` into an empty DB, both indexes valid; the repo's real search uses each language's trigram index on the restored DB |
| Mutation: rollback script applied, 086 withheld | 6 / 6 red with `function search_fold(text) does not exist`, the rehearsal's error. The rollback script applied cleanly |
| Search and migration files (kurdish, anime, admin-products, public-search-escape, migration-rollback, migration-fresh-chain) | All pass; `migration-rollback` discovers `086.down` itself |
| Backend, full | **2075 / 2075**, 0 skipped |
| `npm run typecheck`; `tsc` over `src` + the new test | Clean |

A first full run had 22 failures in `config-fail-closed`, `migrate-entry-point` and
`process-lifecycle`: the worktree's `node_modules` symlink was removed mid-run, so child processes
could not resolve `tsx`. With the symlink restored (lockfile identical, 0 package mismatches): 25 / 25,
then the full run above.

## 72.4 Open

- **Not done on a real server:** 086 on staging and production; a restore rehearsal with
  `--exit-on-error` on a backup taken after 086.
- Backups taken before 086 still need the deploy §16 path.
- `anime-search.test.ts` leaves a «One Piece Test» franchise linked to a product in the test DB.
  The 086 test asserts containment, not an exact count, so it does not depend on file order; the
  leak itself is not fixed.

# STEP 73 — STAGING REMEDIATION: HERO, CATEGORIES ART, OPTIONAL KURDISH, MANUAL DATES, UNPRICED IN THE APP (2026-10-26)

Branch `fix/staging-remediation` from `origin/dev` `64636fd`. Owner decisions of 2026-10-26, taken
after a read-only Staging audit. They supersede the earlier STEPs named below.

## 73.1 Decisions

| Topic | Decision | Supersedes |
|---|---|---|
| Home hero | No built-in hero. The card renders only for an active hero banner; no banner = no card and no reserved space. No invented title/kicker for a text-less banner; no substitute character when its image fails. | The `heroNewSeason`/`heroNewCollection` fallback and `VisualSlots.homeHero` (29) |
| Banner art | Stays uncropped (`BoxFit.contain` inside the r·(1−1/√2) inset box). A waist-up look comes from a pre-cropped upload, not runtime cropping. | — (confirms STEP 62 / STEP 64 §17) |
| Categories character (39) | Starts below the status bar and ends at the first category card (scaled with its aspect, max width 110). The header gradient still uses the status-bar area. | STEP 63 «الأقسام» row (art in the status-bar area), commit `cfd04b0` |
| Kurdish content | Optional everywhere a `*_ckb` column exists: products, options, banners, categories, subcategories, governorates, zones. Arabic stays required where it was. Missing/blank Kurdish → Arabic (unchanged read path). PATCH `null`/blank clears one Kurdish field. No migration. | STEP 61 "Create: all four required" |
| Dates in the dashboard | Typed `YYYY-MM-DD` (and `HH:mm`), calendar optional, Arabic-Indic digits accepted, strict calendar validation. Date-only = Baghdad midnight; date-time = Baghdad time (UTC+03:00, no DST). Wire format unchanged (ISO UTC). | antd `DatePicker` (`YYYY/MM/DD`, browser timezone) |
| Unpriced products in the app | New app builds send `X-OG-Unpriced: 1` and show «السعر لم يُعلن بعد» — no price, no stock state, no add-to-cart. Installed older builds stay protected by the server rule. | STEP 69.3 "installed apps must never see one" (now: builds that cannot render it) |
| Expected availability date | Shown by the same rule on app and web: dated out-of-stock («قريباً يتوفر» + date), or an unpriced product while its date is ahead. Day = Baghdad calendar day. | Web store never showed the date |

## 73.2 Root causes recorded

- **«موسم جديد من عالم الأنمي» after deleting every banner:** not data. `GET /catalog/home` returned
  `heroBanner: null`; `HomeHeroCard` drew built-in copy and character 29.
- **Product on the web store but not in the app:** the product («ععع») had `price NULL`; the
  catalog hides unpriced products from clients without `X-OG-Unpriced: 1`. Its date was irrelevant.
- **Dazai instead of Frieren (Orders empty state, slot 20):** the swap existed only as an uncommitted
  working-tree file since 2026-10-04; every Staging APK bundled Dazai.
- **Banner upload `STORAGE_FAILED`:** thrown only when `storage.save` (mkdir/writeFile under
  `/app/uploads/<purpose>/YYYY/MM`) fails. The errno is only in the container log. A boot-time probe
  now logs `[uploads] NOT writable: purpose=… code=…` per unwritable purpose (server log only).
- **Birthday:** the app accepted 31/4 and 30/2; the server already rejected them in
  `birthdayService` (after the unlock check). The app now checks month length (29/2 valid).

## 73.3 Notifications (unchanged code, state recorded)

In-app notifications work without Firebase. Push is code-complete but unconfigured on Staging:
server `FCM_*` empty, Staging APK built without `FIREBASE_*` dart-defines, dashboard built without
`VITE_FIREBASE_*`. Real delivery has never been proven. Remaining owner steps: deploy/README §11.

## 73.4 Follow-ups after the Staging deploy (2026-10-26)

- **Upload `STORAGE_FAILED` — cause confirmed and fixed on Staging (server-side, no code):** the API
  runs as uid/gid 1000 (`node`); the `staging_uploads` directories down to `<purpose>/2026` were
  `1001:1001 775` (host account `otakugalaxy`, which copied the files in), so `mkdir
  <purpose>/2026/10` failed with `EACCES` for every purpose. Fix: group of those 15 directories set to
  1000 (owner and mode unchanged, not recursive); the boot probe then reported every purpose
  writable, and a dashboard upload preview succeeded. Month directories before 2026/10 keep
  `1001:1001`, so deleting/replacing an older file through the API may still fail.
- **Hero banner image lower (owner):** «move the banner image down about 15%; overlapping the
  card's inner edges is acceptable». `HomeHeroCard.imageDrop = 0.15` — the admin image is painted
  15% of its rendered height below its centred position (`FractionalTranslation`, paint only). The
  art box, its vertical centring (STEP 64 §17), the text-clear rule (2026-10-12) and the card size
  are unchanged; whatever passes the card's bottom edge is clipped by the card. Promo cards and
  character fallbacks are unchanged.

# STEP 74 — PRODUCT COLOUR VARIANTS: OWN IMAGE AND OWN STOCK PER COLOUR (2026-10-27)

Branch `feat/product-color-variants` from `origin/dev` `1572255` (tree = `origin/staging` `8001fc6`).
Owner request 2026-10-27: a product can have several colours; each colour has its own image and its
own stock, tracked independently, and the chosen colour survives cart, checkout and order history.
The binding contract is `docs/staging/color-variants-contract.md`; this section records the
decisions and the evidence.

## 74.1 Decisions

| Topic | Decision |
|---|---|
| Model | New table `product_variants` (migration 087): stable UUID per colour, Arabic name (required, unique per product, case-insensitive), optional Kurdish name, optional `#RRGGBB`, required image, own stock, active flag, sort order. Not a mutable array index. |
| Legacy products | A product is "coloured" iff it has ≥1 variant row. Products without colours behave exactly as before. The migration creates **no** variant and changes **no** stock. |
| Product stock | For a coloured product `products.stock` is derived = Σ stock of its active colours, kept by a trigger in the same transaction, so every existing reader (catalog, stats, restock, inventory snapshot 080, older apps) stays correct. A direct `UPDATE products SET stock` on a coloured product is refused by the database (`products_stock_from_variants`). |
| Stock pool | Variant line → the colour; legacy line → the product. Same rule in cart add, quantity change, cart sync, checkout quote, order create gate, approval deduction and post-approval rejection restore. Buying red never touches blue. |
| Stock lifecycle | Unchanged (2026-09-14): nothing deducted at submit; deducted once at admin approval under row locks (products `ORDER BY id`, then colours `ORDER BY id`); pending rejection no-op; post-approval rejection restores to the same colour once. |
| No substitution | A coloured product without `variantId` → `400 VARIANT_REQUIRED`; a colour of another product → `400 INVALID_VARIANT`; inactive → `409 VARIANT_UNAVAILABLE`; colour stock 0 → `409 VARIANT_OUT_OF_STOCK`. A colour deactivated after it was added, or a colourless line of a product that later got colours, is removed by cart sync and rejects the submit (`VARIANT_UNAVAILABLE`). Older app builds can never be sold a colour they did not choose. |
| Order history | Order items snapshot `variant_id`, colour name (ar/ckb), hex and the colour image in `image_url`. Editing or removing a colour later never changes an order. |
| Dashboard | `variants` on create/edit; edit sends the complete ordered list only when colours changed, each existing colour with `id` + `expectedStock` (`409 STOCK_CHANGED` per colour). With colours, product-level `stock` is refused (`400 STOCK_PER_VARIANT`). A colour left out is deleted if never ordered, else deactivated. First colours on a product held by an open order → `409 PRODUCT_HAS_OPEN_ORDERS`. |
| Price | Unchanged: product-level, server-computed; pair price (085) still counts pieces of the product across colours. |
| Restock notices | Product-level, as before: fire when the product total goes 0 → n (also via a colour). A colour returning while another colour is in stock notifies nobody. |
| Kurdish | Four new server error texts in `errorMessages.ts` are drafts awaiting a native speaker, like the rest of that file. |

## 74.2 Correction recorded (from the 2026-10-27 audit)

§73.4 says deleting/replacing an older upload "may still fail" on month directories before 2026/10.
The code shows otherwise: `storage.remove` is only called by `mediaService` to roll back a file just
written in the current month, and no route deletes stored media. The older `1001:1001` month
directories are therefore harmless; no permission change is needed.

## 74.3 Implementation

| Layer | Where |
|---|---|
| Schema | `backend/src/database/migrations/087_product_variants.sql` (table, derived-stock trigger, direct-write guard, cart key `(cart, product, variant, option)`, order-item colour snapshot); rollback `backend/scripts/rollback/087_product_variants.down.sql` refuses once any colour or coloured order item exists |
| API | `catalogRepo.mapProduct` (`variants` on every product), `cartRepo`/`cartSync.stockPoolKey`, `cartService.addItem`, `orderService` (create gate, quote, `consumeStockOnApproval`, `releaseStockOnRejection`), `adminService.writeProductVariants`, `validators/admin.ts` `variantInput`, `mediaRepo.MEDIA_REFERENCE_COLUMNS` |
| Dashboard | `admin/src/components/VariantsEditor.tsx`, `ProductForm`, `ProductEditPage` (sends colours only when changed, `expectedStock` per colour), `OrderDetailPage` (colour column) |
| Web store | `web-store/src/components/VariantSelection.tsx`, `lib/variants.ts`, BFF cart route forwards `variantId` |
| App | `ProductVariant` entity, `product_color_selector.dart`, `line_color_label.dart`, cart cubit addressed by line id, review screen one card per product; strings `productColor`, `chooseColorFirst`, `colorValue` (Sorani drafts, review queue updated by its generator) |

Review findings fixed before merge: a two-colour name swap (or a rename plus a new colour under the
old name) collided with the unique-name index mid-write — names change in two phases now; checkout
takes `FOR SHARE` on its products so an order cannot slip in while the first colours are added; the
media orphan registry did not know the colour image column; the rate-order screen showed one card
per order line instead of per product.

Known limits: restock notices stay product-level (§74.1); removing the last colour and setting the
product stock are two saves; Kurdish texts are drafts.

## 74.4 Verification (observed 2026-10-27, local, before any merge)

| Suite | Command | Result |
|---|---|---|
| Backend, fresh empty PostgreSQL 16 (CI-like) | `npx vitest run` | 127 files, **2115/2115** (2088 before + 27 in `product-variants.test.ts`) |
| Backend types | `npx tsc --noEmit` | clean |
| Two server processes, shared DB | `ROUNDS=5 CONTENTION=6 npx tsx scripts/oversell-multi-instance.ts` | 0 failures; colour round: 3/6 approvals, red 0, blue 3 untouched, product 3 |
| Dashboard | `npx tsc -b`, `npx vite build --mode staging`, `npx vitest run` | clean, built, 51 files **445/445** |
| Web store | `tsc --noEmit`, `eslint .`, `vitest run`, `next build` | clean, clean, **63/63**, built |
| App | `flutter analyze`; `flutter test --exclude-tags integration` | no issues; **2560/2560** on the final tree |

Not verified: a real device or browser session against a running API, and Staging (not deployed).

# STEP 75 — ONE PRODUCT GALLERY: COLOUR IMAGES + GENERAL IMAGES, PROMPT LOADING (2026-10-31)

Branch `fix/unified-product-gallery` from `origin/staging` `51eae0b` (tree = `origin/dev` `7b8b844`).
Owner request 2026-10-31: every colour's one primary image and the product's general images form
one customer gallery; no image has to be uploaded twice; browsing never chooses a colour; option
images must not appear only after a tap. Supersedes the STEP 74 / PR #12 rule "the chosen colour's
image leads the gallery". Binding rule: `docs/staging/color-variants-contract.md` §5a.

## 75.1 Root causes (reproduced before the fix)

| Symptom | Cause |
|---|---|
| A colour's image appears only after tapping the colour (app) | The gallery contained only the *chosen* colour's image (PR #12 rule); unchosen colours were never in it and their image was never requested. A request recorder on the product page showed only `front.png` requested on open; `red.png` first requested at the moment `red` was tapped |
| The image shows a blank/placeholder after choosing a colour (app) | The gallery was keyed by its first image, so choosing a colour destroyed and rebuilt it; the colour image's download started only then |
| Other images blank while swiping (app) | `PageView` builds only the visible page, so the next image was requested only when the swipe reached it; and `loadingBuilder` gets `null` progress before the first byte, so the slot was empty (not even the placeholder) while waiting for the server |
| Admins re-uploaded colour images as general images | Cards, lists and link previews used `images[0]` only — a coloured product without a general image showed an empty card |
| Web store | Same gallery rule (chosen colour only); otherwise images load promptly (thumbnails render all) |

API and data were correct: `images` (by `sort_order`) and `variants[].imageUrl` (by `sortOrder`)
are both returned. No migration, no API change, no data touched.

## 75.2 Fix

| Surface | Change |
|---|---|
| App | `productGalleryImages(images, colours:)`; `ProductImageGallery` keeps its state, `focusImage`/`focusRequest` move it to a chosen colour (jump when far), precaches the two neighbours; `ProductPhotoSlot` uses `frameBuilder` (placeholder until the first frame); `Product.coverImage` for cards and rows |
| Web store | `galleryImages(images, colours)`, `coverImage`, `colourImageIndex`; `ProductGallery` filters inactive colours itself, focuses the chosen colour, labels colour images by name; `ProductCard` and `og:image` use the cover |
| Dashboard | «الصور العامة» card with a hint; new «معرض المنتج كما يراه الزبون» preview (`customerGallery`): order, colour/general tags, duplicate general image reported (never removed), inactive colours counted; product list thumbnail uses `productCover` |

## 75.3 Image cache measurement (app, flutter test with real 2400×2400 PNG bytes)

| Gallery | Precache all (first attempt) | Neighbours only (shipped) |
|---|---|---|
| 30 × 2400²: requests on open / extra downloads after visiting every page / peak RSS | 30 / 28 / 930 MB | 2 / 0 / 438 MB |
| 6 × 2400² | 6 / 5 / 470 MB | 2 / 0 / 433 MB |
| 30 × 1024² | 30 / 29 | 2 / 0 |

Open limit (pre-existing, STEP 74): a colour **without** `colorHex` shows its image in a 24 px chip,
decoded at full size — 6 such colours = 6 full-size downloads on open (+176 MB measured). Proposed,
not implemented: decode the chip at its display size (`cacheWidth`), at the cost of one separate
download when that colour's gallery page is shown.

# STEP 76 — WEB STORE: FULL CUSTOMER PARITY — SCOPE, BACKEND GAP ANALYSIS, ROADMAP (2026-10-31)

**Status:** specification only. No code, migration or deployment in this step. Implementation starts
stage by stage, each after the owner approves it.

**Owner decision (2026-10-31).** This replaces the STEP 68 web-store README list "Not included yet:
profile and password editing; favourites, reviews and points". The web store must be a **fully
functional** store. Important customer interactions must not stay exclusive to the mobile app.

Binding rules:
- One system per domain. The web store calls the same API services as the app; there is no second
  loyalty, review, notification or inventory system.
- No UI-only demonstrations: every control on the web performs the real API action.
- No invented rules. Reward rules, point values, discount eligibility and notification behaviour
  come from the backend.
- Missing backend capability is built in the backend through `dev → staging → prod`.
- Checkout is **unchanged**. Delivery address and phone are never prefilled from previous orders.
- Staging and development only, until the normal release.

## 76.1 Required features and the backend that already exists

Audited on `origin/dev` `3ace371`. The "Backend" column is what exists today. The app column names
the Flutter feature that already uses the same endpoints, which is the behaviour the web must match.

| # | Feature | Backend today | App counterpart | Web work | Backend work |
|---|---|---|---|---|---|
| 1 | Ratings | `products.rating`/`review_count` maintained by moderation (migration 050); `sort=rating` (`catalogRepo` `p.rating DESC NULLS LAST, p.review_count DESC`) | product cards, product detail | Add `rating`/`reviewCount` to the web `Product` type. Show both on cards and the product page; keep the sort | none |
| 1 | Approved reviews (read) | `GET /catalog/products/:id/reviews`, approved only, public | product detail reviews | Review list on the product page | **open:** the list has no `LIMIT` (`reviewsRepo.listApprovedForProduct`). Paginate before it grows |
| 1 | Submit and resubmit reviews | `POST /reviews` (owner only, order `COMPLETED`, product in the order, one per user and product `uq_reviews_user_product`), `PATCH /reviews/:id` (only while `rejected`, conditional update), `GET /reviews`, `GET /reviews/find`; photos via `POST /uploads` with `purpose=review`, `assertOwnedPhotos` (uploaded by the caller); moderation by admin with a mandatory rejection reason; points +1 comment / +5 flat for photos (max 5), capped per order (`reviewPointsForOrder`) | `reviews/` (RateOrderScreen), order detail «قيّم طلبك» keyed on `reviewableProductCount` | From order detail and «تقييماتي»: rating, comment, photos, resubmit after rejection, pending/approved/rejected state with the reason | none. **Needs a BFF upload proxy** (§76.3) |
| 2 | Favourites | `GET/POST /favorites`, `DELETE /favorites/:productId` (server-side, so the same list on every device) | `favorites/` (FavoritesCubit loads the list from the server) | Toggle on the product page, «المفضلة» page | **small (B1):** the product read has no `isFavorite` for the viewer (`favoriteRepo.isFavorite` exists, unused). Add viewer flags to `GET /catalog/products/:id` when authenticated (`optionalAuthenticate` is already on `/api/catalog`) |
| 3 | Points, level, rewards | `GET /points` returns balance, activity (ledger), ladder, level, next level, progress and rewards in one call; `POST /points/rewards/:levelKey/claim`: balance read on the server, `REWARD_LOCKED`, idempotent (repeat returns the same row), row and notification in one transaction; discount reserved `FOR UPDATE` inside order creation and consumed once; gifts linked by a partial unique index; ledger has no stored balance (balance = `SUM`) | `points/` (Galaxy Points screen, explainer text) | Points page: balance, level and progress, ladder, activity history, rewards with state (locked, unlocked, claimed, consumed or delivered) and a claim button; result message from the API | none |
| 4 | Birthday | `GET/POST /birthday`: unlocked only after the first **received** order (`BIRTHDAY_LOCKED`); **set once, never changed** (`BIRTHDAY_ALREADY_SET`, conditional insert); day validated per month (29 Feb allowed, no year stored); discount once per store-calendar year (`birthday_discount_usage` unique `(user_id, used_year)`), applied by the server quote and order | `birthday/` | Account section: locked, set-once form, saved date, "used this year" status | **D1:** admin-only correction with an audit entry (`PATCH /api/admin/customers/:id/birthday`, permission `birthdays`) |
| 5 | Profile | `PATCH /auth/me` (username, gender, avatar, preferredLanguage); avatar must be the caller's own upload (`assertOwnedAvatar`) | `account/`, `settings/` | Edit name, gender and avatar. The web never sends `preferredLanguage` (Kurdish on the web is later; it drives the app's and notifications' language) | none. Avatar uses the BFF upload proxy |
| 5 | Password | `PATCH /auth/me/password`: wrong current password → **400** `INVALID_CURRENT_PASSWORD` (not 401); bumps `token_version` (every older token, the app's included, stops working) and returns `{token, user}` | `change_password_usecase` saves the new session | Form; the BFF **re-seals `__Host-og_session` with the returned token** in the same response | none |
| 6 | Notifications inbox | `GET /notifications` (`{items, unread}`), `POST /notifications/:id/read`, `POST /notifications/read-all`, `POST /notifications/:id/opened` (tracking, only when enabled in `/catalog/settings`). Rows are written by real backend events only | `notifications/` | Inbox with unread state, mark one and mark all as read, links to the order or product | none |
| 6 | Push to the browser | `device_tokens.platform` already accepts `web`; the FCM v1 sender sends `webpush` headers; `push_outbox` with preferences checked at send time; `GET/PATCH /notifications/prefs` | app uses FCM via dart-defines | Service worker, Firebase JS messaging, permission prompt, register/unregister through the BFF, preferences in settings | **Deferred (D2).** B3: customer device tokens are not bound to a session. A token left after logout on a shared browser would push the previous customer's notifications. Mirror the admin rule (migration 082): expire with the session, remove at logout. Also needs a Firebase project (FCM Gate 1) |
| 7 | Restock alerts (product) | `POST /restock-subscriptions` (refused when in stock `PRODUCT_IN_STOCK`; `FOR SHARE` against the stock-return race; repeat-safe `alreadySubscribed`), `DELETE /restock-subscriptions/:productId`, `GET /restock-subscriptions/mine`; alert sent and subscriptions consumed by `restockService.stockReturned` on every 0→n path (admin save, approved-order rejection), deferred while unpriced (084) | `restock/` | «أعلمني عند التوفر» on out-of-stock products, my subscriptions list, cancel | none for whole products. B1 adds the viewer's subscription state to the product read |
| 7 | Restock alerts (colour) | **Not supported.** Subscriptions are per product only; `stockReturned` fires only when the product's **total** stock goes 0→n. A colour that is sold out while others are in stock cannot be subscribed to, and its return triggers nothing | — | Per-colour button | **B2:** migration (nullable `variant_id`, uniqueness per user+product+colour), subscribe validation against the colour's stock and activity, a colour-level `stockReturned` called from every path that raises a colour's stock from 0 (admin colour stock, rejection release), colour name in the alert text (ar + ckb templates), admin «طلبات التوفر» per colour. The app keeps working on product-level subscriptions |
| 8 | Theme | not a backend concern | app follows the system | Follow the device by default; manual light/dark kept in an `og_theme` cookie, read on the server (no inline script, CSP unchanged) | none |

## 76.2 Rules the web must not change

- **Rewards are thresholds, not purchases.** Reaching `requiredPoints` unlocks a level's reward;
  claiming it **does not deduct points** (`loyaltyRewardsService`). The ladder is fixed in
  `domain/galaxyPoints.ts`: 100 → 3 % (cap 5,000), 250 → gift 5,000, 400 → 5 % (cap 10,000),
  600 → gift 10,000, 800 → 10 % (cap 20,000), 1,000 → gift 25,000.
- **Earning:**
  - 5 points per 10,000 IQD of products after discount, delivery excluded. They are awarded when
    the order is received (`order_received`; there is no separate flat award).
  - Per approved review: +1 for a qualifying comment and +5 flat for photos (at most 5 photos),
    within a per-order review cap.
- The web shows these from `GET /points`; it never computes eligibility or amounts.
- **Birthday is set once** and cannot be edited by the customer or the dashboard.
- **Reviews:** only for products in the customer's own completed order; one per product; only a
  rejected review can be edited; photos must be the caller's own uploads.
- Points, rewards and the birthday discount are applied only by the server quote and order
  (`orderDiscounts` + `priceOrder`); the web's checkout already shows them from the quote.

## 76.3 Web-store platform work shared by several features

- **BFF routes:** one allowlisted handler per new customer endpoint, through `handleBff` (Origin
  check, session, API errors passed through). Still no generic proxy and nothing under `/api/admin`.
- **Session re-seal:** a helper that writes a new sealed cookie from an API `{token, user}` (password
  change) or updates the stored display name (profile edit).
- **Upload proxy:** `POST /bff/uploads` streams one image to `POST /api/uploads` with the session
  token. Requirements:
  - a hard body cap equal to the API's limit, enforced before buffering;
  - same-origin only;
  - `purpose` limited to `review` and `avatar`;
  - the API stays the only type authority (magic bytes);
  - returns the stored `/uploads/…` ref only.

  It needs a security review and e2e coverage: CSRF, oversize, a non-image labelled as an image,
  anonymous.
- **API budget:** every page stays at one to three API calls (STEP 68 R1/R2-1). Per-user state is
  read once per page (B1), not once per card.

## 76.4 Roadmap (one PR each, in this order)

| Stage | Content | Depends on | Size | Tests |
|---|---|---|---|---|
| W1 Foundations | Dark and light tokens (AA in both, tested), logo and icons (byte copies), shared navigation with active state, loading skeletons, strings module, **theme (feature 8 complete)** | — | M | contrast unit test, logo SHA test, e2e widths in both themes, no CSP violation |
| W2 Components | Button, Field, Card, Alert, Price, LineItem, AmountSummary, PageHeader, EmptyState; no behaviour change | W1 | M | same e2e, same API call counts |
| W3 BFF platform | Session re-seal helper, upload proxy, BFF route conventions | W1 | M | unit tests; e2e CSRF and anonymous for every new route; oversize and mislabelled upload |
| B1 Backend | Viewer flags on the authenticated product read: `isFavorite`, product and colour restock subscription | — | S | API tests: anonymous gets no flags; another customer's state is never visible; flags match after toggling from a second token (cross-device) |
| W4 Catalog | Ratings on cards and the product page, approved reviews list, rating sort kept, pagination label, search query kept, contact links from `/catalog/settings` | W2 | M | e2e: displayed rating equals API value; sort order equals API order |
| W5 Favourites | Toggle on the product page, «المفضلة» page | W3, B1 | S | e2e: add on the web → `GET /favorites` with a second token (the app) sees it, and the reverse; remove; inactive product gives the API error |
| W6 Account | Profile (name, gender, avatar), password change with re-seal, birthday, points and rewards page with claim | W3 | L | e2e: password change keeps the web session and makes the old token 401; wrong current password stays signed in; birthday locked, set, second set refused; double claim gives one redemption; locked reward refused; balance equals the ledger sum |
| W7 Reviews | Rate from order detail (reviewable products), photos, resubmit after rejection, «تقييماتي» | W3, W6 | L | e2e: not-completed order refused; second review refused; foreign photo ref refused; admin approval → rating on the product and points in the ledger |
| W8 Notifications inbox | Inbox, read and read-all, links, unread count on the account page | W2 | M | e2e: notification created by a real event (order status change, reward claim) appears; read state shared with a second token |
| B2 Backend | Colour-level restock subscriptions and alerts (migration 088) | B1 | L | API: subscribe refused for an in-stock colour; duplicate is a no-op; colour 0→n alerts only that colour's subscribers; product-level subscribers still alerted on total 0→n; rejection release path; race test like CA-17a |
| W9 Restock | «أعلمني عند التوفر» for a product and a colour, my subscriptions, cancel | B1, B2 | M | e2e: subscribe, admin restock → notification in the inbox, subscription consumed |
| B3 + W10 Web push | Session-bound customer device tokens (backend), service worker, permission prompt, preferences | W8, **Firebase project** | L | device registration bound to the session; logout removes it; preferences honoured at send; real delivery only after Firebase exists |
| W11 Hardening | Real-device checklist §68.7, a11y pass, 429 page, image sizes | all | M | manual sign-off on staging |

Gates on every PR: backend `vitest` (fresh DB) and the admin-route completeness ratchet;
web typecheck, lint, vitest, build, Playwright (8 widths, budget spec); no merge or deploy without
owner approval.

## 76.5 Owner decisions (final, 2026-10-31)

These supersede the earlier answers recorded in the audit report.

| # | Decision |
|---|---|
| D1 | **Birthday correction is admin-only.** A customer sets the birthday once, under the existing rules (after the first received order, `BIRTHDAY_LOCKED`, `BIRTHDAY_ALREADY_SET`). Only an admin with the `birthdays` permission may correct a saved birthday. Every correction writes an `admin_audit` entry recording the old and new day/month. The annual discount rule is unchanged: `birthday_discount_usage` stays unique per `(user_id, used_year)`, so a correction can never grant a second discount in the same year. |
| D2 | **In-site notifications inbox now; browser push deferred.** Push stays a future phase after Firebase registration, FCM integration, a session-bound device-token lifecycle and logout isolation (B3). |
| D3 | **Colour-level restock in the backend and on the website now; app UI later.** The app keeps product-level subscriptions. Those must keep working unchanged. |
| D4 | **Collections are excluded** from the first website release. The app's collections are untouched. |
| D5 | **Favourite state only on the product page and the favourites page.** There is no per-card or per-listing favourite read. |

Deferred, recorded as future work:
- browser push and FCM (B3 + W10);
- website Collections;
- the app UI for colour-level restock alerts.

Release path for this work: feature branches → PRs into `dev`, with CI running on PRs into `dev`
from this step → promotion PR `dev → staging` → Staging deployment with the existing compose
mechanism (`deploy/README.md`, `docs/staging/staging-store-deploy-plan.md`). There is no
Production change.

# STEP 77 — ONE LEVEL REWARD PER ORDER, NUMERIC AVAILABILITY DATES, OPTION KINDS (2026-10-31)

Branch `fix/rewards-options-dates` from `origin/dev` `3ace371` (tree = `origin/staging` `ac06dd6`).
Owner request 2026-10-31. Migrations `089_one_level_reward_per_order.sql` and
`090_product_variant_kind.sql` (`088` is taken by the unmerged local branch
`feat/web-parity-backend`, which also calls itself "STEP 76"; this entry is numbered after it).

## 77.1 Level rewards and discounts — rules

| Rule | Behaviour | Where |
|---|---|---|
| One level reward per order | The oldest claimed, unused level reward (discount **or** gift) is the order's only level reward; every other unlocked/claimed reward stays available for later orders | `loyaltyRewardsService.levelRewardForOrder` / `pickLevelReward` |
| No level discount with the birthday discount | On a birthday order the birthday discount applies; the level discount is **skipped, not consumed** and the next claimed reward (e.g. a gift) may apply instead | same |
| Gift + birthday | Allowed (a gift is not a discount) | same |
| Preview = create | The checkout quote and order creation call the same selection; preview locks nothing | `orderService.orderDiscounts` |
| Redemption is final at order creation | Selection, `FOR UPDATE OF r` on the customer's open rewards, consumption/gift link and order insert are one transaction; any failure rolls back and releases the reward. A created order keeps its reward even if rejected later (unchanged BR-32 / CA-12). No online payment exists (cash on delivery), so there is no payment event | — |
| Gift identity in the quote fingerprint | `levelGiftId` enters the fingerprint only when a gift is attached (old fingerprints unchanged) | `orderPricing.quoteFingerprint` |

**Precedence (birthday over level discount) — owner decision 2026-10-31: the birthday wins.**
The request forbade combining them without saying which wins; the owner confirmed the implemented
rule after review. Implemented: the existing documented order
(`fitProductDiscounts`: birthday first because it lapses with its day, the level reward never
expires — §40.9), so no entitlement is lost. The non-combination itself **changes** BR-09/BR-34
(both used to apply to one order) by the owner's explicit request of 2026-10-31.

```
CONFLICT: birthday discount vs level discount on the same order
  Requirement doc: owner request 2026-10-31 — "a level discount cannot be combined with a birthday
                   discount"; which one applies is not stated
  Code/migration:  loyaltyRewardsService.ts pickLevelReward — birthday applies, level discount
                   skipped and left open (`if (birthdayApplies) continue`)
  Test:            level-reward-exclusivity.test.ts — «يوم الميلاد ⇒ خصم الميلاد وحده…»;
                   discount-rounding/cart-sync/contract-closure/domain-integrity updated to it
  History:         BR-09/BR-34 (both stacked) superseded by STEP 77; precedence inferred from
                   fitProductDiscounts (§40.9)
  Status: current — owner decision 2026-10-31 («Birthday wins»), recorded before merge to dev
```

## 77.2 Root causes fixed

| Symptom | Cause |
|---|---|
| One order consumed a level discount, a level gift and the birthday discount together | `orderDiscounts` reserved the oldest discount and `reserveGiftForOrder` the oldest gift independently, and both were added to the birthday discount |
| A legacy gift delivered by hand could ride on a new order | "open gift" = not linked to an order; a gift fulfilled before migration 081 has no link, so it was re-attached (`fulfilled_at IS NULL` now required) |
| A gift already attached to an order showed «جاهزة» on the levels screen | the reward view had no "in an order" state; `inOrder` and `status` (`locked`/`available`/`claimed`/`inOrder`/`completed`) added |
| The gift was invisible on checkout step 1, the order detail screen and the web store | only the review screen rendered `loyaltyGiftActivated` |

Migration 089 (database backstop): trigger `trg_orders_one_level_reward` (raises check_violation
`orders_one_level_reward` when a row is inserted or its `loyalty_discount` /
`loyalty_gift_redemption_id` is written with both set) and unique `consumed_order_id` per redemption.
A trigger, not a CHECK: a CHECK — even `NOT VALID` — is re-checked on every UPDATE, so an older order
that already carries both rewards could no longer change status (independent review, STEP 77).
Rollback: `backend/scripts/rollback/089_one_level_reward_per_order.down.sql` drops the trigger,
its function and the index, one transaction, no data touched.
Verified: the new suite `level-reward-exclusivity.test.ts` (first 12 tests) fails 8 against
`origin/dev` and passes with the fix; concurrency, idempotent replay and preview were already safe
(the concurrent-submit test is serialized by the cart row lock, so it does not exercise the reward
lock itself). A 13th test proves an older order with both rewards still changes status.
Open (pre-existing, CA-12 territory): a gift linked to an order that is later rejected stays linked
(`status: inOrder`); the app no longer says «ستصل مع طلبك» on the rejected order, but what happens to
that gift is an owner decision. Deleting an order would reopen its gift (the gift analogue of the
042 discount trap); orders are not deleted by the application.

## 77.3 Wording

`مزيّة` → `ميزة` in customer- and admin-visible strings only (app strings, glossary term, server
messages and their Kurdish map keys, dashboard labels, localization queue); comments, migrations
and test titles unchanged.

## 77.4 Availability date `YYYY-MM-DD`

The expected restock date is shown as `YYYY-MM-DD` (zero-padded, Western digits) on the product
page, the restock button, the web store and the restock notification body, in both languages.
The day is the store (Baghdad) calendar day of the stored instant — unchanged semantics: the
dashboard stores the chosen day as Baghdad midnight. A malformed date shows no date (web).
No migration, no API change.

## 77.5 Option kinds (migration 090)

The colour-variant system (one image and one stock per option) also represents designs and sizes.
`products.variant_kind` ∈ `color|design|size` (default `color`; existing products unchanged) names
the picker for the customer («اللون» / «التصميم» / «المقاس»); `order_items.variant_kind` snapshots it
(NULL = colour, every older line), so a later change never relabels an order. `color_*` columns and
`colorName*` fields keep their names (older apps work and show «اللون»). The free-form
`product_options` stays: it is the only multi-dimension, stock-less mechanism.
Rollback: `backend/scripts/rollback/090_product_variant_kind.down.sql` drops both columns, one
transaction; it refuses while any product or order line has a kind other than `color` (dropping
the column would silently relabel designs and sizes as colours). Both scripts are covered by
`migration-rollback.test.ts` (up → down → up schema fingerprint); the 090 refusal by
`product-variant-kind.test.ts`.
Kurdish strings for the new kinds are agent drafts (`NEEDS_NATIVE_REVIEW`).
Open: server messages `VARIANT_REQUIRED` / `VARIANT_UNAVAILABLE` / `VARIANT_OUT_OF_STOCK` still say
«اللون» (clients prevent the first; the others are rare) — neutral wording is a follow-up.

# STEP 78 — PRIVACY POLICY AND ACCOUNT DELETION (2026-10-31)

**Status:** implemented on branch `feat/account-deletion-privacy` (based on `origin/dev` `824fead`).
Not merged, not deployed. Migration **091** (089/090 are reserved by STEP 77, PR #21).

**Owner decisions (2026-10-31):**

| # | Decision |
|---|---|
| E1 | A confirmed deletion request is carried out **immediately**, in one transaction. There is no admin review queue. |
| E2 | Orders are kept **whole**, including the delivery phone, the address and everything else on the order row. |
| E3 | Deletion is **refused while an order is in progress**: any status except `COMPLETED` or `REJECTED` blocks it (`409 ACCOUNT_HAS_ACTIVE_ORDERS`). |
| E4 | **No fixed retention period** exists yet for retained records. The policy says so instead of inventing one. |

Unchanged rule: no SMS and no OTP (see the admin-managed accounts decision).

## 78.1 Identity verification

`POST /api/auth/me/delete {password, reason?}` requires all of the following:
- a valid session (`authenticate`: token signature, `token_version`, active account);
- the password typed now (bcrypt compare, `400 INVALID_CURRENT_PASSWORD` like `changePassword`);
- `accountDeletionRateLimiter`: 5 attempts per account per hour.

Everything is re-checked under `FOR UPDATE`:
- A password change or session revocation between the check and the lock refuses with `401 SESSION_REVOKED`.
- Two concurrent requests produce one deletion; the other gets 401.

Locks are taken in the same order as checkout (cart, then user), so an order racing the deletion either:
- commits first and blocks the deletion, or
- finds its cart deleted (`EMPTY_CART`).

Admin accounts are refused (`403 ACCOUNT_DELETION_CUSTOMERS_ONLY`).

No public endpoint takes a phone number for deletion. The website page shows the form only to a signed-in customer, so it reveals nothing about whether an account exists.

## 78.2 What is erased, what is kept

The account row cannot be deleted, because `orders.user_id` is `ON DELETE RESTRICT`. It becomes a **tombstone** instead (migration 091):
- `role = 'deleted'`, `phone = NULL` (the number is free to register again), `username = 'حساب محذوف'`;
- no valid password hash; gender, birthday and avatar are cleared;
- `is_active = false`, `token_version + 1`, `deleted_at`;
- CHECK `users_deleted_shape`.

Every customer query filters on `role = 'customer'`, so the tombstone drops out of customer lists, audiences, statistics and birthdays without per-query changes. `findAuthState` treats it as absent, so its tokens get `401 UNAUTHORIZED` and the app and website end the session.

**Erased** (`accountDeletionRepo.ERASED_TABLES`, plus special cases):
- reviews (product ratings are recomputed by trigger), points ledger, favourites, carts, collections;
- notifications and push outbox, restock subscriptions (product and colour), notification prefs;
- device tokens, daily activity, admin push rows;
- `account_requests` by user **or** by phone, the admin push rows that quote those requests (name and phone in the text), and legacy `verification_codes` by phone;
- loyalty redemptions that were claimed but never used on an order nor delivered (no order to keep them for; otherwise they would sit in the admin gift queue as «حساب محذوف»);
- the `details` of admin audit rows that target the customer (gender, birthday from/to and reason, internal-account reason) — the action, actor and time stay;
- the user's avatar and review `media_files` rows, with their files unlinked after commit.

**Kept** (`RETAINED_TABLES`):
- orders with items and status history (E2);
- `birthday_discount_usage` and `loyalty_reward_redemptions`, which belong to retained orders;
- `account_deletions`: reference `DEL-` plus 10 Crockford characters, optional reason (≤ 500), `retained_orders`, `deleted_at`. It holds no phone or name.

Also kept: admin audit rows, anonymous aggregates, server logs and backups.

After deletion, nothing writes back to the tombstone:
- `userRepo.update` refuses a `deleted` row (401), which covers a profile request authenticated just before the deletion;
- the rating-reminder job withdraws, and «send now» skips, orders of a non-customer;
- an admin message cannot target the tombstone id shown on retained orders.

Locks: cart, then the user's reviews, then the user row. Review moderation locks the review and then inserts points (`KEY SHARE` on the user), so this order avoids a deadlock. Open analytics months are marked dirty.

A guard test reads `pg_constraint`: every FK to `users(id)` must be erased, retained or an admin-actor column. A new table fails the test until its fate is decided.

## 78.3 Website (`web-store/`)

Both routes are public:
- `/privacy-policy`
- `/delete-account`

Both offer Arabic by default and English with `?lang=en`. The rest of the site stays Arabic-only; English exists only on these two pages, for the store listing and its reviewers.

`/delete-account` behaves as follows:
- A visitor sees the explanation and a sign-in button, which returns to the page after login.
- A signed-in customer sees: password, optional reason, an "I understand" checkbox, a second explicit confirmation, then the reference number.
- `POST /bff/account/delete` has a CSRF origin check, needs a session, forwards only `password` and `reason`, and drops the cookie on success.

Footer links to both pages are on every page, and the account page links to deletion. The text lives in `src/lib/legal-content.ts` and is derived from the code. A test pins the retention constants it quotes (30, 60 and 400 days).

## 78.4 App

- **Settings:** the last row of «الحساب» is a red «حذف الحساب». It shows a confirmation saying deletion happens on the website, then opens `https://otakugalaxystore.com/delete-account` in the browser.
- **Login:** a «سياسة الخصوصية» text link under the form opens `https://otakugalaxystore.com/privacy-policy`.

Both URLs are constants in `lib/core/config/public_pages.dart`, matching the Play Console entries. The four new keys have Arabic and draft Sorani (`NEEDS_NATIVE_REVIEW`). The app has no English locale.

## 78.5 Open points (owner)

- **No contact channel stated in the policy:** there is no email, legal entity or postal address; it relies on the store's configured contact links.
- The registration notice mentions «شروط الاستخدام», and no terms page exists.
- **Not verified in production:** Cloudflare in front of production, FCM enabled (`FCM_PROJECT_ID` is empty in the templates), log rotation, and backup retention.
- Retention period for orders (E4).
- Any external courier receiving the address: not in code, not stated.
- The Kurdish strings and API error lines are drafts awaiting native review.
- `PATCH /auth/me/password` has no per-account attempt limit (pre-existing). Someone holding a stolen session can guess the password there, which weakens the deletion limiter's purpose. Rate limiters are in-memory per process, as everywhere else.
- A suspended customer cannot sign in and so cannot self-delete; they must contact the store. This is a product decision.
- The deletion pages are pinned to the production domain in the app, so staging builds open the production pages.
- Account deletion leaves no admin dashboard view of `account_deletions`; it can only be looked up by reference in the database.

# STEP 79 — WEB STORE: DISPLAY IMAGES FIRST, APP PHONE RULE, GOOGLE PLAY PROMOTION (2026-11-02)

**Status:** implemented on branch `feat/web-store-images-phone-play` (based on `origin/dev` `306a41c`).
Not merged, not deployed. **No migration.** The Flutter app's behaviour is unchanged.

**Owner decisions (2026-11-02, in chat):**

| # | Decision |
|---|---|
| G1 | Web-store gallery: the product's own display images (`images[]`, configured order — the first is the main display image) come **before** every variant image. Supersedes STEP 75's "colour images first" for the web store. |
| G2 | The Flutter app is the single source of truth for phone validation; the web store and API follow it. |
| G3 | A Google Play promotion on the public web store, managed from the dashboard (show/hide without deleting, texts, look, destination). Google Play listing only — no APK, no other store. |

## 79.1 Gallery (G1)

- `web-store/src/lib/gallery.ts` `galleryImages`: `images[]`, then the image of every customer-visible variant (by `sortOrder`), each media ref once. A variant image also uploaded as a display image stays in the display image's place; choosing that variant still finds it.
- The product page opens on the main display image. A product with no display image opens on its pre-selected variant, as before. Choosing a variant still moves the gallery to its image.
- Cover (cards, link previews) is unchanged: the first display image, else the first visible variant's image.
- Dashboard preview (`admin/src/utils/gallery.ts` `customerGallery`) shows the web-store order and says that the app still shows variants first.
- **Open:** the app's `productGalleryImages` still puts variants first. Changing it was out of scope.
- The dashboard has no reorder control for display images; their order is the upload/list order, saved as `sort_order` = array index.

## 79.2 Phone (G2)

The rules come from `lib/core/utils/iraqi_phone.dart` and are used identically in login, register, forgot password and checkout:
- field = digits only, Eastern digits converted, at most 11;
- valid = `^07[5-9]\d{8}$`;
- sent as E.164;
- messages «يرجى إدخال رقم الهاتف» / «رقم الهاتف غير صحيح».

The web store copies this rule in `web-store/src/lib/phone.ts`, used by `components/PhoneField.tsx`. The API already enforced the same rule (`backend/src/utils/phone.ts`, migration 037); nothing changed there.

Shared vectors in `test/fixtures/iraqi_phone_vectors.json` are read by the Flutter, web and backend tests.

## 79.3 Google Play promotion (G3)

- Store settings keys `web_app_promo_{enabled,title,subtitle,cta,url,style}` (key/value, no migration). The `banners` table was not reused: its image is mandatory, it has no external-link destination, and every banner is shown in the app's home.
- `PATCH /api/admin/settings` (permission `settings`, audited):
  - the URL must be the production app's Play listing (`officialPlayStoreUrl`);
  - showing the promotion without a URL → `400 VALIDATION_ERROR`;
  - hiding it never fails and keeps the texts and the URL.
- `GET /api/catalog/settings` adds `webAppPromo` (`null` when hidden or invalid), re-validated on read. The app ignores the field.
- Web store: `AppPromoBanner` under the catalog heading on `/`. It is one link opening in a new tab, with no tracking and no artwork.
- **Open:** the listing `https://play.google.com/store/apps/details?id=com.otakugalaxy.otaku_galaxy` is derived from the `applicationId`. As of 2026-11-02 the first AAB had not been uploaded to Play, so the listing is not verified live. Keep the promotion hidden until the owner confirms the URL.

---

# STEP 80 — APP GALLERY: DISPLAY IMAGES FIRST, AS ON THE WEB STORE (2026-11-02)

**Status:** implemented on branch `feat/app-gallery-display-first` (based on `origin/dev` `fadc8d3`).
Not merged, not deployed, no APK built. **No migration, no API change.**

**Owner decision (2026-11-02, in chat):** the Flutter product gallery follows the web store's G1 rule
(STEP 79.1). It supersedes STEP 75's "colour images first" in the app too, so the rule is now the same
on every client.

- `lib/features/product_detail/presentation/widgets/product_image_gallery.dart` `productGalleryImages`:
  `images[]` (the product's own display images, server `sort_order`), then the image of every active
  variant (by `sortOrder`). Each resolved, trimmed media ref appears once. A variant image that was also
  uploaded as a display image stays in the display image's place, and choosing that variant still finds
  it. Empty refs are dropped.
- The page opens on gallery image 1. That is the main display image when one exists. A product with no
  display image opens on its first variant image, as before. The app still has no default variant
  choice.
- Choosing a variant moves the gallery to that variant's image (a jump when it is far). Browsing never
  chooses a variant. The cart still receives only the chosen `variantId`. Price, stock and the variant
  list are untouched: the order is for display only.
- Cover image (`Product.coverImage`) is unchanged.
- **Stale text, not changed here:** the dashboard gallery preview (`admin/src/components/GalleryPreview.tsx`,
  Arabic UI text, and `admin/src/utils/gallery.ts`) and a `[NOTE]` in `web-store/src/lib/gallery.ts`
  still say the app shows variants first. They become wrong once this app build ships. Updating them is
  a separate change that needs the owner's approval.

---

# STEP 81 — GOVERNORATES IN THE MIGRATION CHAIN, NAJAF FEE RANGE, DRAG-AND-DROP CATEGORY ORDER (2026-11-03)

**Status:** implemented on branch `feat/governorates-category-order` (based on `origin/dev` `b7e831a`).

## 81.1 Root cause: Production had no governorates

No migration ever inserted the governorates or their fees. They lived only in `backend/scripts/seed.ts`,
which also seeds the demo catalog and is never run on Production. Production was built from migrations
only (STEP production launch, "Production DB starts empty"), so checkout there had no governorate to
choose. Staging had them only because its database had been seeded.

## 81.2 Approved fees (owner, 2026-11-03, in chat)

Baghdad 5000. Najaf has two zones and no flat fee: «داخل قضاء النجف» 3000 and «خارج قضاء النجف» 4000.
The customer must choose a zone, and the zone fee is the one charged (BR-05, unchanged). Every other
governorate (16) is 6000. These are the values `seed.ts` already had.

## 81.3 Migration `092_governorates_reference_data.sql`

- Inserts any of the 18 that is missing (`ON CONFLICT (name) DO NOTHING`), and inserts Najaf's two zones.
  Existing rows keep their ids. Nothing is deleted.
- Corrects only fees that differ from 81.2, activates any of the 18 (and the two zones) that is inactive,
  and fills `name_ckb` only where it is NULL.
- Najaf's governorate-level `delivery_fee` is left as it is; it is never charged while Najaf has active
  zones. A missing Najaf row is inserted with 6000, the Staging value.
- **Stops instead of guessing.** It raises an error and rolls back when a governorate or Najaf zone exists
  under a spelling that differs only by hamza, ى/ي, ة/ه, a leading «ال», tatweel or spaces (it would
  otherwise create a second «ذي قار» next to «ذيقار»). It also stops when Najaf has a third active zone,
  because that changes the range.
- Touches no order. Every order keeps its own `delivery_fee`, `zone_id` and `zone_name` snapshot (BR-82).
- Running it twice changes nothing. It uses no temporary tables or functions.
- `seed.ts` no longer overwrites an existing governorate or zone fee. It only fills what is missing.

## 81.4 Najaf shows its range

`GET /catalog/governorates` and `GET /admin/governorates` now add `zoneFeeMin` and `zoneFeeMax`: the
range of the governorate's active zones, or `null` when it has none.

- Web store checkout: each governorate option reads «الاسم — 5000 د.ع», and Najaf reads
  «النجف — 3000–4000 د.ع». Zone options show their fee. The summary's delivery row names the chosen zone.
- Flutter checkout: the governorate sheet already showed a zone range. It now reads «3000–4000 د.ع» with
  one currency suffix. The review screen's governorate row shows «النجف — <zone>».
- Prices keep the project format (`priceIqd`, no thousands separator) on every client.

## 81.5 Category order by drag and drop

- `PUT /api/admin/categories/order` `{ ids }` and `PUT /api/admin/categories/:id/subcategories/order`
  `{ ids }`, both under the `categories` permission.
- The list must be exactly the current set: the main categories, or that one category's subcategories.
  An id that is not in the set → 400 `ORDER_FOREIGN_ID`. This includes a subcategory of another parent,
  so nothing is ever moved between parents. A missing id → 409 `ORDER_STALE` (the list changed since the
  page loaded). A duplicate, an empty list or a malformed id → 400. An unknown parent → 404.
- The rows are read `FOR NO KEY UPDATE` and written with a single `UPDATE … FROM unnest(…) WITH ORDINALITY`
  in one transaction. Concurrent saves serialize and one of them wins whole. That lock does not block a
  product insert's FK `KEY SHARE`. Positions are 1..n.
- A new category or subcategory created without `sortOrder` is appended at the end (it used to get 0).
- Dashboard `CategoriesPage`: a drag handle on each category and subcategory row (`components/SortableRows.tsx`,
  `@dnd-kit`). Mouse, touch (150 ms hold) and keyboard (Space, arrows, Space or Escape) all work, with
  Arabic screen-reader announcements. Movement is vertical only, and the dragged row moves into its
  target slot with a dashed outline. The new order is saved as soon as the row is dropped, and it shows
  at once. A rejection restores the saved order and shows the server's message. The numeric «الترتيب»
  column and form fields are gone. The main table is no longer paginated, so a drag can reach every row.
- The web store and the app read the same `/catalog/categories` (and `/catalog/home`) order. They are
  unchanged.

# STEP 82 — WEB STORE: APP PROMOTION REDESIGN AND ADMIN-REPLACEABLE IMAGE (2026-11-03)

Supersedes the «no artwork» line of 79.3. Branch `feat/web-app-promo-redesign` (rebased on origin/dev 5fde92b).

## 82.1 Owner decisions (2026-11-03)

- The promotion's phone glyph is replaced by a premium card: the admin's texts, Google's unmodified Arabic «احصل عليه من Google Play» badge, and artwork.
- The artwork must be replaceable by the admin from the dashboard. The promo card had no image setting, so the owner approved adding one («Add an image field»).
- The production promotion stays **enabled** with its URL and settings unchanged, although the listing still returned 404 on 2026-11-03. That supersedes 79.3's «keep it hidden» note. Do not disable it or «fix» the 404 without the owner.

## 82.2 Image setting

- New key `web_app_promo_image` (key/value, no migration): `''` = the store's built-in phone mockup, or a reference returned by `POST /api/admin/uploads` (purpose `banner`, an existing purpose: `media.purpose` has a CHECK constraint).
- Only `/uploads/<dir>/…/<name>.(jpg|jpeg|png|webp)` is accepted (`isUploadedImageRef`). No external URL, `data:`, `javascript:`, `..` or SVG. It is checked again on read.
- `GET /api/catalog/settings` → `webAppPromo.imageUrl`: relative, or `null`.
- Upload permission is unchanged. `/admin/uploads` stays `can('products', 'banners')`. A sub-admin with only `settings` sees the upload disabled, with the reason shown.
- Dashboard: `WebAppPromoCard` reuses `ImageUploadField` (upload or remove). Recommended size: square 1080×1080, PNG/WebP with a transparent background.
- Web store: `toAppPromo` accepts only an upload reference and resolves it against the media origin. `AppPromoBanner` shows it in a square `object-fit: contain` box in place of the phone.

## 82.3 Built-in fallback and assets

- `web-store/public/app-promo/`:
  - `google-play-badge-ar.png`: Google's file, byte-identical.
  - `app-home-ar.webp`: a real screenshot of the app's home screen with the production catalog.
- The Dockerfile now copies `public/` (`--chmod=0755`, for the same umask reason as STEP 79's `next.config.ts` fix).
- The suggested upload (not committed) was composed only from real assets:
  - a real app-home screenshot;
  - two real product cards cropped from app screenshots;
  - five real variant photos.

# STEP 83 — WEB STORE: THE PROMOTION IMAGE GOES INSIDE A FIXED PHONE FRAME (2026-11-07)

Supersedes the last bullet of 82.2 and its «square 1080×1080» recommendation.

## 83.1 Owner decision (2026-11-07)

- Replacing the promotion image in the dashboard made the phone frame disappear on Production. The owner reported this as a bug. The phone frame is part of the fixed promotion design. The admin's image only replaces what is shown inside the phone screen, never the frame.
- The frame stays separate markup and CSS (`app-promo__phone` → `__device` → `__screen`). It is never merged with the upload into one flattened image.

## 83.2 Behaviour

- `AppPromoBanner` always renders the phone. The screen's single `<img>` is `promo.image ?? '/app-promo/app-home-ar.webp'`. The `app-promo--art` / `app-promo__art` square box is removed.
- The screen box keeps the built-in screenshot's shape (`aspect-ratio: 480 / 1039`, `width`/`height` 480×1039), with `object-fit: cover` and `object-position: top center`. The screen's `overflow: hidden` and `border-radius` clip the image to the rounded screen. An upload of another shape is cropped and never stretched. The box never changes size, so the frame geometry is identical for every image.
- A missing, rejected (`toAppPromo` → `null`) or unloadable image keeps the frame. The first two show the built-in screenshot. The last leaves the screen's light background inside the frame.
- Dashboard hint: a portrait image at the phone-screen shape (for example 1080×2340), shown inside the fixed frame.
- Tests: `web-store/src/lib/app-promo.test.ts` (frame with and without upload, repeated replacements change only the screen `src`, invalid images, CSS clipping box).

---

# STEP 84 — PASSWORD POLICY: LENGTH + BLOCKLIST, ADMIN 12, ONE SCHEMA FOR EVERY PATH (2026-11-14)

## 84.1 Decision

The owner chose this on 2026-11-14 after a read-only password policy audit: **length plus a blocklist, with no composition rules**. This replaces the 8-character-only rule and the old «6–72 chars» line in §4.1, which is historical.

- Customers need at least 8 characters, admins at least 12, and every account has a maximum of 72 **bytes**.
- The following are rejected: whitespace-only passwords, fewer than 4 distinct characters (`11111111`, `abababab`), whole sequences (`12345678`, `87654321`, `abcdefgh`, `qwertyui`, Arabic keyboard rows), and common words, also when wrapped in digits or symbols or written with substitutions (`password123`, `P@ssw0rd!`, `qwerty123`, `Otaku-Galaxy`, `naruto2024`). Arabic-Indic digits count as digits (`١٢٣٤٥٦٧٨`).
- A password is also rejected when it contains the account's phone number (last 8 digits) or a username of 3 or more characters.
- Uppercase, digit and symbol requirements are **not** used. They push users toward `Password1!` and block Arabic and Kurdish passphrases.
- The policy applies to new and changed passwords only. Login (`loginPassword`) is unchanged, so accounts created under the old 6-character minimum still log in.

## 84.2 Where it is enforced

- `backend/src/domain/passwordPolicy.ts` holds the rules, the messages and `assertAcceptablePassword`.
- The zod schemas in `validators/auth.ts` check length, the byte maximum and patterns: `newPasswordSchema` (8) and `adminNewPasswordSchema` (12, used by `POST /admin/admins`, `PATCH /admin/admins/:id` and `PATCH /admin/me`).
- The services call `assertAcceptablePassword` before hashing, where the account is known. They check the phone and username, and apply the admin 12 on the shared `PATCH /auth/me/password`. The error is `400 WEAK_PASSWORD`.
- **P0 fix:** `adminSetCustomerPasswordSchema` (`PATCH /admin/customers/:id/password`) had its own copy of the rule: `min(8).max(200)` *characters*, with no byte limit. bcrypt silently cut anything over 72 bytes. It now uses the shared `newPasswordSchema`.
- `scripts/seedAdmin.ts` (and therefore `createOwner`) keeps its 12-character minimum and also applies the pattern and identity checks.
- Kurdish translations of the new messages are in `domain/errorMessages.ts`. They are a draft awaiting native review.

## 84.3 Not done here

- Flutter (`kPasswordMinLength`) and the dashboard forms (`min: 8`) still check length only. The server message reaches the user. Mirroring the rules on the client, and 12 for the dashboard admin forms, is a follow-up.
- `BCRYPT_ROUNDS` validation and login timing for unknown phone numbers (audit P3) are not changed.
- Tests: `backend/tests/password-policy.test.ts`. Test fixtures that used weak passwords (`secret123`, `password-123`, `password-1`) were changed to strong ones.

---

# STEP 85 — PASSWORD POLICY IN FLUTTER AND THE DASHBOARD: ONE SHARED RULES FILE (2026-11-15)

## 85.1 Decision

On 2026-11-15 the owner chose the **shared rules file** design over two alternatives: clients checking only length (leaving the blocklist to the server) and a new `POST /auth/password-check` endpoint. Clients check the STEP 84 policy before submitting, for user experience only; **the backend stays authoritative.**

## 85.2 Single source and copies

- `backend/src/domain/passwordPolicy.data.json` is the only place the data lives: the limits, sequences, common words, letter substitutions, and the Arabic and Kurdish messages. `passwordPolicy.ts` and `errorMessages.ts` (Kurdish) read it, with no behaviour change from STEP 84.
- `node tool/password_policy/sync_password_policy.mjs` writes the client copies, `lib/core/validation/password_policy_data.dart` and `admin/src/generated/passwordPolicyData.ts`. `--check` exits 1 when a copy is stale. Copies are needed because Flutter bundles Dart only and the dashboard builds from `admin/`.
- The ~40 lines of rules are ported to `lib/core/validation/password_policy.dart` and `admin/src/utils/passwordPolicy.ts`.
- **Drift guard:** `backend/tests/fixtures/password-policy-vectors.json` holds 83 cases generated from the backend. The backend, Flutter and dashboard suites all run it, and each client test also compares its generated copy, and the messages, with the source.

## 85.3 Behaviour

- The order is the server's: length → 72 bytes → pattern → identity.
- **Length counts code points, as zod 4 does**, not UTF-16 units: 4 emoji are 8 UTF-16 units but 4 characters.
- Customer minimum 8: registration (Flutter), change password (Flutter, customer) and admin-sets-customer-password (dashboard).
- Admin minimum 12: dashboard create sub-admin, edit sub-admin, own profile, and Flutter change password when `role == 'admin'`.
- Identity uses the phone and username typed in the same form plus the saved account values: the customer's phone and name in the reset modal, and the target sub-admin's saved phone and name when editing.
- Messages are the server's exact text. Flutter uses `AppStrings` keys `passwordMinLength`, `passwordAdminMinLength`, `passwordTooLong`, `passwordBlank`, `passwordWeak`, `passwordContainsPhone` and `passwordContainsUsername` in Arabic and Kurdish. The six new Kurdish keys are in the review queue as `NEEDS_NATIVE_REVIEW`. The dashboard is Arabic only.

## 85.4 Known client differences

- Dart has no NFKC normalisation. It folds full-width Latin letters, digits and the full-width space; Arabic presentation forms (U+FB50–FEFF) are not folded, so the server may reject such a password after submit.
- Dart `trim()` also removes U+0085, which JavaScript does not.
- The web store (`web-store/`) still checks length only. It is out of scope here.

---

# STEP 86 — PASSWORD POLICY IN THE WEB STORE: REGISTRATION AND CHANGE PASSWORD (2026-11-15)

## 86.1 Decision

On 2026-11-15 the owner asked for the web store to enforce the complete STEP 84 customer policy in **both** its registration form and its change-password form, through the STEP 85 shared rules file, with no separate or divergent rules. As with STEP 85, the client check is for user experience only; **the backend stays authoritative**, and the BFF routes and the API's validation and error handling are unchanged.

The owner also stated on 2026-11-15 that the six STEP 85 Kurdish keys are approved and need no further native review. The web store is Arabic only and uses none of them. The repo's review queue still marks them `NEEDS_NATIVE_REVIEW`, because `test/sorani_review_queue_test.dart` forbids `NATIVE_APPROVED`; changing that guard needs its own instruction.

## 86.2 Copies

- `tool/password_policy/sync_password_policy.mjs` writes a third copy, `web-store/src/generated/passwordPolicyData.ts`, byte-identical to the dashboard copy. It lives inside `web-store/src/` because the web store's Docker build copies only `src/`, `tsconfig.json` and `next.config.ts`.
- `web-store/src/lib/password-policy.ts` holds the rules, line for line the dashboard's `admin/src/utils/passwordPolicy.ts` without the antd helper. Length counts code points (`[...s].length`), and bytes use `TextEncoder`.
- `web-store/src/lib/password-policy.test.ts` runs the 83 shared vectors, compares the generated copy with `passwordPolicy.data.json` and with the dashboard copy, and checks every message against the source's Arabic text. It reads `backend/` at test time only; CI checks out the whole repository.

## 86.3 Behaviour

- **Registration** (`RegisterForm`): customer rules, checked against the name and phone typed in the same form. The phone check and the password check both run on submit, so both messages can show at once.
- **Change password** (`PasswordForm`): customer rules, checked against the signed-in account's own phone and name, passed from the sealed session by `app/account/password/page.tsx`. The profile BFF route already refreshes the session's copy of the name. The order is: current password present (form alert) → new password passes the policy (under the field) → confirmation matches (form alert, text unchanged). The old hardcoded «8 characters» message is replaced by the API's own `tooShort` text.
- `components/PasswordField.tsx` holds the shared new-password field. Its message appears when the user leaves a filled field or submits, then follows every edit of the password, the name or the phone, with `aria-invalid` and `aria-describedby` set.
- The `minLength` attribute is removed from the new and confirm password inputs, because the browser counts UTF-16 units and the API counts code points. The forms are `noValidate`, so the attribute never blocked submission.
- Login is unchanged: old accounts keep signing in with whatever password they have.
- A rejection from the server (`VALIDATION_ERROR`, `WEAK_PASSWORD`) still shows the API's message in the form alert, as before.

---

# STEP 88 — 90-DAY SLIDING SESSION, LOGIN HARDENING, «ذكرني» (2026-11-20)

Owner-approved rules (2026-11-20). Baseline: production `62b406f`. Branch
`feat/session-security-remind-me` (local). Investigation that led here: the 7-day absolute
token with no renewal on any client signed every customer out 7 days after their last
password entry.

## 88.1 Customer session — 90 days of inactivity, no absolute cap

| | Rule |
|---|---|
| Token lifetime | Customer 90 days from issue (`domain/session.ts`). **Admin stays 7 days, no renewal** — owner decision 2026-11-23 (admin tokens read every customer's data). `JWT_EXPIRES_IN` is no longer read (every env template said `7d`; reading it would have kept Production at 7 days). |
| Renewal | `POST /api/auth/session/renew` (customer only, else 403 `SESSION_RENEWAL_CUSTOMERS_ONLY`) re-signs with the same `tv`. Token younger than 12 h → `{ renewed: false }`, no new token. Expired / revoked / suspended → the normal 401/403. |
| Qualifying activity | App: session restore at launch and app resume (`AppLifecycleListener`), at most once a day (token `iat` ≥ 24 h). Web: a page navigation through `proxy.ts` (pages only — never BFF calls, assets or prefetches), at most once a day; the sealed cookie is rewritten with the new token's lifetime. Polling and retries never call the renew endpoint, so they never extend a session. |
| Revocation | Unchanged: password change, admin reset, suspension, deletion bump `token_version`; the renewed token carries the same version, so both die together. |

## 88.2 The late-401 race

- **App:** `ApiClient` passes the token the rejected request actually carried
  (`onUnauthorized(rejectedToken)`); `AuthCubit.sessionRejected` clears only if that token is still
  the stored one. A renewal that finishes after a new sign-in does not overwrite it.
- **Web:** the BFF no longer clears the cookie on an API rejection (a `Set-Cookie` on a late
  response would wipe a newer sign-in). It sets `X-OG-Session-Ended: 1`; the browser then POSTs
  `/bff/session/check`, which carries the **current** cookie and clears it only if the API rejects
  that token. `/bff/session/expired` and page reads already re-check.
- **Only recognized codes end a session** (app and web): 401 `UNAUTHORIZED` / `SESSION_REVOKED`,
  403 `ACCOUNT_SUSPENDED`. A 401 without one of those codes (proxy HTML, unreadable body) no
  longer signs anyone out.

## 88.3 Login and registration hardening

- **Per-phone throttle across all IPs (097 `login_throttle`)**: 5 free attempts, then each attempt
  imposes a wait before the next — 30 s doubling to a 15-minute cap; forgotten after 24 h without
  attempts; cleared on a correct password. Claimed under a row lock **before** bcrypt, so parallel
  guesses serialise (20 parallel → exactly 6 checked). Requests made during the wait are refused
  (429 `LOGIN_RATE_LIMITED`, `Retry-After`) and **do not** extend it — no permanent lockout.
  Unknown numbers are throttled identically. Stored in the database: survives restarts.
  The in-memory (IP + phone) limiter stays.
- **Login timing:** an unknown phone runs one bcrypt comparison against a random hash.
- **Registration:** an already-approved phone gets the same 202 receipt as a new request (random
  id, nothing written, no admin alert; `PHONE_TAKEN` is gone from this route). The response no
  longer carries `user` on any path. Every path costs one bcrypt operation. Both clients show a
  hint under the receipt: sign in, or use «نسيت كلمة المرور؟».
- **Legacy passwords:** login still accepts any non-empty password; a pre-STEP 84 6-character
  password logs in (test in `login-throttle.test.ts`).

## 88.4 Android secure storage

- `res/xml/data_extraction_rules.xml` (API 31+) and `backup_rules.xml` (≤30) exclude the four
  flutter_secure_storage 11.0.0 preference files from cloud backup and device transfer: the
  Keystore key never travels, so a restored copy could never be decrypted.
- `AuthLocalStorage.load()` no longer throws out of DI: an unreadable store starts signed out,
  logs the error type only, and deletes the unreadable keys.

## 88.5 «ذكرني»

| | Rule |
|---|---|
| Button | Active product, price not announced, expected date (`restock_at`) in the future. No date or a past date: the disabled «السعر لم يُعلن بعد» button as before. Guests sign in first. Always cancellable. |
| Storage | `restock_subscriptions` reused (uniqueness, cascade, demand page). 098 adds `kind` (`restock` default / `reminder`) — only the notification text depends on it. |
| Trigger | Only when the product becomes **purchasable**: announced price **and** stock > 0 **and** active. The date alone, or the price alone, never notifies. Event-driven inside the product-save transaction (stock 0→n, price announced with stock, **reactivation**); the subscription is consumed with its notification → no duplicates. No scheduler: nothing happens when a date passes. |
| Inactive product | Subscriptions kept; no notification (also for ordinary restock subscribers now). Reactivation re-evaluates. |
| Reschedule | Existing `restockRescheduled` to all subscribers on an actual change; not when the date moves into the past, is removed, or the product is inactive. |
| Text | Notification type `backInStock` (push preference «stock», opens the product). Title = «product» + «أصبح متاحاً الآن» (words from the approved body). Body ar (owner-approved): «المنتج الذي طلبت تذكيراً به أصبح متاحاً الآن! يمكنك زيارة المتجر للاطلاع عليه.» Kurdish is a **proposal** — `docs/localization/backend-reminder-ckb.md`, app keys in `review-queue.json` (NEEDS_NATIVE_REVIEW). |

Not changed: the dashboard «طلبات التوفر» page lists only stock-0 products, so a reminder on an
unpriced product that already has stock does not appear there (proposal, not in scope).

## 88.6 Migrations

`097_login_throttle.sql` (new table) and `098_restock_subscription_kind.sql` (column with a
default). Both have rollback scripts. Numbers start at 097 because dev carries 093–096
(WhatsApp history + its retirement, STEP 87); Production has no 093–096, and the runner applies by
file name, so the gap is harmless.

---

# STEP 86 — ARABIC-ONLY BUSINESS CONTENT, BULK PRODUCT DESIGNS, PER-DESIGN PRICE (2026-11-23)

## 86.1 Decisions (owner, 2026-11-23)

- **Kurdish is an interface language only.** Everything the dashboard manages — products, their
  designs/colours/sizes and options, categories, subcategories, banners — is Arabic in both the
  Arabic and the Kurdish interface. Supersedes the content parts of STEP 66/67 (migrations 066, 067)
  and the Kurdish content backfill (047). UI strings, server error messages, notification templates,
  loyalty level names and **governorates/delivery zones keep their Kurdish** (zones are delivery
  reference data, owner's choice).
- **Retire, keep data.** No migration drops or rewrites a `*_ckb` column. The API, dashboard, web store
  and app no longer read or write them; every Kurdish content key on a write is refused with 400 and
  «المحتوى الكردي لم يعد مدعوماً — المحتوى التجاري بالعربية فقط. حدّث لوحة التحكم» (never silently
  dropped). Existing order/review snapshots (`product_name_ckb`, `variant_color_name_ckb`) stay in the
  database; new orders and reviews write NULL there. A later cleanup migration needs a separate
  owner approval.
- **Bulk designs.** One product, many designs: the existing variant system (087, `variant_kind =
  'design'`, 090) is the design entity — no parallel product system.
- **Per-design price (migration 096).** `product_variants.price` NULL = inherits `products.price`;
  a positive number = that design's own price. Changing the product price moves every inheriting
  design and never a custom one; `price: null` restores inheritance.
- **Pair offer (085) and previous price (016) apply to inheriting designs only.** A design with its own
  price is sold at exactly that price and never completes a pair.

## 86.2 Backend

- `096_product_variant_price.sql` (+ `scripts/rollback/096_product_variant_price.down.sql`, which refuses
  while any custom price exists). Non-destructive, no data migration.
- Price resolution on the server only: cart line `unitPrice = COALESCE(variant.price, product.price)`,
  `pairPrice` NULL for a custom-priced design; checkout quote and order creation use the same rule
  (`linePricing` in `orderService`), and `order_items.price` stays the immutable snapshot.
  `pairPricedLineTotals` counts only lines that carry the offer (unchanged result before 096).
- `expectedPrices[]` accepts an optional `variantId`. With it, the price is checked against that line;
  without it (older clients send one price per product) the price must match **one** of the product's
  lines, so two designs at two prices never cause a false `PRODUCT_PRICE_CHANGED`.
- Product variants in every product response carry `priceOverride` (NULL = inherits) and `price`
  (effective). `VARIANT_PRICE_WITHOUT_BASE` (400): a custom price on a «price announced later» product.
- Kurdish content removed from: product/variant/option/category/subcategory/banner DTOs, cart lines,
  order items, reviews, restock lists, search (always the Arabic document, `idx_products_search_ar_trgm`),
  the dashboard `missingKurdish` filter. Saving product options carries a dormant option translation
  over to an option with identical name and values (in SQL), so a save never wipes stored data.

## 86.3 Dashboard

- Product form: Arabic content only. «إضافة منتج» defaults to «تصميم».
- Designs editor (`VariantsEditor`): bulk image selection → one design per image in selection order,
  named 1, 2, 3… (continuing after the highest number on an existing product), each with the shared
  «الكمية لكل تصميم» (per design, not a pool). Uploads run 3 at a time with per-card progress, failure
  and retry; save is blocked until every upload finishes. Drag-and-drop and arrow reordering, rename,
  replace image, remove (ordered designs are deactivated by the server, never deleted), per-design
  inherited/custom price with «استعادة», per-design stock, explicit bulk stock action (all or selected)
  behind a confirmation, totals (designs, stock, custom-priced).
- Categories and banners: Arabic fields only; the «الكردية ناقصة» badges and filter are gone.

## 86.4 Flutter and web store

- Flutter: `ContentText` replaces `BilingualText`; no model reads a Kurdish content field; the product
  page shows a selected custom-priced design's price without strike-through or pair offer; order
  submission sends `variantId` with each expected price. The `productKurdishMissingNote` string stays in
  `AppStrings` unused (localization resources are not edited as a side effect).
- Web store: design prices next to custom-priced designs, the pair-offer note excludes them, checkout
  sends `expectedPrices` per (product, design).

## 86.5 Known limits

- Installed app builds older than this change show the product price for every design; the cart and
  order (server-priced) are always right.
- `MAX_PRODUCT_VARIANTS` stays 20 per product.
- A cart line created earlier with a Kurdish option value is now refused at add/sync like any invalid
  option.
- The Kurdish search index (`idx_products_search_ckb_trgm`) and `product_search_text_ckb` stay in the
  schema unused until the cleanup migration.

---

# STEP 90 — SCHEDULED PRODUCT VISIBILITY AND SALES AVAILABILITY (2026-11-23, finalized 2026-11-24)

Built on `feat/bulk-product-designs`, uncommitted. First written as «STEP 89 / migration 099»; both
collided with `feat/approval-auto-login` (STEP 89, `099_registration_claims.sql`). Renumbered on
2026-11-24 to **STEP 90** and **`100_product_schedule.sql`** after the audit in §90.8 (migrations) and
§90.9 (STEP numbers).

Approved decisions (owner, 2026-11-24): the price stays **hidden** while «coming soon»; the customer sees
the sale **date and time in Baghdad time**; the product becomes normally purchasable at that instant;
the backend alone decides visibility and purchase eligibility; products without dates behave as
before; no product or banner record is deleted or rewritten by scheduling; transitions survive
restarts and downtime.

## 90.1 Lifecycle

Two independent instants per product, `publish_at` and `available_for_sale_at` (`TIMESTAMPTZ`, UTC in the
database; the dashboard enters Baghdad time and sends ISO with offset). `NULL` = immediately — every
existing product keeps both `NULL` and behaves exactly as before. `is_active` keeps its meaning
(hidden/draft vs active); there is no new status column.

| State (`lifecycle`) | Condition | Customer sees |
|---|---|---|
| `hidden` | `is_active = false` | nothing, on every public path |
| `scheduled` | active, `publish_at > now()` | nothing, on every public path |
| `coming_soon` | visible, `available_for_sale_at > now()` | content, images, designs, «يُطرح للبيع DATE»; **no price** (price, pair price, previous price, design prices are `null`), no cart |
| `sale_blocked` | visible, sales open, no price or no active design | visible, not purchasable (existing 084 behaviour) |
| `on_sale` | visible, sales open, priced | normal; zero stock = sold out as before |

Visibility and sales are decided **at query time** with the database clock (`publiclyVisible`,
`saleOpen` in `catalogRepo.ts`), so a transition happens at its exact second, needs no running job and
survives restarts. A price is never required while hidden or coming soon (084 already allows `NULL`).
The database refuses a sales instant before the publication instant (`products_sale_not_before_publish`
→ 400 `SALE_BEFORE_PUBLISH`).

## 90.2 Backend

- Migration `100_product_schedule.sql` (+ `scripts/rollback/100_product_schedule.down.sql`, refuses while
  any product is scheduled in the future): two nullable columns, the check constraint, two partial
  indexes, `product_schedule_events`, and the `product_schedule` admin push preference key. No data
  migration.
- Public paths filtered by `publiclyVisible`: catalogue list/home/discover/detail/search, favourites
  (list and add), collections add, franchise product counts, restock subscribe (product and design),
  cart lines, cart sync (a hidden or rescheduled line is removed and reported), checkout quote
  (`PRODUCT_UNAVAILABLE`) and order creation (`PRODUCT_UNAVAILABLE`). `POST /cart` on a coming-soon
  product: 409 `PRODUCT_NOT_ON_SALE`. Price sort treats a coming-soon price as absent (no leak through
  ordering). Clients without `X-OG-Unpriced: 1` never receive a coming-soon product (masked price ⇒
  the existing 084 rule).
- Designs: a design is never purchasable before its product; design prices are masked with the
  product's. Pair-offer and per-design price rules (STEP 86) are unchanged once sales open.
- `productScheduleJob` (every `PRODUCT_SCHEDULE_INTERVAL_MS`, default 30 s, first run at boot): records
  each due transition once in `product_schedule_events` (unique per product/kind/instant), under a
  transaction-level advisory lock (one instance works, others skip), product rows `FOR UPDATE SKIP
  LOCKED`, one savepoint per product. At the sales instant: requirements met ⇒ `done` and «notify me»
  subscribers are notified (restock subscriptions on a coming-soon product are accepted and wait for
  the sales opening); requirements missing (`NO_PRICE`, `NO_STOCK`, `NO_ACTIVE_DESIGN`) ⇒ `blocked`,
  admin push `product_schedule`, persistent dashboard alert until resolved; processing error ⇒
  `failed` with its message, retried up to 10 times, shown to admins. Alerts resolve automatically when
  the requirement is met, the product is hidden, or the sales instant changes. Admin saves and actions
  run the same processing for that product inside their transaction.
- Admin API: `publishAt`, `availableForSaleAt`, `isActive` on create; `publishAt`, `availableForSaleAt`
  on update (absent = untouched, `null` = immediately). Responses carry `publishAt`,
  `availableForSaleAt`, `lifecycle`, `saleBlockers`, `isPublished`, `isOnSale`. New routes (section
  `products`): `POST /admin/products/:id/publication {action: publish_now | hide | start_sale}` and
  `GET /admin/products/schedule-alerts`. `start_sale` refuses a hidden product (`PRODUCT_HIDDEN`) and
  missing requirements (409 `SALE_REQUIREMENTS_MISSING`, `details.reasons`).
- Public product responses carry `availableForSaleAt` (non-null only while sales are closed) and never
  the admin fields.

## 90.3 Dashboard

Product form card «الظهور والبيع»: visibility mode (hidden draft / scheduled / visible now), publication
date + time, sales mode (with publication / later), sales date + time — all typed in Baghdad time
(`storeDate`), each editable independently; an unchanged loaded instant is sent back as is even when
past; a new instant must be in the future and the sales instant not before the publication instant.
Price is optional while hidden or coming soon. Live customer preview, saved lifecycle tag, and an
advance warning of what will block the sale. The old «نشط» switch is replaced by the visibility mode.
Edit page: immediate actions «انشر الآن» / «أخفِ المنتج» / «افتح البيع الآن» and the product's
alerts. Products list: lifecycle tag with its instant, and a banner listing open schedule alerts. Admin
push preferences: «تعذّر فتح بيع منتج مجدول».

## 90.4 Sale date and time on each client

The API sends `availableForSaleAt` as a full UTC instant (ISO 8601) and only while sales are closed;
the price is `null` in the same response. No API change was needed for the time.

| Client | Shows during «coming soon» | Purchase |
|---|---|---|
| Flutter (this change) | «يُطرح للبيع YYYY-MM-DD HH:mm» in the price slot of card, row and product page (`saleStartsOn`, `formatStoreIsoDateTime`); the product page's action is «أعلمني عند توفره» (§90.6) | blocked: `price` is `null` ⇒ `priceAnnounced = false` (084 guard) |
| Flutter builds ≥ 084, older than this change | «السعر لم يُعلن بعد», no date (they ignore the new field); a future `restockAt`, if set, still shows as «متوقع التوفر» | blocked the same way |
| Flutter builds < 084 (no `X-OG-Unpriced`) | nothing: coming-soon products, and banners pointing to them, are not returned | — |
| Web store | «قريباً — يُطرح للبيع YYYY-MM-DD HH:mm» on card and page; «أعلمني عند توفره» on the page (§90.6); no Offer in JSON-LD | no add-to-cart; API refuses |
| Dashboard | Baghdad date + time fields, list tag with «YYYY-MM-DD HH:mm», preview with date + time | — |

Decision (2026-11-24, owner-approved): customers see the **Baghdad date and time**, 24-hour, Western
digits. The time is dropped when the instant is exactly midnight — a rule this feature defines in one
helper per client (`formatStoreIsoDateTime` in Flutter, `formatStoreDateTime` in the web store), tested
there; a day-only schedule never reads «00:00». Reason: sales open
at an hour; a date alone made a 09:00 opening look open at 08:00. Client-side only, additive: old
builds are unchanged, the API contract is unchanged, and the date is never compared with the device
clock. Flutter's price text on the product page is `Flexible` (the Kurdish label overflowed by 6 px at
360 px). Kurdish key `saleStartsOn` is a machine draft, `NEEDS_NATIVE_REVIEW` (584 keys on this branch,
0 native-approved).

## 90.5 Banners pointing to products that are not public

Before: a banner kept linking to its product after the product was hidden (the page then 404'd).

Now the public banner read (`/catalog/home`: `banners`, `heroBanner`, `promoBanners`) applies the
product's own visibility rule: a banner whose destination is a product is returned only when that
product's page would open for the same client — `publiclyVisible` + `pricedOnly` with the client's
`X-OG-Unpriced` header. So hidden, scheduled-not-yet-published, and non-existent products suppress their
banner; a coming-soon product's banner is shown to clients that can open it (web store, current app)
and not to pre-084 builds; available products and non-product banners are unchanged. The hero slot
falls to the next banner. Nothing is deleted or rewritten: the banner and its `destination_value` stay,
and it returns by itself when the product is published. A product banner with an empty value (leads
nowhere) is unchanged. Chosen over rejecting at save time because a banner is often prepared before a
scheduled launch.

Admin banner responses (list, create, update) carry `destinationProductStatus`: `null` (destination is not
a product), `visible`, `coming_soon`, `not_public`, `missing`; the public shape is unchanged. The
dashboard banner list shows a red tag for `not_public`/`missing` («البنر مخفي عن الزبائن…») and a gold one
for `coming_soon` («لا يظهر في التطبيقات القديمة»).

## 90.6 «Notify me» on coming-soon products

No new architecture and no new endpoint: the existing restock subscription (`POST/DELETE
/restock-subscriptions`, `GET /restock-subscriptions/mine[/variants]`, `viewer.restockSubscribed` on
the product read) is reused.

- Backend: a coming-soon product (visible, sales closed) accepts a subscription even with stock present —
  «notify me» means «when sales open». Hidden, not-yet-published and non-existent products answer 404;
  a product on sale with stock answers 409 `PRODUCT_IN_STOCK` (unchanged). Repeated taps are idempotent
  (`alreadySubscribed`, one row, one admin alert). Ownership comes from the session only. When sales
  open (job cycle, «افتح البيع الآن», or an admin save) `stockReturned`/`variantsReturned` write one
  `backInStock` notification per subscriber inside the same transaction and consume the subscription,
  so concurrent instances, later cycles and restarts never notify twice. A sales opening missed while
  the server was down is processed by the first cycle after boot. Push delivery follows the existing
  `stock` preference (`pushOutboxJob`); the in-app notification is always written, as for every
  restock notification.
- `GET /restock-subscriptions/mine[/variants]`: `inStock` now means «purchasable now» (stock and sales
  open), so a coming-soon product is no longer listed as «متوفر الآن». Shape unchanged.
- Flutter: on a coming-soon product page the bottom action is the existing `RestockNotifyButton`
  (loading skeleton, guest → login sheet, «سنُعلمك فور توفّره», «أنت على قائمة الانتظار مسبقاً», error
  snack with unchanged state, busy state blocks duplicate taps, cancel via the existing DELETE). The
  sale date stays in the price slot; an expected-restock date (`restockAt`) does not replace the
  waiting state there (`ignoreRestockDate`).
- Web store: the product page shows the existing `ProductRestockButton` (state from `viewer`, disabled
  while a request runs) or the login prompt for visitors; «price later» (084) products without a sale
  date keep no alert, since the API refuses it while stock is present. The toggle now says «أنت على
  قائمة الانتظار مسبقاً» when the API answers `alreadySubscribed`.
- Old builds: they do not show the action for coming-soon products (they see «السعر لم يُعلن بعد»);
  nothing changes for them.

## 90.7 Known limits / open

- Builds older than this change show a coming-soon product as «السعر لم يُعلن بعد» (no date); builds
  older than 084 never see it. No server-side workaround: putting the sale date into `restockAt` would
  repurpose an existing field.
- Notification text (changed 2026-11-24): opening the sale (job cycle, «افتح البيع الآن», or an admin
  save that opens it) now writes the `saleStarted` template («…» بدأ بيعه الآن) instead of «back in
  stock». Same notification **type** (`backInStock`: icon, tap-to-open-product, `stock` push
  preference), same subscription consumption; no schema change, no new endpoint, and every client
  (including old builds) already renders the server's title/body. Ordinary restock (stock 0 → n on a
  product that is on sale) keeps «عاد للتوفر»; a coming-soon product with stock returning is deferred
  until its sale opens. The Arabic wording and the Kurdish are **proposals**: Arabic awaits owner
  approval, Kurdish awaits a native reviewer (`docs/localization/backend-sale-started-ckb.md`); the
  Kurdish is not marked approved anywhere. `saleStartsOn` (app string) stays `NEEDS_NATIVE_REVIEW`.
- Integration with `feat/session-security-remind-me` (098 `restock_subscriptions.kind`, «ذكرني»): that
  branch classifies **every** `price IS NULL` product as a reminder that requires a future `restockAt`
  (`REMINDER_NOT_AVAILABLE` otherwise), and gates `stockReturned` on `price IS NOT NULL AND is_active
  AND stock > 0`. When merging: a coming-soon product (sales closed) must stay eligible for the
  restock subscription whatever its stored price, and the `stockReturned` gate must keep this branch's
  `publiclyVisible` + `saleOpen` conditions as well as that branch's `stock > 0`. Its «ذكرني» button
  and this «أعلمني» button must not both show: coming-soon (has `availableForSaleAt`) → «أعلمني»;
  price later with a future `restockAt` → «ذكرني».
  Concrete merge rules (resolve the textual conflicts this way): (1) `restockService.subscribe`:
  `reminder = product.price === null && product.isOnSale` — a coming-soon product is never a
  reminder, whatever its stored price; hidden/unpublished stays 404. (2) `notifyRestocked`: group by
  (locale, kind) as that branch does; reason `sale_opened` swaps only the `restock` group's template
  to `saleStarted`, a `reminder` subscriber keeps the owner-approved `reminderAvailable` text.
  (3) `stockReturned` gate: `price IS NOT NULL AND is_active AND publish-visible AND sale open AND
  stock > 0`. (4) Flutter detail screen order: `!priceAnnounced && saleStartsAt != null` →
  `RestockNotifyButton(ignoreRestockDate)`; else `!priceAnnounced && remindMeEligible` →
  `RestockNotifyButton(reminder)`; else the disabled label — `saleStartsAt` wins, so never two
  buttons. Web `p/[id]/page.tsx`: the `availableForSaleAt` branch renders `ProductRestockButton`, the
  other unpriced branch `ProductReminderButton`. One subscription row per (user, product) exists
  either way (`ON CONFLICT DO NOTHING`), so a user cannot hold both kinds.
- Localization counts: `feat/approval-auto-login` also adds keys (588 there, 584 here); `status.json`,
  `README.md` counts and `sorani-review-queue.md` must be regenerated after merging, not hand-merged.
- Dashboard performance: measured in jsdom only (§90.10); no real-browser profile was taken.

## 90.8 Migration numbering — audit and decision (applied 2026-11-24)

The runner (`scripts/migrate.ts`) applies every `.sql` file not yet in `schema_migrations` in **filename
order**, tracking the **full filename** (`name TEXT UNIQUE`). A repeated number therefore does not break
the runner, but the filename is the identity: renaming a file that a database has already applied makes
the runner apply it again. Rollbacks are `scripts/rollback/<same name>.down.sql`;
`migration-rollback.test.ts` pairs them by name.

Migrations from 096 on every local and `origin` branch and every worktree (including uncommitted files):

| Number | File | Branch(es) | Committed |
|---|---|---|---|
| 096 | `096_product_variant_price.sql` | `feat/bulk-product-designs`, `feat/approval-auto-login`, `feat/admin-remove-image-url` | yes |
| 097 | `097_login_throttle.sql` | `feat/session-security-remind-me` | yes |
| 098 | `098_restock_subscription_kind.sql` | `feat/session-security-remind-me` | yes |
| 099 | `099_registration_claims.sql` | `feat/approval-auto-login` | yes |
| 100 | `100_product_schedule.sql` (was `099_product_schedule.sql`) | `feat/bulk-product-designs` (this work) | **no** |

No branch or worktree uses 100 or above.

Who could have applied the old name `099_product_schedule.sql` (read-only `SELECT` on
`schema_migrations`, 2026-11-24): the local dev database has no migration from 095 on; the shared local
test database has `095`, `096_product_variant_price`, `099_registration_claims` and no schedule columns
or table; the file was never committed, so staging and production (which deploy committed code) cannot
have it; it was applied only in disposable `postgres:16` containers, since removed. Renaming was
therefore safe and is done: `100_product_schedule.sql`, `scripts/rollback/100_product_schedule.down.sql`
(its `schema_migrations` name and refusal message), and every code-comment tag `(099)` → `(100)`. No SQL
change. Dependencies: the migration touches `products` and `admin_notification_prefs` only; none of
096_retire/097/098/099_registration_claims touch those, so order between them is free.

Before any deploy, confirm on the target database (read-only) that neither `099_product_schedule.sql`
nor `100_product_schedule.sql` is in `schema_migrations`. Later migrations take 101+.

## 90.9 STEP numbering — audit and proposal

STEP headings from 86 on, every local and `origin` branch:

| STEP | Section | Where |
|---|---|---|
| 86 | Password policy in the web store | `origin/prod`, `origin/staging`, `feat/session-security-remind-me` (approved, deployed) |
| 86 | Arabic-only content, bulk designs, per-design price | `feat/bulk-product-designs` (committed), copied into `feat/approval-auto-login`, `feat/admin-remove-image-url` |
| 88 | 90-day session, login hardening, «ذكرني» | `feat/session-security-remind-me` |
| 89 | Automatic sign-in after approval | `feat/approval-auto-login` |
| 89 | Dashboard images upload-only | `feat/admin-remove-image-url` |
| 90 | Scheduled visibility and sales (this section) | `feat/bulk-product-designs` (uncommitted) |

Proposal (not applied to other branches' sections; each is renumbered on its own branch or in the
integration branch, headings and every `§`/`STEP` reference inside it):
- Keep 86 (password policy, web store), 87, 88 as they are.
- Bulk designs (currently «86» on three branches) → **STEP 89**: it precedes the scheduling and image
  sections that build on it, and later STEPs supersede earlier ones.
- Scheduling → **STEP 90** (done here).
- Automatic sign-in after approval → **STEP 91**; Dashboard upload-only images → **STEP 92**.
This branch's committed STEP 86 heading is left untouched here (approved documentation from another
session); it is renamed at integration with the others.

## 90.10 Verification

Final runs on 2026-11-24, one suite at a time (nothing else running), after the renumbering:

| Suite | Result |
|---|---|
| Migrations, fresh disposable `postgres:16` | fresh apply ✓; re-run applies nothing ✓; rollback refused while a product is scheduled in the future ✓; rollback ✓; upgrade from the previous schema with existing products (dates stay `NULL`, rows unchanged) ✓; second re-run applies nothing ✓ |
| Backend, another fresh `postgres:16`, migrations only | 143 files, 2463/2463 passed, 0 skipped |
| Dashboard tests | 60 files, 591/591 passed |
| Dashboard `tsc -b` / `oxlint` / `vite build --mode prod` | clean (one type error in a new test fixed) / 0 errors, 3 warnings in files this work does not touch / built |
| Flutter `flutter analyze lib test` | no issues |
| Flutter tests (all of `test/` except `api_integration_test.dart`) | 2752/2752 passed |
| Flutter `api_integration_test.dart` | not run — needs a running API on :4000 with a seeded admin; the local dev database is behind (nothing from 095 on) |
| Web store tests / `tsc --noEmit` / `eslint` / `next build` | 29 files, 269/269 / clean / clean / built |
| `git diff --check` (tracked and untracked) | clean |

Dashboard performance (measured with a React Profiler probe in jsdom, 2026-11-24): the scheduling card adds
54 DOM nodes to the product form (533 vs 479) and no buttons, so role queries are unaffected; typing five
digits into «السعر» costs ~3 extra React commits and ~45% more time (~800 vs ~560 ms). Stubbing only the
live customer preview removes all of it. A memoised plain-element preview gave no measurable gain and was
not kept; no other change is supported by a measurement, so none was made. The new form tests run in
1–2 s each alone on the default timeout; earlier 20 s timeouts came from other suites running in
parallel, not from the card.

---

# STEP 89 — DASHBOARD IMAGES ARE UPLOAD-ONLY: NO MANUAL IMAGE URL ENTRY (2026-11-23)

Numbered 89 because STEP 88 (`feat/session-security-remind-me`)
are taken on branches not yet merged. Branch `feat/admin-remove-image-url`, based on
`feat/bulk-product-designs` (9ea747b, STEP 86).

## 89.1 Decision (owner, 2026-11-23)

- In the dashboard an image is added or replaced **only by uploading a file from the device**. No image
  field accepts a typed or pasted URL.
- **Dashboard only. Data and API are unchanged.** No migration. No stored image reference is rewritten
  or deleted. The API still accepts and returns the same references it did before, so existing records
  (including externally hosted `https://…` images) keep displaying in the dashboard, the app and the web
  store. In the dashboard they are shown and saved back unchanged, and can only be replaced by an upload
  or removed.

## 89.2 Dashboard

- Product gallery (`ImagesEditor`): the per-image «رابط الصورة» field and «إضافة برابط (n/10)» are gone.
  Each stored image is a 72px thumbnail with preview and delete. The 10-image counter moved to
  «رفع صورة من الجهاز (n/10)». The validity check (`isValidImageRef`) stays, so an invalid legacy value is
  still flagged and can be deleted.
- Colour/design cards (`VariantsEditor`, including STEP 86 bulk designs): the «أو رابط صورة» field is gone.
  Only «رفع / استبدال» remains (`VariantImageUpload`). It is the direct child of the `Form.Item`, takes the
  injected `value/onChange` and ignores `onChange`, so an `Upload` change event never writes to the
  field. The reference is written only by the upload when it completes. Bulk selection, 3-at-a-time
  uploads, retry, the save-blocking «انتظر» rule and ordering are unchanged.
- Single image field (`ImageUploadField`, used only by Banners and the web-app promo card): the
  «أو ألصق رابط صورة مستضافة خارجياً» field is gone. Upload, preview, «إزالة» (promo), the JPG/PNG/WebP
  and 5 MB limits and the no-permission state are unchanged. The promo image was already
  `/uploads/…`-only on the server (STEP 82).
- Categories have no dashboard image field (unchanged).

## 89.3 Tests

- `ImageUpload.test.tsx`: no text input in either component; legacy `/uploads/…` and `https://…` images
  render and stay in the form; «إزالة» clears.
- `BannersPage.test.tsx`: no URL field or paste instructions; an external banner image is shown and sent
  back unchanged on save; a replacement upload sends the new reference. `fillRequired` uploads.
- `SettingsPage.test.tsx`: the saved promo image is shown as a preview with no URL field.
- `ProductVariants.test.tsx` / `ProductDesignsBulk.test.tsx`: card images come from uploads (`uploadInto`)
  and are read from the card's `<img>`; a guard asserts no «رابط صورة» field.

## 89.4 Verification (2026-11-24)

- `tsc -b` clean. `oxlint`: 0 errors (pre-existing warnings only). `vite build --mode prod` succeeds.
- Full admin suite, `vitest run --maxWorkers=1`: **58 files, 582/582 passed** (569 s).
- Load trap: with `--maxWorkers=2` while another session ran vitest on the same 4-core / 7 GB machine
  (load average ~8), earlier runs failed 1 and then 10 tests, almost all timeouts. The failing set changed
  every run, and each file passed on its own (ProductsPage 11/11 ×4, ProductVariants 19/19 ×2,
  ProductEditPage 17/17, AdminsPage 14/14, CustomerDetailPage 9/9). The ProductsPage search/back-navigation
  test waits only the default 1 s for a 350 ms debounce. It does not import any file this step changed.

---

# STEP 89 — AUTOMATIC SIGN-IN AFTER ADMIN APPROVAL (2026-11-23)

Owner requirement: after the dashboard approves a registration, the customer must not type the phone
and password again — reopening or returning to the app completes sign-in and lands on Home.
Registration, the admin approval workflow and the login gate are unchanged.

## 89.1 Mechanism — a one-time registration claim (migration 099)

- `POST /auth/register` (still 202, still no session) also returns `claim {id, secret, expiresAt}` when
  the caller **wrote** the pending password (new registration, or a fresh one after rejection) or
  **proved** it (resuming a pending request with the same password, bcrypt-compared). Resuming with a
  different password gets `claim: null` — knowing someone's phone never yields their session.
- `registration_claims` stores only SHA-256 of the 32-byte secret, bound to the user, the account
  request and the user's `token_version` at issue. TTL 30 days. No password, no token, no phone.
- `POST /auth/register/claim {claimId, secret}`: pending → 202 `{status:'pending'}`; approved → 200
  `{token, user}` (exactly the login contract), once — consumption is atomic under the users row lock
  and consumes every open claim of the account; rejected → 403 `ACCOUNT_REQUEST_REJECTED`; anything
  else (wrong secret, unknown/malformed id, consumed, expired, token_version changed by an admin
  password reset, suspension or deletion) → 410 `REGISTRATION_CLAIM_INVALID`, one response.
- Resuming a pending request no longer bumps `token_version` (a pending account has no session to
  revoke; the bump would have killed the owner's claim whenever anyone re-submitted their phone).
- Own rate limiter (IP + claim id), outside the login flood bucket. No FCM involvement: a push is
  never proof of approval and carries no secret.

## 89.2 App

- The claim goes to `FlutterSecureStorage` (`pending_registration_claim`) next to the token; the
  password is never stored. `AuthCubit.loadSession` (cold start, bounded wait 8 s) and
  `PendingRegistrationWatcher` (app resumed) exchange it; one request in flight at a time.
- Approved → the session is saved through the normal path and the app goes to Home. Pending → claim
  kept. Network/5xx/429 → claim kept, retried on the next open/resume. Rejected / invalid / suspended →
  claim cleared, a message, and manual sign-in with the phone prefilled (the account and request stay).
- The pending screen shows «الدخول تلقائي بعد الموافقة» as step 3 and a «التحقق من الموافقة الآن»
  button when a claim exists; otherwise it is unchanged. Five new strings (Kurdish NEEDS_NATIVE_REVIEW).

---

# STEP 91 — BANNERS ARE ADMIN-ONLY; HERO IMAGE POSITION AND SIZE FROM THE DASHBOARD (2026-12-02)

> Number chosen past STEP 86–90. Note: STEP 86 and STEP 89 each already appear twice in this log (web-store password policy / Arabic-only content; upload-only images / auto sign-in) — pre-existing, left unchanged because code comments cite them.

## 91.1 Owner decisions (2026-12-02)

- **Only banners the admin creates are shown.** Zero active banners means no hero card and no promo rail: no fallback, default, generated or promotional banner.
- **Product prices and banners are independent.** Applying, changing or removing a product discount never creates, shows or changes a banner. Discounts are visible in «العروض» and on product badges only.
- **The admin positions and sizes the hero banner image visually** (drag, scale slider and numeric input, reset, save). Until an admin saves, the image is drawn exactly as before (end side, vertically centred, 15% drop, owner decision 2026-10-26).
- The rejected 1.5× / `centreFromEnd` banner-art work is **not** part of this and was not integrated. It exists as uncommitted changes in the `banner-art-1-5x` worktree and as commit `8d92dbbf` («banner art 1.5x height and left-of-centre layout») on `release/full-non-whatsapp` (not in `dev`/`staging`/`prod`).

## 91.2 Root cause of both banner bugs

One source, in Flutter only. `HomeScreen._maxDiscountOf` took the highest `discountPercent` among the home products and passed it to `HomePromoRail(maxDiscount:)`. With no `promo` banners, the rail drew a synthesized card «خصومات فعّالة · حتى X٪». So deleting every banner still left a «banner» whenever any product had a discount (bug A), and a 9% discount on one product produced a 9% «banner» (bug B). The backend was already correct: `DELETE /api/admin/banners/:id` hard-deletes, `/api/catalog/home` returns only `is_active` rows, and no pricing path touches `banners`.

Fix: `maxDiscount`, `_maxDiscountOf` and the synthesized card are removed; `HomePromoRail` renders managed banners or nothing. The `promoActiveDiscounts` / `promoUpToDiscount` strings are now unused but were left in `AppStrings` and the review queue (no localization edits as a side effect).

## 91.3 Hero image placement — model

Migration `101_banner_art_placement.sql` adds `banners.art_x`, `art_y`, `art_scale` (`DOUBLE PRECISION`, nullable). CHECKs: all three NULL or all three set; `art_x, art_y ∈ [0,1]`, `art_scale ∈ [0.5, 2]`. Existing rows stay NULL = legacy drawing. Rollback: `backend/scripts/rollback/101_banner_art_placement.down.sql` (drops the columns/constraints and the `schema_migrations` row; saved placements are lost, banners kept).

Ratios, not pixels, relative to the art box (`_BannerArt`: inset r·(1−1/√2) from top/bottom/end, starting after the widest text column):
- `x`: fraction of the free horizontal space (box width − image width) measured from the end side: 0 = flush to the card edge, 1 = flush to the text column. The image never goes under the text.
- `y`: image centre at `y` × box height. At least half the image stays inside the box; overflow past the card edge is clipped by the card.
- `scale`: multiplies the base height 168. Width follows the image's aspect ratio and is capped at the box width (proportional shrink, never distortion).

## 91.4 API

- Banner DTO (admin list/create/update and `/api/catalog/home`): `artPlacement: {x, y, scale} | null`.
- `PATCH /api/admin/banners/:id` accepts `artPlacement` (object, strict keys) or `null` (reset). Absent = unchanged. Out-of-range, non-numeric, partial or extra keys → 400 with an Arabic message. Same `can('banners')` guard as every banner route.

## 91.5 Clients

- Flutter: `Banner.artPlacement` (`BannerArtPlacement.tryParse` — a malformed value falls back to the legacy drawing). `HomeHeroCard` passes it to `_BannerArt`; when set, `BannerArtLayout` (a `SingleChildLayoutDelegate`) positions a `FittedBox`-wrapped image. Promo cards ignore it.
- Dashboard: «موضع الصورة» on hero rows opens `HeroArtEditor`. The preview mirrors the Flutter geometry (`admin/src/components/heroArtGeometry.ts`, the same formulas as `BannerArtLayout`) at 320 / 375 / 412 / 800 widths. Approximations: card height fixed at 197 (Arabic, normal text scale) and the text column reserved at its maximum (190), so `x = 0` and `x = 1` match the app exactly and values in between are proportional. Save sends `{ artPlacement }` only.

---

# STEP 93 — FREE-LAYOUT BANNER EDITOR: POSITION, SIZE AND LAYER OF EVERY ELEMENT, HERO AND PROMO (2026-12-03)

> Number coordinated with the session-revocation work (STEP 94 / migration 104). Migration numbering: 103 = `103_retire_whatsapp_tables.sql` (on Production), 104 reserved for `104_auth_sessions.sql`, so this is **105**. No 104+ existed on any branch, remote or worktree on 2026-12-03.

## 93.1 Owner decisions (2026-12-03)

- Option A, full free layout, for **both** the hero and the promo-strip banners: the admin controls the position, size and stacking order of the image and of each text element. No templates, no preset positions, no device-size presets.
- **Full creative control (owner, 2026-12-03, second revision — supersedes the first-day decision that kept the 2026-10-12 rule here):** text may overlap, cover or sit in front of or behind the character/image wherever the admin puts it. The stacking order (`z`) decides what is in front. Only shape, canvas bounds and layer order are validated. The 2026-10-12 «no text over the character» rule still applies to the **existing drawing** (banners without a layout), unchanged.
- Older installed app versions keep the existing layout; newer versions render the free layout. Dashboard preview and Flutter must render the same composition.
- The rejected 1.5× banner art (`8d92dbb`) stays out.

## 93.2 Why the old editor was restrictive (root causes)

- Only the hero image was editable (`x/y/scale`, migration 101). Title, subtitle and «تسوّق الآن» were laid out by the app in a fixed column (≤ 190 px, 22 px from the start edge); promo banners had no editor at all.
- `x` was a fraction of the free width *beside* the text column and the image was shrunk to that width (`FittedBox` / `fittedSize`), so the image could never come closer to or larger than the art box; `scale` was capped at 0.5–2 in the DB CHECK, the validator and Flutter's `tryParse`; `y` kept the centre inside the dashed box.
- There was no fixed banner canvas: the hero card height follows its text (197 Arabic at ×1.0, more at larger text scales/Kurdish), so absolute positions had nothing stable to refer to.
- Mobile: the preview card had a fixed pixel width (`cardWidthFor(device)`, 376 at the default 412) inside an `overflowX: auto` box of a ~295 px modal body → part of the card hidden, drag fighting the scroll; the 4-option device `Segmented` did not wrap; `Descriptions column={3}`; modal `width={880}`.

## 93.3 Model (migration 105)

`banners.layout JSONB NULL` + CHECK `banners_layout_shape` (object, `version = 1`, `elements` array). NULL = no free layout = the existing drawing, unchanged. No backfill. 101's `art_*` columns are untouched and remain what older apps read. Rollback: `backend/scripts/rollback/105_banner_layout.down.sql` (layouts are lost, banners fall back to the existing drawing).

```
{ "version": 1, "elements": [
  { "kind": "image"|"title"|"subtitle"|"cta", "x", "y", "w", "h", "z": 0..99, "hidden"?,
    image: "fit": "contain"|"fill", "aspect"? (natural w/h, 0.05..20 — an editor hint only),
    text:  "fontSize" 6..96, "align": "left"|"center"|"right" } ] }
```

- **Canvas per placement, in design units:** hero 376 × 197 (the 412-wide phone card, Arabic, ×1.0), promo 196 × 112 (reference card). Physical coordinates (left/top), never mirrored. The app draws the card at the canvas aspect ratio scaled uniformly to its real width (hero: screen − 36; promo: the rail's text-scale-dependent card height), so every screen sees the same composition.
- Each kind at most once; paint order = `z`, ties by kind order.
- Text boxes stay inside the canvas; the image may extend past the card edge (clipped by the card) up to 4× the canvas per side with ≥ 4 units visible on each axis. Minimum side 8.
- Text is wrapped to its box width and scaled down proportionally if taller than the box (`FittedBox(scaleDown)` in Flutter, measured `transform: scale` in the dashboard). Text never leaves its box. The device text scale does not enlarge layout text (it would move text away from where the admin designed it); the whole card scales with the screen instead.
- Styles copy the existing banner: title Tajawal 900 / line 1.3; hero subtitle = black 26 % pill, promo subtitle = plain white 88 %; CTA = white pill, `#25123F`, label from `AppStrings('shopNow')` in the customer's language. Pill padding = min(h/2, w/5).

## 93.4 Composition: overlap and layers (owner, 2026-12-03, second revision)

No collision rule. Any element may overlap any other, including text over the character and the image over text. Paint order = `z` ascending, ties by kind order image, title, subtitle, cta — identical in the dashboard (`paintOrder`), the backend and Flutter. The editor's layer controls («في المقدّمة», one step up/down, «في الخلفية») are how the admin puts text in front of or behind the image.

What is still validated, with one shared vector table (`test/fixtures/banner_layout_vectors.json`, 18 cases: valid text-in-front, text-behind, text inside the image box, hidden, no aspect, large image, promo overlap; invalid out-of-canvas text, image fully outside, image > 4×, hero-sized promo, duplicate kind, version 2, retired `content` key, unknown kind, fractional `z`, side < 8, empty):
- **Shape:** version 1, 1–4 elements, known kinds each at most once, strict keys (unknown keys rejected, `content` included), integer `z` 0..99, `fit` contain|fill, `aspect` 0.05..20 when present, `fontSize` 6..96, `align` left|center|right, sides ≥ 8.
- **Bounds:** text boxes inside the canvas (ε 0.01); the image up to 4× the canvas per side with ≥ 4 units visible on each axis.

Enforced in:
- **Dashboard** (`admin/src/components/bannerLayout/geometry.ts`): `resolveRect` only clamps to the bounds — drags, handles, numbers and arrows move freely over the image. `layoutViolation` (shape + bounds) gates Save; the outgoing layout is `roundLayout(layout)` and that exact object is what is checked and sent. A new text element is placed at the free side and put above every layer (z = max + 1), never hidden.
- **Backend** (`backend/src/utils/bannerLayout.ts`, `adminService.updateBanner`): zod (strict) + `layoutViolation` (bounds) against the banner's final placement → 400 `BANNER_LAYOUT_INVALID`, Arabic message, nothing written.
- **Flutter** (`BannerLayout.tryParse`): shape or bounds invalid → `null` → existing drawing.

## 93.4a History: server image measurement built, then removed (2026-12-03)

- Pre-commit security audit: the first version enforced the no-text-over-character rule against `aspect`/`content` **sent by the client**, so a hand-crafted PATCH could bypass it. The fix measured the stored upload on the server (`utils/imageGeometry.ts`: PNG alpha via zlib, JPEG/WebP headers, external URLs never fetched) behind `GET /api/admin/banners/:id/image-geometry`, with 400 `BANNER_LAYOUT_IMAGE_UNVERIFIED`.
- The owner then removed the rule (93.1). Reassessed: the measurement existed only to enforce it. `aspect` is now only a hint for the editor's proportion lock and starting layout, the dashboard reads natural width/height from the browser (`new Image()`; no CORS needed for dimensions), and the apps always draw the real image. Nothing server-side depends on pixels, so `imageGeometry.ts`, its endpoint, permissions-map/authz-matrix rows, error code and tests were deleted. No dependency was ever added.
- `content` is retired: not in the schema, rejected as an unknown key everywhere. The editor's rounding nudge (`toSavedLayout`, which kept rounded boxes from touching the zone) is gone with the rule.
- If the image cannot be loaded in the browser, the editor shows «تعذّر تحميل صورة البنر — نسبتها مفترضةٌ مربّعة.» and still works with aspect 1.

## 93.5 API and lifecycle

- DTO (admin and `/api/catalog/home`): `layout: {…} | null` added; all existing keys unchanged (`admin-dashboard.test.ts` key lists updated).
- `PATCH /api/admin/banners/:id` accepts `layout` (object) or `null`; absent = unchanged. `can('banners')` guard as before. The stored layout is exactly what was validated (no server rewriting).
- Changing `placement` **without** a new `layout` in the same request clears the layout (back to the existing drawing): the canvas belongs to the old placement. Changing `imageUrl` **keeps** the layout (nothing in it is derived from pixels; the new image is drawn in the same box). The edit form warns about the placement case.

## 93.6 Clients

- Flutter: `BannerLayout`/`BannerLayoutElement` (`lib/features/products/domain/entities/banner_layout.dart`), `Banner.layout`, `BannerComposition` (`lib/features/home/presentation/widgets/banner_composition.dart`). `HomeHeroCard` with a layout = whole-card tap → «تسوّق الآن»; promo layout cards keep the rail height. No layout → code path identical to before.
- Dashboard: «التصميم الحرّ» on every banner row opens `BannerLayoutEditor` in a modal sized `min(1200px, 100vw − 16px)`. It measures its own width: two columns (canvas | 340 px panel) from 880 px, otherwise a single column with the canvas sticky at the top while properties and layers scroll underneath. The canvas scale fills the available width, capped by the viewport height. It offers drag, 8 handles (corners only for an aspect-locked image or a small element; larger hit targets on touch), X/Y/W/H inputs, a proportion lock (`contain` ↔ `fill`), font size, alignment, layers (front/back/one step/visibility), add missing element, undo/redo (Ctrl+Z / Ctrl+Y), «البدء من الشكل الحالي» (the existing drawing as a starting point, including a saved 101 placement), save and «إزالة التصميم الحرّ». The parts of the image outside the card show as a 22 % ghost.
- The 101 editor (`HeroArtEditor`, «موضع الصورة») stays for older apps; its device `Segmented` (320/375/412/800) is removed. The preview uses the 412 reference card width or the container width when narrower; `Descriptions` stack on xs; the modal is `min(880px, 100vw − 16px)`.

## 93.7 Known limitations

- Any overlap is allowed (the admin decides); readability of text over the image is the admin's responsibility.
- Font metrics differ slightly between browser and Flutter, so wrap points can differ by a word. Text always stays inside its box on both sides, so the composition holds.
- After an image change the old `aspect` hint stays until the layout is next saved; a `contain` image is still drawn letterboxed inside its box at the real ratio.
- The web store does not render home banners (none before this step either).
- Found, not changed: moving an **active** banner between placements returns 409 when the target placement has a row with the same `sort_order` (unique index hit before renumbering) — pre-existing, independent of this step.

## 93.8 Compatibility: what each banner shows in each app version

| Banner | App without STEP 93 (installed before this release) | App with STEP 93 |
|---|---|---|
| Existing banner, `layout = NULL` (every banner right after migration 105) | Existing drawing, unchanged (101 `art_*` or the default position; text column clear of the character, 2026-10-12 rule) | Identical: the same code path, nothing changes |
| Banner with a saved free layout | Ignores `layout`; draws the existing drawing from 101 `art_*` and the banner's title/subtitle | The free layout exactly as designed (overlap and layers as the admin set them) |
| Free layout that fails Flutter's `tryParse` (should never pass the server) | Existing drawing | Existing drawing (safety net) |
| Layout removed («إزالة التصميم الحرّ») or placement changed without a new layout | Existing drawing | Existing drawing |

The 2026-10-12 «no text over the character» rule therefore still governs every banner drawn the existing way, and no longer applies to free layouts. Migration 105 changes no row; rolling it back drops only saved layouts.

---

# STEP 94 — SERVER-SIDE LOGOUT: PER-DEVICE SESSION REVOCATION (2026-12-03)

> Number coordinated with the banner-editor work (STEP 93, migration 105). Owner approved R1 on 2026-12-03 after the session audit; both decisions below are the owner's.

## 94.1 Decisions

- Every sign-in is a **session** with its own id (`sid` in the JWT, a row in `auth_sessions`, migration `104_auth_sessions.sql`). Renewal and the token a password change returns keep the **same** `sid`.
- `POST /api/auth/logout` revokes **only the session of the token sent**. Other devices of the same account, `users.token_version` and the password are untouched.
- Durations are unchanged (`domain/session.ts`): customers 90 days sliding with no absolute maximum, admins 7 days fixed (renewal still 403 `SESSION_RENEWAL_CUSTOMERS_ONLY`).
- The app, the web store and the dashboard call logout **best effort** and always clear the local session (owner decision).
- A token whose `sid` has **no row** is rejected with `401 SESSION_REVOKED` (fail closed, owner decision). Rows are never deleted while a token for them can still be valid (§94.5).
- Token-version behaviour is unchanged: password change, admin reset, suspension, deletion and re-registration still revoke every session exactly as before. Login approval, password reset and account deletion flows are unchanged (deletion now also erases the account's `auth_sessions` rows, as the erase-list guard requires for any table with `user_id`).

## 94.2 Request checks (`middleware/auth.ts`)

Order: signature/expiry → `sub`/`sid` shape → account exists → active (`ACCOUNT_SUSPENDED`) → `tv` (`SESSION_REVOKED`) → **session** (`SESSION_REVOKED`). One query: `findAuthState` joins the session row.
- Token with `sid`: live only if the row exists for this account and `revoked_at IS NULL`.
- Token **without** `sid` (issued before 104 — every session that existed at deploy): accepted unless a revoked row carries its SHA-256 (`legacy_token_sha256`). Using it creates nothing.
- `optionalAuthenticate` (public catalog): a revoked session is served as a guest, never 401.
- A malformed `sid` in a correctly signed token → 401 `UNAUTHORIZED`.

## 94.3 Logout contract

`POST /api/auth/logout` (no `authenticate`; the service verifies the signature):
| Token | Response | Effect |
|---|---|---|
| live, with `sid` | 200 `{loggedOut: true, revoked: true}` | row revoked (`revoked_reason = 'logout'`); this session's push devices deactivated |
| already revoked / row missing / `tv` stale / account suspended or deleted | 200 `{loggedOut: true, revoked: false}` (or `true` the first time for a still-live row) | idempotent, no second write |
| legacy (no `sid`) | 200, `revoked: true` the first time, `false` after | one row keyed by the token hash, `expires_at` = the token's **verified** `exp`; `INSERT … ON CONFLICT DO UPDATE … WHERE revoked_at IS NULL` makes repeats and concurrent calls single-row and race-free |
| expired (valid signature) | 200 `revoked: false` | nothing revoked: an old token is not permission to end a session the device has since renewed |
| missing, malformed, other signature | 401 `UNAUTHORIZED` | nothing |

A repeated logout therefore always looks like success to every client.

## 94.4 Renewal and races

- Renewal (`sessionService.continue`): `UPDATE auth_sessions SET expires_at = GREATEST(expires_at, new), last_renewed_at = now() WHERE id = sid AND user_id = sub AND revoked_at IS NULL`; zero rows → 401 `SESSION_REVOKED`.
- Logout and renewal are both single `UPDATE`s on the same row guarded by `revoked_at IS NULL`; PostgreSQL row locks serialize them and re-check the predicate:
  - logout first → renewal waits, sees the row revoked, returns `SESSION_REVOKED`, extends nothing;
  - renewal first → logout waits, then revokes; the renewed token carries the same `sid`, so it is dead too.
  No interleaving leaves a valid token after a successful logout. Both orders are tested deterministically with a held transaction and a `pg_stat_activity` lock-wait barrier.
- A legacy token's renewal creates a live row holding its hash (`adoptLegacy`); renewing the same legacy token again returns the same `sid`; logging out with either token kills both; a legacy token that logged out cannot be renewed.
- A password change from a revoked session rolls back (`SESSION_REVOKED`).

## 94.5 Migration 104 and rollback

- Additive only: new table `auth_sessions`; nullable `session_id` (FK `ON DELETE SET NULL`) on `device_tokens` and `admin_push_devices`; indexes. **No backfill, no existing row changed, no session invalidated.**
- Rows are pruned (≤ 200 per login, fire-and-forget) only when `expires_at < now() − 7 days`; `expires_at` is never moved earlier (`GREATEST`), so a row outlives every token issued for it.
- Rollback: roll the **API back first** (old code ignores `sid`; every token stays valid until `exp`, logout becomes local-only again), then `backend/scripts/rollback/104_auth_sessions.down.sql`. Dropping 104 under the new API would reject every token issued after the deploy.
- A database restored from a backup taken before a session was created rejects that session (fail closed): those users sign in again.

## 94.6 Push devices

`device_tokens.session_id` / `admin_push_devices.session_id` record the session that registered the device **now** (re-registration from another session moves it). Logout deactivates `WHERE user_id = sub AND session_id = this session` only. Registration takes `FOR SHARE` on the session row: a logout that committed first is seen (401 `SESSION_REVOKED`), one that is in flight waits and then deactivates the new device. Devices registered with legacy tokens keep `session_id NULL` and are never touched by another session's logout (the client still unregisters them before logout).

## 94.7 Clients

- Flutter: `AuthCubit.logout()` = push unregister (5 s) → `POST /auth/logout` (5 s, `ApiClient.postEndingSession`, whose response never reaches `onUnauthorized`) → local clear, which always runs. No request when not signed in. Ships in the next AAB.
- Web store: `/bff/session/logout` calls the API with the cookie's token (3 s), ignores any failure, then clears the cookie.
- Dashboard: logout = web-push unregister → `endServerSession()` (3 s, marked `endsOwnSession` so a 401 does not trigger the global redirect; a config property, not a header, to avoid a CORS preflight) → clear.
- Old installed app builds keep working (they never send logout; their logout stays local-only).

# STEP 95 — NOTIFICATIONS: BELL, PAGING, HONEST PUSH STATUS, REAL FCM DELIVERY (2026-12-04)

Audit 2026-12-04 (owner-reported): the bell failed with `No enum value with that name: "restockScheduled"`, and dashboard notifications never reached phones.

## 95.1 Root causes

- **Bell:** the backend has written `restockScheduled` since migration 044; the app enum never had it and `values.byName` threw, so one row failed the whole list and the raw exception was shown. CD-7 covered DB == server == dashboard, not Flutter.
- **Push:** production AABs were built without the Firebase `--dart-define`s, so the app never registered a device (`UnconfiguredPushTokenSource`); no Firebase project existed. Broadcasts are `promotion`, governed by `offers` (off by default).

## 95.2 Owner decisions (2026-12-04)

- No server-side `restockScheduled` → `backInStock` workaround: the fix ships in the next Android release.
- Preferences are respected. Turning off `offers` silences `promotion` **only**.

## 95.3 Preference mapping (push only; in-app rows are always written)

| Type | Preference |
|---|---|
| orderAccepted, orderRejected, deliveryUpdate, receiptReminder | orders |
| reviewApproved, reviewRejected | reviews |
| backInStock, restockScheduled | stock |
| promotion | offers (default off) |
| rewardClaimed | points |

`PREF_FOR_TYPE` is `Record<NotificationType, …>`: a new type cannot compile without a preference. `birthday` governs no type (birthday-segment broadcasts are `promotion`). `receiptReminder` covers both «order completed» and the rating reminder. Both points are UNRESOLVED product questions, not changed here.

## 95.4 Contract changes (backward compatible, no migration)

- `GET /notifications?limit=1..100&before=<notification id>` → `{ items, unread, nextCursor }`. No parameters = the old newest-100 shape. Order `(created_at, id) DESC`; a cursor that is not the caller's = 400 `INVALID_CURSOR`. `unread` counts the whole list (badge).
- `POST /admin/notifications/audience` → `{ recipients, push: { configured, delivers, provider, withDevice, eligible } }`.
- Broadcast reply `push` adds `configured`, `eligible` (live device + offers on at send time). Never a delivered count.
- `GET /admin/push/status` adds `projectId` (non-secret), `delivers`, `reason` (variable names only).

## 95.5 Delivery safety

- FCM `SENDER_ID_MISMATCH`, `THIRD_PARTY_AUTH_ERROR`, bare 404/403/400 (non-token) = permanent configuration/payload rejection: row `failed` with `provider_rejected:<code>`, tokens kept. Only `UNREGISTERED` / invalid-registration-token deactivate a token.
- A customer device bound to a revoked or expired session is not sent to; session prune deactivates its devices before `ON DELETE SET NULL`.

## 95.6 App

- Unknown types read as `NotificationType.unknown`; rows parse independently.
- Badge = server `unread`; paged list with load-more; optimistic mark read / mark all; localized errors only (`notificationsLoadFailed`, offline strings).
- Push tap without order/product opens the notification centre and marks the row read; foreground messages and app resume refresh the bell.
- Release builds of staging/prod require `--dart-define-from-file=firebase/<flavor>.json` with `FIREBASE_ENV` = flavor (Gradle gate); a config for another environment disables push at runtime.

## 95.7 Dashboard

Readiness banner (configured / provider / Firebase project), push-reach preview in the composer, success messages that say «created in-app / queued for N», campaign-detail stage explanation. Nothing says «delivered».

# STEP 96 — BIRTHDAY NOTIFICATION + REWARD RECORD, OLD-CLIENT SAFE NOTIFICATION TYPES (2026-12-05)

Owner request 2026-12-05: keep the birthday preference visible; on the customer's birthday send «اليوم عيد ميلادك! 🎉 …» that opens an in-app birthday reward screen; the reward must be real and redeemable; never break older installed app versions; no invented financial terms.

## 96.1 What already existed (unchanged)

The birthday discount (migration 013, `domain/birthday.ts`, owner-fixed): **5 % of the products total, on the customer's birthday by the store calendar (`STORE_TIMEZONE`, default `Asia/Baghdad`), once per calendar year**, only after one received order and a saved date (set once, admin-correctable). Applied automatically at order creation (`orderDiscounts`, birthday first, 250 IQD rounding); `birthday_discount_usage UNIQUE (user_id, used_year)` prevents a second use. STEP 96 changes none of this.

## 96.2 Grant + notification (migration 106, `jobs/birthdayRewardJob.ts`)

- New notification type `birthday`; preference `birthday` (existing since 036) now governs it (`PREF_FOR_TYPE.birthday = 'birthday'`). Prefs gate push only; the in-app row is always written.
- `birthday_rewards (user_id, reward_year UNIQUE, birthday_on, discount_percent snapshot, notification_id)` — one grant per customer and year. Status is derived, never stored: redeemed = a usage row for that year; expired = `birthday_on` passed with no usage; else available.
- Scheduler every 10 min (`BIRTHDAY_REWARD_INTERVAL_MS`), batch 200 (`BIRTHDAY_REWARD_BATCH`), not before 09:00 store time (`BIRTHDAY_NOTIFY_FROM_HOUR`, default 9 — a UX default, adjustable). Eligibility = exactly `birthdayRepo.status().rewardAvailable` plus approved, active customer. Grant + notification + link in one transaction; the unique key makes re-runs and parallel instances no-ops.
- Arabic text is the owner's wording; Kurdish is a draft pending native review.
- Eligibility for the discount does **not** depend on the grant row: a stopped job never costs a customer the discount.

## 96.3 Reward screen and navigation

- `GET /birthday` adds `validUntil` (end of the store day, only on the day) and `usedThisYear {orderId, amount, usedAt}`.
- App: `BirthdayRewardScreen` (`/birthday-reward`): available today / used (link to the order) / locked / no date (add) / saved date; error state with retry. Web store: `birthday` notifications link to `/account/birthday`.
- One tap rule for bell and push (`routeForNotification`): order → product → `birthday` → reward screen, `rewardClaimed` → Galaxy Points; otherwise the bell (push) / nothing (bell).

## 96.4 Old installed apps (≤ 1.0.1) never receive an unknown type

App ≤ 1.0.1 parses types with `values.byName`: one unknown row kills its whole bell. The fallback in 1.0.2 does not protect installed apps. Clients now **declare** what they read: `X-Notification-Schema: 2` (app 1.0.2+, web store BFF). Without the header the API lists, counts and returns unread for the 9 legacy types only (`domain/notificationSchema.ts`) — so `restockScheduled` and `birthday` rows are hidden from old apps (they are still stored, and appear after the upgrade). Not version-sniffed: the web store and dashboard send no `X-App-Version`, and a silent client is exactly the old one. Push data is unaffected (old apps have no Firebase config and their tap router ignores `type`). A future new type needs schema 3.

## 96.5 Dashboard

- Birthdays page: «مكافآت عيد الميلاد» history (status filter, summary counts, redemption amount/time, in-app read + push queue state; never «delivered»). Read-only; `GET /api/admin/birthday-rewards` behind the `birthdays` permission.
- Composer: if some recipients turned offers off, a **warning** that they will get no push (their choice is respected, never bypassed) while the in-app notification is still created. `POST /admin/notifications` (single customer) returns `push {configured, delivers, eligible, reason}`.

## 96.6 Open owner decisions (not implemented)

1. 29 February birthdays: the discount requires an exact day match, so non-leap years grant nothing (the dashboard «today» list uses 28 Feb). Proposal: grant on 28 Feb in non-leap years — a financial rule, needs approval.
2. Rejected orders keep the birthday discount consumed (no release on rejection). Proposal: release the usage when an order that used it is rejected/cancelled before completion — needs approval.
3. Validity is the birthday itself only (existing rule). Any wider window (e.g. 7 days) is a new financial term — not implemented.

---

# STEP 97 — PER-DEVICE PUSH RETRY, ON-DEVICE DE-DUPLICATION, CUSTOMER PUSH PANEL (2026-12-05)

Owner (2026-12-05): complete the notification system end to end, including real FCM delivery on
physical Android devices; multiple devices per customer handled correctly; dashboard device and
preference visibility; never claim delivery.

## 97.1 Per-device retry (migration 107)

- Before: a row with ≥1 device accepted was settled `sent` at once; a second device that failed
  transiently (network, 5xx, 429) never got the push — re-sending the row would have duplicated it
  on the first device.
- Now: the FCM provider reports `acceptedTokens` / `transientTokens`. If any device accepted and any
  failed transiently and attempts remain, the row is retried for the failed devices **only**;
  `push_outbox.accepted_token_hashes` (SHA-256 hex, never the token) records who already accepted.
  After the last attempt the row is `sent` (accepted count across attempts) with `partial:N`.
  A failed device that disappears before the retry (logout, deactivation) ⇒ `sent` with what was
  accepted. Providers that do not report per-token results keep the previous behaviour.

## 97.2 De-duplication on the device

- Customer FCM messages carry `android.notification.tag = notificationId`: any re-send of the same
  notification to the same device (retry, refreshed token) replaces the shown one.
- Foreground (app-drawn) notifications use a stable id derived from `notificationId` (FNV-1a), not
  the per-message FCM id, for the same reason.

## 97.3 Dashboard — one customer's push state (read-only)

- `GET /api/admin/customers/:id/push` (`customers` permission; authz-matrix + permission map):
  push readiness, the customer's six preferences (as stored, never editable by admins), devices
  (row id, platform, reachable / `inactive` / `session_ended`, last seen — **no token or token
  fragment**), and the last 10 pushes with their outbox status (`sent` = accepted by FCM).
- Customer page card «الإشعارات الفورية» shows it; each preference lists the types it governs.

## 97.4 Not changed

- Preferences, mapping and the birthday reward (STEP 95/96). No new notification type ⇒ the
  old-client gate (`X-Notification-Schema`) is unchanged.
- Real delivery remains UNVERIFIED until the owner creates the Firebase projects (deploy/README §١٧)
  and the device matrix in §١٩ is run on physical phones.


# STEP 98 — APPROVED BIRTHDAY REWARD RULES; ARABIC-ONLY ADMIN MESSAGES (2026-12-05)

Owner decisions (2026-12-05), closing the questions left open in STEP 96.

## 98.1 Birthday reward — approved

- 5% (`BIRTHDAY_DISCOUNT_PERCENT`) on one order per year, unlocked by the first received
  (`COMPLETED`) order, applied automatically at checkout, valid only on the birthday in the store
  calendar (`Asia/Baghdad`). Notification from 09:00 Baghdad (`BIRTHDAY_NOTIFY_FROM_HOUR` = 9).
- **February 29** ⇒ February 28 in non-leap years. `birthdayRepo.status` and the grant job decide
  "today" with `safe_birthday_date(year, month, day) = store today` — the same function the
  dashboard's next-birthday lists use (migration 026). Previously both compared day/month exactly
  and Feb 29 customers got nothing in non-leap years.
- **Rejection forfeits the reward permanently** (anti-abuse, intentional): the redemption row in
  `birthday_discount_usage` is written inside the order-creation transaction and nothing releases
  it — not a pending rejection, not a post-approval rejection, not the customer (the birthday is
  set once; no customer route writes the reward). No server code deletes or updates a redemption
  or deletes an order (guard test).
- **Concurrency:** `UNIQUE (user_id, used_year)` + `ON CONFLICT DO NOTHING` in the order
  transaction; the loser's whole order is rolled back (`BIRTHDAY_DISCOUNT_USED`). Parallel submits
  of one cart create one order; an `Idempotency-Key` replay returns the same order.
- `status()` / the job accept an optional reference instant for tests only (`at`); production
  passes none ⇒ `now()`.

## 98.2 Admin-written notifications — Arabic only

- Messages an admin writes (one customer, selected customers, broadcast) are Arabic only and are
  delivered as written, in-app and push, also to Kurdish-interface customers. No Kurdish composer
  field; sending is never blocked for missing Kurdish text.
- Automatic system notifications keep their ar/ckb templates by `preferred_language`.

## 98.3 Tests

`backend/tests/birthday-step98.test.ts`: approved values; Feb 28 status/validity and job grant
(not 08:59, not Mar 1, not Feb 28 of a leap year); rejection (pending and post-approval) keeps the
reward used across status, quote, next order and job; customer cannot reset; source guard;
parallel/duplicate/idempotent checkouts and concurrent `consume()`; Arabic admin message to a
`ckb` customer in the list and the push payload.

# STEP 99 — PRODUCTION PUSH IN TWO STAGES: TEST ACCOUNTS, THEN EVERYONE (2026-12-05)

Owner (2026-12-05): production Firebase project `otaku-galaxy-prod` exists (Android app
`com.otakugalaxy.otaku_galaxy`); goal = fully operational production push after verification on
physical devices. Enabling real-customer delivery, production migrations/restarts, deploy/merge and the
Play upload each need separate explicit approval.

## 99.1 Customer push audience

- Before: setting `FCM_*` on the production server would have pushed to every customer with the new
  app at once — configuring Firebase and enabling customer delivery were one step.
- `PUSH_CUSTOMER_AUDIENCE` = `test_accounts` | `all`; default `test_accounts` when `APP_ENV=prod`,
  `all` elsewhere. `PUSH_TEST_USER_IDS` = comma-separated user UUIDs (invalid ⇒ fatal config error,
  count only, no values logged).
- In `test_accounts`, a customer row whose user is not listed is settled `skipped: test_mode` —
  every type, transactional included; in-app rows unchanged. Admin (staff) pushes are not affected.
  Final per row: switching to `all` never re-sends earlier rows.
- `test_mode` is counted in the existing «not configured» bucket of daily stats and campaigns
  (equation of migration 075 unchanged, no migration).
- Dashboard: readiness banner shows «وضع الاختبار» (warning, never success) with the project and the
  number of test accounts; audience preview counts only test accounts as eligible; customer push
  card labels `test_mode`; `/api/admin/push/status` returns `customerAudience`, `testAccounts`.

## 99.2 Credential self-check — `backend/scripts/pushCheck.ts`

Signs the service-account JWT, exchanges it for an access token, and calls
`messages:send` with `validate_only: true` to an unused topic: proves the key, the role, that the
FCM HTTP v1 API is enabled and the project — sends nothing. Prints project, masked email, mode and
the test-account count; never the key, token or error text. `--expect-project=` refuses a mixed
environment.

## 99.3 Least privilege

Dedicated service account with the single role «Firebase Cloud Messaging API Admin» (scope
`firebase.messaging` is all the server requests); the default `firebase-adminsdk` account is not used.

## 99.4 Client config

`firebase/prod.json` (ignored) holds the four client values + `FIREBASE_ENV=prod`, extracted from the
console download without printing; `google-services.json`, `GoogleService-Info.plist` and
`*-firebase-adminsdk-*.json` are ignored everywhere. No Gradle change (no google-services plugin).

# STEP 100 — BULK PRODUCT CREATION: ONE IMAGE = ONE INDEPENDENT PRODUCT (2026-12-06)

Owner-approved architecture (audit 2026-12-06). Up to 80 **independent products** in one workflow — not
designs/variants of one product (that is STEP 86's «التصاميم بالجملة», unchanged). Each product gets its
own id, name, description, price, stock, category/subcategory, primary image, extra gallery and the
batch's publication settings, and behaves exactly like a product created through «إضافة منتج».

## 100.1 Owner decisions

- **Shared name/description/price/stock** are initial assignments, never synchronisation. Changing a
  shared value updates only the products whose **that field** was not edited individually (override
  flag per field). «استبدال الكل» writes the value into every product after a confirmation and clears
  that field's flags. No number, file name or suffix is ever added to the name.
- **Publication = batch**: one `ProductScheduleCard` configuration (hidden / scheduled / now, sale
  with publish or later) for the whole batch, converted by the existing `scheduleFromFields`. Per-product
  overrides are not in v1.
- **Upload rate limits unchanged** (`uploadMaxPerAdmin` 200 / 15 min, global 300 / 15 min). A 429
  pauses the dashboard queue and resumes automatically; it is never a failure.

## 100.2 API — `POST /api/admin/products/bulk` (`can('products')`)

- Header `Idempotency-Key: <uuid>` required (`IDEMPOTENCY_KEY_REQUIRED`).
- Body (strict, unknown keys rejected): `categoryId`, `subcategoryId?`, `isActive?`, `publishAt?`,
  `availableForSaleAt?`, `items[1..80]` of `{ nameAr, descriptionAr, price > 0, stock 0..100000,
  images[1..10] }` — `images[0]` is the primary image. Same field rules as single create.
- Images must be `/uploads/…` references present in `media_files` with purpose `product`; a reference
  may not appear twice in the batch (across products or inside one gallery). Single create keeps its
  looser rule (legacy https refs).
- Validation errors: `400 VALIDATION_ERROR`, message «المنتج N: …», `error.details.items[] =
  { index (0-based, null = batch field), field, message }` — every issue at once.
- One transaction: the key is claimed first in `product_bulk_batches`, references are checked, then
  each item goes through `insertProduct` (extracted unchanged from `createProduct`, including
  `processProductSchedules`). Any failure rolls back the whole batch (constraint errors are translated
  and carry the product number). Success `201 { count, products[{index,id,nameAr}], replayed:false }`.
- Same key + same body ⇒ `200`, `Idempotency-Replayed: true`, the original products (deleted ones are
  skipped, never recreated). Same key + different body or another admin ⇒ `409
  IDEMPOTENCY_KEY_REUSED`. Concurrent duplicates wait on the unique key; one batch is created.
- Audit: one row `product.bulk_create` (target `product_bulk_batch` = the key; count, category,
  publication, first product id). The full ordered id list lives in `product_bulk_batches` because the
  audit scrubber truncates arrays.

## 100.3 Migration 108 — `product_bulk_batches`

`idempotency_key UUID PK, admin_id → users (SET NULL), fingerprint sha256 hex, product_ids UUID[] (≤ 80),
created_at`. Nothing else changes (products, gallery, stock untouched). Rollback
`scripts/rollback/108_product_bulk_batches.down.sql` drops the table only; bulk-created products stay.

## 100.4 Dashboard — `/products/bulk-new`

Entry points: «إضافة منتجات بالجملة» on Products (keeps the browsed category) and «إضافة بالجملة» per
category on Categories. Stages: category → images → shared values → products (card grid; drawer per
product for description, primary replace/retry and its own extra gallery up to 9) → publication →
review (count, every product's image/name/description/price/stock/state, category, publication; submit
disabled while anything is invalid or uploading).

- Upload queue: 3 concurrent, stable client keys, per-image retry/replace/remove (in-flight upload
  aborted), progress per image and overall. 429: pause, wait `Retry-After` / `RateLimit-Reset` /
  `error.retryAfterSeconds` when readable, else 15 s doubling to 5 min, then resume. [NOTE] the
  dashboard is cross-origin and the API does not expose these headers in CORS, so browsers usually see
  none and the back-off applies.
- Previews are `blob:` URLs kept while the image is in the draft (no re-download of originals) and
  revoked on remove/replace/leave.
- One Idempotency-Key per batch, reused for every retry; a 409 shows a warning with a confirmed «دفعة
  جديدة» that issues a new key. Double clicks send one request. `beforeunload` warns while unsaved.
- Session draft (`sessionStorage`): fully uploaded products only (references, never bytes) plus the
  key, so a reload after a lost response replays instead of duplicating. Cleared on success.

---

# STEP 101 — DELETE A CUSTOMER ACCOUNT FROM THE DASHBOARD (2026-12-14)

Owner decisions (2026-12-14):

- **Who:** the Super Admin only. Sub-admins never see the button, and the route is
  `requireSuperAdmin`, even for a sub-admin with the Customers section.
- **Open orders:** refused with 409 `ACCOUNT_HAS_ACTIVE_ORDERS`, the same rule as self-deletion (STEP 78 E3).
- **Proof:** the admin types **their own** password now (400 `INVALID_CURRENT_PASSWORD` otherwise). The
  reason is optional, up to 500 characters, and is stored in `account_deletions.reason`.

API: `POST /api/admin/customers/:id/delete` `{ password, reason? }` uses `requireSuperAdmin` and
`accountDeletionRateLimiter` (keyed per admin). It returns `{ reference, deletedAt, retainedOrders }`.
The target must be a live customer (`role='customer'`, phone not NULL). An admin id, a tombstone or an
unknown id gets 404.

The erasure is exactly STEP 78's: `eraseCustomer` (accountDeletionService.ts) is shared by both paths, so what
is erased and what is retained cannot drift apart. The customer's sessions die and the number is freed.
In the same transaction, *after* the erasure (which blanks that customer's audit details), one
`admin_audit_log` row is written: `customer.deleted` with `{ reference, retainedOrders }`. It carries no
name, phone or reason. No migration.

Dashboard: a red «حذف الحساب» button in the customer profile header, shown to the Super Admin only. It
opens a dialog with an irreversible-action warning, the admin password and an optional reason. On
success it shows a toast with the reference and returns to the customers list. The server's error
message (wrong password, active order) is shown as is.

---

# STEP 102 — APP RELEASE 1.0.3 (5) (2026-12-22)

App only: no API, database or dashboard change.

- **Category screen shows every product.** `fetchCategoryProducts` read page 1 only (50, the server's
  maximum), and the subcategory tabs filter that same list. In production a category of 64 products hid
  14, and one whole subcategory looked empty. The repository now reads pages until `hasMore` is false,
  drops a product repeated across pages, and throws when any page fails (the error state, never a
  silently short list). Guard: `test/category_products_all_pages_test.dart`.
- **Delivery card on tablets** (PR #105, cherry-picked): the card fills the strip, so both artwork layers align.
- **`17.png`** (product details, reviews): the same drawing with the white fringe removed.
- The update policy keeps its 1.0.2 minimum until 1.0.3 is live on Google Play.
