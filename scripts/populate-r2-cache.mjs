/**
 * scripts/populate-r2-cache.mjs
 * 
 * Uploads .open-next/cache files to Cloudflare R2 using S3-compatible API.
 * Replicates exactly what `opennextjs-cloudflare populateCache remote` does
 * but uses @aws-sdk/client-s3 directly (no rclone, no wrangler auth needed).
 *
 * Usage:
 *   CF_ACCOUNT_ID=xxx R2_ACCESS_KEY_ID=xxx R2_SECRET_ACCESS_KEY=xxx \
 *   node scripts/populate-r2-cache.mjs [--store=totvogue]
 *
 * Required env vars (reads from env-backups/<store>.env.local automatically):
 *   CF_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
 */

import { S3Client, PutObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { globSync } from 'glob';

const __dir = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(__dir, '..');

// --- Config ---
const storeArg = process.argv.find(a => a.startsWith('--store='))?.split('=')[1] ?? 'totvogue';

// Load env from env-backups
const envFile = readFileSync(join(ROOT, `env-backups/${storeArg}.env.local`), 'utf-8');
const env = {};
for (const line of envFile.split('\n')) {
  const [k, ...rest] = line.split('=');
  if (k && rest.length) env[k.trim()] = rest.join('=').trim();
}

const CF_ACCOUNT_ID = process.env.CF_ACCOUNT_ID || env.CF_ACCOUNT_ID;
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || env.R2_ACCESS_KEY_ID;
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || env.R2_SECRET_ACCESS_KEY;

if (!CF_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
  console.error('❌ Missing R2 credentials. Need CF_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY');
  process.exit(1);
}

// Extract bucket name with regex (avoid JSONC parse issues)
const wranglerRaw = readFileSync(join(ROOT, `worker-config/${storeArg}/wrangler.jsonc`), 'utf-8');
const bucketMatch = wranglerRaw.match(/"bucket_name"\s*:\s*"([^"]+)"/);
const BUCKET_NAME = bucketMatch?.[1] ?? null;

if (!BUCKET_NAME) {
  console.error('❌ No NEXT_INC_CACHE_R2_BUCKET binding found in wrangler.jsonc');
  process.exit(1);
}

console.log(`\n📦 Populating R2 bucket: ${BUCKET_NAME}`);
console.log(`📂 Store: ${storeArg}\n`);

// S3 client for R2
const s3 = new S3Client({
  region: 'auto',
  endpoint: `https://${CF_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
  },
});

// OpenNext computeCacheKey replication
const DEFAULT_PREFIX = 'incremental-cache';
const FALLBACK_BUILD_ID = 'no-build-id';

function computeCacheKey(key, { cacheType = 'cache', prefix = DEFAULT_PREFIX, buildId = FALLBACK_BUILD_ID } = {}) {
  const hash = createHash('sha256').update(key).digest('hex');
  return `${prefix}/${buildId}/${hash}.${cacheType}`.replace(/\/+/g, '/');
}

// Find all cache files
const outputDir = join(ROOT, '.open-next');
const baseCacheDir = join(outputDir, 'cache');
const allFiles = globSync(join(baseCacheDir, '**/*'), { nodir: true });

const assets = [];
for (const fullPath of allFiles) {
  const relativePath = relative(baseCacheDir, fullPath).replace(/\\/g, '/');
  
  if (relativePath.startsWith('__fetch')) {
    const [, buildId, ...keyParts] = relativePath.split('/');
    if (buildId && keyParts.length > 0) {
      assets.push({ isFetch: true, fullPath, key: `/${keyParts.join('/')}`, buildId });
    }
  } else if (relativePath.endsWith('.cache')) {
    const withoutExt = relativePath.slice(0, -'.cache'.length);
    const [buildId, ...keyParts] = withoutExt.split('/');
    if (buildId && keyParts.length > 0) {
      assets.push({ isFetch: false, fullPath, key: `/${keyParts.join('/')}`, buildId });
    }
  }
}

console.log(`📄 Found ${assets.length} cache assets to upload\n`);

// Upload all assets
let uploaded = 0;
let skipped = 0;
let errors = 0;
const CONCURRENCY = 10;

async function uploadAsset(asset) {
  const { fullPath, key, buildId, isFetch } = asset;
  const cacheType = isFetch ? 'fetch' : 'cache';
  
  // OpenNext prefix env (default = 'incremental-cache')
  const prefix = env.NEXT_INC_CACHE_R2_PREFIX || DEFAULT_PREFIX;
  const r2Key = computeCacheKey(key, { cacheType, prefix, buildId });
  
  const content = readFileSync(fullPath);
  
  try {
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: r2Key,
      Body: content,
      ContentType: 'application/json',
    }));
    uploaded++;
    if (uploaded % 20 === 0) process.stdout.write(`  ✅ ${uploaded}/${assets.length} uploaded...\r`);
  } catch (e) {
    errors++;
    console.error(`\n❌ Failed to upload ${r2Key}: ${e.message}`);
  }
}

// Process in batches
for (let i = 0; i < assets.length; i += CONCURRENCY) {
  const batch = assets.slice(i, i + CONCURRENCY);
  await Promise.all(batch.map(uploadAsset));
}

console.log(`\n\n✨ Done!`);
console.log(`  ✅ Uploaded: ${uploaded}`);
console.log(`  ⏭️  Skipped: ${skipped}`);
console.log(`  ❌ Errors:  ${errors}`);
console.log(`\n🔑 Sample R2 key format: ${computeCacheKey('/product/example', { buildId: assets[0]?.buildId ?? 'BUILD_ID' })}`);
