// SPDX-License-Identifier: AGPL-3.0-only
// Parallel gate runner for typecheck, static lints, and fast local dev verification.
// Runs independent workspace typechecks and static checks concurrently with a bounded
// worker pool and prints a per-task wall-clock leaderboard to expose bottlenecks.
// Usage:
//   node scripts/run-parallel-gates.mjs --group=typecheck [--concurrency=8] [--fail-fast]
//   node scripts/run-parallel-gates.mjs --group=typecheck-tsc
//   node scripts/run-parallel-gates.mjs --group=lint
//   node scripts/run-parallel-gates.mjs --group=dev
import { spawn } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { pnpmCommand } from './quick-related.mjs'

export const TSCONFIG_TARGETS = [
  ['root', 'tsconfig.json'],
  ['alerts', 'packages/alerts/tsconfig.json'],
  ['attention', 'packages/attention/tsconfig.json'],
  ['widget-sdk', 'packages/widget-sdk/tsconfig.json'],
  ['script', 'packages/script/tsconfig.json'],
  ['pine-wasm', 'packages/pine-wasm/tsconfig.json'],
  ['volume-field', 'packages/volume-field/tsconfig.json'],
  ['data-engine', 'packages/data-engine/tsconfig.json'],
  ['domain-primitives', 'packages/domain-primitives/tsconfig.json'],
  ['orderflow-wasm', 'packages/orderflow-wasm/tsconfig.json'],
  ['book-wasm', 'packages/book-wasm/tsconfig.json'],
  ['replay-engine', 'packages/replay-engine/tsconfig.json'],
  ['ledger', 'packages/ledger/tsconfig.json'],
  ['rfq-core', 'packages/rfq-core/tsconfig.json'],
  ['options', 'packages/options/tsconfig.json'],
  ['options-wasm', 'packages/options-wasm/tsconfig.json'],
  ['execution', 'packages/execution/tsconfig.json'],
  ['chart', 'packages/chart/tsconfig.json'],
  ['service', 'packages/service/tsconfig.json'],
  ['desktop', 'packages/desktop/tsconfig.json'],
],
  ['alerts', 'packages/alerts/tsconfig.json'],
  ['attention', 'packages/attention/tsconfig.json'],
  ['widget-sdk', 'packages/widget-sdk/tsconfig.json'],
  ['script', 'packages/script/tsconfig.json'],
  ['pine-wasm', 'packages/pine-wasm/tsconfig.json'],
  ['volume-field', 'packages/volume-field/tsconfig.json'],
  ['data-engine', 'packages/data-engine/tsconfig.json'],
  ['domain-primitives', 'packages/domain-primitives/tsconfig.json'],
  ['orderflow-wasm', 'packages/orderflow-wasm/tsconfig.json'],
  ['book-wasm', 'packages/book-wasm/tsconfig.json'],
  ['replay-engine', 'packages/replay-engine/tsconfig.json'],
  ['ledger', 'packages/ledger/tsconfig.json'],
  ['execution', 'packages/execution/tsconfig.json'],
  ['chart', 'packages/chart/tsconfig.json'],
  ['service', 'packages/service/tsconfig.json'],
  ['desktop', 'packages/desktop/tsconfig.json'],
]

export const TSC_FILTER_TARGETS = [
  ['alerts', '@katanaview/alerts'],
  ['attention', '@katanaview/attention'],
  ['widget-sdk', '@katana/widget-sdk'],
  ['script', '@katanaview/script'],
  ['domain-primitives', '@katanaview/domain-primitives'],
  ['orderflow-wasm', '@katanaview/orderflow-wasm'],
  ['book-wasm', '@katanaview/book-wasm'],
  ['replay-engine', '@katanaview/replay-engine'],
  ['ledger', '@katanaview/ledger'],
  ['rfq-core', '@katanaview/rfq-core'],
  ['options', '@katanaview/options'],
  ['options-wasm', '@katanaview/options-wasm'],
  ['execution', '@katanaview/execution'],
  ['chart', '@katanaview/chart'],
  ['service', '@katanaview/service'],
  ['desktop', '@katanaview/desktop'],
],
  ['attention', '@katanaview/attention'],
  ['widget-sdk', '@katana/widget-sdk'],
  ['script', '@katanaview/script'],
  ['domain-primitives', '@katanaview/domain-primitives'],
  ['orderflow-wasm', '@katanaview/orderflow-wasm'],
  ['book-wasm', '@katanaview/book-wasm'],
  ['replay-engine', '@katanaview/replay-engine'],
  ['ledger', '@katanaview/ledger'],
  ['execution', '@katanaview/execution'],
  ['chart', '@katanaview/chart'],
  ['service', '@katanaview/service'],
  ['desktop', '@katanaview/desktop'],
]

export function buildTasks(group, pnpm) {
  const viaPnpm = (...args) => ({ cmd: pnpm[0], args: [...pnpm.slice(1), ...args] })
  if (group === 'typecheck') {
    return TSCONFIG_TARGETS.map(([name, cfg]) => ({
      name: `tsrs:${name}`,
      ...viaPnpm('exec', 'tsrs', '-p', cfg),
    }))
  }
  if (group === 'typecheck-tsc') {
    return [
      { name: 'tsc:root', ...viaPnpm('exec', 'tsc', '-p', 'tsconfig.json') },
      ...TSC_FILTER_TARGETS.map(([name, pkg]) => ({
        name: `tsc:${name}`,
        ...viaPnpm('--filter', pkg, 'typecheck'),
      })),
    ]
  }
  if (group === 'lint') {
    return [
      { name: 'vp:check', ...viaPnpm('exec', 'vp', 'check') },
      { name: 'lint:ratchet', ...viaPnpm('lint:ratchet') },
      { name: 'lint:structure', ...viaPnpm('lint:structure') },
      { name: 'lint:docs', ...viaPnpm('lint:docs') },
      { name: 'lint:dead', ...viaPnpm('lint:dead') },
      { name: 'lint:license', ...viaPnpm('lint:license') },
      { name: 'lint:names', ...viaPnpm('lint:names') },
      { name: 'lint:scratchpad', ...viaPnpm('lint:scratchpad') },
      { name: 'lint:browser-practice', ...viaPnpm('lint:browser-practice') },
      { name: 'lint:specs', ...viaPnpm('lint:specs') },
    ]
  }
  if (group === 'dev') {
    return [
      { name: 'lint:fast', ...viaPnpm('lint:fast') },
      { name: 'typecheck:fast', ...viaPnpm('typecheck:fast') },
      { name: 'test:quick', ...viaPnpm('test:quick') },
    ]
  }
  throw new Error(`Unknown --group=${group}. Expected one of: typecheck, typecheck-tsc, lint, dev`)
}

export function parseCli(argv) {
  let group = 'typecheck'
  let concurrency = Math.max(2, Math.min(availableParallelism(), 8))
  let failFast = false
  for (const arg of argv) {
    if (arg.startsWith('--group=')) group = arg.slice('--group='.length)
    else if (arg.startsWith('--concurrency=')) {
      const parsed = Number(arg.slice('--concurrency='.length))
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --concurrency value: ${arg}`)
      }
      concurrency = parsed
    } else if (arg === '--fail-fast') {
      failFast = true
    }
  }
  return { group, concurrency, failFast }
}

function runTask(task) {
  return new Promise((resolve) => {
    const start = Date.now()
    const chunks = []
    const child = spawn(task.cmd, task.args, { stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout?.on('data', (buf) => chunks.push(buf))
    child.stderr?.on('data', (buf) => chunks.push(buf))
    child.on('error', (err) => {
      resolve({
        name: task.name,
        ok: false,
        code: 1,
        ms: Date.now() - start,
        output: err.message,
      })
    })
    child.on('close', (code) => {
      resolve({
        name: task.name,
        ok: code === 0,
        code: code ?? 1,
        ms: Date.now() - start,
        output: Buffer.concat(chunks).toString('utf8'),
      })
    })
  })
}

export async function runPool(tasks, concurrency, failFast = false) {
  const results = new Array(tasks.length)
  let nextIndex = 0
  let aborted = false
  const workerCount = Math.min(concurrency, tasks.length)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        if (aborted) return
        const idx = nextIndex
        nextIndex += 1
        if (idx >= tasks.length) return
        const result = await runTask(tasks[idx])
        results[idx] = result
        if (!result.ok && failFast) aborted = true
      }
    }),
  )
  return results.filter(Boolean)
}

async function main() {
  const { group, concurrency, failFast } = parseCli(process.argv.slice(2))
  const pnpm = pnpmCommand(process.env, process.platform, process.execPath)
  if (!pnpm) {
    console.error('Run via `pnpm` on Windows so npm_execpath resolves pnpm without a shell.')
    process.exit(2)
  }
  const tasks = buildTasks(group, pnpm)
  const wallStart = Date.now()
  console.log(`[parallel-gates] group=${group} tasks=${tasks.length} concurrency=${Math.min(concurrency, tasks.length)}`)
  const results = await runPool(tasks, concurrency, failFast)
  const wallMs = Date.now() - wallStart
  const sumMs = results.reduce((acc, r) => acc + r.ms, 0)
  const failed = results.filter((r) => !r.ok)

  for (const item of failed) {
    console.error(`\n--- FAIL ${item.name} (exit=${item.code}, ${(item.ms / 1000).toFixed(2)}s) ---`)
    const tail = item.output.trim().split('\n').slice(-40).join('\n')
    if (tail) console.error(tail)
  }

  const ranked = [...results].sort((a, b) => b.ms - a.ms)
  console.log('\n[parallel-gates] timing leaderboard:')
  for (const item of ranked) {
    const status = item.ok ? 'PASS' : 'FAIL'
    console.log(`  ${status}  ${(item.ms / 1000).toFixed(2).padStart(6)}s  ${item.name}`)
  }
  const speedup = wallMs > 0 ? (sumMs / wallMs).toFixed(2) : '1.00'
  console.log(
    `[parallel-gates] summary: ${results.length - failed.length}/${results.length} passed | wall=${(wallMs / 1000).toFixed(2)}s | cpu_sum=${(sumMs / 1000).toFixed(2)}s | parallel_factor=${speedup}x`,
  )
  if (failed.length > 0) process.exit(1)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(2)
  })
}
