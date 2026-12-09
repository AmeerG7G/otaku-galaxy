# API contract notes

This file collects contract changes that every client (Flutter app, web store,
admin dashboard) must be able to rely on. Every change listed here is additive:
existing fields keep their meaning, so clients that predate a change keep
working.

## Image variants (G-10, migration 109, 2026-12-09)

Background and operations: `docs/reference/image-variants.md`.

### Shapes

```ts
interface ImageVariant { url: string; width: number; height: number }
// A missing key means "no such copy: use the original".
interface ImageVariants { thumb?: ImageVariant; medium?: ImageVariant }
```

`url` values are relative media references (`/uploads/...`), resolved against
the media origin exactly like every other media reference (migration 021).

### Product (every endpoint that returns a product)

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

### Upload (`POST /api/uploads`, `POST /api/admin/uploads`)

```jsonc
{ "id": "…", "url": "/uploads/product/2026/12/a.jpg", "variants": { "thumb": {…}, "medium": {…} } }
```

`id` and `url` are unchanged; `variants` is new and may be `{}` (small image,
or generation failed — the upload itself never fails because of variants).
Store `url`, as before.

### Compatibility

- The current Android app reads `images`, colour `imageUrl` and the upload's
  `url` only; unknown fields are ignored by its hand-written `fromJson`. It keeps
  showing the originals exactly as today.
- Other image-carrying fields (banners, categories, franchises, avatars,
  reviews, cart/order lines) are unchanged in this release; their uploads do get
  variants, which a later change can expose the same way.
