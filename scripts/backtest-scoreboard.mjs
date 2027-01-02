// SPDX-License-Identifier: AGPL-3.0-only
// 回测对齐记分牌（Issue #3986）：一条命令跑完出表，四栏（能跑 / 算得对 / 点得到 / 够快）分开记，不合成总分。
// 零外部依赖：直接用 Node 原生 WebAssembly 加载 packages/pine-wasm/wasm/pine.wasm，不改任何回测引擎代码。
// 用法：
//   pnpm scoreboard:backtest                 运行全部已登记平台并在终端打印记分牌
//   node scripts/backtest-scoreboard.mjs --suite=tradingview
//   node scripts/backtest-scoreboard.mjs --write
//   node scripts/backtest-scoreboard.mjs --no-bench
//   node scripts/backtest-scoreboard.mjs --json
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

const REPO = fileURLToPath(new URL('../', import.meta.url))
const WASM_PATH = join(REPO, 'packages/pine-wasm/wasm/pine.wasm')
const SUITE_DIR = join(REPO, 'scripts/backtest-scoreboard')
const DOC_PATH = join(REPO, 'docs/parity/backtest-scoreboard.md')

const SUITE_ORDER = ['tradingview', 'mt5', 'vectorbt-pro']
const STATUS_ORDER = ['绿', '红', '待核对', '未验', '不做']
const IGNORED_CODES = new Set(['PINE7001', 'PINE7003', 'PINE7005'])
const FIELDS = 6

const BENCH_PINE = [
  '//@version=6',
  'strategy("BenchSMA", initial_capital=100000, default_qty_type=strategy.percent_of_equity, ' +
    'default_qty_value=50, commission_type=strategy.commission.percent, commission_value=0.05)',
  'fastLen = input.int(10, "fast")',
  'slowLen = input.int(30, "slow")',
  'f = ta.sma(close, fastLen)',
  's = ta.sma(close, slowLen)',
  'if ta.crossover(f, s)',
  '    strategy.entry("L", strategy.long)',
  'if ta.crossunder(f, s)',
  '    strategy.close("L")',
  '',
].join('\n')

async function loadPineWasm(wasmPath) {
  const bytes = readFileSync(wasmPath)
  const host = {
    now_ms: () => performance.now(),
    epoch_ms: () => Date.now(),
  }
  const { instance } = await WebAssembly.instantiate(bytes, { katana: host })
  const api = instance.exports
  if (typeof api._initialize === 'function') api._initialize()
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()

  const put = (data) => {
    const ptr = api.pine_alloc(data.length)
    if (data.length > 0) new Uint8Array(api.memory.buffer, ptr, data.length).set(data)
    return ptr
  }

  const take = (resultPtr) => {
    const length = new DataView(api.memory.buffer).getUint32(resultPtr, true)
    const text = decoder.decode(new Uint8Array(api.memory.buffer, resultPtr + 4, length))
    api.pine_free_result(resultPtr)
    return JSON.parse(text)
  }

  return {
    run({ source, bars, intervalMs = 86400000, ticker = 'TEST', tick = 0.01, inputs = {}, logs = false }) {
      const srcB = encoder.encode(source)
      const tkrB = encoder.encode(ticker)
      const inpB = encoder.encode(JSON.stringify(inputs))
      const serB = encoder.encode('[]')
      const insB = encoder.encode('')

      const srcP = put(srcB)
      const tkrP = put(tkrB)
      const inpP = put(inpB)
      const serP = put(serB)
      const insP = put(insB)

      const values = bars.length * FIELDS
      const barsLen = values * 8 + 8
      const barsP = api.pine_alloc(barsLen)
      const aligned = (barsP + 7) & ~7
      const target = new Float64Array(api.memory.buffer, aligned, values)
      for (let i = 0; i < bars.length; i += 1) target.set(bars[i], i * FIELDS)

      try {
        const resPtr = api.pine_run(
          srcP,
          srcB.length,
          tkrP,
          tkrB.length,
          aligned,
          values,
          intervalMs,
          tick,
          inpP,
          inpB.length,
          serP,
          serB.length,
          0,
          insP,
          insB.length,
          0,
          logs ? 1 : 0,
        )
        return take(resPtr)
      } finally {
        api.pine_free(srcP, srcB.length)
        api.pine_free(tkrP, tkrB.length)
        api.pine_free(inpP, inpB.length)
        api.pine_free(serP, serB.length)
        api.pine_free(insP, insB.length)
        api.pine_free(barsP, barsLen)
      }
    },
  }
}

function approxEq(actual, expected, tol = 1e-6) {
  if (typeof expected === 'string' || typeof expected === 'boolean') return actual === expected
  if (typeof actual !== 'number' || !Number.isFinite(actual)) return false
  return Math.abs(actual - expected) <= tol
}

function getPlot(result, title) {
  const plots = result.plots ?? []
  for (const plot of plots) {
    if (plot.title === title) return plot.values ?? []
  }
  return null
}

function evalCheck(result, check) {
  const strat = result.strategy ?? {}
  const trades = strat.trades ?? []
  const closedCount = Number(strat.closed ?? 0)
  const openCount = trades.length - closedCount

  if (check.kind === 'plot_last') {
    const vals = getPlot(result, check.title)
    const actual = vals && vals.length > 0 ? vals[vals.length - 1] : null
    const ok = approxEq(actual, check.expected, check.tol ?? 1e-6)
    return { ok, msg: `plot(${check.title})[-1]=${String(actual)} (expected ${String(check.expected)})` }
  }
  if (check.kind === 'plot_at') {
    const vals = getPlot(result, check.title)
    const actual = vals && check.bar < vals.length ? vals[check.bar] : null
    const ok = approxEq(actual, check.expected, check.tol ?? 1e-6)
    return { ok, msg: `plot(${check.title})[${check.bar}]=${String(actual)} (expected ${String(check.expected)})` }
  }
  if (check.kind === 'plot_last_not_null') {
    const vals = getPlot(result, check.title)
    const actual = vals && vals.length > 0 ? vals[vals.length - 1] : null
    return { ok: actual !== null, msg: `plot(${check.title})[-1]=${String(actual)} (expected non-null)` }
  }
  if (check.kind === 'closed_count') {
    return { ok: closedCount === check.expected, msg: `closed=${closedCount} (expected ${check.expected})` }
  }
  if (check.kind === 'closed_count_min') {
    return { ok: closedCount >= check.expected, msg: `closed=${closedCount} (expected >= ${check.expected})` }
  }
  if (check.kind === 'open_count') {
    return { ok: openCount === check.expected, msg: `open=${openCount} (expected ${check.expected})` }
  }
  if (check.kind === 'trade_field') {
    const actual = check.index < trades.length ? trades[check.index][check.field] : null
    const ok = approxEq(actual, check.expected, check.tol ?? 1e-6)
    const got = JSON.stringify(actual)
    const exp = JSON.stringify(check.expected)
    return { ok, msg: `trades[${check.index}].${check.field}=${got} (expected ${exp})` }
  }
  if (check.kind === 'equity_last') {
    const eq = strat.equity ?? []
    const actual = eq.length > 0 ? eq[eq.length - 1] : null
    const ok = approxEq(actual, check.expected, check.tol ?? 1e-6)
    return { ok, msg: `equity[-1]=${String(actual)} (expected ${String(check.expected)})` }
  }
  if (check.kind === 'rejected_count') {
    const actual = (strat.rejected ?? []).length
    return { ok: actual === check.expected, msg: `rejected=${actual} (expected ${check.expected})` }
  }
  if (check.kind === 'ruined') {
    const actual = strat.ruin !== null && strat.ruin !== undefined
    return { ok: actual === check.expected, msg: `ruined=${String(actual)} (expected ${String(check.expected)})` }
  }
  return { ok: false, msg: `unknown check kind: ${check.kind}` }
}

function makeSyntheticBars(count) {
  const t0 = 1704067200000
  const hour = 3600000
  const bars = []
  let price = 100
  for (let i = 0; i < count; i += 1) {
    const drift = Math.sin(i / 37) * 1.4 + Math.cos(i / 113) * 0.8
    const open = price
    const close = Math.max(10, open + drift)
    const high = Math.max(open, close) + 0.6 + Math.abs(drift) * 0.3
    const low = Math.max(1, Math.min(open, close) - 0.6 - Math.abs(drift) * 0.3)
    const round4 = (v) => Math.round(v * 10000) / 10000
    bars.push([t0 + i * hour, round4(open), round4(high), round4(low), round4(close), 1000])
    price = close
  }
  return bars
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function runSpeedBench(engine, item, skipBench) {
  if (skipBench) {
    return {
      can_run: ['未验', '已传 --no-bench 跳过速度基准'],
      accurate: ['未验', '已传 --no-bench 跳过'],
      ui: [item.ui.status, item.ui.note],
      fast: ['未验', '已传 --no-bench 跳过'],
    }
  }
  const bars = makeSyntheticBars(item.bars_count)
  if (item.bench_kind === 'single_10k') {
    const warm = engine.run({ source: BENCH_PINE, bars, intervalMs: 3600000, inputs: { fast: 10, slow: 30 } })
    if (!warm.ok) {
      return {
        can_run: ['红', `基准脚本执行失败: ${String(warm.error ?? '')}`],
        accurate: ['红', '未跑通'],
        ui: [item.ui.status, item.ui.note],
        fast: ['红', '执行失败'],
      }
    }
    const times = []
    let closedCount = 0
    for (let i = 0; i < item.runs; i += 1) {
      const start = performance.now()
      const res = engine.run({ source: BENCH_PINE, bars, intervalMs: 3600000, inputs: { fast: 10, slow: 30 } })
      times.push(performance.now() - start)
      closedCount = Number(res.strategy?.closed ?? 0)
    }
    const med = median(times)
    const fastStatus = med <= item.budget_ms ? '绿' : '红'
    const detail = [
      `Node WASM 实测中位数 ${med.toFixed(1)} ms`,
      `（${item.bars_count} 根，${closedCount} 笔成交，预算 <= ${item.budget_ms} ms）`,
    ].join('')
    return {
      can_run: ['绿', `${item.bars_count} 根 K 线跑通，${closedCount} 笔已平成交`],
      accurate: ['未验', '速度基准行，不作数值对齐断言'],
      ui: [item.ui.status, item.ui.note],
      fast: [fastStatus, detail],
      measured_ms: Math.round(med * 100) / 100,
    }
  }
  if (item.bench_kind === 'grid_20x10k') {
    const start = performance.now()
    let okCount = 0
    let totalCount = 0
    for (const fastLen of item.grid_fast) {
      for (const slowLen of item.grid_slow) {
        totalCount += 1
        const inputs = { fast: fastLen, slow: slowLen }
        const res = engine.run({ source: BENCH_PINE, bars, intervalMs: 3600000, inputs })
        if (res.ok) okCount += 1
      }
    }
    const totalMs = performance.now() - start
    const avgMs = totalMs / Math.max(1, totalCount)
    const fastStatus = totalMs <= item.budget_ms ? '绿' : '红'
    const detail = [
      `Node WASM 实测总耗时 ${totalMs.toFixed(1)} ms`,
      `（${okCount}/${totalCount} 组，均 ${avgMs.toFixed(1)} ms/组，预算 <= ${item.budget_ms} ms）`,
    ].join('')
    return {
      can_run: [okCount === totalCount ? '绿' : '红', `${okCount}/${totalCount} 组参数跑通`],
      accurate: ['未验', '速度基准行，不作数值对齐断言'],
      ui: [item.ui.status, item.ui.note],
      fast: [fastStatus, detail],
      measured_ms: Math.round(totalMs * 100) / 100,
    }
  }
  throw new Error(`unknown bench_kind: ${String(item.bench_kind)}`)
}

function evalPineCase(engine, item) {
  const res = engine.run({
    source: item.source,
    bars: item.bars,
    intervalMs: item.interval_ms ?? 86400000,
    ticker: item.ticker ?? 'TEST',
    tick: item.tick ?? 0.01,
  })
  const warnings = res.warnings ?? []
  const diags = res.diagnostics ?? []
  const ignoredWarns = warnings.filter((w) => IGNORED_CODES.has(w.code))

  if (!res.ok) {
    const errMsg = diags.map((d) => `${d.code}: ${d.message}`).join('; ') || String(res.error ?? 'unknown error')
    return {
      can_run: ['红', `执行报错: ${errMsg}`],
      accurate: ['红', '脚本未跑通'],
      ui: [item.ui.status, item.ui.note],
      fast: [item.fast.status, item.fast.note],
    }
  }

  let canRun
  if (ignoredWarns.length > 0) {
    const codes = [...new Set(ignoredWarns.map((w) => w.code))].sort().join(', ')
    canRun = ['红', `引擎忽略参数（${codes}: ${ignoredWarns[0].message}）`]
  } else if (item.silent_ignore_known) {
    canRun = ['红', `引擎静默忽略参数（无告警）：${item.silent_ignore_known}`]
  } else {
    canRun = ['绿', '无报错、无忽略告警']
  }

  const failures = []
  const passed = []
  for (const check of item.checks ?? []) {
    const outcome = evalCheck(res, check)
    if (outcome.ok) passed.push(outcome.msg)
    else failures.push(outcome.msg)
  }

  const accMode = item.accurate_mode ?? 'strict'
  let accurate
  if (accMode === 'pending_verify') {
    accurate = ['待核对', item.pending_reason ?? '官方文档未写清，待用实导结果核对']
  } else if (accMode === 'unverified') {
    accurate = ['未验', item.pending_reason ?? '需真实界面或实时行情验证']
  } else if (canRun[0] === '红') {
    accurate =
      failures.length > 0
        ? ['红', `手算断言不符: ${failures.join('; ')}`]
        : ['红', '功能被引擎忽略，无法产生官方规则对应行为']
  } else if (failures.length > 0) {
    accurate = ['红', `手算断言不符: ${failures.join('; ')}`]
  } else {
    accurate = ['绿', `全部 ${passed.length} 项手算断言通过`]
  }

  return {
    can_run: canRun,
    accurate,
    ui: [item.ui.status, item.ui.note],
    fast: [item.fast.status, item.fast.note],
  }
}

function evaluateSuite(engine, suite, skipBench) {
  const rows = []
  for (const item of suite.cases) {
    let result
    if (item.kind === 'pine_case') {
      result = evalPineCase(engine, item)
    } else if (item.kind === 'report_feature') {
      result = {
        can_run: [item.can_run.status, item.can_run.note],
        accurate: [item.accurate.status, item.accurate.note],
        ui: [item.ui.status, item.ui.note],
        fast: [item.fast.status, item.fast.note],
      }
    } else if (item.kind === 'speed_benchmark') {
      result = runSpeedBench(engine, item, skipBench)
    } else {
      throw new Error(`unknown case kind: ${String(item.kind)}`)
    }
    rows.push({ case: item, result })
  }
  return rows
}

function countStatuses(rows, key) {
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0]))
  for (const row of rows) {
    const status = row.result[key][0]
    counts[status] = (counts[status] ?? 0) + 1
  }
  return counts
}

function formatCounts(counts) {
  return STATUS_ORDER.filter((s) => (counts[s] ?? 0) > 0)
    .map((s) => `${s} ${counts[s]}`)
    .join(' / ')
}

function escapeCell(text) {
  return String(text).replaceAll('|', '\\|')
}

function renderMarkdown(suiteResults, runnerLabel) {
  const lines = [
    '# 回测对齐记分牌',
    '',
    '本记分牌按 [Issue #3986](https://github.com/XartLab/KATANAview/issues/3986) 建立，只负责出题与客观记分，不改动任何回测引擎代码。',
    '',
    [
      '- **运行命令**：`pnpm scoreboard:backtest`（等价于 `node scripts/backtest-scoreboard.mjs`；',
      '无 Node 环境可运行 `python3 scripts/backtest-scoreboard/run_wasmtime.py`）',
    ].join(''),
    `- **本次实测运行器**：\`${runnerLabel}\`（直接加载 \`packages/pine-wasm/wasm/pine.wasm\`）`,
    [
      '- **记分原则**：四栏（**能跑 / 算得对 / 点得到 / 够快**）分开记，**不合成总分**；',
      '引擎忽略（含静默忽略与告警忽略）的参数算 `红`；官方文档未写清且未实导对账的标 `待核对`，',
      '不标 `绿`；需真实浏览器或本机原生硬件复测的标 `未验`。',
    ].join(''),
    '',
  ]

  for (const { suite, rows } of suiteResults) {
    const cRun = countStatuses(rows, 'can_run')
    const cAcc = countStatuses(rows, 'accurate')
    const cUi = countStatuses(rows, 'ui')
    const cFast = countStatuses(rows, 'fast')

    lines.push(`## ${suite.title}（共 ${rows.length} 项）`, '')
    lines.push('| 维度 | 统计（分开记，不合成总分） |')
    lines.push('| --- | --- |')
    lines.push(`| 能跑 | ${formatCounts(cRun)} |`)
    lines.push(`| 算得对 | ${formatCounts(cAcc)} |`)
    lines.push(`| 点得到 | ${formatCounts(cUi)} |`)
    lines.push(`| 够快 | ${formatCounts(cFast)} |`)
    lines.push('')

    let currentSection = null
    for (const item of rows) {
      const c = item.case
      const r = item.result
      if (c.section !== currentSection) {
        currentSection = c.section
        lines.push(`### ${currentSection}`, '')
        lines.push('| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 实测说明 |')
        lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |')
      }
      const notes = []
      if (r.can_run[0] !== '绿') notes.push(`能跑：${r.can_run[1]}`)
      if (r.accurate[0] !== '绿') notes.push(`算得对：${r.accurate[1]}`)
      if (r.ui[0] === '红') notes.push(`点得到：${r.ui[1]}`)
      if (c.kind === 'speed_benchmark') notes.push(`够快：${r.fast[1]}`)
      if (notes.length === 0) notes.push(r.accurate[1])

      const cols = [
        `\`${c.id}\``,
        escapeCell(c.feature),
        `[官方链接](${c.doc_url})`,
        r.can_run[0],
        r.accurate[0],
        r.ui[0],
        r.fast[0],
        escapeCell(notes.join('；')),
      ]
      lines.push(`| ${cols.join(' | ')} |`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

function parseArgs(argv) {
  let suite = 'all'
  let write = false
  let asJson = false
  let noBench = false
  for (const arg of argv) {
    if (arg === '--write') write = true
    else if (arg === '--json') asJson = true
    else if (arg === '--no-bench') noBench = true
    else if (arg.startsWith('--suite=')) suite = arg.slice('--suite='.length)
  }
  return { suite, write, asJson, noBench }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const names =
    args.suite === 'all' ? SUITE_ORDER.filter((name) => existsSync(join(SUITE_DIR, `${name}.json`))) : [args.suite]
  const engine = await loadPineWasm(WASM_PATH)
  const suiteResults = names.map((name) => {
    const suite = JSON.parse(readFileSync(join(SUITE_DIR, `${name}.json`), 'utf8'))
    return { suite, rows: evaluateSuite(engine, suite, args.noBench) }
  })

  if (args.asJson) {
    console.log(JSON.stringify(suiteResults, null, 2))
    return
  }

  const md = renderMarkdown(suiteResults, 'node scripts/backtest-scoreboard.mjs')
  if (args.write) {
    writeFileSync(DOC_PATH, md, 'utf8')
    const total = suiteResults.reduce((sum, item) => sum + item.rows.length, 0)
    console.log(`Wrote ${DOC_PATH} (${total} rows across ${suiteResults.length} suite(s))`)
  } else {
    console.log(md)
  }
}

await main()
