// SPDX-License-Identifier: AGPL-3.0-only
// 回测对齐记分牌（Issue #3986）：一条命令跑完出表，四栏（能跑 / 算得对 / 点得到 / 够快）分开记，不合成总分。
// 零外部依赖：直接用 Node 原生 WebAssembly 加载 packages/pine-wasm/wasm/pine.wasm，不改任何回测引擎代码。
// 用法：
//   node scripts/backtest-scoreboard.mjs                 运行全部已登记平台并在终端打印记分牌
//   node scripts/backtest-scoreboard.mjs --suite=tradingview
//   node scripts/backtest-scoreboard.mjs --write
//   node scripts/backtest-scoreboard.mjs --no-bench
//   node scripts/backtest-scoreboard.mjs --case=<编号>
//   node scripts/backtest-scoreboard.mjs --json
//   node scripts/backtest-scoreboard.mjs --log-trial --case=<编号> ...
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { CORPUS_OUT_PATH, runRealCorpus } from './backtest-scoreboard/real-corpus.mjs'

const REPO = fileURLToPath(new URL('../', import.meta.url))
const WASM_PATH = join(REPO, 'packages/pine-wasm/wasm/pine.wasm')
const SUITE_DIR = join(REPO, 'scripts/backtest-scoreboard')
const DOC_PATH = join(REPO, 'docs/parity/backtest-scoreboard.md')
const FAILURES_DIR = join(REPO, 'docs/parity/backtest-failures')
const TRIALS_JSONL = join(REPO, 'docs/parity/backtest-trials.jsonl')
const TRIALS_SUMMARY_MD = join(REPO, 'docs/parity/backtest-trials-summary.md')

const SUITE_ORDER = ['tradingview', 'mt5', 'vectorbt-pro']
const STATUS_ORDER = ['绿', '红', '待核对', '未验', '不做']
const FAILURE_CATEGORIES = ['规则理解错', '引擎没写', '界面没接', '资料没写清']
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

function oxfmtJson(val, indent = 0) {
  const sp = ' '.repeat(indent)
  const sp2 = ' '.repeat(indent + 2)
  if (val === null || typeof val !== 'object') return JSON.stringify(val)
  if (Array.isArray(val)) {
    if (val.length === 0) return '[]'
    if (val.every((x) => x === null || typeof x !== 'object')) {
      const one = `[${val.map((x) => JSON.stringify(x)).join(', ')}]`
      if (indent + one.length <= 120) return one
    }
    const items = val.map((x) => `${sp2}${oxfmtJson(x, indent + 2)}`)
    return `[\n${items.join(',\n')}\n${sp}]`
  }
  const entries = Object.entries(val)
  if (entries.length === 0) return '{}'
  const items = entries.map(([k, v]) => `${sp2}${JSON.stringify(k)}: ${oxfmtJson(v, indent + 2)}`)
  return `{\n${items.join(',\n')}\n${sp}}`
}

function isoUtc(ms) {
  if (ms === null || ms === undefined) return null
  return new Date(ms).toISOString().replace('.000Z', 'Z')
}

function classifyFailure(item, result) {
  if (FAILURE_CATEGORIES.includes(item.failure_category)) return item.failure_category
  if (result.can_run[0] === '红' || result.accurate[0] === '红') return '引擎没写'
  if (result.accurate[0] === '待核对') return '资料没写清'
  if (result.ui[0] === '红') return '界面没接'
  return '-'
}

function isRedRow(result) {
  return result.can_run[0] === '红' || result.accurate[0] === '红' || result.ui[0] === '红' || result.fast[0] === '红'
}

function normalizeTrade(t, index) {
  return {
    index,
    id: t.id ?? null,
    direction: t.long ? 'long' : 'short',
    entry_id: t.entry_id ?? null,
    exit_id: t.exit_id ?? null,
    entry_bar: t.entry_bar ?? null,
    entry_time: t.entry_time ?? null,
    entry_price: t.entry_price ?? null,
    exit_bar: t.exit_bar ?? null,
    exit_time: t.exit_time ?? null,
    exit_price: t.exit_price ?? null,
    quantity: t.quantity ?? null,
    profit: t.profit ?? null,
    commission: t.commission ?? null,
    max_runup: t.max_runup ?? null,
    max_drawdown: t.max_drawdown ?? null,
  }
}

function extractDiagnostics(raw) {
  if (!raw) return []
  const out = []
  for (const d of raw.diagnostics ?? []) {
    out.push({ code: d.code ?? null, severity: d.severity ?? 'error', message: d.message ?? '' })
  }
  if (!raw.ok && raw.error && out.length === 0) {
    out.push({ code: 'ERROR', severity: 'error', message: String(raw.error) })
  }
  for (const w of raw.warnings ?? []) {
    out.push({ code: w.code ?? null, severity: w.severity ?? 'warning', message: w.message ?? '' })
  }
  return out
}

function computeFirstDivergence(item, result, raw, checkDetails) {
  const bars = item.bars ?? []
  const barTime = (idx) => (idx !== null && idx >= 0 && idx < bars.length ? bars[idx][0] : null)
  const makeDiv = (idx, field, expected, actual, summary) => {
    const bt = barTime(idx)
    return { bar_index: idx, bar_time: bt, bar_iso: isoUtc(bt), field, expected, actual, summary }
  }

  if (item.kind !== 'pine_case') {
    if (result.can_run[0] === '红') {
      return makeDiv(null, 'feature', '支持该官方功能', result.can_run[1], `功能缺失：${result.can_run[1]}`)
    }
    if (result.accurate[0] === '红') {
      return makeDiv(null, 'accuracy', '口径与官方文档一致', result.accurate[1], `口径不符：${result.accurate[1]}`)
    }
    if (result.ui[0] === '红') {
      return makeDiv(null, 'ui', '界面可点击配置并查看', result.ui[1], `界面未接：${result.ui[1]}`)
    }
    return makeDiv(null, 'none', null, null, '无差异')
  }

  const failed = checkDetails.filter((c) => !c.ok)
  const diags = extractDiagnostics(raw)
  const ourTrades = (raw?.strategy?.trades ?? []).map((t, i) => normalizeTrade(t, i))
  const expTrades = item.expected_trades ?? null
  const divHint = typeof item.divergence_bar === 'number' ? item.divergence_bar : null

  if (raw && !raw.ok) {
    const code = diags[0]?.code ?? 'ERROR'
    const msg = diags[0]?.message ?? String(raw.error ?? 'unknown error')
    const idx = divHint ?? (bars.length > 0 ? 0 : null)
    return makeDiv(idx, 'runtime', '脚本无报错执行', `${code}: ${msg}`, `第 ${idx} 根 K 线：执行报错 ${code}: ${msg}`)
  }

  if (failed.length > 0) {
    const first = failed[0]
    let idx = divHint
    if (idx === null) {
      if (first.kind === 'plot_at') {
        idx = first.bar ?? null
      } else if (first.kind === 'trade_field') {
        const tIdx = first.index ?? 0
        if ((first.field === 'entry_bar' || first.field === 'exit_bar') && typeof first.expected === 'number') {
          const actNum = Number(first.actual)
          idx = Number.isFinite(actNum) ? Math.min(actNum, first.expected) : first.expected
        } else if (tIdx < ourTrades.length) {
          idx = ourTrades[tIdx].exit_bar ?? ourTrades[tIdx].entry_bar ?? null
        } else {
          idx = bars.length > 0 ? bars.length - 1 : null
        }
      } else {
        idx = bars.length > 0 ? bars.length - 1 : null
      }
    }
    const iso = isoUtc(barTime(idx)) ?? '-'
    return makeDiv(idx, first.label, first.expected, first.actual, `第 ${idx} 根 K 线（${iso}）：${first.detail}`)
  }

  if (expTrades !== null) {
    const maxLen = Math.max(ourTrades.length, expTrades.length)
    for (let i = 0; i < maxLen; i += 1) {
      const ot = ourTrades[i] ?? null
      const et = expTrades[i] ?? null
      if (ot === null || et === null) {
        const ref = et ?? ot
        const idx = ref?.entry_bar ?? divHint ?? 0
        const msg = `第 ${idx} 根 K 线：成交笔数不一致（实测 ${ourTrades.length} 笔，应有 ${expTrades.length} 笔）`
        return makeDiv(idx, `trades[${i}]`, et, ot, msg)
      }
    }
  }

  if (result.can_run[0] === '红') {
    const idx = divHint ?? (bars.length > 0 ? 0 : null)
    const iso = isoUtc(barTime(idx)) ?? '-'
    return makeDiv(
      idx,
      'ignored_parameter',
      '参数按官方文档生效且无忽略告警',
      result.can_run[1],
      `第 ${idx} 根 K 线（${iso}）：${result.can_run[1]}`,
    )
  }

  if (result.ui[0] === '红') {
    return makeDiv(null, 'ui', '界面可配置/展示该功能', result.ui[1], `引擎已通过，界面未接：${result.ui[1]}`)
  }

  return makeDiv(null, 'none', null, null, '全部手算断言通过')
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
  const checkDetails = []

  const checks = item.checks ?? []
  const expectErrMode = checks.some((c) => c.kind === 'expect_error' || c.kind === 'expect_error_or_zero_trades')
  if (expectErrMode) {
    const strat = res.strategy ?? {}
    const closedN = (strat.trades ?? []).length
    const openN = (strat.open_trades ?? []).length
    const errMsg = diags.map((d) => `${d.code}: ${d.message}`).join('; ') || String(res.error ?? '')
    const chk0 = checks[0]
    let passedGate
    let detail
    if (chk0.kind === 'expect_error') {
      passedGate = !res.ok
      detail = passedGate
        ? `按预期报错拒绝无效参数（${errMsg}）`
        : `引擎未报错且照常执行（closed=${closedN}, open=${openN}）`
    } else {
      passedGate = !res.ok || (closedN === 0 && openN === 0)
      if (!res.ok) detail = `按预期报错拒绝已移除参数（${errMsg}）`
      else if (closedN === 0 && openN === 0) detail = '未开仓（closed=0, open=0）'
      else detail = `参数被静默忽略并照常开仓（closed=${closedN}, open=${openN}，预期 0 或报错）`
    }
    checkDetails.push({
      kind: chk0.kind,
      label: chk0.kind,
      expected: chk0.kind === 'expect_error_or_zero_trades' ? '报错或 0 笔成交' : '报错拒绝未知参数',
      actual: `ok=${Boolean(res.ok)}, closed=${closedN}, open=${openN}`,
      ok: passedGate,
      detail,
      bar: null,
      index: null,
      field: null,
    })
    const out = passedGate
      ? {
          can_run: ['绿', detail],
          accurate: ['绿', '全部 1 项门禁断言通过'],
          ui: [item.ui.status, item.ui.note],
          fast: [item.fast.status, item.fast.note],
        }
      : {
          can_run: ['红', `引擎静默忽略参数（无告警）：${detail}`],
          accurate: ['红', `手算断言不符: ${detail}`],
          ui: [item.ui.status, item.ui.note],
          fast: [item.fast.status, item.fast.note],
        }
    out.failure_category = classifyFailure(item, out)
    out._raw = res
    out._checks = checkDetails
    out.first_divergence = computeFirstDivergence(item, out, res, checkDetails)
    return out
  }

  if (!res.ok) {
    const errMsg = diags.map((d) => `${d.code}: ${d.message}`).join('; ') || String(res.error ?? 'unknown error')
    const out = {
      can_run: ['红', `执行报错: ${errMsg}`],
      accurate: ['红', '脚本未跑通'],
      ui: [item.ui.status, item.ui.note],
      fast: [item.fast.status, item.fast.note],
    }
    out.failure_category = classifyFailure(item, out)
    out._raw = res
    out._checks = checkDetails
    out.first_divergence = computeFirstDivergence(item, out, res, checkDetails)
    return out
  }

  let canRun
  if (ignoredWarns.length > 0) {
    const codes = [...new Set(ignoredWarns.map((w) => String(w.code)))]
      .toSorted((a, b) => a.localeCompare(b))
      .join(', ')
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
    const label = check.title ?? check.field ?? check.kind
    const eqPos = outcome.msg.indexOf('=')
    const actual = eqPos >= 0 ? outcome.msg.slice(eqPos + 1).split(' (expected')[0] : null
    checkDetails.push({
      kind: check.kind,
      label: `${check.kind}(${label})`,
      expected: check.expected ?? null,
      actual,
      ok: outcome.ok,
      detail: outcome.msg,
      bar: check.bar ?? null,
      index: check.index ?? null,
      field: check.field ?? null,
    })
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

  const out = {
    can_run: canRun,
    accurate,
    ui: [item.ui.status, item.ui.note],
    fast: [item.fast.status, item.fast.note],
  }
  out.failure_category = classifyFailure(item, out)
  out._raw = res
  out._checks = checkDetails
  out.first_divergence = computeFirstDivergence(item, out, res, checkDetails)
  return out
}

function evaluateCase(engine, item, skipBench) {
  if (item.kind === 'pine_case') return evalPineCase(engine, item)
  if (item.kind === 'report_feature') {
    const out = {
      can_run: [item.can_run.status, item.can_run.note],
      accurate: [item.accurate.status, item.accurate.note],
      ui: [item.ui.status, item.ui.note],
      fast: [item.fast.status, item.fast.note],
    }
    out.failure_category = classifyFailure(item, out)
    out._raw = null
    out._checks = []
    out.first_divergence = computeFirstDivergence(item, out, null, [])
    return out
  }
  if (item.kind === 'speed_benchmark') {
    const out = runSpeedBench(engine, item, skipBench)
    out.failure_category = classifyFailure(item, out)
    out._raw = null
    out._checks = []
    out.first_divergence = computeFirstDivergence(item, out, null, [])
    return out
  }
  throw new Error(`unknown case kind: ${String(item.kind)}`)
}

function evaluateSuite(engine, suite, skipBench) {
  return suite.cases.map((item) => ({ case: item, result: evaluateCase(engine, item, skipBench) }))
}

function buildFailureSnapshot(suite, item, result) {
  const raw = result._raw
  const strat = raw?.strategy ?? {}
  const bars = (item.bars ?? []).map((b, index) => ({
    index,
    t: b[0],
    o: b[1],
    h: b[2],
    l: b[3],
    c: b[4],
    v: b[5],
  }))
  const ourTrades = (strat.trades ?? []).map((t, i) => normalizeTrade(t, i))
  const plots = {}
  for (const [i, p] of (raw?.plots ?? []).entries()) {
    plots[p.title || `plot_${i}`] = p.values
  }
  return {
    schema_version: 1,
    case_id: item.id,
    platform: suite.platform ?? '',
    section: item.section,
    feature: item.feature,
    doc_url: item.doc_url,
    kind: item.kind,
    failure_category: result.failure_category,
    status: {
      run: result.can_run[0],
      acc: result.accurate[0],
      ui: result.ui[0],
      fast: result.fast[0],
    },
    notes: {
      run: result.can_run[1],
      acc: result.accurate[1],
      ui: result.ui[1],
      fast: result.fast[1],
    },
    rerun_command: `node scripts/backtest-scoreboard.mjs --case=${item.id}`,
    rerun_python: `python3 scripts/backtest-scoreboard/run_wasmtime.py --case=${item.id}`,
    hand_calc: item.hand_calc ?? '',
    source: item.source ?? null,
    interval_ms: item.interval_ms ?? null,
    tick: item.tick ?? null,
    bars,
    our_trades: ourTrades,
    expected_trades: item.expected_trades ?? null,
    our_diagnostics: extractDiagnostics(raw),
    our_equity: strat.equity ?? [],
    our_plots: plots,
    checks: (result._checks ?? []).map((c) => ({
      kind: c.kind,
      label: c.label,
      expected: c.expected,
      actual: c.actual,
      ok: c.ok,
      detail: c.detail,
    })),
    first_divergence: result.first_divergence,
  }
}

function writeFailureSnapshots(suiteResults) {
  mkdirSync(FAILURES_DIR, { recursive: true })
  const activeIds = new Set()
  const indexEntries = []
  for (const { suite, rows } of suiteResults) {
    for (const row of rows) {
      const c = row.case
      const r = row.result
      if (!isRedRow(r)) continue
      const snap = buildFailureSnapshot(suite, c, r)
      writeFileSync(join(FAILURES_DIR, `${c.id}.json`), `${oxfmtJson(snap)}\n`, 'utf8')
      activeIds.add(c.id)
      indexEntries.push({
        case_id: c.id,
        platform: suite.platform ?? '',
        section: c.section,
        feature: c.feature,
        failure_category: r.failure_category,
        status: snap.status,
        first_divergence: snap.first_divergence,
        snapshot_file: `docs/parity/backtest-failures/${c.id}.json`,
        rerun_command: snap.rerun_command,
      })
    }
  }
  for (const name of readdirSync(FAILURES_DIR)) {
    if (!name.endsWith('.json') || name === 'index.json') continue
    const stem = name.slice(0, -'.json'.length)
    if (!activeIds.has(stem)) unlinkSync(join(FAILURES_DIR, name))
  }
  const byCategory = Object.fromEntries(
    FAILURE_CATEGORIES.map((cat) => [cat, indexEntries.filter((e) => e.failure_category === cat).length]),
  )
  const indexObj = {
    schema_version: 1,
    red_count: indexEntries.length,
    by_category: byCategory,
    failures: indexEntries,
  }
  writeFileSync(join(FAILURES_DIR, 'index.json'), `${oxfmtJson(indexObj)}\n`, 'utf8')
  return indexEntries.length
}

function renderTrialsSummary() {
  const entries = existsSync(TRIALS_JSONL)
    ? readFileSync(TRIALS_JSONL, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : []
  const kept = entries.filter((e) => e.outcome === '留').length
  const dropped = entries.filter((e) => e.outcome === '弃').length
  const lines = [
    '# 回测对齐试验流水账汇总',
    '',
    [
      '本表由 `docs/parity/backtest-trials.jsonl`（只追加、不改旧行）自动生成，',
      '统一遵循 [开发循环](../contributing/dev-loop.md) 与 [试验记录](../trials/README.md)。',
    ].join(''),
    '',
    '- **原始流水账**：[backtest-trials.jsonl](./backtest-trials.jsonl)',
    [
      '- **追加命令**：`node scripts/backtest-scoreboard.mjs --log-trial --case=<编号> ',
      '--change="..." --before="..." --after="..." --category=<规则理解错|引擎没写|界面没接|资料没写清> ',
      '--outcome=<留|弃> --conclusion="..."`',
    ].join(''),
    `- **累计试验条数**：${entries.length} 条（其中留 ${kept} / 弃 ${dropped}）`,
    '',
    '| 时间 | 提交 | 格子编号 | 改了什么 | 改前 | 改后 | 失败类别 | 结果 | 结论与避坑 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const e of entries) {
    const cols = [
      e.time ?? '',
      `\`${e.commit ?? ''}\``,
      `\`${e.case_id ?? ''}\``,
      escapeCell(e.change ?? ''),
      escapeCell(e.before ?? ''),
      escapeCell(e.after ?? ''),
      e.failure_category ?? '-',
      e.outcome ?? '',
      escapeCell(e.conclusion ?? ''),
    ]
    lines.push(`| ${cols.join(' | ')} |`)
  }
  lines.push('')
  return lines.join('\n')
}

function countStatuses(rows, key) {
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0]))
  for (const row of rows) {
    const status = row.result[key][0]
    counts[status] = (counts[status] ?? 0) + 1
  }
  return counts
}

function countCategories(rows) {
  const counts = Object.fromEntries(FAILURE_CATEGORIES.map((c) => [c, 0]))
  for (const row of rows) {
    const cat = row.result.failure_category
    if (cat in counts) counts[cat] += 1
  }
  return counts
}

function formatCounts(counts) {
  return STATUS_ORDER.filter((s) => (counts[s] ?? 0) > 0)
    .map((s) => `${s} ${counts[s]}`)
    .join(' / ')
}

function formatCategories(counts) {
  const parts = FAILURE_CATEGORIES.filter((c) => (counts[c] ?? 0) > 0).map((c) => `${c} ${counts[c]}`)
  return parts.length > 0 ? parts.join(' / ') : '无'
}

function escapeCell(text) {
  return String(text).replaceAll('|', '\\|')
}

function loadRealCorpus() {
  if (!existsSync(CORPUS_OUT_PATH)) return null
  return JSON.parse(readFileSync(CORPUS_OUT_PATH, 'utf8'))
}

function renderRealCorpusSection(corpus) {
  if (!corpus) return []
  const bv = corpus.by_version
  const tot = corpus.total_scripts
  const repos = corpus.unique_repos
  const lines = [
    `## 置顶指标：真实 Pine v6 策略能跑几成（GitHub 公开 v6 策略 ${tot} 份，来自 ${repos} 个仓库）`,
    '',
    [
      '按 [Issue #3995](https://github.com/XartLab/KATANAview/issues/3995) 与产品方向（当前仅测 Pine v6，不统计 v4/v5）独立抽样',
      '（每仓库最多 3 份，仓库内仅存网址与文件版本号见 `scripts/backtest-scoreboard/real-pine-corpus.json`，不提交任何脚本正文）。',
    ].join(''),
    [
      '- **一条命令重跑**：`node scripts/backtest-scoreboard.mjs --corpus --write`',
      '（无 Node 环境用 `python3 scripts/backtest-scoreboard/run_wasmtime.py --corpus --write`）',
    ].join(''),
    '- **实测明细（不含脚本正文）**：[backtest-real-corpus.json](./backtest-real-corpus.json)',
    [
      '- **口径说明**：`能跑` 与 `算得对` 分开记；凡触发引擎报错、告警忽略参数（`PINE7001`/`PINE7003`/`PINE7005`）',
      '或静默忽略参数（0 告警，如 `when=` / `fill_orders_on_standard_ohlc=` / 未知命名参数），一律算 `红`。',
    ].join(''),
    '',
    '| 版本 | 份数 | 原样无报错跑通 | 严格能跑（无参数忽略） | 能跑 | 算得对 | 点得到 | 够快 | 实测说明 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ]
  const labels = [['v6', '**真实 Pine v6 策略**']]
  for (const [key, label] of labels) {
    const s = bv[key]
    const runCol = `绿 ${s.strict_run_ok} / 红 ${s.total - s.strict_run_ok}（${s.strict_run_ok_pct}%）`
    const accCol = `红 ${s.accurate_red} / 未验 ${s.accurate_unverified}`
    const noteParts = []
    if (s.error_red) noteParts.push(`报错 ${s.error_red}`)
    if (s.silent_ignore_red) noteParts.push(`静默忽略参数 ${s.silent_ignore_red}（算红）`)
    if (s.warn_ignore_red) noteParts.push(`告警忽略参数 ${s.warn_ignore_red}（算红）`)
    if (noteParts.length === 0) noteParts.push('全部无报错且无参数忽略')
    const cols = [
      label,
      String(s.total),
      `${s.raw_ok}/${s.total}（${s.raw_ok_pct}%）`,
      `${s.strict_run_ok}/${s.total}（${s.strict_run_ok_pct}%）`,
      runCol,
      accCol,
      '未验',
      '未验',
      noteParts.join('；'),
    ]
    lines.push(`| ${cols.join(' | ')} |`)
  }
  lines.push('', '### 真实策略失败与参数忽略原因归类排序（按出现份数降序）', '')
  lines.push('| 排名 | 失败 / 标红原因 | 份数 | 占比 | 代表样本（仓库/路径@提交） |')
  lines.push('| --- | --- | --- | --- | --- |')
  const reasons = corpus.failure_reasons ?? []
  for (let i = 0; i < reasons.length; i += 1) {
    const fr = reasons[i]
    const exStr = escapeCell(
      (fr.examples ?? [])
        .slice(0, 2)
        .map((e) => `\`${e}\``)
        .join('；'),
    )
    lines.push(`| ${i + 1} | ${escapeCell(fr.reason)} | ${fr.count} | ${fr.pct}% | ${exStr} |`)
  }
  lines.push('')
  return lines
}

function renderMarkdown(suiteResults, runnerLabel, corpus = null) {
  const realCorpus = corpus ?? loadRealCorpus()
  const lines = [
    '# 回测对齐记分牌',
    '',
    [
      '本记分牌按 [Issue #3986](https://github.com/XartLab/KATANAview/issues/3986)、',
      '[Issue #3995](https://github.com/XartLab/KATANAview/issues/3995) ',
      '与 [开发循环](../contributing/dev-loop.md) 建立，只负责出题、记分、存失败现场与试验流水账，',
      '不改动任何回测引擎代码。',
    ].join(''),
    '',
    [
      '- **全量运行**：`node scripts/backtest-scoreboard.mjs`（',
      '无 Node 环境用 `python3 scripts/backtest-scoreboard/run_wasmtime.py`）',
    ].join(''),
    [
      '- **重跑真实策略集**：`node scripts/backtest-scoreboard.mjs --corpus --write`',
      '（按清单拉取 GitHub 公开 Pine 策略至系统临时缓存重跑，不提交脚本正文）',
    ].join(''),
    '- **单格重跑**：`node scripts/backtest-scoreboard.mjs --case=<编号>`（只跑这一格，直接打印第一处不同在哪根 K 线）',
    [
      '- **失败现场目录**：[backtest-failures/index.json](./backtest-failures/index.json)',
      '（每个红格自动存一份脚本、K 线、我方成交、应有成交与第一处分歧）',
    ].join(''),
    [
      '- **试验流水账**：[backtest-trials-summary.md](./backtest-trials-summary.md)',
      '（只追加原始记录见 [backtest-trials.jsonl](./backtest-trials.jsonl)，',
      '统一开发循环记录见 [docs/trials](../trials/README.md)）',
    ].join(''),
    `- **本次实测运行器**：\`${runnerLabel}\`（直接加载 \`packages/pine-wasm/wasm/pine.wasm\`）`,
    [
      '- **记分原则**：四栏（**能跑 / 算得对 / 点得到 / 够快**）分开记，**不合成总分**；',
      '引擎忽略（含静默忽略与告警忽略）的参数算 `红`；官方文档未写清且未实导对账的标 `待核对`，',
      '不标 `绿`；需真实浏览器或本机原生硬件复测的标 `未验`。',
      '红格统一归入四类：`规则理解错` / `引擎没写` / `界面没接` / `资料没写清`。',
      'TradingView 规则题按真实 Pine v6 公开脚本中的使用频率从高到低排序，不照手册目录排（当前方向不兼容 v4/v5 老脚本）。',
    ].join(''),
    '',
    ...renderRealCorpusSection(realCorpus),
    '## 新线程接手顺序（不靠聊天记录）',
    '',
    '1. 先看置顶「真实策略能跑几成」与失败原因排行，再翻 [试验记录](../trials/README.md) 和 [流水账汇总](./backtest-trials-summary.md) 避开已证伪路线。',
    '2. 从 [失败现场索引](./backtest-failures/index.json) 或下方按真实脚本使用率排好序的记分牌里挑靠前的红格（引擎线程挑 `引擎没写`，界面线程挑 `界面没接`）。',
    '3. 跑 `node scripts/backtest-scoreboard.mjs --case=<编号>` 看第一处不同在哪根 K 线，再对照失败现场 JSON 动手修。',
    '4. 修完重跑该格、全量记分牌与 `--corpus` 确认无回退，再用 `--log-trial` 往流水账追加一行（走不通的也记）。',
    '',
  ]

  const caseUsage = realCorpus?.case_usage ?? {}
  const corpusTotal = realCorpus?.total_scripts ?? 0
  const hasUsage = Object.keys(caseUsage).length > 0

  for (const { suite, rows } of suiteResults) {
    const cRun = countStatuses(rows, 'can_run')
    const cAcc = countStatuses(rows, 'accurate')
    const cUi = countStatuses(rows, 'ui')
    const cFast = countStatuses(rows, 'fast')
    const cCat = countCategories(rows)
    const redTotal = rows.filter((row) => isRedRow(row.result)).length

    lines.push(`## ${suite.title}（共 ${rows.length} 项，含红格 ${redTotal} 项）`, '')
    lines.push('| 维度 | 统计（分开记，不合成总分） |')
    lines.push('| --- | --- |')
    lines.push(`| 能跑 | ${formatCounts(cRun)} |`)
    lines.push(`| 算得对 | ${formatCounts(cAcc)} |`)
    lines.push(`| 点得到 | ${formatCounts(cUi)} |`)
    lines.push(`| 够快 | ${formatCounts(cFast)} |`)
    lines.push(`| 红格与待核对归类 | ${formatCategories(cCat)} |`)
    lines.push('')

    const renderRow = (item, showUsage = false, rank = null) => {
      const c = item.case
      const r = item.result
      const notes = []
      if (r.can_run[0] !== '绿') notes.push(`能跑：${r.can_run[1]}`)
      if (r.accurate[0] !== '绿') notes.push(`算得对：${r.accurate[1]}`)
      if (r.ui[0] === '红') notes.push(`点得到：${r.ui[1]}`)
      if (c.kind === 'speed_benchmark') notes.push(`够快：${r.fast[1]}`)
      if (notes.length === 0) notes.push(r.accurate[1])
      const snapLink = isRedRow(r) ? `[现场](./backtest-failures/${c.id}.json)` : '—'
      const baseCols = [
        `\`${c.id}\``,
        escapeCell(c.feature),
        `[官方链接](${c.doc_url})`,
        r.can_run[0],
        r.accurate[0],
        r.ui[0],
        r.fast[0],
        r.failure_category,
        snapLink,
        escapeCell(notes.join('；')),
      ]
      if (showUsage) {
        const u = caseUsage[c.id]
        const usageStr = u ? `${u.pct}% (${u.count}/${corpusTotal})` : '—'
        return `| ${[String(rank), usageStr, ...baseCols].join(' | ')} |`
      }
      return `| ${baseCols.join(' | ')} |`
    }

    if (suite.platform === 'tradingview' && hasUsage) {
      const pineRows = rows
        .filter((it) => it.case.kind === 'pine_case')
        .toSorted((a, b) => {
          const ca = caseUsage[a.case.id]?.count ?? 0
          const cb = caseUsage[b.case.id]?.count ?? 0
          if (cb !== ca) return cb - ca
          const ra = isRedRow(a.result) ? 0 : 1
          const rb = isRedRow(b.result) ? 0 : 1
          if (ra !== rb) return ra - rb
          return a.case.id.localeCompare(b.case.id)
        })
      const reportRows = rows.filter((it) => it.case.kind === 'report_feature')
      const benchRows = rows.filter((it) => it.case.kind === 'speed_benchmark')

      lines.push(`### 按真实脚本使用频率排序的 Pine 规则题（共 ${pineRows.length} 项，不照手册目录排）`, '')
      lines.push(
        '| 序 | 真实脚本使用率 | 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |',
      )
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
      for (let i = 0; i < pineRows.length; i += 1) {
        lines.push(renderRow(pineRows[i], true, i + 1))
      }
      lines.push('')
      if (reportRows.length > 0) {
        lines.push(`### 策略测试器报表与交互项（共 ${reportRows.length} 项）`, '')
        lines.push(
          '| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |',
        )
        lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
        for (const item of reportRows) lines.push(renderRow(item, false))
        lines.push('')
      }
      if (benchRows.length > 0) {
        lines.push(`### 速度基准（共 ${benchRows.length} 项）`, '')
        lines.push(
          '| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |',
        )
        lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
        for (const item of benchRows) lines.push(renderRow(item, false))
        lines.push('')
      }
    } else {
      let currentSection = null
      for (const item of rows) {
        const c = item.case
        if (c.section !== currentSection) {
          currentSection = c.section
          lines.push(`### ${currentSection}`, '')
          lines.push(
            '| 编号 | 官方功能条目 | 官方文档 | 能跑 | 算得对 | 点得到 | 够快 | 红格分类 | 失败现场 | 实测说明 |',
          )
          lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
        }
        lines.push(renderRow(item, false))
      }
      lines.push('')
    }
  }
  return lines.join('\n')
}

function formatSingleCaseReport(suite, item, result, snap) {
  const div = snap.first_divergence
  const expText = snap.expected_trades !== null ? JSON.stringify(snap.expected_trades) : '见下方手算断言'
  const lines = [
    `=== 单格重跑：${item.id}（${suite.platform ?? ''}） ===`,
    `功能：${item.feature}`,
    `官方文档：${item.doc_url}`,
    [
      `四栏结果：能跑=${result.can_run[0]} | 算得对=${result.accurate[0]}`,
      ` | 点得到=${result.ui[0]} | 够快=${result.fast[0]}`,
    ].join(''),
    `红格分类：${result.failure_category}`,
    `第一处不同：bar=${div.bar_index} (${div.bar_iso ?? '-'}) | ${div.summary}`,
    `能跑说明：${result.can_run[1]}`,
    `算得对说明：${result.accurate[1]}`,
    `点得到说明：${result.ui[1]}`,
    `我方成交（${snap.our_trades.length} 笔）：${JSON.stringify(snap.our_trades)}`,
    `应有成交：${expText}`,
  ]
  if (snap.our_diagnostics.length > 0) {
    lines.push(`引擎告警/报错：${JSON.stringify(snap.our_diagnostics)}`)
  }
  if (snap.checks.length > 0) {
    lines.push('手算断言明细：')
    for (const chk of snap.checks) {
      lines.push(`  [${chk.ok ? 'PASS' : 'FAIL'}] ${chk.detail}`)
    }
  }
  if (isRedRow(result)) {
    lines.push(`失败现场文件：docs/parity/backtest-failures/${item.id}.json`)
  }
  return lines.join('\n')
}

function stripInternal(rows) {
  return rows.map((row) => {
    const clean = Object.fromEntries(Object.entries(row.result).filter(([k]) => !k.startsWith('_')))
    return { case: row.case, result: clean }
  })
}

function appendTrial(args) {
  if (!FAILURE_CATEGORIES.includes(args.category)) {
    throw new Error(`--category 必须是 ${FAILURE_CATEGORIES.join(' / ')} 之一`)
  }
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim()
  const entry = {
    time: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    commit,
    case_id: args.caseId || 'unknown',
    change: args.change,
    before: args.before,
    after: args.after,
    failure_category: args.category,
    outcome: args.outcome,
    conclusion: args.conclusion,
  }
  appendFileSync(TRIALS_JSONL, `${JSON.stringify(entry)}\n`, 'utf8')
  writeFileSync(TRIALS_SUMMARY_MD, renderTrialsSummary(), 'utf8')
  console.log(`Appended trial for ${entry.case_id} to ${TRIALS_JSONL} and refreshed ${TRIALS_SUMMARY_MD}`)
}

function parseArgs(argv) {
  const args = {
    suite: 'all',
    caseId: '',
    write: false,
    asJson: false,
    noBench: false,
    corpus: false,
    logTrial: false,
    change: '',
    before: '',
    after: '',
    category: '引擎没写',
    outcome: '留',
    conclusion: '',
  }
  for (const arg of argv) {
    if (arg === '--write') args.write = true
    else if (arg === '--json') args.asJson = true
    else if (arg === '--no-bench') args.noBench = true
    else if (arg === '--corpus') args.corpus = true
    else if (arg === '--log-trial') args.logTrial = true
    else if (arg.startsWith('--suite=')) args.suite = arg.slice('--suite='.length)
    else if (arg.startsWith('--case=')) args.caseId = arg.slice('--case='.length)
    else if (arg.startsWith('--change=')) args.change = arg.slice('--change='.length)
    else if (arg.startsWith('--before=')) args.before = arg.slice('--before='.length)
    else if (arg.startsWith('--after=')) args.after = arg.slice('--after='.length)
    else if (arg.startsWith('--category=')) args.category = arg.slice('--category='.length)
    else if (arg.startsWith('--outcome=')) args.outcome = arg.slice('--outcome='.length)
    else if (arg.startsWith('--conclusion=')) args.conclusion = arg.slice('--conclusion='.length)
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.logTrial) {
    appendTrial(args)
    return
  }
  const names =
    args.suite === 'all' ? SUITE_ORDER.filter((name) => existsSync(join(SUITE_DIR, `${name}.json`))) : [args.suite]
  const engine = await loadPineWasm(WASM_PATH)

  if (args.caseId) {
    for (const name of names) {
      const suite = JSON.parse(readFileSync(join(SUITE_DIR, `${name}.json`), 'utf8'))
      const found = suite.cases.find((c) => c.id === args.caseId)
      if (!found) continue
      const result = evaluateCase(engine, found, args.noBench)
      const snap = buildFailureSnapshot(suite, found, result)
      if (args.write) {
        mkdirSync(FAILURES_DIR, { recursive: true })
        const fp = join(FAILURES_DIR, `${found.id}.json`)
        if (isRedRow(result)) writeFileSync(fp, `${oxfmtJson(snap)}\n`, 'utf8')
        else if (existsSync(fp)) unlinkSync(fp)
      }
      if (args.asJson) console.log(JSON.stringify(snap, null, 2))
      else console.log(formatSingleCaseReport(suite, found, result, snap))
      return
    }
    console.error(`未找到编号为 ${args.caseId} 的用例`)
    process.exitCode = 1
    return
  }

  let corpus = null
  if (args.corpus) {
    corpus = await runRealCorpus(engine, oxfmtJson, args.write)
    if (!args.write && !args.asJson && args.suite === 'corpus') {
      console.log(JSON.stringify(corpus.by_version, null, 2))
      return
    }
  }

  const suiteResults = names.map((name) => {
    const suite = JSON.parse(readFileSync(join(SUITE_DIR, `${name}.json`), 'utf8'))
    return { suite, rows: evaluateSuite(engine, suite, args.noBench) }
  })

  if (args.asJson) {
    const payload = suiteResults.map(({ suite, rows }) => ({ suite, rows: stripInternal(rows) }))
    console.log(JSON.stringify(payload, null, 2))
    return
  }

  const md = renderMarkdown(suiteResults, 'node scripts/backtest-scoreboard.mjs', corpus)
  if (args.write) {
    writeFileSync(DOC_PATH, md, 'utf8')
    const redN = writeFailureSnapshots(suiteResults)
    writeFileSync(TRIALS_SUMMARY_MD, renderTrialsSummary(), 'utf8')
    const total = suiteResults.reduce((sum, item) => sum + item.rows.length, 0)
    console.log(`Wrote ${DOC_PATH} (${total} rows, ${redN} red snapshots) and ${TRIALS_SUMMARY_MD}`)
  } else {
    console.log(md)
  }
}

await main()
