import type pg from 'pg';
import { mediaRepo } from '../repositories/mediaRepo.js';
import { mediaService } from '../services/mediaService.js';
import { storage } from '../storage/index.js';

/**
 * Variant backfill (109, G-10): generates `thumb`/`medium` for media uploaded
 * before variants existed.
 *
 * [CRITICAL]
 *   • Manual only — never started by the API, a job timer or a deploy. The
 *     owner runs it (see `docs/reference/image-variants.md`).
 *   • Idempotent and resumable: a file is processed once
 *     (`media_files.variants_generated_at`), in `created_at, id` order. An
 *     interrupted run continues where it stopped; a second complete run
 *     finds nothing to do.
 *   • Originals are only read, never written, moved or deleted.
 *   • A file that cannot be read or decoded is marked failed with its reason
 *     and skipped; `retryFailed` tries those again.
 *   • One run at a time (session advisory lock); a second one exits at once.
 */

/** `hashtext('media_variants_backfill')`-style constant, unique in this codebase. */
export const BACKFILL_LOCK_KEY = 109_001;

export interface BackfillOptions {
  /** Files read per query. */
  batchSize?: number;
  /** Stop after this many files (a trial run); default: all. */
  limit?: number;
  /** Count what is pending and change nothing. */
  dryRun?: boolean;
  /** Also retry files whose earlier attempt failed. */
  retryFailed?: boolean;
  log?: (line: string) => void;
}

export interface BackfillReport {
  locked: boolean;
  pending: number;
  processed: number;
  withVariants: number;
  withoutVariants: number;
  failed: number;
}

export async function runMediaVariantsBackfill(
  pool: pg.Pool,
  options: BackfillOptions = {},
): Promise<BackfillReport> {
  const batchSize = options.batchSize ?? 50;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const log = options.log ?? (() => undefined);
  const report: BackfillReport = {
    locked: false,
    pending: 0,
    processed: 0,
    withVariants: 0,
    withoutVariants: 0,
    failed: 0,
  };

  const lockClient = await pool.connect();
  try {
    const { rows } = await lockClient.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [
      BACKFILL_LOCK_KEY,
    ]);
    if (!rows[0]!.ok) {
      report.locked = true;
      log('another backfill is running — nothing done');
      return report;
    }
    try {
      const { rows: count } = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM media_files
          WHERE variants_generated_at IS NULL OR ($1::boolean AND variants_error IS NOT NULL)`,
        [options.retryFailed === true],
      );
      report.pending = Number(count[0]!.n);
      log(`pending: ${report.pending}`);
      if (options.dryRun) return report;

      let after: { createdAt: Date; id: string } | null = null;
      while (report.processed < limit) {
        const batch = await mediaRepo.pendingVariants(pool, {
          limit: Math.min(batchSize, limit - report.processed),
          after,
          retryFailed: options.retryFailed,
        });
        if (batch.length === 0) break;
        for (const media of batch) {
          after = { createdAt: media.createdAt, id: media.id };
          report.processed += 1;
          let original: Buffer;
          try {
            original = await storage.read(media.storageKey);
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code ?? 'READ_FAILED';
            await mediaRepo.markVariantsFailed(pool, media.id, `original not readable: ${code}`);
            report.failed += 1;
            log(`failed ${media.storageKey}: ${code}`);
            continue;
          }
          const map = await mediaService.generateVariants(
            { id: media.id, storageKey: media.storageKey },
            original,
          );
          const kept = Object.keys(map);
          if (kept.length > 0) {
            report.withVariants += 1;
          } else {
            // `{}` is either "nothing smaller to keep" or a recorded failure.
            const { rows: state } = await pool.query<{ variants_error: string | null }>(
              'SELECT variants_error FROM media_files WHERE id = $1',
              [media.id],
            );
            if (state[0]?.variants_error) report.failed += 1;
            else report.withoutVariants += 1;
          }
          log(`${media.storageKey}: ${kept.length > 0 ? kept.join('+') : 'original only'}`);
        }
      }
      return report;
    } finally {
      await lockClient.query('SELECT pg_advisory_unlock($1)', [BACKFILL_LOCK_KEY]).catch(() => undefined);
    }
  } finally {
    lockClient.release();
  }
}
