#!/usr/bin/env node
// Stage the vendored TradingView runtime into a consumer's public dir so the
// browser can fetch `/charting_library/...`. The core stays a black box; this
// just copies the served bytes.
//
//   node scripts/copy-assets.mjs <targetPublicDir>
//   node scripts/copy-assets.mjs ../../apps/orderflow/public
//
// Defaults to ./public relative to cwd when no arg is given.

import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const vendor = resolve(here, '..', 'vendor');
const target = resolve(process.argv[2] ?? join(process.cwd(), 'public'));

const assets = ['charting_library', 'datafeeds'];

if (!existsSync(vendor)) {
  console.error(`[tv-chart] vendor not found: ${vendor}`);
  process.exit(1);
}
mkdirSync(target, { recursive: true });

for (const name of assets) {
  const from = join(vendor, name);
  if (!existsSync(from)) {
    console.warn(`[tv-chart] skip (missing): ${from}`);
    continue;
  }
  const to = join(target, name);
  cpSync(from, to, { recursive: true });
  console.log(`[tv-chart] copied ${name} -> ${to}`);
}
console.log('[tv-chart] done');
