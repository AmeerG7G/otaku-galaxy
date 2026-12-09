import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/database/pool.js';
import { BACKFILL_LOCK_KEY, runMediaVariantsBackfill } from '../src/jobs/mediaVariantsBackfill.js';
import { mediaRepo } from '../src/repositories/mediaRepo.js';
import {
  generateImageVariants,
  IMAGE_VARIANT_SPECS,
  variantStorageKey,
} from '../src/services/imageVariants.js';
import { mediaService } from '../src/services/mediaService.js';
import { sniffImageMime, storage, uploadsRoot } from '../src/storage/index.js';
import { config } from '../src/config/index.js';
import { api, createAdminUser, seedTestCatalog } from './helpers.js';

/**
 * Image variants (G-10, migration 109): generation, the upload hook, the
 * product API's variant map and the backfill.
 *
 * [CRITICAL] The original is never changed; a variant is never wider than its
 * original; any failure leaves the original as the only (and working) file.
 */

/** A non-trivial photo-like image (gradients + pattern) of the given size. */
async function photo(width: number, height: number, format: 'jpeg' | 'png' = 'jpeg', orientation?: number) {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3;
      pixels[i] = Math.floor((x * 255) / width);
      pixels[i + 1] = Math.floor((y * 255) / height);
      pixels[i + 2] = ((x >> 3) ^ (y >> 3)) & 0xff;
    }
  }
  let image = sharp(pixels, { raw: { width, height, channels: 3 } });
  image = format === 'jpeg' ? image.jpeg({ quality: 92 }) : image.png();
  // EXIF that must not survive into a variant (a GPS-like private field).
  image = image.withExif({ IFD0: { Copyright: 'private-exif-marker' } });
  if (orientation) image = image.withMetadata({ orientation });
  return image.toBuffer();
}

const diskPath = (url: string) => path.join(uploadsRoot, url.replace(/^\/uploads\//, ''));

/** Every media row this file creates — rows, originals and variant files removed at the end. */
const createdMedia: string[] = [];
const createdProducts: string[] = [];

async function cleanupMedia(id: string) {
  const { rows } = await db.query<{ storage_key: string }>(
    `SELECT storage_key FROM media_variants WHERE media_id = $1
     UNION ALL SELECT storage_key FROM media_files WHERE id = $1`,
    [id],
  );
  for (const row of rows) await storage.remove(row.storage_key);
  await db.query('DELETE FROM media_files WHERE id = $1', [id]);
}

afterAll(async () => {
  for (const id of createdProducts) await db.query('DELETE FROM products WHERE id = $1', [id]);
  for (const id of createdMedia) await cleanupMedia(id);
});

describe('generateImageVariants — sizes, WebP, no upscale, orientation, metadata', () => {
  it('a large photo gets thumb (400) and medium (1200), both WebP, aspect kept, smaller than the original', async () => {
    const original = await photo(2000, 1500);
    const variants = await generateImageVariants(original);
    expect(variants.map((v) => [v.name, v.width, v.height])).toEqual([
      ['thumb', 400, 300],
      ['medium', 1200, 900],
    ]);
    for (const v of variants) {
      expect(sniffImageMime(v.buffer)).toBe('image/webp');
      const meta = await sharp(v.buffer).metadata();
      expect(meta.format).toBe('webp');
      expect([meta.width, meta.height]).toEqual([v.width, v.height]);
      // Metadata stripped: no EXIF, no orientation tag.
      expect(meta.exif).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
      expect(v.buffer.byteLength).toBeLessThan(original.byteLength);
    }
  });

  it('[CRITICAL] never upscales: an 800-px original gets a thumb and a medium of at most 800 px', async () => {
    const variants = await generateImageVariants(await photo(800, 600));
    expect(variants.find((v) => v.name === 'thumb')?.width).toBe(400);
    for (const v of variants) expect(v.width).toBeLessThanOrEqual(800);
  });

  it('[CRITICAL] never upscales: a 300-px original gets at most one variant, at its own width', async () => {
    const variants = await generateImageVariants(await photo(300, 200, 'png'));
    expect(variants.length).toBeLessThanOrEqual(1);
    for (const v of variants) expect([v.width, v.height]).toEqual([300, 200]);
  });

  it('applies EXIF orientation: a landscape-encoded photo tagged "rotate 90" comes out portrait', async () => {
    const original = await photo(1600, 1200, 'jpeg', 6);
    const variants = await generateImageVariants(original);
    expect(variants.map((v) => [v.name, v.width, v.height])).toEqual([
      ['thumb', 400, 533],
      ['medium', 1200, 1600],
    ]);
  });

  it('throws on bytes that only look like an image (the caller falls back to the original)', async () => {
    const fakeJpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
    await expect(generateImageVariants(fakeJpeg)).rejects.toThrow();
  });

  it('variant keys sit next to the original and carry the target width (immutable caching)', () => {
    expect(variantStorageKey('product/2026/12/abc.jpg', 'thumb')).toBe('product/2026/12/abc.thumb400.webp');
    expect(variantStorageKey('product/2026/12/abc.png', 'medium')).toBe('product/2026/12/abc.medium1200.webp');
    expect(variantStorageKey('a.b/c', 'thumb')).toBe('a.b/c.thumb400.webp');
    expect(IMAGE_VARIANT_SPECS.map((s) => s.width)).toEqual([400, 1200]);
  });
});

describe('[CRITICAL] upload: variants generated, failure never fails the upload', () => {
  let adminToken: string;
  beforeAll(async () => {
    adminToken = await createAdminUser();
  });

  const upload = (bytes: Buffer, name: string, type: string) =>
    api
      .post('/api/admin/uploads')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', bytes, { filename: name, contentType: type })
      .field('purpose', 'product');

  it('a real photo: 201 with `url` unchanged, a `variants` map, files on disk, rows recorded, served like originals', async () => {
    const original = await photo(1800, 1200);
    const response = await upload(original, 'shirt.jpg', 'image/jpeg');
    expect(response.status).toBe(201);
    const { id, url, variants } = response.body.data;
    createdMedia.push(id);

    expect(url).toMatch(/^\/uploads\/product\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.jpg$/);
    // The original is stored byte for byte.
    expect(readFileSync(diskPath(url)).equals(original)).toBe(true);

    const base = url.replace(/\.jpg$/, '');
    expect(variants).toEqual({
      thumb: { url: `${base}.thumb400.webp`, width: 400, height: 267 },
      medium: { url: `${base}.medium1200.webp`, width: 1200, height: 800 },
    });
    for (const v of Object.values(variants) as Array<{ url: string }>) {
      expect(existsSync(diskPath(v.url))).toBe(true);
      // Same route, same caching as originals (express.static, immutable 30d).
      const served = await api.get(v.url);
      expect(served.status).toBe(200);
      expect(served.headers['content-type']).toBe('image/webp');
      expect(served.headers['cache-control']).toBe((await api.get(url)).headers['cache-control']);
      expect(served.headers['cache-control']).toContain('immutable');
    }

    const { rows } = await db.query(
      `SELECT variant, mime_type, width, height, size_bytes > 0 AS has_bytes
         FROM media_variants WHERE media_id = $1 ORDER BY variant`,
      [id],
    );
    expect(rows).toEqual([
      { variant: 'medium', mime_type: 'image/webp', width: 1200, height: 800, has_bytes: true },
      { variant: 'thumb', mime_type: 'image/webp', width: 400, height: 267, has_bytes: true },
    ]);
    const { rows: file } = await db.query(
      'SELECT variants_generated_at IS NOT NULL AS done, variants_error FROM media_files WHERE id = $1',
      [id],
    );
    expect(file[0]).toEqual({ done: true, variants_error: null });
  });

  it('[CRITICAL] undecodable image bytes (valid magic): still 201, `variants: {}`, original kept, failure recorded', async () => {
    const fakeJpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
    const response = await upload(fakeJpeg, 'broken.jpg', 'image/jpeg');
    expect(response.status).toBe(201);
    const { id, url, variants } = response.body.data;
    createdMedia.push(id);
    expect(variants).toEqual({});
    expect(readFileSync(diskPath(url)).equals(fakeJpeg)).toBe(true);
    const { rows } = await db.query(
      `SELECT variants_error IS NOT NULL AS failed,
              (SELECT count(*)::int FROM media_variants WHERE media_id = $1) AS variants
         FROM media_files WHERE id = $1`,
      [id],
    );
    expect(rows[0]).toEqual({ failed: true, variants: 0 });
  });

  it('[CRITICAL] a storage failure while writing a variant leaves no variant behind and the original intact', async () => {
    const original = await photo(1000, 800);
    const saved = await storage.save({ buffer: original, mimeType: 'image/jpeg', purpose: 'product' });
    const media = await mediaRepo.create(db, {
      storageKey: saved.storageKey,
      url: saved.url,
      purpose: 'product',
      mimeType: 'image/jpeg',
      sizeBytes: original.byteLength,
      uploadedBy: null,
    });
    createdMedia.push(media.id);

    const realSaveAt = storage.saveAt.bind(storage);
    let calls = 0;
    storage.saveAt = async (key, buffer) => {
      calls += 1;
      if (calls === 2) throw new Error('ENOSPC: disk full');
      return realSaveAt(key, buffer);
    };
    try {
      expect(await mediaService.generateVariants(media, original)).toEqual({});
    } finally {
      storage.saveAt = realSaveAt;
    }
    // The thumb written before the failure was removed again.
    expect(existsSync(path.join(uploadsRoot, variantStorageKey(media.storageKey, 'thumb')))).toBe(false);
    expect(readFileSync(diskPath(media.url)).equals(original)).toBe(true);
    const { rows } = await db.query('SELECT variants_error FROM media_files WHERE id = $1', [media.id]);
    expect(rows[0]!.variants_error).toContain('ENOSPC');
  });
});

describe('product API: `imageVariants` map (additive)', () => {
  it('maps each image and colour image to its variants; `images` and `imageUrl` stay the original references', async () => {
    const { categoryId } = await seedTestCatalog();
    const { rows: [product] } = await db.query<{ id: string }>(
      `INSERT INTO products (name, description, price, category_id, stock)
       VALUES ($1, 'وصف', 10000, $2, 5) RETURNING id`,
      [`منتج نسخ ${randomUUID().slice(0, 8)}`, categoryId],
    );
    createdProducts.push(product!.id);

    const withVariants = await storage.save({ buffer: await photo(1500, 1500), mimeType: 'image/jpeg', purpose: 'product' });
    const media = await mediaRepo.create(db, {
      storageKey: withVariants.storageKey,
      url: withVariants.url,
      purpose: 'product',
      mimeType: 'image/jpeg',
      sizeBytes: 1,
      uploadedBy: null,
    });
    createdMedia.push(media.id);
    const map = await mediaService.generateVariants(media, readFileSync(diskPath(media.url)));
    expect(Object.keys(map).sort()).toEqual(['medium', 'thumb']);

    // An old image with no variants yet (pre-109 or not backfilled), and an external URL.
    const legacyUrl = `/uploads/product/2020/01/${randomUUID()}.jpg`;
    const colourUrl = media.url;
    await db.query(
      `INSERT INTO product_images (product_id, url, sort_order) VALUES ($1, $2, 0), ($1, $3, 1), ($1, 'https://cdn.example/x.jpg', 2)`,
      [product!.id, media.url, legacyUrl],
    );
    await db.query(
      `INSERT INTO product_variants (product_id, color_name, image_url, stock) VALUES ($1, 'أحمر', $2, 3)`,
      [product!.id, colourUrl],
    );

    const response = await api.get(`/api/catalog/products/${product!.id}`);
    expect(response.status).toBe(200);
    const body = response.body.data;
    const item = body.product ?? body;
    // Existing fields unchanged — the current app keeps loading originals.
    expect(item.images).toEqual([media.url, legacyUrl, 'https://cdn.example/x.jpg']);
    expect(item.variants[0].imageUrl).toBe(colourUrl);
    expect(item.imageVariants).toEqual({ [media.url]: map });
    expect(item.imageVariants[media.url].thumb).toEqual({
      url: media.url.replace(/\.jpg$/, '.thumb400.webp'),
      width: 400,
      height: 400,
    });

    // The list endpoint carries the same map.
    const list = await api.get('/api/catalog/products').query({ categoryId, limit: 50 });
    const listed = (list.body.data.items as Array<{ id: string; imageVariants: unknown }>).find((p) => p.id === product!.id);
    expect(listed?.imageVariants).toEqual({ [media.url]: map });
  });

  it('a product without any variant has `imageVariants: {}`', async () => {
    const { categoryId } = await seedTestCatalog();
    const { rows: [product] } = await db.query<{ id: string }>(
      `INSERT INTO products (name, description, price, category_id, stock)
       VALUES ($1, 'وصف', 10000, $2, 5) RETURNING id`,
      [`منتج بلا نسخ ${randomUUID().slice(0, 8)}`, categoryId],
    );
    createdProducts.push(product!.id);
    const response = await api.get(`/api/catalog/products/${product!.id}`);
    const item = response.body.data.product ?? response.body.data;
    expect(item.imageVariants).toEqual({});
  });
});

describe('[CRITICAL] backfill: idempotent, resumable, never touches originals', () => {
  /** A file uploaded before 109: stored, recorded, never processed. */
  async function legacyMedia(buffer: Buffer | null) {
    const key = `product/2025/01/${randomUUID()}.jpg`;
    if (buffer) await storage.saveAt(key, buffer);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO media_files (storage_key, url, purpose, mime_type, size_bytes, created_at)
       VALUES ($1, $2, 'product', 'image/jpeg', $3, now() - interval '400 days') RETURNING id`,
      [key, `/uploads/${key}`, buffer?.byteLength ?? 1],
    );
    createdMedia.push(rows[0]!.id);
    return { id: rows[0]!.id, key };
  }

  async function state(id: string) {
    const { rows } = await db.query<{ done: boolean; error: string | null; variants: number }>(
      `SELECT variants_generated_at IS NOT NULL AS done, variants_error AS error,
              (SELECT count(*)::int FROM media_variants WHERE media_id = $1) AS variants
         FROM media_files WHERE id = $1`,
      [id],
    );
    return rows[0]!;
  }

  it('dry run counts and changes nothing', async () => {
    const a = await legacyMedia(await photo(900, 900));
    const report = await runMediaVariantsBackfill(db, { dryRun: true });
    expect(report.pending).toBeGreaterThanOrEqual(1);
    expect(report.processed).toBe(0);
    expect(await state(a.id)).toEqual({ done: false, error: null, variants: 0 });
  });

  it('resumes after a partial run, then a second full run is a no-op', async () => {
    // Drain anything left by other files so the counts below are this test's.
    await runMediaVariantsBackfill(db);

    const originals = [await photo(1300, 900), await photo(1400, 1000), await photo(200, 150, 'png')];
    const items = [];
    for (const bytes of originals) items.push({ ...(await legacyMedia(bytes)), bytes });

    // "Interrupted" after one file.
    const first = await runMediaVariantsBackfill(db, { limit: 1 });
    expect(first.processed).toBe(1);
    expect((await state(items[0]!.id)).done).toBe(true);
    expect((await state(items[1]!.id)).done).toBe(false);

    const rest = await runMediaVariantsBackfill(db);
    expect(rest.processed).toBe(2);
    expect(await state(items[1]!.id)).toEqual({ done: true, error: null, variants: 2 });
    // The tiny PNG: processed, at most one same-size variant, never processed again.
    expect((await state(items[2]!.id)).done).toBe(true);

    // Originals byte for byte.
    for (const item of items) expect(readFileSync(path.join(uploadsRoot, item.key)).equals(item.bytes)).toBe(true);

    const again = await runMediaVariantsBackfill(db);
    expect(again).toMatchObject({ pending: 0, processed: 0, withVariants: 0, failed: 0 });
  });

  it('a missing original is recorded as failed, skipped next time, and retried only with retryFailed', async () => {
    await runMediaVariantsBackfill(db);
    const missing = await legacyMedia(null);
    const run = await runMediaVariantsBackfill(db);
    expect(run).toMatchObject({ processed: 1, failed: 1 });
    expect((await state(missing.id)).error).toContain('ENOENT');

    expect((await runMediaVariantsBackfill(db)).processed).toBe(0);

    // The file turns up (restored from a backup): retryFailed processes it.
    await storage.saveAt(missing.key, await photo(1000, 700));
    // (Other recorded failures are retried too — e.g. the disk-full case above.)
    const retried = await runMediaVariantsBackfill(db, { retryFailed: true });
    expect(retried.withVariants).toBeGreaterThanOrEqual(1);
    expect(await state(missing.id)).toEqual({ done: true, error: null, variants: 2 });
  });

  it('a second concurrent run does nothing (advisory lock)', async () => {
    const holder = new pg.Client({ connectionString: config.testDatabaseUrl });
    await holder.connect();
    try {
      await holder.query('SELECT pg_advisory_lock($1)', [BACKFILL_LOCK_KEY]);
      const report = await runMediaVariantsBackfill(db);
      expect(report).toMatchObject({ locked: true, processed: 0 });
    } finally {
      await holder.end();
    }
  });
});
