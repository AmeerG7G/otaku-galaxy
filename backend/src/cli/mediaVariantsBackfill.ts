import { pool } from '../database/pool.js';
import { runMediaVariantsBackfill } from '../jobs/mediaVariantsBackfill.js';

/**
 * Command line for the variant backfill (G-10). Compiled into `dist/` so it
 * runs inside the API's runtime image, which has sharp and the uploads volume:
 *
 *   node dist/cli/mediaVariantsBackfill.js --dry-run
 *   node dist/cli/mediaVariantsBackfill.js [--limit N] [--batch N] [--retry-failed]
 *
 * Never run by the API or a deploy. See `docs/reference/image-variants.md`.
 */
function parseArgs(argv: readonly string[]) {
  const options: { dryRun: boolean; retryFailed: boolean; limit?: number; batchSize?: number } = {
    dryRun: false,
    retryFailed: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const number = () => {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value <= 0) throw new Error(`${arg} needs a positive integer`);
      return value;
    };
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--retry-failed') options.retryFailed = true;
    else if (arg === '--limit') options.limit = number();
    else if (arg === '--batch') options.batchSize = number();
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const started = Date.now();
  const report = await runMediaVariantsBackfill(pool, {
    ...options,
    log: (line) => console.log(`[variants] ${line}`),
  });
  console.log(`[variants] done in ${Math.round((Date.now() - started) / 1000)}s`, JSON.stringify(report));
  if (report.locked) process.exitCode = 2;
}

main()
  .catch((error) => {
    console.error('[variants] backfill aborted:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
