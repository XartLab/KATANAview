#!/usr/bin/env node
// Stage the TradingView vendored runtime (charting_library + datafeeds) into
// ./public so the browser can fetch `/charting_library/...`.
//
// The licensed ~84MB bundle must never enter this repo — it lives in the
// sibling katana-kernel checkout (../workbench-kernel/packages/tv-chart/vendor)
// and is copied into public/ (gitignored) on demand. Non-blocking: missing
// vendor only disables the TV terminal panel, everything else still runs.

import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const publicDir = join(root, 'public')
const staged = join(publicDir, 'charting_library')
const vendor = resolve(root, '..', 'workbench-kernel', 'packages', 'tv-chart', 'vendor')

if (existsSync(staged)) {
  console.log('[sync-tv-vendor] public/charting_library already staged, skip')
  process.exit(0)
}

if (!existsSync(vendor)) {
  console.warn(
    '[sync-tv-vendor] TV vendor missing; clone the katana-kernel sibling repo ' +
      `(expected at ${vendor}) to enable the TV terminal panel. Skipping (non-blocking).`,
  )
  process.exit(0)
}

mkdirSync(publicDir, { recursive: true })

for (const name of ['charting_library', 'datafeeds']) {
  const from = join(vendor, name)
  if (!existsSync(from)) {
    console.warn(`[sync-tv-vendor] skip (missing in vendor): ${from}`)
    continue
  }
  const to = join(publicDir, name)
  cpSync(from, to, { recursive: true })
  console.log(`[sync-tv-vendor] copied ${name} -> ${to}`)
}
console.log('[sync-tv-vendor] done')
