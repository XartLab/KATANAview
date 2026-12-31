// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 交互时样式重算与选择器耗时检查（style-cost）：通过 Chrome DevTools Protocol 开启 Tracing
// （devtools.timeline + disabled-by-default-blink.debug），在安全交互（绝不点下单/平仓/撤单/急停）期间收集
// UpdateLayoutTree 与 SelectorStats 事件，按选择器聚合匹配耗时（ms）与占比（share）：
//   - style-cost-selector：当总选择器匹配耗时 >= 1ms 且单条选择器占比 >= 10% 时报告热点选择器；
//   - style-cost-not-measured：无安全可交互控件、未触发样式重算或浏览器未产出 SelectorStats 时报没测到，不算通过（#3739）。
//
// 改编自 XartLab/design-pipeline（MIT，Copyright (c) 2026，提交 d5efbc2265e0feefa29c7a5385b5459f429a6fcd，
// 2026-12-31 读取）的 skill/scripts/motion-perf-core.cjs（styleCost）与 skill/scripts/capture-motion.cjs（styles 模式），
// 由 Puppeteer 改写为 Playwright TypeScript；完整 MIT 许可证文本见根目录 THIRD_PARTY_NOTICES.md。
import type { Page } from '@playwright/test'
import { isUnsafeTradeControl, type CheckSummary, type SweepFinding, type TradeControlInfo } from './sweep-safety'

export const SELECTOR_SHARE = 0.1
export const SELECTOR_FLOOR_MS = 1
export const DEFAULT_SETTLE_MS = 800

const TRIGGER_SELECTOR = '[role="tab"]:not([aria-selected="true"]), [aria-expanded], [aria-haspopup], button:enabled'

export type TraceEventLike = {
  name?: string
  dur?: number
  args?: {
    elementCount?: number
    selector_stats?: {
      selector_timings?: {
        selector?: string
        'elapsed (us)'?: number
        match_attempts?: number
        match_count?: number
      }[]
    }
  }
}

export type SelectorStatRow = {
  selector: string
  ms: number
  share: number
  attempts: number
  matches: number
}

export type StyleCostAnalysis = {
  summary: CheckSummary
  recalcs: number
  recalcDurMs: number
  elements: number
  selectorsSeen: number
  matchingMs: number
  selectors: SelectorStatRow[]
}

export function analyzeStyleCost(
  events: TraceEventLike[],
  options: { within?: string; top?: number; floorMs?: number; shareThreshold?: number } = {},
): StyleCostAnalysis {
  const within = options.within ?? '#pane'
  const top = options.top ?? 10
  const floorMs = options.floorMs ?? SELECTOR_FLOOR_MS
  const shareThreshold = options.shareThreshold ?? SELECTOR_SHARE

  const recalcs = events.filter((e) => e.name === 'UpdateLayoutTree')
  const recalcDurMs = Number((recalcs.reduce((sum, e) => sum + (e.dur ?? 0), 0) / 1000).toFixed(2))
  const elements = recalcs.reduce((sum, e) => sum + (e.args?.elementCount ?? 0), 0)

  const by = new Map<string, { us: number; attempts: number; matches: number }>()
  for (const e of events) {
    if (e.name !== 'SelectorStats') continue
    const timings = e.args?.selector_stats?.selector_timings ?? []
    for (const t of timings) {
      if (!t.selector) continue
      const row = by.get(t.selector) ?? { us: 0, attempts: 0, matches: 0 }
      row.us += t['elapsed (us)'] ?? 0
      row.attempts += t.match_attempts ?? 0
      row.matches += t.match_count ?? 0
      by.set(t.selector, row)
    }
  }

  if (by.size === 0) {
    const reason = recalcs.length > 0 ? '浏览器未产出 SelectorStats' : '交互期间未发生样式重算'
    return {
      recalcs: recalcs.length,
      recalcDurMs,
      elements,
      selectorsSeen: 0,
      matchingMs: 0,
      selectors: [],
      summary: {
        check: 'style-cost',
        status: 'not-measured',
        checked: 0,
        failedCount: 0,
        notMeasuredCount: 1,
        findings: [
          {
            rule: 'style-cost-not-measured',
            what: `${reason}（没测到，不算通过）`,
            where: within,
            text: `recalcs=${recalcs.length}, selectors=0`,
          },
        ],
        note: `recalcs=${recalcs.length}, selectors=0`,
      },
    }
  }

  const totalMs = [...by.values()].reduce((sum, r) => sum + r.us, 0) / 1000
  const matchingMs = Number(totalMs.toFixed(2))
  const selectors: SelectorStatRow[] = [...by.entries()]
    .sort((a, b) => b[1].us - a[1].us)
    .slice(0, top)
    .map(([selector, r]) => ({
      selector: selector.replace(/\s+/g, ' '),
      ms: Number((r.us / 1000).toFixed(2)),
      share: Number((totalMs > 0 ? r.us / 1000 / totalMs : 0).toFixed(3)),
      attempts: r.attempts,
      matches: r.matches,
    }))

  const findings: SweepFinding[] =
    totalMs < floorMs
      ? []
      : selectors
          .filter((s) => s.share >= shareThreshold)
          .map((s) => ({
            rule: 'style-cost-selector',
            what: `样式重算热点选择器占 ${(s.share * 100).toFixed(1)}%（${s.ms}ms / 总 ${matchingMs}ms，重算 ${recalcs.length} 次）`,
            where: s.selector.slice(0, 160),
            text: `ms=${s.ms}, share=${s.share}, attempts=${s.attempts}, matches=${s.matches}`,
          }))

  const topRow = selectors[0]
  return {
    recalcs: recalcs.length,
    recalcDurMs,
    elements,
    selectorsSeen: by.size,
    matchingMs,
    selectors,
    summary: {
      check: 'style-cost',
      status: findings.length > 0 ? 'failed' : 'ok',
      checked: by.size,
      failedCount: findings.length,
      notMeasuredCount: 0,
      findings,
      note: `matchingMs=${matchingMs}, recalcDurMs=${recalcDurMs}, recalcs=${recalcs.length}, elements=${elements}, top=${topRow ? `${topRow.ms}ms(${(topRow.share * 100).toFixed(1)}%)` : 'none'}`,
    },
  }
}

type CandidateTrigger = {
  key: string
  label: string
  info: TradeControlInfo
}

function collectSafeTriggerCandidates({
  within,
  selector,
}: {
  within: string
  selector: string
}): CandidateTrigger[] {
  const root = within ? document.querySelector(within) : document.body
  if (!root) return []
  for (const prev of document.querySelectorAll('[data-dp-style]')) prev.removeAttribute('data-dp-style')
  const matched = [...root.querySelectorAll(selector)]
  const out: CandidateTrigger[] = []
  let seq = 0
  for (const el of matched) {
    if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') continue
    const r = el.getBoundingClientRect()
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > window.innerHeight) continue
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    const key = `st:${seq}`
    seq += 1
    el.setAttribute('data-dp-style', key)
    const info: TradeControlInfo = {
      text: (el.textContent ?? '').trim(),
      ariaLabel: el.getAttribute('aria-label') ?? '',
      title: el.getAttribute('title') ?? '',
      testId: el.getAttribute('data-testid') ?? '',
      className: typeof el.className === 'string' ? el.className : '',
      id: el.id ?? '',
      tradeAction: el.getAttribute('data-trade-action') ?? '',
      estop: el.getAttribute('data-estop') ?? '',
    }
    out.push({ key, label: (info.ariaLabel || info.text || el.tagName).trim().slice(0, 48), info })
    if (out.length >= 20) break
  }
  return out
}

const pause = (page: Page, ms: number) => page.evaluate((t) => new Promise((done) => setTimeout(done, t)), ms)

export async function runStyleCost(
  page: Page,
  options: {
    within?: string
    triggerSelector?: string
    settleMs?: number
    action?: () => Promise<void>
  } = {},
): Promise<StyleCostAnalysis> {
  const within = options.within ?? '#pane'
  const settleMs = options.settleMs ?? DEFAULT_SETTLE_MS

  let chosenKey: string | null = null
  if (!options.action) {
    const candidates = await page.evaluate(collectSafeTriggerCandidates, {
      within,
      selector: options.triggerSelector ?? TRIGGER_SELECTOR,
    })
    const safe = candidates.find((c) => !isUnsafeTradeControl(c.info))
    if (!safe) {
      await page
        .evaluate(() => {
          for (const el of document.querySelectorAll('[data-dp-style]')) el.removeAttribute('data-dp-style')
        })
        .catch(() => {})
      return {
        recalcs: 0,
        recalcDurMs: 0,
        elements: 0,
        selectorsSeen: 0,
        matchingMs: 0,
        selectors: [],
        summary: {
          check: 'style-cost',
          status: 'not-measured',
          checked: 0,
          failedCount: 0,
          notMeasuredCount: 1,
          findings: [
            {
              rule: 'style-cost-not-measured',
              what: '作用域内没有可安全点击的交互控件（没测到，不算通过）',
              where: within,
              text: candidates.length > 0 ? 'all candidates blocked by trade-safety guard' : '0 clickable triggers',
            },
          ],
          note: 'no safe interactive trigger in scope',
        },
      }
    }
    chosenKey = safe.key
  }

  const cdp = await page.context().newCDPSession(page)
  const events: TraceEventLike[] = []
  const onData = ({ value }: { value: unknown[] }) => {
    for (const raw of value) {
      const ev = raw as TraceEventLike
      if (ev.name === 'SelectorStats' || ev.name === 'UpdateLayoutTree') events.push(ev)
    }
  }
  cdp.on('Tracing.dataCollected', onData)

  try {
    await cdp.send('Tracing.start', {
      transferMode: 'ReportEvents',
      traceConfig: {
        includedCategories: ['devtools.timeline', 'disabled-by-default-blink.debug'],
      },
    })

    if (options.action) {
      await options.action()
    } else if (chosenKey) {
      const loc = page.locator(`[data-dp-style="${chosenKey}"]`).first()
      await loc.hover({ timeout: 1500 }).catch(() => {})
      await loc.click({ timeout: 1500 }).catch(() => {})
      await pause(page, 120)
      await page.keyboard.press('Escape').catch(() => {})
    }

    await pause(page, settleMs)
    const done = new Promise<void>((resolve) => {
      cdp.once('Tracing.tracingComplete', () => resolve())
    })
    await cdp.send('Tracing.end')
    await done
  } finally {
    cdp.off('Tracing.dataCollected', onData)
    await cdp.detach().catch(() => {})
    await page
      .evaluate(() => {
        for (const el of document.querySelectorAll('[data-dp-style]')) el.removeAttribute('data-dp-style')
      })
      .catch(() => {})
  }

  return analyzeStyleCost(events, { within })
}
