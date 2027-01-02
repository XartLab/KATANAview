// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { agentSymbolRef, BAR_PERIODS, type BarPeriod } from '@katanaview/market/agent-market'
import { MAX_RESULT_CHARS } from '@katanaview/market/agent-result-limit'
import { tickSizeOf } from '@katanaview/market/rules'
import { PINE_RUN_TIMEOUT } from '../analysis/pine/client'
import { pineMarket } from '../analysis/pine/security'
import { runPineReport } from '../analysis/pine/study'
import { aiReport, scriptSample } from '../analysis/script/ai-report'
import { parseScript } from '../analysis/script/definition'
import { annotateVersion, keepVersion, readVersions, type ScriptVersion } from '../analysis/script/history'
import { pineInfo, scriptFingerprint, type SavedScript } from '../analysis/script/library'
import { textHash } from '../analysis/text-hash'
import { now } from '../connections/clock'
import { openSourceIds } from '../connections/connect/connection'
import { liveSourceFor } from '../connections/sources/sources'
import { effectiveAdjust } from '../panels/chart/appearance/adjust-mode'
import { chartFrame } from '../panels/kit/chart-interval'
import { pineReportCosts } from '../panels/kit/order/backtest-costs'
import { backtestSetup, MAX_SPAN_BARS, pineCostKey } from '../panels/kit/order/backtest-setup'
import { shownReportKey } from '../panels/kit/order/report-request'
import { strategyRun } from '../panels/kit/order/strategy-runs'
import { uiNow } from '../time/ui-clock'
import { pageMarketContext } from './market'
import type { OpContext, WriteSpec } from './ops'
import type { ActionResult } from '../panels/kit/types'

export const SCRIPT_HINTS = {
  list: 'Arguments: []. List saved scripts with id, name, kind, version count and latest change reason (why).',
  read: 'Arguments: [id, offset?]. Returns current code and previousHash for editing, plus versions (at in Unix ms, by, why, result, verdict, checked). Use at with scripts_judge. For large results, repeat with nextOffset until null, concatenate part strings and parse as JSON. Restart if revision changes.',
  write:
    'Arguments: [{name, code, why}] to create Pine, or [{id, previousHash, code, why}] to edit. Explain the change. Returns id, at and previousHash, pending approval, or an error. On conflict read again. Does not start a strategy.',
  run: `Arguments: [{id OR code, symbol, period, count, final?}]. Run Pine on raw bars, e.g. [{"id":"s-123","symbol":"600519.SH","period":"1d","count":120}]. Periods: ${Object.keys(BAR_PERIODS).join(', ')}. Up to ${MAX_SPAN_BARS} bars. Uses matching chart parameters and costs when available. Holds out the latest 20% before execution. Returns errors (line, column, reason), indicator lines, warnings and logs, or strategy stats, groups, best/worst trades with bars ([time, open, high, low, close] around entry and exit) and unfilled orders (zero-based bar_index). omitted counts trimmed items. final=true runs the full strategy and returns only netProfit, trades and maxDrawdown. By id, recording the result and final check requires panel permission and may await approval. Pass code to run without writing history. No live orders.`,
  judge:
    'Arguments: [{id, at, useful, why}]. Use the exact version timestamp from scripts_read, a boolean and a reason. Returns ok, pending approval, or an error if the version is gone.',
}

function describe(file: SavedScript) {
  const { id, name, script } = file
  if (file.language === 'pine') return { id, name, kind: pineInfo(script).kind }
  const parsed = parseScript(script)
  return { id, name, kind: parsed.ok && parsed.definition.strategy ? 'strategy' : 'indicator' }
}

export async function listScripts({ controller }: OpContext) {
  return Promise.all(
    controller.scriptLibrary().map(async (file) => {
      const versions = await readVersions(file.id)
      return { ...describe(file), versions: versions.length, why: versions.at(-1)?.why ?? null }
    }),
  )
}

const failure = (message: string) => ({ ok: false as const, message })
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim()

export async function readScript({ controller }: OpContext, id: string, offset = 0) {
  const file = controller.scriptLibrary().find((item) => item.id === id)
  if (!file) return failure(t`没有这个脚本`)
  const versions = (await readVersions(id)).map(({ at, reason, by, why, result, verdict, checked }) => ({
    at,
    reason,
    by: by ?? null,
    why,
    result,
    verdict,
    checked: checked ?? false,
  }))
  const previousHash = scriptFingerprint(file.script)
  const result = { ...describe(file), code: file.script, previousHash, versions }
  const json = JSON.stringify(result)
  if (json.length <= MAX_RESULT_CHARS) return result
  // 长源码或很长的历史说明都会超过工具宿主的硬截断。分片再次编码时，引号和反斜杠会转义。
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= json.length) return failure(t`请从头重新读取脚本`)
  const revision = textHash(json)
  const page: { id: string; previousHash: string; revision: string; part: string; nextOffset: number | null } = {
    id,
    previousHash,
    revision,
    part: '',
    nextOffset: json.length,
  }
  const budget = MAX_RESULT_CHARS - JSON.stringify(page).length
  let end = Math.min(json.length, offset + Math.floor(budget / 2))
  if (end < json.length && /[\uD800-\uDBFF]/.test(json[end - 1]!)) end--
  page.part = json.slice(offset, end)
  page.nextOffset = end === json.length ? null : end
  return page
}

type WriteInput = { code: string; why: string } & (
  | { name: string; id?: never; previousHash?: never }
  | { id: string; previousHash: string; name?: never }
)

export async function writeScript({ controller, agent }: OpContext, input: WriteInput) {
  if (!text(input?.why) || !text(input.code)) return failure(t`请填写脚本代码和修改原因`)
  const { code, why, id, previousHash, name } = input
  const file = id === undefined ? undefined : controller.scriptLibrary().find((item) => item.id === id)
  if (id === undefined) {
    if (!text(name) || previousHash !== undefined) return failure(t`新建脚本需要名字`)
  } else {
    if (!file || file.language !== 'pine' || !text(previousHash)) return failure(t`请先读取要修改的 Pine 脚本和版本`)
    if (file.script === code) return failure(t`代码没有变化，请重新读取脚本`)
  }
  const saved = await controller.scriptLibraryAction(
    id === undefined
      ? { type: 'create', language: 'pine', name, script: code }
      : { type: 'edit', id, script: code, previousHash, rejectConflict: true },
  )
  if (!saved.ok) return saved
  if (!saved.id) return failure(t`保存后没有取得脚本编号，请重新读取`)
  const receipt = { ok: true as const, id: saved.id, previousHash: scriptFingerprint(code) }
  try {
    const versions = await keepVersion(
      {
        script: saved.id,
        code,
        at: uiNow(),
        reason: 'save',
        by: agent,
        why: why.trim(),
      },
      file?.script,
    )
    return { ...receipt, at: versions.at(-1)!.at }
  } catch {
    return { ...receipt, historySaved: false, message: t`脚本已保存，版本记录写入失败，请检查浏览器存储空间` }
  }
}

type JudgeInput = { id: string; at: number; useful: boolean; why: string }
export async function judgeScript({ controller }: OpContext, input: JudgeInput) {
  if (!text(input?.why) || typeof input.useful !== 'boolean') return failure(t`请说明这次修改有没有用和原因`)
  const { id, at, useful, why } = input
  if (
    controller.scriptLibrary().some((file) => file.id === id) &&
    (await annotateVersion(id, at, { verdict: { useful, why: why.trim() } }))
  )
    return { ok: true as const }
  return failure(t`找不到这一版，请重新读取脚本`)
}

type RunInput = { symbol: string; period: BarPeriod; count: number; final?: boolean } & (
  | { code: string; id?: never }
  | { id: string; code?: never }
)

function chartSettings(
  { controller, visible }: OpContext,
  symbol: string,
  interval: string,
  code: string,
  id?: string,
) {
  const workspace = controller.activeWorkspace()
  if (!visible(workspace.id)) return
  const key = shownReportKey(workspace.id)
  const shown = key && strategyRun(key)
  let fallback
  for (const pane of workspace.layout.panes) {
    for (const widget of pane.widgets) {
      if (widget.kind !== 'chart' || widget.symbol !== symbol || chartFrame(widget.config.settings) !== interval)
        continue
      const { layers, settings } = widget.config
      for (const layer of layers) {
        if (layer.ref !== 'pine' || (id ? layer.scriptId !== id : layer.script !== code)) continue
        const match = {
          layers,
          settings,
          params: layer.params,
          saved: backtestSetup(settings).costs[pineCostKey(symbol, layer.id)],
        }
        if (!shown || (shown.chartId === widget.id && shown.layerId === layer.id)) return match
        fallback ??= match
      }
    }
  }
  return fallback
}

export type ScriptContext = OpContext & { recordScriptRun?: (note: ScriptRunNote) => Promise<ActionResult> }

type ScriptRunNote = {
  id: string
  at?: number
  previousHash: string
  result: NonNullable<ScriptVersion['result']>
  checked?: true
}

/** 只有工具自己算出的摘要可以走这条写路径。它不在对外工具表中。 */
export const scriptRunRecord: WriteSpec<[ScriptRunNote], Promise<ActionResult>> = {
  kind: 'write',
  resource: 'panels',
  requires: ['state'],
  target: () => ({ crossWorkspace: true }),
  queue: () => ({ summary: t`记录脚本回测结果` }),
  entry: () => ({ scripts: true, action: { type: 'scripts.run' } }),
  async run({ controller }, { id, at, previousHash, result, checked }) {
    const note = { result, ...(checked ? { checked } : {}) }
    if (at !== undefined) {
      if (await annotateVersion(id, at, note)) return { ok: true }
      return failure(t`该版本已不在历史中，结果未记录`)
    }
    // 用户自动保存的正文可能尚未单独留版，确认时不覆盖随后保存的版本。
    const file = controller.scriptLibrary().find((item) => item.id === id)
    if (!file || scriptFingerprint(file.script) !== previousHash)
      return failure(t`脚本已修改或有未保存的草稿，请先保存再重新读取`)
    await keepVersion({ script: id, at: uiNow(), reason: 'save', code: file.script, ...note })
    return { ok: true }
  },
}

export async function runScript(ctx: ScriptContext, input: RunInput) {
  if (
    !input ||
    (input.id === undefined) === (input.code === undefined) ||
    (input.final !== undefined && typeof input.final !== 'boolean')
  )
    return failure(t`请指定脚本编号或代码，二选一`)
  const { controller } = ctx
  const { id, count, period, final = false } = input
  const file = id === undefined ? undefined : controller.scriptLibrary().find((item) => item.id === id)
  const code = file?.language === 'pine' ? file.script : input.code
  if (!text(code)) return failure(t`请提供 Pine 代码或已保存的 Pine 脚本编号`)
  const symbol = agentSymbolRef(input.symbol)
  if (!symbol) return failure(t`不认识这个品种，先用 market_search 查代码`)
  if (typeof period !== 'string' || !Object.hasOwn(BAR_PERIODS, period)) {
    const periods = Object.keys(BAR_PERIODS).join(', ')
    return failure(t`周期只能是 ${periods}`)
  }
  if (!Number.isInteger(count) || count <= 0 || count > MAX_SPAN_BARS)
    return failure(t`根数要在 1 到 ${MAX_SPAN_BARS} 之间`)
  const interval = BAR_PERIODS[period]
  const chart = chartSettings(ctx, symbol, interval, code, id)
  const connections = openSourceIds(controller.store.state.prefs.connections)
  const source = liveSourceFor(symbol, connections)
  if (!source) return failure(t`请先打开 ${symbol} 的行情连接`)
  const last = file ? (await readVersions(file.id)).at(-1) : undefined
  const directory = await pageMarketContext(controller).instruments()
  const instrument = directory.instruments.find((item) => item.ref === symbol)
  if (!instrument) return failure(t`品种目录里没有 ${symbol}，请检查行情连接和代码`)
  const adjust = chart ? effectiveAdjust(chart.settings, source, chart.layers) : 'none'
  const all = await source
    .feed()
    .getBars({ symbol, interval, limit: count, adjust, signal: AbortSignal.timeout(PINE_RUN_TIMEOUT) })
  const sample = scriptSample(all.length > count ? all.slice(-count) : all, final)
  if (!sample.bars.length) return failure(t`可用行情不足，请增加根数或检查行情连接`)
  const market = pineMarket(symbol, symbol, (ref) => {
    const other = liveSourceFor(ref, connections)
    if (!other) return null
    return {
      id: other.id,
      now: () => other.now?.() ?? now(),
      getBars: (request) => other.feed().getBars({ ...request, signal: AbortSignal.timeout(PINE_RUN_TIMEOUT) }),
    }
  })
  const { change } = pineReportCosts(symbol, code, chart?.saved)
  const run = await runPineReport(code, chart?.params ?? {}, sample.bars, tickSizeOf(instrument), change, market)
  if (!run.ok) return run
  if (!run.outcome.ok) return failure(run.outcome.error)
  const report = aiReport(run.outcome.result, sample)
  if (file) {
    if (!ctx.recordScriptRun) return failure(t`请通过助手工具记录回测结果`)
    const result: ScriptVersion['result'] = {
      symbol,
      period,
      bars: sample.bars.length,
      ...('netProfit' in report
        ? { netProfit: report.netProfit, trades: report.trades, maxDrawdown: report.maxDrawdown }
        : 'lines' in report
          ? { lines: report.lines.length }
          : { error: 'errors' in report ? (report.errors[0]?.reason ?? 'Pine failed') : report.message }),
    }
    const saved = await ctx.recordScriptRun({
      id: file.id,
      at: last?.code === code ? last.at : undefined,
      previousHash: scriptFingerprint(code),
      result,
      ...(final && 'netProfit' in report ? { checked: true } : {}),
    })
    if (!saved.ok) return saved
  }
  return report
}
