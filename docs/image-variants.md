# Image variants (G-10, migration 109)

Phones used to download every product image at its original size (prod sample,
2026-12 audit OG-PERF-01: median 144 KB, p90 949 KB, max 4.3 MB) even for a
180-px card. Since G-10 the API keeps two smaller WebP copies of every upload
and tells clients about them; clients that do not know about them keep loading
the originals exactly as before.

Owner decisions (2026-12-09): variants are generated on our own server (no paid
Cloudflare resizing); originals are never modified or deleted; never upscale.

## What is generated

| variant  | width (max) | used for |
|----------|-------------|----------|
| `thumb`  | 400 px      | product cards, gallery thumbnails, admin tables |
| `medium` | 1200 px     | product page main image, `og:image` link previews |
| original | as uploaded | zoom, JSON-LD `image`, every client that ignores variants |

- WebP, quality 80, EXIF orientation applied, all metadata stripped (EXIF, GPS, ICC).
- Never wider than the original. A variant that would be the original's own size
  and not smaller in bytes is not kept; a larger spec that would repeat a smaller
  one's size is not kept (a 300-px image has at most one variant).
- Library: `sharp` 0.34 (prebuilt libvips; `@img/sharp-linuxmusl-x64` is used in
  the `node:22-alpine` image, no build tools needed).
- Code: `backend/src/services/imageVariants.ts` (generation),
  `mediaService.generateVariants` (write + record, shared by upload and backfill).

### Storage and serving

A variant sits next to its original, with the target width in its name:

```
/uploads/product/2026/12/<uuid>.jpg                 original (unchanged)
/uploads/product/2026/12/<uuid>.thumb400.webp       thumb
/uploads/product/2026/12/<uuid>.medium1200.webp     medium
```

So variants are served by the same `express.static` (`immutable`, 30 days), the
same nginx `location`s (`/uploads/product/` stays crawlable with
`X-Robots-Tag: all`; other purposes keep `noindex`) and the same uploads volume.
No nginx or compose change is needed.

[CRITICAL] Because uploads are cached `immutable`, a future change of size or
quality must use a new name (the width is in the name for this reason) — never
rewrite an existing variant file.

### Failure is never fatal

Generation runs after the original is stored and its `media_files` row is
written. Any failure (undecodable bytes behind valid magic bytes, a decoding
bound of 40 MP, disk full while writing a variant) removes only the variant
files it wrote, records the reason in `media_files.variants_error`, and the
upload still returns 201 with `variants: {}`. Magic bytes remain the only type
authority (STEP 65): sharp only ever sees files `sniffImageMime` accepted.

## Database (migration 109, additive)

- `media_variants (media_id → media_files, variant 'thumb'|'medium', storage_key UNIQUE, url, mime_type 'image/webp', width, height, size_bytes)`, PK `(media_id, variant)`.
- `media_files.variants_generated_at` (NULL = not processed yet) and
  `media_files.variants_error` (why generation failed). No existing column changes.
- Partial index `idx_media_files_variants_pending (created_at, id) WHERE variants_generated_at IS NULL` — the backfill queue.
- Down: `backend/scripts/rollback/109_media_variants.down.sql` (drops the table,
  the two columns and the index; variant files stay on disk, unreferenced and
  harmless). Roll the API back first.

## API contract (additive)

Every change here is additive: existing fields keep their meaning, so clients
that predate it (the current Android app included) keep working.

### API — Shapes

```ts
interface ImageVariant { url: string; width: number; height: number }
// A missing key means "no such copy: use the original".
interface ImageVariants { thumb?: ImageVariant; medium?: ImageVariant }
```

`url` values are relative media references (`/uploads/...`), resolved against
the media origin exactly like every other media reference (migration 021).

### API — Product (every endpoint that returns a product)

`GET /api/catalog/products`, `/products/:id`, `/products/search`, listings,
favorites, and the admin product endpoints (all built by `mapProduct`) gain:

```jsonc
{
  "images": ["/uploads/product/2026/12/a.jpg", "/uploads/product/2020/01/old.jpg"], // unchanged: originals
  "variants": [{ "imageUrl": "/uploads/product/2026/12/c.png", "...": "..." }],      // unchanged
  "imageVariants": {
    "/uploads/product/2026/12/a.jpg": {
      "thumb":  { "url": "/uploads/product/2026/12/a.thumb400.webp",   "width": 400,  "height": 400 },
      "medium": { "url": "/uploads/product/2026/12/a.medium1200.webp", "width": 1200, "height": 1200 }
    },
    "/uploads/product/2026/12/c.png": {
      "thumb": { "url": "/uploads/product/2026/12/c.thumb400.webp", "width": 300, "height": 300 }
    }
  }
}
```

- Keyed by the original reference exactly as it appears in `images` or in a
  colour's `imageUrl`. Covers both.
- `{}` when nothing has variants. An image absent from the map (uploaded before
  109 and not backfilled yet, external URL, generation failed) has no variants.
- A small image may have `thumb` only (never upscaled; at most its own width).
- Clients pick `thumb` for cards/lists, `medium` for a full-width image, the
  original from `images` for zoom; each falls back to the original.
- Never send `imageVariants` or a variant URL back: writes (`images`,
  `imageUrl`) take the original references only.

### API — Upload (`POST /api/uploads`, `POST /api/admin/uploads`)

```jsonc
{ "id": "…", "url": "/uploads/product/2026/12/a.jpg", "variants": { "thumb": {…}, "medium": {…} } }
```

`id` and `url` are unchanged; `variants` is new and may be `{}` (small image,
or generation failed — the upload itself never fails because of variants).
Store `url`, as before.

### API — Compatibility

- The current Android app reads `images`, colour `imageUrl` and the upload's
  `url` only; unknown fields are ignored by its hand-written `fromJson`. It keeps
  showing the originals exactly as today.
- Other image-carrying fields (banners, categories, franchises, avatars,
  reviews, cart/order lines) are unchanged in this release; their uploads do get
  variants, which a later change can expose the same way.

## Backfill (existing media)

Uploads before 109 have no variants until the backfill runs. It is **manual
only**: the API, its job timers and the deploy never start it. Run it only with
the owner's approval, after migration 109 is applied and the new API is live.

- Idempotent: each file is processed once (`variants_generated_at`); a second
  full run reports `pending: 0, processed: 0`.
- Resumable: works in `created_at, id` order; stop it at any time (Ctrl-C) and
  the next run continues with what is left.
- Read-only on originals. A missing/unreadable original or undecodable file is
  recorded as failed and skipped; `--retry-failed` tries those again.
- One run at a time (PostgreSQL advisory lock); a second run exits with code 2.

It runs inside the API's runtime image (sharp + the uploads volume), from the
release checkout, with the same variables as the deploy:

```bash
( set -e
  cd /srv/otaku-galaxy-staging      # the live staging checkout
  export ENV_FILE=./backend/.env.staging HOST_PORT=4001 IMAGE_TAG=staging-$(git rev-parse --short HEAD)
  # 1. how much is pending — changes nothing
  docker compose -p staging run --rm --no-deps -T api node dist/cli/mediaVariantsBackfill.js --dry-run
  # 2. a trial on 20 files, then check a few on the site
  docker compose -p staging run --rm --no-deps -T api node dist/cli/mediaVariantsBackfill.js --limit 20
  # 3. the rest (safe to interrupt and re-run)
  docker compose -p staging run --rm --no-deps -T api node dist/cli/mediaVariantsBackfill.js
)
```

Options: `--dry-run`, `--limit N` (stop after N files), `--batch N` (rows per
query, default 50), `--retry-failed`. The last line prints a JSON report
(`pending, processed, withVariants, withoutVariants, failed`).

Locally: `cd backend && npm run media:variants:backfill -- --dry-run`.

Disk: variants add roughly a quarter of the originals' size (measured 2026-12-09
on 182 sample images: originals 74.3 MB, thumb 4.1 MB + medium 12.8 MB). Check
`df -h` on the uploads volume before the full run.

## Clients

- Web store: cards use `thumb`, the product page's main image `medium` and its
  thumbnail buttons `thumb`, `og:image` `medium`; JSON-LD keeps the originals.
  Each falls back to the original (`imageFor` in `web-store/src/lib/media.ts`).
- Admin: products and offers tables use `thumb` (`thumbReference` in
  `admin/src/utils/media.ts`); editors keep the originals. Saved references are
  always the originals.
- Flutter app: unchanged in this release — it reads `images`/`imageUrl` and the
  upload's `url` only, and ignores the new fields. Using variants there is a
  later app release.
