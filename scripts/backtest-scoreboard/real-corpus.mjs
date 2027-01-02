// SPDX-License-Identifier: AGPL-3.0-only
// Run the 200+ real public GitHub Pine strategy corpus against packages/pine-wasm/wasm/pine.wasm.
// Only pinned URLs and commit/blob SHAs live in scripts/backtest-scoreboard/real-pine-corpus.json.
// Script source text is cached strictly in the OS temp directory and never committed to git.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = fileURLToPath(new URL('.', import.meta.url))
const REPO = fileURLToPath(new URL('../..', import.meta.url))
const MANIFEST_PATH = join(SCRIPT_DIR, 'real-pine-corpus.json')
export const CORPUS_OUT_PATH = join(REPO, 'docs/parity/backtest-real-corpus.json')
const CACHE_DIR = join(tmpdir(), 'katanaview-pine-corpus')

const IGNORED_WARNING_CODES = new Set(['PINE7001', 'PINE7003', 'PINE7005'])

const ACCEPTED_KWARGS = {
  'strategy.entry': new Set([
    'id',
    'direction',
    'qty',
    'limit',
    'stop',
    'oca_name',
    'oca_type',
    'comment',
    'alert_message',
  ]),
  'strategy.order': new Set([
    'id',
    'direction',
    'qty',
    'limit',
    'stop',
    'oca_name',
    'oca_type',
    'comment',
    'alert_message',
  ]),
  'strategy.exit': new Set([
    'id',
    'from_entry',
    'qty',
    'qty_percent',
    'profit',
    'limit',
    'loss',
    'stop',
    'trail_price',
    'trail_points',
    'trail_offset',
    'oca_name',
    'comment',
    'comment_profit',
    'comment_loss',
    'comment_trailing',
    'alert_message',
    'alert_profit',
    'alert_loss',
    'alert_trailing',
  ]),
  'strategy.close': new Set(['id', 'comment', 'qty', 'qty_percent', 'immediately', 'alert_message']),
  'strategy.close_all': new Set(['comment', 'immediately', 'alert_message']),
  'strategy.cancel': new Set(['id']),
  'strategy.cancel_all': new Set(),
  strategy: new Set([
    'title',
    'shorttitle',
    'overlay',
    'format',
    'precision',
    'scale',
    'pyramiding',
    'calc_on_order_fills',
    'calc_on_every_tick',
    'max_bars_back',
    'backtest_fill_limits_assumption',
    'default_qty_type',
    'default_qty_value',
    'initial_capital',
    'currency',
    'slippage',
    'commission_type',
    'commission_value',
    'process_orders_on_close',
    'close_entries_rule',
    'margin_long',
    'margin_short',
    'explicit_plot_zorder',
    'max_lines_count',
    'max_labels_count',
    'max_boxes_count',
    'calc_bars_count',
    'risk_free_rate',
    'use_bar_magnifier',
    'fill_orders_on_standard_ohlc',
    'max_polylines_count',
    'dynamic_requests',
    'behind_chart',
    'timeframe',
    'timeframe_gaps',
    'backadjustment',
  ]),
}

const CASE_USAGE_PATTERNS = {
  'tv-decl-initial-capital': /\binitial_capital\s*=/,
  'tv-decl-qty-fixed': /\bstrategy\.fixed\b/,
  'tv-decl-qty-cash': /\bstrategy\.cash\b/,
  'tv-decl-qty-percent-of-equity': /\bstrategy\.percent_of_equity\b/,
  'tv-decl-commission-percent': /\bstrategy\.commission\.percent\b/,
  'tv-decl-commission-cash-per-order': /\bstrategy\.commission\.cash_per_order\b/,
  'tv-decl-commission-cash-per-contract': /\bstrategy\.commission\.cash_per_contract\b/,
  'tv-decl-slippage': /\bslippage\s*=/,
  'tv-decl-pyramiding': /\bpyramiding\s*=/,
  'tv-decl-margin-long': /\bmargin_long\s*=/,
  'tv-decl-margin-short': /\bmargin_short\s*=/,
  'tv-decl-currency': /\bcurrency\s*=/,
  'tv-decl-process-orders-on-close': /\bprocess_orders_on_close\s*=/,
  'tv-decl-calc-on-every-tick': /\bcalc_on_every_tick\s*=/,
  'tv-decl-calc-on-order-fills': /\bcalc_on_order_fills\s*=/,
  'tv-decl-close-entries-rule-any': /\bclose_entries_rule\s*=/,
  'tv-decl-backtest-fill-limits-assumption': /\bbacktest_fill_limits_assumption\s*=/,
  'tv-decl-use-bar-magnifier': /\buse_bar_magnifier\s*=/,
  'tv-decl-fill-orders-on-standard-ohlc': /\bfill_orders_on_standard_ohlc\s*=/,
  'tv-decl-risk-free-rate': /\brisk_free_rate\s*=/,
  'tv-decl-calc-bars-count': /\bcalc_bars_count\s*=/,
  'tv-fn-entry-market-reversal': /\bstrategy\.entry\s*\(/,
  'tv-fn-entry-limit-stop': /\bstrategy\.entry\s*\([^)]*\b(?:limit|stop)\s*=(?!=)/,
  'tv-fn-entry-oca-cancel': /\bstrategy\.oca\.cancel\b/,
  'tv-fn-entry-oca-reduce': /\bstrategy\.oca\.reduce\b/,
  'tv-fn-entry-alert-params': /\bstrategy\.entry\s*\([^)]*\b(?:alert_message|disable_alert)\s*=/,
  'tv-fn-order-no-pyramiding-no-reversal': /\bstrategy\.order\s*\(/,
  'tv-fn-order-alert-params': /\bstrategy\.order\s*\([^)]*\b(?:alert_message|disable_alert)\s*=/,
  'tv-fn-exit-limit-stop': /\bstrategy\.exit\s*\(/,
  'tv-fn-exit-profit-loss-ticks': /\bstrategy\.exit\s*\([^)]*\b(?:profit|loss)\s*=(?!=)/,
  'tv-fn-exit-partial-qty-percent': /\bstrategy\.exit\s*\([^)]*\bqty_percent\s*=/,
  'tv-fn-exit-trailing-stop': /\btrail_(?:points|price)\s*=/,
  'tv-fn-exit-trailing-silent-offset': /\btrail_offset\s*=/,
  'tv-fn-exit-oca-and-alerts':
    /\bstrategy\.exit\s*\([^)]*\b(?:oca_name|alert_message|alert_profit|alert_loss|alert_trailing|disable_alert)\s*=/,
  'tv-fn-close-partial-and-comment': /\bstrategy\.close\s*\(/,
  'tv-fn-close-immediately-and-alerts': /\bstrategy\.close\s*\([^)]*\b(?:immediately|alert_message|disable_alert)\s*=/,
  'tv-fn-close-all': /\bstrategy\.close_all\s*\(/,
  'tv-fn-close-all-immediately-and-alerts':
    /\bstrategy\.close_all\s*\([^)]*\b(?:immediately|alert_message|disable_alert)\s*=/,
  'tv-fn-cancel': /\bstrategy\.cancel\s*\(/,
  'tv-fn-cancel-all': /\bstrategy\.cancel_all\s*\(/,
  'tv-fn-default-entry-qty': /\bstrategy\.default_entry_qty\s*\(/,
  'tv-fn-convert-currency': /\bstrategy\.convert_to_(?:account|symbol)\s*\(/,
  'tv-risk-allow-entry-in': /\bstrategy\.risk\.allow_entry_in\s*\(/,
  'tv-risk-max-position-size': /\bstrategy\.risk\.max_position_size\s*\(/,
  'tv-risk-max-drawdown': /\bstrategy\.risk\.max_drawdown\s*\(/,
  'tv-risk-max-intraday-loss': /\bstrategy\.risk\.max_intraday_loss\s*\(/,
  'tv-risk-max-intraday-filled-orders': /\bstrategy\.risk\.max_intraday_filled_orders\s*\(/,
  'tv-risk-max-cons-loss-days': /\bstrategy\.risk\.max_cons_loss_days\s*\(/,
  'tv-risk-alert-message': /\bstrategy\.risk\.[a-z_]+\s*\([^)]*\balert_message\s*=/,
  'tv-var-position': /\bstrategy\.(?:position_size|position_avg_price|position_entry_name)\b/,
  'tv-var-profit-summary': /\bstrategy\.(?:netprofit|grossprofit|grossloss)(?:_percent)?\b/,
  'tv-var-openprofit-equity-no-comm': /\bstrategy\.(?:openprofit|equity)\b/,
  'tv-var-openprofit-equity-with-comm': /\bstrategy\.(?:openprofit|equity)\b/,
  'tv-var-trade-counts': /\bstrategy\.(?:closedtrades|opentrades|wintrades|losstrades|eventrades)\b/,
  'tv-var-avg-trade-and-win': /\bstrategy\.avg_(?:trade|winning_trade)(?:_percent)?\b/,
  'tv-var-avg-losing-trade-sign': /\bstrategy\.avg_losing_trade(?:_percent)?\b/,
  'tv-var-max-drawdown-runup': /\bstrategy\.max_(?:drawdown|runup)(?:_percent)?\b/,
  'tv-var-max-contracts-held': /\bstrategy\.max_contracts_held_(?:all|long|short)\b/,
  'tv-var-margin-liquidation-price': /\bstrategy\.margin_liquidation_price\b/,
  'tv-var-closedtrades-first-index': /\bstrategy\.closedtrades\.first_index\b/,
  'tv-var-opentrades-capital-held': /\bstrategy\.opentrades\.capital_held\b/,
  'tv-ct-entry-fields': /\bstrategy\.closedtrades\.entry_(?:bar_index|time|price|id|comment)\b/,
  'tv-ct-exit-fields': /\bstrategy\.closedtrades\.exit_(?:bar_index|time|price|id|comment)\b/,
  'tv-ct-pnl-fields': /\bstrategy\.closedtrades\.(?:size|profit|profit_percent|commission)\b/,
  'tv-ct-excursion-fields': /\bstrategy\.closedtrades\.max_(?:runup|drawdown)(?:_percent)?\b/,
  'tv-ot-entry-fields': /\bstrategy\.opentrades\.entry_(?:bar_index|time|price|id|comment)\b/,
  'tv-ot-pnl-fields': /\bstrategy\.opentrades\.(?:size|profit|profit_percent|commission)\b/,
  'tv-ot-excursion-fields': /\bstrategy\.opentrades\.max_(?:runup|drawdown)(?:_percent)?\b/,
  'tv-broker-next-bar-open': /\bstrategy\.entry\s*\(/,
  'tv-broker-intrabar-ohlc-path': /\bstrategy\.exit\s*\(/,
  'tv-broker-gap-fill': /\b(?:limit|stop)\s*=(?!=)/,
  'tv-broker-margin-reject-and-call': /\bmargin_(?:long|short)\s*=/,
  'tv-broker-ruin': /\binitial_capital\s*=/,
  'tv-fn-silent-ignore-when': /\bstrategy\.(?:entry|order|exit|close|close_all)\s*\([^)]*\bwhen\s*=(?!=)/,
  'tv-fn-silent-ignore-unknown-kwarg': /\bstrategy\.(?:entry|order|exit|close|close_all)\s*\([^)]*\bwhen\s*=(?!=)/,
  'tv-fn-request-security': /\b(?:request\.)?security\s*\(/,
}

function makeCorpusBars(n = 500) {
  const bars = []
  const t0 = 1704067200000
  const step = 300000
  let price = 42000
  for (let i = 0; i < n; i += 1) {
    const drift = 45 * Math.sin(i / 18) + 18 * Math.cos(i / 7) + 6 * Math.sin(i / 3)
    const o = Math.round(price * 100) / 100
    const c = Math.round(Math.max(1000, o + drift) * 100) / 100
    const amp = 35 + 25 * Math.abs(Math.sin(i / 5))
    const h = Math.round((Math.max(o, c) + amp) * 100) / 100
    const l = Math.round(Math.max(500, Math.min(o, c) - amp) * 100) / 100
    const v = Math.round((100 + 50 * Math.abs(Math.cos(i / 9))) * 100) / 100
    bars.push([t0 + i * step, o, h, l, c, v])
    price = c
  }
  return bars
}

function stripCommentsAndStrings(src) {
  return src
    .split('\n')
    .map((line) => {
      if (line.trimStart().startsWith('//@version')) return line
      let out = ''
      let inQ = null
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i]
        if (inQ) {
          if (ch === '\\' && i + 1 < line.length) {
            out += '  '
            i += 1
            continue
          }
          if (ch === inQ) {
            inQ = null
            out += ch
          } else {
            out += ' '
          }
        } else {
          if (ch === '/' && line[i + 1] === '/') break
          if (ch === '"' || ch === "'") {
            inQ = ch
            out += ch
          } else {
            out += ch
          }
        }
      }
      return out
    })
    .join('\n')
}

function extractCallKwargs(code, fnName) {
  const escaped = fnName.replaceAll('.', '\\.')
  const pat = new RegExp(`(?<![\\w.])${escaped}\\s*\\(`, 'g')
  const results = []
  let m
  while ((m = pat.exec(code)) !== null) {
    let depth = 1
    let i = m.index + m[0].length
    let buf = ''
    while (i < code.length && depth > 0) {
      const ch = code[i]
      if (ch === '(' || ch === '[') depth += 1
      else if (ch === ')' || ch === ']') {
        depth -= 1
        if (depth === 0) break
      }
      if (depth === 1) buf += ch
      i += 1
    }
    const kwargs = new Set()
    for (const part of buf.split(',')) {
      const km = /^\s*([A-Za-z_]\w*)\s*=(?!=)/.exec(part)
      if (km) kwargs.add(km[1])
    }
    results.push(kwargs)
  }
  return results
}

function detectSilentIgnores(cleanCode) {
  const hits = new Set()
  for (const [fnName, allowed] of Object.entries(ACCEPTED_KWARGS)) {
    for (const kwSet of extractCallKwargs(cleanCode, fnName)) {
      if (fnName === 'strategy' && kwSet.has('fill_orders_on_standard_ohlc')) {
        hits.add('strategy(fill_orders_on_standard_ohlc=)')
      }
      if (fnName === 'strategy.exit') {
        if (kwSet.has('trail_offset') && !kwSet.has('trail_price') && !kwSet.has('trail_points')) {
          hits.add('strategy.exit(trail_offset=)')
        }
        if (kwSet.has('comment_trailing') && !kwSet.has('trail_price') && !kwSet.has('trail_points')) {
          hits.add('strategy.exit(comment_trailing=)')
        }
      }
      for (const kw of kwSet) {
        if (!allowed.has(kw)) hits.add(`${fnName}(${kw}=)`)
      }
    }
  }
  return [...hits].toSorted((a, b) => a.localeCompare(b))
}

function normalizeFailureReason(ok, errDiags, warnIgnored, silent, rawErr) {
  if (!ok) {
    if (errDiags.length > 0) {
      const d = errDiags[0]
      const code = d.code || 'ERROR'
      const msg = (d.message || '').trim()
      if (code === 'PINE0002' && msg.includes('version 5')) return 'PINE0002: 不支持 Pine Script v5'
      if (code === 'PINE0002' && msg.includes('version 4')) return 'PINE0002: 不支持 Pine Script v4'
      if (code === 'PINE0002') return 'PINE0002: 不支持其他/缺失 Pine 版本声明'
      if (code === 'PINE9005') return 'PINE9005: strategy.exit 移动止损未实现'
      if (code === 'PINE3010') return 'PINE3010: input 默认值要求编译期常量'
      if (code === 'PINE4021') return 'PINE4021: request.security 跨更细周期未提供细粒度 K 线'
      if (code === 'PINE3050') return 'PINE3050: 未定义内置颜色/常量'
      if (code === 'PINE4008') return 'PINE4008: 未定义变量或内置指标（如 ta.vwap）'
      if (code === 'PINE4007') return 'PINE4007: 缺少内置函数'
      if (code === 'PINE3001') return 'PINE3001: 脚本缺少或重复声明 strategy()/indicator()'
      if (code.startsWith('PINE1')) return `${code}: 词法或语法解析失败`
      return `${code}: ${msg.slice(0, 60)}`
    }
    return `RUNTIME: ${String(rawErr ?? '').slice(0, 60)}`
  }
  if (silent.length > 0) return `静默忽略参数（0 告警，如 ${silent[0]}）`
  if (warnIgnored.length > 0) return 'PINE7001/7003/7005: 参数被引擎告警忽略'
  return null
}

async function fetchOneScript(item, token) {
  const fp = join(CACHE_DIR, `${item.blob_sha}.pine`)
  if (existsSync(fp)) return [item.blob_sha, readFileSync(fp, 'utf8')]
  const rawUrl = `https://raw.githubusercontent.com/${item.repo}/${item.commit_sha}/${item.path}`
  try {
    const res = await fetch(rawUrl, { headers: { 'User-Agent': 'KATANAview-backtest-scoreboard' } })
    if (res.ok) {
      const txt = await res.text()
      writeFileSync(fp, txt, 'utf8')
      return [item.blob_sha, txt]
    }
  } catch {
    // Fallback to GitHub blob API below when token is available.
  }
  if (!token) return [item.blob_sha, null]
  try {
    const apiUrl = `https://api.github.com/repos/${item.repo}/git/blobs/${item.blob_sha}`
    const res = await fetch(apiUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github.raw+json',
        'User-Agent': 'KATANAview-backtest-scoreboard',
      },
    })
    if (res.ok) {
      const txt = await res.text()
      writeFileSync(fp, txt, 'utf8')
      return [item.blob_sha, txt]
    }
  } catch {
    // Leave missing so report records FETCH_ERROR honestly.
  }
  return [item.blob_sha, null]
}

async function ensureCached(scripts) {
  mkdirSync(CACHE_DIR, { recursive: true })
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''
  const sources = new Map()
  const batchSize = 10
  for (let i = 0; i < scripts.length; i += batchSize) {
    const batch = scripts.slice(i, i + batchSize)
    const pairs = await Promise.all(batch.map((item) => fetchOneScript(item, token)))
    for (const [sha, txt] of pairs) {
      if (txt !== null) sources.set(sha, txt)
    }
  }
  return sources
}

function summarizeGroup(rows) {
  const n = rows.length
  const rawOk = rows.filter((r) => r.raw_ok).length
  const strictOk = rows.filter((r) => r.strict_run_ok).length
  const silentRed = rows.filter((r) => r.raw_ok && r.silent_ignored.length > 0).length
  const warnRed = rows.filter(
    (r) => r.raw_ok && r.silent_ignored.length === 0 && r.warn_ignored_codes.length > 0,
  ).length
  const errRed = rows.filter((r) => !r.raw_ok).length
  const accRed = rows.filter((r) => r.accurate === '红').length
  const accUnverified = rows.filter((r) => r.accurate === '未验').length
  const pct = (x) => Math.round((1000 * x) / Math.max(1, n)) / 10
  return {
    total: n,
    raw_ok: rawOk,
    raw_ok_pct: pct(rawOk),
    strict_run_ok: strictOk,
    strict_run_ok_pct: pct(strictOk),
    error_red: errRed,
    silent_ignore_red: silentRed,
    warn_ignore_red: warnRed,
    accurate_red: accRed,
    accurate_unverified: accUnverified,
  }
}

export async function runRealCorpus(engine, oxfmtJson, writeOut = true) {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
  const scripts = manifest.scripts
  const sources = await ensureCached(scripts)
  const bars = makeCorpusBars(500)
  const t0 = performance.now()

  const caseCounts = Object.fromEntries(Object.keys(CASE_USAGE_PATTERNS).map((k) => [k, 0]))
  const reasonCounts = new Map()
  const reasonExamples = new Map()
  const scriptRows = []
  let missingDownloads = 0

  for (const s of scripts) {
    const src = sources.get(s.blob_sha)
    if (src === undefined) {
      missingDownloads += 1
      const reason = 'FETCH_ERROR: 无法从 GitHub 拉取该版本文件'
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1)
      scriptRows.push({
        repo: s.repo,
        path: s.path,
        commit_sha: s.commit_sha,
        blob_sha: s.blob_sha,
        html_url: s.html_url,
        version: s.declared_version,
        raw_ok: false,
        strict_run_ok: false,
        accurate: '红',
        silent_ignored: [],
        warn_ignored_codes: [],
        failure_reason: reason,
      })
      continue
    }

    const clean = stripCommentsAndStrings(src)
    for (const [cid, pat] of Object.entries(CASE_USAGE_PATTERNS)) {
      if (pat.test(clean)) caseCounts[cid] += 1
    }

    const silent = detectSilentIgnores(clean)
    let raw
    try {
      raw = engine.run({ source: src, bars, intervalMs: 300000, ticker: 'BTCUSDT', tick: 0.01 })
    } catch (err) {
      raw = { ok: false, error: `wasm trap: ${String(err)}` }
    }

    const ok = Boolean(raw?.ok)
    const diags = [
      ...(raw?.diagnostics ?? []).map((d) => ({
        code: d.code ?? null,
        severity: d.severity ?? 'error',
        message: d.message ?? '',
      })),
      ...(raw?.warnings ?? []).map((w) => ({
        code: w.code ?? null,
        severity: w.severity ?? 'warning',
        message: w.message ?? '',
      })),
    ]
    const warnIgnored = diags.filter((d) => IGNORED_WARNING_CODES.has(d.code))
    const errDiags = diags.filter((d) => d.severity !== 'warning')
    const strictOk = ok && warnIgnored.length === 0 && silent.length === 0
    const acc = strictOk ? '未验' : '红'
    const reason = normalizeFailureReason(ok, errDiags, warnIgnored, silent, raw?.error)
    if (reason) {
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1)
      const list = reasonExamples.get(reason) ?? []
      if (list.length < 3) list.push(`${s.repo}/${s.path}@${s.commit_sha.slice(0, 7)}`)
      reasonExamples.set(reason, list)
    }

    scriptRows.push({
      repo: s.repo,
      path: s.path,
      commit_sha: s.commit_sha,
      blob_sha: s.blob_sha,
      html_url: s.html_url,
      version: s.declared_version,
      raw_ok: ok,
      strict_run_ok: strictOk,
      accurate: acc,
      silent_ignored: silent,
      warn_ignored_codes: [...new Set(warnIgnored.map((d) => String(d.code)).filter(Boolean))].toSorted((a, b) =>
        a.localeCompare(b),
      ),
      failure_reason: reason,
    })
  }

  const elapsedMs = Math.round((performance.now() - t0) * 10) / 10
  const total = scriptRows.length
  const pct = (x) => Math.round((1000 * x) / Math.max(1, total)) / 10

  const failureReasons = [...reasonCounts.entries()]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([reason, count]) => ({
      reason,
      count,
      pct: pct(count),
      examples: reasonExamples.get(reason) ?? [],
    }))

  const caseUsage = Object.fromEntries(
    Object.entries(caseCounts)
      .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([cid, count]) => [cid, { count, pct: pct(count) }]),
  )

  const report = {
    schema_version: 1,
    sampled_date: manifest.sampled_date,
    manifest_path: 'scripts/backtest-scoreboard/real-pine-corpus.json',
    runner: 'node scripts/backtest-scoreboard.mjs --corpus',
    bars_count: bars.length,
    interval_ms: 300000,
    elapsed_ms: elapsedMs,
    total_scripts: total,
    unique_repos: new Set(scriptRows.map((r) => r.repo)).size,
    missing_downloads: missingDownloads,
    by_version: {
      v6: summarizeGroup(scriptRows.filter((r) => r.version === 'v6')),
    },
    failure_reasons: failureReasons,
    case_usage: caseUsage,
    scripts: scriptRows,
  }

  if (writeOut) {
    writeFileSync(CORPUS_OUT_PATH, `${oxfmtJson(report)}\n`, 'utf8')
  }
  return report
}
