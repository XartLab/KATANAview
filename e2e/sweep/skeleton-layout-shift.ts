// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 骨架屏与真实内容框体对齐（skeleton-match）与延迟数据冷加载布局跳动（delayed-layout-shift）检查：
//   - skeleton-mismatch：加载态/骨架态容器框体高度偏差超过 max(4px, 5% * 加载后高度) 或左上角偏移超过 1px；
//   - skeleton-transform-indeterminate：容器存在 CSS transform 导致框体无法按布局比较，记未判定（不计通过）；
//   - skeleton-not-measured：整段加载过程未观测到骨架/加载态，报没测到（不计通过）；
//   - delayed-layout-shift：在冷加载下对 image/font/media/fetch/xhr 请求人工延迟 holdMs（默认 500ms）后，
//     会话窗口 CLS > 0.1 或任意交互控件意外移动 >= 4px；
//   - delayed-layout-shift-not-measured：浏览器不支持 layout-shift 或未拦截到任何延迟资源请求且无跳动，报没测到。
//
// 改编自 XartLab/design-pipeline（MIT，Copyright (c) 2026，提交 d5efbc2265e0feefa29c7a5385b5459f429a6fcd，
// 2026-12-31 读取）的 skill/scripts/interaction/audit-page.cjs（audit.skeleton-match）与
// skill/scripts/interaction/layout-shift.cjs（思路另注源自 emilkowalski/skills fix-layout-shift，MIT），
// 由 Puppeteer 改写为 Playwright TypeScript；完整 MIT 许可证文本见根目录 THIRD_PARTY_NOTICES.md。
import type { Page, Route } from '@playwright/test'
import type { CheckSummary, SweepFinding } from './sweep-safety'

export const SKELETON_PX = 4
export const SKELETON_RATIO = 0.05
export const ALIGNMENT_PX = 1
export const CLS_THRESHOLD = 0.1
export const MIN_CONTROL_MOVE_PX = 4
export const DEFAULT_HOLD_MS = 500
export const DEFAULT_SETTLE_MS = 3000
export const HELD_TYPES = new Set(['image', 'font', 'media', 'fetch', 'xhr'])

const DEFAULT_SKELETON_SELECTOR =
  '[data-skeleton], .kui-skeleton, .kc-skeleton, [aria-busy="true"], .kui-loading, .kc-loading'

export type MeasuredBox = {
  top: number
  left: number
  width: number
  height: number
  transform: string
}

export type SkeletonPair = {
  selector: string
  loading: MeasuredBox
  loaded: MeasuredBox
  stillLoading?: boolean
}

type ShiftRect = { x: number; y: number; width: number; height: number }

export type ShiftSourceRecord = {
  selector: string
  interactive: boolean
  cause: 'unsized-media' | 'late-insert' | 'pushed' | 'text-resize' | 'resized'
  from: ShiftRect
  to: ShiftRect
}

export type ShiftEntryRecord = {
  t: number
  value: number
  afterInput: boolean
  sources: ShiftSourceRecord[]
}

export type LayoutShiftRecording = {
  installed: boolean
  unsupported: boolean
  entries: ShiftEntryRecord[]
  crossOriginFrames: number
  holdMs: number
  settleMs: number
  held: number
}

type SkeletonSnapshot = {
  selector: string
  uniqueSelector: string
  container: Element
  loading: MeasuredBox
}

type ObserverWindow = Window & {
  __dpLayoutShift?: {
    entries: ShiftEntryRecord[]
    unsupported?: boolean
  }
  __dpSkeletons?: {
    skeletonSelector: string
    snapshots: SkeletonSnapshot[]
    seen: WeakSet<Element>
    observer?: MutationObserver
  }
}

export type DelayedLayoutAndSkeletonResult = {
  skeletonMatch: CheckSummary
  layoutShift: CheckSummary
  cls: number
  held: number
  findings: SweepFinding[]
}

function installColdLoadObservers({ within, skeletonSelector }: { within: string; skeletonSelector: string }): void {
  const win = window as ObserverWindow
  const shiftStore: { entries: ShiftEntryRecord[]; unsupported?: boolean } = { entries: [] }
  win.__dpLayoutShift = shiftStore

  const round1 = (value: number) => Math.round(value * 10) / 10
  const toRect = (r: DOMRectReadOnly): ShiftRect => ({
    x: round1(r.x),
    y: round1(r.y),
    width: round1(r.width),
    height: round1(r.height),
  })
  const part = (el: Element): string => {
    const id = el.id ? `#${CSS.escape(el.id)}` : ''
    const classes =
      typeof el.className === 'string'
        ? el.className
            .trim()
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 3)
            .map((name) => `.${CSS.escape(name)}`)
            .join('')
        : ''
    const testId = el.getAttribute('data-testid')
    const testAttr = testId ? `[data-testid="${testId.replace(/["\\]/g, '')}"]` : ''
    return `${el.localName}${id}${classes}${testAttr}`
  }
  const pathOf = (el: Element): string => {
    const parts: string[] = []
    for (let node: Element | null = el, depth = 0; node && depth < 3; node = node.parentElement, depth += 1) {
      parts.unshift(part(node))
      if (node.id) break
    }
    return parts.join(' > ')
  }
  const MEDIA = new Set(['IMG', 'VIDEO', 'IFRAME', 'CANVAS', 'SVG', 'PICTURE', 'EMBED', 'OBJECT'])
  const classifyCause = (el: Element, before: ShiftRect, after: ShiftRect): ShiftSourceRecord['cause'] => {
    if (before.width === 0 && before.height === 0) return 'late-insert'
    const dw = Math.abs(after.width - before.width)
    const dh = Math.abs(after.height - before.height)
    if (dw < 1 && dh < 1) return 'pushed'
    if (
      MEDIA.has(el.tagName.toUpperCase()) &&
      !(el.getAttribute('width') && el.getAttribute('height')) &&
      getComputedStyle(el).aspectRatio === 'auto'
    ) {
      return 'unsized-media'
    }
    if (Math.max(Math.abs(after.x - before.x), Math.abs(after.y - before.y)) > dw + dh) return 'pushed'
    if ((el.textContent ?? '').trim().length > 0) return 'text-resize'
    return 'resized'
  }

  type RawLayoutShiftEntry = PerformanceEntry & {
    value: number
    hadRecentInput?: boolean
    sources?: { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[]
  }

  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as RawLayoutShiftEntry[]) {
        shiftStore.entries.push({
          t: Math.round(entry.startTime),
          value: entry.value,
          afterInput: Boolean(entry.hadRecentInput),
          sources: (entry.sources ?? []).map((source) => {
            const node = source.node
            const el = node instanceof Element ? node : (node?.parentElement ?? null)
            const from = toRect(source.previousRect)
            const to = toRect(source.currentRect)
            if (!el) return { selector: '(removed element)', interactive: false, cause: 'resized', from, to }
            return {
              selector: pathOf(el),
              interactive: Boolean(
                el.closest('a, button, input, select, textarea, summary, [role=button], [role=link], [role=tab]'),
              ),
              cause: classifyCause(el, from, to),
              from,
              to,
            }
          }),
        })
      }
    }).observe({ type: 'layout-shift', buffered: true })
  } catch {
    shiftStore.unsupported = true
  }

  const skelStore: {
    skeletonSelector: string
    snapshots: SkeletonSnapshot[]
    seen: WeakSet<Element>
    observer?: MutationObserver
  } = {
    skeletonSelector,
    snapshots: [],
    seen: new WeakSet(),
  }
  win.__dpSkeletons = skelStore

  const uniquePathOf = (el: Element, scope: Element): string => {
    const parts: string[] = []
    let node: Element | null = el
    while (node && node !== scope && node !== document.documentElement) {
      if (node.id && document.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1) {
        parts.unshift(`#${CSS.escape(node.id)}`)
        break
      }
      const parent: Element | null = node.parentElement
      if (!parent) {
        parts.unshift(node.localName)
        break
      }
      const current = node
      const nth = [...parent.children].filter((sibling) => sibling.localName === current.localName).indexOf(current) + 1
      parts.unshift(`${node.localName}:nth-of-type(${nth})`)
      node = parent
    }
    return parts.join(' > ')
  }

  const readBox = (el: Element): MeasuredBox => {
    const r = el.getBoundingClientRect()
    return {
      top: r.top + window.scrollY,
      left: r.left + window.scrollX,
      width: r.width,
      height: r.height,
      transform: getComputedStyle(el).transform,
    }
  }

  const scanSkeletons = () => {
    const root = within ? document.querySelector(within) : document.body
    if (!root) return
    const matched = [...root.querySelectorAll(skeletonSelector)]
    for (const el of matched) {
      const rect = el.getBoundingClientRect()
      if (rect.width <= 1 || rect.height <= 1) continue
      const container =
        el.hasAttribute('data-skeleton-slot') || el.hasAttribute('aria-busy')
          ? el
          : (el.closest('[data-skeleton-slot]') ?? el.parentElement ?? el)
      if (skelStore.seen.has(container)) continue
      skelStore.seen.add(container)
      skelStore.snapshots.push({
        selector: pathOf(container),
        uniqueSelector: uniquePathOf(container, root),
        container,
        loading: readBox(container),
      })
    }
  }

  const startWatching = () => {
    scanSkeletons()
    const observer = new MutationObserver(() => {
      requestAnimationFrame(scanSkeletons)
    })
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['aria-busy', 'data-skeleton', 'class'],
    })
    skelStore.observer = observer
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startWatching, { once: true })
  } else {
    startWatching()
  }
}

function collectColdLoadData(within: string): {
  installed: boolean
  unsupported: boolean
  entries: ShiftEntryRecord[]
  crossOriginFrames: number
  skeletonPairs: SkeletonPair[]
} {
  const win = window as ObserverWindow
  const shiftStore = win.__dpLayoutShift
  const skelStore = win.__dpSkeletons
  skelStore?.observer?.disconnect()

  let crossOriginFrames = 0
  for (const frame of document.querySelectorAll('iframe')) {
    try {
      if (!frame.contentDocument) crossOriginFrames += 1
    } catch {
      crossOriginFrames += 1
    }
  }

  const readBox = (el: Element): MeasuredBox => {
    const r = el.getBoundingClientRect()
    return {
      top: r.top + window.scrollY,
      left: r.left + window.scrollX,
      width: r.width,
      height: r.height,
      transform: getComputedStyle(el).transform,
    }
  }

  const scopeRoot = within ? document.querySelector(within) : document.body
  const skeletonPairs: SkeletonPair[] = []
  if (skelStore) {
    for (const snap of skelStore.snapshots) {
      let target: Element | null = snap.container.isConnected ? snap.container : null
      if (!target && scopeRoot && snap.uniqueSelector) {
        try {
          target = snap.uniqueSelector.startsWith('#')
            ? document.querySelector(snap.uniqueSelector)
            : (scopeRoot.querySelector(`:scope > ${snap.uniqueSelector}`) ??
              scopeRoot.querySelector(snap.uniqueSelector))
        } catch {
          target = null
        }
      }
      if (!target) continue
      const loaded = readBox(target)
      if (loaded.width <= 0 && loaded.height <= 0) continue
      const stillLoading =
        target.getAttribute('aria-busy') === 'true' ||
        target.matches(skelStore.skeletonSelector) ||
        Boolean(target.querySelector(skelStore.skeletonSelector))
      skeletonPairs.push({
        selector: snap.uniqueSelector || snap.selector,
        loading: snap.loading,
        loaded,
        stillLoading,
      })
    }
  }

  return {
    installed: Boolean(shiftStore),
    unsupported: Boolean(shiftStore?.unsupported),
    entries: shiftStore?.entries ?? [],
    crossOriginFrames,
    skeletonPairs,
  }
}

const round2 = (value: number) => Math.round(value * 100) / 100
const round1 = (value: number) => Math.round(value * 10) / 10
const formatBox = (box: MeasuredBox) =>
  `${round2(box.width)}x${round2(box.height)} at ${round2(box.left)},${round2(box.top)}`

export function compareSkeletonBoxes(pairs: SkeletonPair[], within = '#pane'): CheckSummary {
  if (pairs.length === 0) {
    return {
      check: 'skeleton-match',
      status: 'not-measured',
      checked: 0,
      failedCount: 0,
      notMeasuredCount: 1,
      findings: [
        {
          rule: 'skeleton-not-measured',
          what: '冷加载期间未观测到加载/骨架态，没测到不算通过',
          where: within,
          text: '0 skeleton containers observed',
        },
      ],
      note: `no loading/skeleton container observed in ${within}`,
    }
  }

  const findings: SweepFinding[] = []
  let failedCount = 0
  let notMeasuredCount = 0
  let measuredCount = 0

  for (const pair of pairs) {
    const { loading, loaded, selector } = pair
    if (pair.stillLoading) {
      notMeasuredCount += 1
      findings.push({
        rule: 'skeleton-still-loading',
        what: '等待结束后容器仍处于骨架/加载态，未观测到真实内容（没测到，不算通过）',
        where: selector,
        text: `loading ${formatBox(loading)} (still busy/skeleton)`,
      })
      continue
    }
    if (loading.transform !== 'none' || loaded.transform !== 'none') {
      notMeasuredCount += 1
      findings.push({
        rule: 'skeleton-transform-indeterminate',
        what: '骨架/加载容器带有 CSS transform，无法按布局框体直接比较',
        where: selector,
        text: `loading=${loading.transform}, loaded=${loaded.transform}`,
      })
      continue
    }
    measuredCount += 1
    const allowed = Math.max(SKELETON_PX, SKELETON_RATIO * loaded.height)
    const problems: string[] = []
    if (Math.abs(loading.height - loaded.height) > allowed) {
      problems.push(
        `高度 ${round2(loading.height)}px vs ${round2(loaded.height)}px（差 ${round2(Math.abs(loading.height - loaded.height))}px，容差 ${round2(allowed)}px）`,
      )
    }
    if (Math.abs(loading.top - loaded.top) > ALIGNMENT_PX || Math.abs(loading.left - loaded.left) > ALIGNMENT_PX) {
      problems.push(
        `左上角 ${round2(loading.left)},${round2(loading.top)} vs ${round2(loaded.left)},${round2(loaded.top)}`,
      )
    }
    if (problems.length > 0) {
      failedCount += 1
      findings.push({
        rule: 'skeleton-mismatch',
        what: `骨架框体与真实内容不一致：${problems.join('；')}`,
        where: selector,
        text: `loading ${formatBox(loading)} -> loaded ${formatBox(loaded)}`,
      })
    }
  }

  const status = failedCount > 0 ? 'failed' : measuredCount === 0 || notMeasuredCount > 0 ? 'not-measured' : 'ok'
  return {
    check: 'skeleton-match',
    status,
    checked: measuredCount,
    failedCount,
    notMeasuredCount,
    findings,
  }
}

export function sessionCls(entries: ShiftEntryRecord[]): number {
  let best = 0
  let sum = 0
  let first = 0
  let last = 0
  const sorted = entries.filter((item) => !item.afterInput).sort((a, b) => a.t - b.t)
  for (const entry of sorted) {
    if (sum > 0 && entry.t - last < 1000 && entry.t - first < 5000) sum += entry.value
    else {
      sum = entry.value
      first = entry.t
    }
    last = entry.t
    best = Math.max(best, sum)
  }
  return Math.round(best * 10000) / 10000
}

export function summarizeDelayedLayoutShift(
  recorded: LayoutShiftRecording,
  within = '#pane',
): { summary: CheckSummary; cls: number } {
  if (!recorded.installed || recorded.unsupported) {
    return {
      cls: 0,
      summary: {
        check: 'delayed-layout-shift',
        status: 'not-measured',
        checked: 0,
        failedCount: 0,
        notMeasuredCount: 1,
        findings: [
          {
            rule: 'delayed-layout-shift-not-measured',
            what: '布局跳动观察器未运行或浏览器不支持 layout-shift（没测到，不算通过）',
            where: within,
            text: recorded.unsupported ? 'unsupported' : 'observer not installed',
          },
        ],
        note: recorded.unsupported ? 'layout-shift entry type unsupported' : 'observer not installed',
      },
    }
  }

  const unexplained = recorded.entries.filter((entry) => !entry.afterInput)
  const cls = sessionCls(recorded.entries)
  const over = cls > CLS_THRESHOLD
  const groups = new Map<
    string,
    {
      selector: string
      interactive: boolean
      count: number
      max: number
      at: number
      distance: number
      cause: ShiftSourceRecord['cause']
    }
  >()

  for (const entry of unexplained) {
    for (const source of entry.sources) {
      const group = groups.get(source.selector) ?? {
        selector: source.selector,
        interactive: false,
        count: 0,
        max: 0,
        at: entry.t,
        distance: 0,
        cause: source.cause,
      }
      group.count += 1
      group.interactive ||= source.interactive
      if (entry.value >= group.max) {
        group.max = entry.value
        group.at = entry.t
        group.cause = source.cause
      }
      group.distance = Math.max(
        group.distance,
        Math.abs(source.to.y - source.from.y),
        Math.abs(source.to.x - source.from.x),
      )
      groups.set(source.selector, group)
    }
  }

  const findings: SweepFinding[] = []
  for (const group of [...groups.values()].sort((a, b) => b.max - a.max)) {
    if (!over && !(group.interactive && group.distance >= MIN_CONTROL_MOVE_PX)) continue
    findings.push({
      rule: 'delayed-layout-shift',
      what: `延迟 ${recorded.holdMs}ms 后${group.interactive ? '交互控件' : '内容'}意外移动 ${round1(group.distance)}px（CLS=${cls}，原因：${group.cause}）`,
      where: group.selector,
      text: `moved ${group.count}x, max ${round1(group.distance)}px at ${group.at}ms (entry=${Math.round(group.max * 10000) / 10000})`,
    })
  }

  if (over && findings.length === 0) {
    findings.push({
      rule: 'delayed-layout-shift',
      what: `延迟 ${recorded.holdMs}ms 后页面 CLS=${cls} 超过阈值 ${CLS_THRESHOLD}（无具名源元素）`,
      where: within,
      text: `cls=${cls}, shifts=${unexplained.length}`,
    })
  }

  if (findings.length === 0 && recorded.held === 0) {
    return {
      cls,
      summary: {
        check: 'delayed-layout-shift',
        status: 'not-measured',
        checked: 0,
        failedCount: 0,
        notMeasuredCount: 1,
        findings: [
          {
            rule: 'delayed-layout-shift-not-measured',
            what: '冷加载未拦截到 image/font/media/fetch/xhr 延迟请求（没测到，不算通过）',
            where: within,
            text: `held=0, cls=${cls}`,
          },
        ],
        note: '0 held requests during cold load',
      },
    }
  }

  return {
    cls,
    summary: {
      check: 'delayed-layout-shift',
      status: findings.length > 0 ? 'failed' : 'ok',
      checked: Math.max(recorded.held, unexplained.length, 1),
      failedCount: findings.length,
      notMeasuredCount: 0,
      findings,
      note: `cls=${cls}, held=${recorded.held}, holdMs=${recorded.holdMs}`,
    },
  }
}

export async function runDelayedSkeletonAndLayoutShift(
  page: Page,
  options: {
    navigate: () => Promise<void>
    within?: string
    holdMs?: number
    settleMs?: number
    skeletonSelector?: string
  },
): Promise<DelayedLayoutAndSkeletonResult> {
  const within = options.within ?? '#pane'
  const holdMs = options.holdMs ?? DEFAULT_HOLD_MS
  const settleMs = options.settleMs ?? DEFAULT_SETTLE_MS
  const skeletonSelector = options.skeletonSelector ?? DEFAULT_SKELETON_SELECTOR

  await page.addInitScript(installColdLoadObservers, { within, skeletonSelector })

  let held = 0
  const handler = async (route: Route) => {
    const type = route.request().resourceType()
    if (holdMs > 0 && HELD_TYPES.has(type)) {
      held += 1
      await new Promise((resolve) => setTimeout(resolve, holdMs))
    }
    await route.continue().catch(() => {})
  }
  await page.route('**/*', handler)
  try {
    await options.navigate()
    await page.evaluate((t) => new Promise((done) => setTimeout(done, t)), settleMs)
    const collected = await page.evaluate(collectColdLoadData, within)
    const skeletonMatch = compareSkeletonBoxes(collected.skeletonPairs, within)
    const { summary: layoutShift, cls } = summarizeDelayedLayoutShift(
      {
        installed: collected.installed,
        unsupported: collected.unsupported,
        entries: collected.entries,
        crossOriginFrames: collected.crossOriginFrames,
        holdMs,
        settleMs,
        held,
      },
      within,
    )
    return {
      skeletonMatch,
      layoutShift,
      cls,
      held,
      findings: [...skeletonMatch.findings, ...layoutShift.findings],
    }
  } finally {
    await page.unroute('**/*', handler).catch(() => {})
  }
}
