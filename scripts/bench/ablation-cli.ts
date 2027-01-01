// SPDX-License-Identifier: AGPL-3.0-only
// Manual ablation & fault-injection runner (`pnpm bench:ablation`).
// Intentionally excluded from per-commit unit tests because Track 1 spawns Playwright Chromium
// and Track 3 spawns real `@katanaview/service` child processes with SIGKILL recovery.
//
// Usage:
//   pnpm bench:ablation -- --track=all
//   pnpm bench:ablation -- --track=backtest
//   pnpm bench:ablation -- --track=stability
//   pnpm bench:ablation -- --track=ui --out=scripts/bench/results

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runBacktestAblation } from './ablation-backtest.ts'
import { runStabilityAblation } from './ablation-stability.ts'
import { runUiAblation } from './ablation-ui.ts'

type Track = 'all' | 'backtest' | 'stability' | 'ui'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_OUT = join(HERE, 'results')

export function parseBenchArgs(argv: readonly string[]): { track: Track; outDir: string } {
  let track: Track = 'all'
  let outDir = DEFAULT_OUT
  for (const arg of argv) {
    if (arg.startsWith('--track=')) {
      const value = arg.slice('--track='.length)
      if (value === 'all' || value === 'backtest' || value === 'stability' || value === 'ui') {
        track = value
      } else {
        throw new Error(`Unsupported --track value: ${value}`)
      }
    } else if (arg.startsWith('--out=')) {
      outDir = resolve(arg.slice('--out='.length))
    }
  }
  return { track, outDir }
}

async function main() {
  const { track, outDir } = parseBenchArgs(process.argv.slice(2))
  mkdirSync(outDir, { recursive: true })

  if (track === 'all' || track === 'backtest') {
    const bt = runBacktestAblation()
    const path = join(outDir, 'ablation-2027-01-backtest.json')
    writeFileSync(path, `${JSON.stringify(bt, null, 2)}\n`, 'utf8')
    const folds = bt.robustness.rollingWalkForward.foldCount
    console.log(`[bench:ablation] wrote ${path} (arms=${bt.arms.length}, folds=${folds})`)
  }

  if (track === 'all' || track === 'stability') {
    const stab = await runStabilityAblation()
    const path = join(outDir, 'ablation-2027-01-stability.json')
    writeFileSync(path, `${JSON.stringify(stab, null, 2)}\n`, 'utf8')
    const postMismatches = stab.scenarios.reduce((acc, s) => acc + s.postRecoveryMismatches, 0)
    console.log(`[bench:ablation] wrote ${path} (scenarios=${stab.scenarios.length}, postMismatches=${postMismatches})`)
  }

  if (track === 'all' || track === 'ui') {
    const ui = await runUiAblation()
    const path = join(outDir, 'ablation-2027-01-ui.json')
    writeFileSync(path, `${JSON.stringify(ui, null, 2)}\n`, 'utf8')
    console.log(`[bench:ablation] wrote ${path} (arms=${ui.arms.length})`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  await main()
}
