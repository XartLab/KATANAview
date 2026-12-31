// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检：把目录里每个面板在三种大小下打开，再喂最坏情况的数据，量出能自动认的毛病，写成一份清单。
// 用法：pnpm sweep:panels [面板…]。只记问题不判红：清单是给人和代理分活用的，不是门禁。
import { appendFileSync, readFileSync } from 'node:fs'
import { test, type Page } from '@playwright/test'
import { openPanel, SIM1 } from '../support'
import { runA11yTree } from './a11y-tree'
import { runInterruptCheck } from './interrupt-check'
import { runKeyboardWalk } from './keyboard-walk'
import { installOwner, panelInventory, type Owner, type OwnerWindow } from './owner'
import { runStyleCost } from './style-cost'
import { runDelayedSkeletonAndLayoutShift } from './skeleton-layout-shift'
import {
  isCheckEnabled,
  isUnsafeTradeControl,
  parseEnabledChecks,
  type CheckMetric,
  type SweepFinding,
  type TradeControlInfo,
} from './sweep-safety'
import { installWorst, WORST } from './worst-data'

type Item = { kind: string; tool: string | null; name: string; markets: string[] | null }
type Finding = SweepFinding & { owner?: Owner }

const items: Item[] = process.env.SWEEP_ITEMS ? JSON.parse(readFileSync(process.env.SWEEP_ITEMS, 'utf8')) : []
const out = process.env.SWEEP_OUT ?? 'sweep.jsonl'
const metricsOut = process.env.SWEEP_METRICS ?? ''
const inventoryOut = process.env.SWEEP_INVENTORY ?? ''
const axe = process.env.SWEEP_AXE
const enabledChecks = parseEnabledChecks(process.env.SWEEP_CHECKS)
const skipWorst = process.env.SWEEP_SKIP_WORST === '1'
const DEFAULT_SIZES = [
  { width: 320, height: 300 },
  { width: 520, height: 420 },
  { width: 980, height: 640 },
]
const SIZES = (() => {
  const raw = (process.env.SWEEP_SIZES ?? '').trim()
  if (!raw) return DEFAULT_SIZES
  const parsed = raw
    .split(',')
    .map((part) => /^(\d+)x(\d+)$/.exec(part.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ width: Number(m[1]), height: Number(m[2]) }))
  return parsed.length ? parsed : DEFAULT_SIZES
})()
/** A 股夹具的数据停在这一晚（跟 ashare-*.spec.ts 的 EVENING 同一个时刻）。 */
const EVENING = Date.parse('2026-09-30T12:00:00Z')

test.describe.configure({ mode: 'parallel' })

/** 在页面里量：字被切、字压字、控件出界、控件没名字、坏掉的数字、一直在加载。 */
function measure(): Finding[] {
  // 门槛只决定列不列进清单，不判红。
  // 60 字：2026-12-31 全量巡检（161 个面板）超过它的 61 条，最短 64 字、最长 323 字，都是值得看一眼的大段文字。
  const WORDY = 60
  // 10px：@katana-ui/tokens 字号表最小的一档（micro），再小就不在表里。
  const TINY = 10
  // 16px：WCAG 2.2 的 2.5.8 要 24px；这里先只列比常用图标（16px）还小的。
  const TARGET = 16
  // 700 段：两两比较约 24.5 万次；再多只比前 700 段，免得几千行的表格卡住。
  const TEXTS = 700
  const found: Finding[] = []
  const path = (el: Element) => {
    const own = (e: Element) =>
      e.tagName.toLowerCase() +
      [...e.classList]
        .slice(0, 2)
        .map((c) => `.${c}`)
        .join('')
    return [el.parentElement, el]
      .filter((e): e is Element => e !== null)
      .map(own)
      .join(' > ')
  }
  const { sweepOwner } = window as unknown as OwnerWindow
  const add = (rule: string, what: string, el: Element, text = '', blame: Element | null = el) =>
    found.push({
      owner: sweepOwner(blame),
      rule,
      what,
      where: path(el),
      text: (text || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80),
    })
  const root = document.querySelector('#pane') ?? document.body
  const box = root.getBoundingClientRect()
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect()
    return r.width > 1 && r.height > 1 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }
  const scrolls = (el: Element, axis: 'x' | 'y') => {
    for (let e: Element | null = el.parentElement; e && e !== root.parentElement; e = e.parentElement) {
      const s = getComputedStyle(e)
      if (/(auto|scroll)/.test(axis === 'x' ? s.overflowX : s.overflowY)) return true
    }
    return false
  }

  /** 只留露在外面的那部分：省略号后面藏着的字、滚出去的行不算。 */
  const visiblePart = (el: Element, r: DOMRect) => {
    let [left, top, right, bottom] = [r.left, r.top, r.right, r.bottom]
    for (let e: Element | null = el; e && e !== root.parentElement; e = e.parentElement) {
      const s = getComputedStyle(e)
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
      const c = e.getBoundingClientRect()
      if (s.overflowX !== 'visible') [left, right] = [Math.max(left, c.left), Math.min(right, c.right)]
      if (s.overflowY !== 'visible') [top, bottom] = [Math.max(top, c.top), Math.min(bottom, c.bottom)]
    }
    return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top))
  }

  const texts: { el: Element; rect: DOMRect; text: string }[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? ''
    const el = node.parentElement
    if (!text || !el || !shown(el) || el.closest('svg, script, style, .sr-only')) continue
    if (/\b(NaN|undefined|Infinity|Invalid Date)\b|\[object |^null$/.test(text))
      add('bad-value', '界面上出现了坏值', el, text)
    if (/panel\.[a-zA-Z]+\.[a-zA-Z]+/.test(text)) add('raw-key', '露出了文案编号', el, text)
    if (text.length > WORDY && !el.closest('article, .kc-news, [role=log], pre, code'))
      add('wordy', `一段 ${text.length} 字`, el, text)
    const range = document.createRange()
    range.selectNodeContents(node)
    const rect = visiblePart(el, range.getBoundingClientRect())
    if (rect.width > 1 && rect.height > 1) texts.push({ el, rect, text })
    const s = getComputedStyle(el)
    if (Number.parseFloat(s.fontSize) < TINY) add('tiny-text', `字号 ${s.fontSize}`, el, text)
    if (el.scrollWidth > el.clientWidth + 1 && /(hidden|clip)/.test(s.overflowX) && el.clientWidth > 0) {
      const hint = el.closest('[title], [aria-label], [data-tooltip], [data-tip]')
      if (!hint) add('cut-text', `字被切，露出 ${el.clientWidth}/${el.scrollWidth}px，悬停也看不到全文`, el, text)
    }
    // 五行高、窄到一行放不下两个多字：中文竖着一字一行就是这个形状。
    if (
      el.clientWidth > 0 &&
      rect.height > Number.parseFloat(s.fontSize) * 5 &&
      rect.width < Number.parseFloat(s.fontSize) * 2.2
    )
      add('stacked-text', '字挤成一竖条', el, text)
  }
  for (let i = 0; i < texts.length && i < TEXTS; i++)
    for (let j = i + 1; j < texts.length && j < TEXTS; j++) {
      const [a, b] = [texts[i], texts[j]]
      const w = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left)
      const h = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top)
      // 大号数字的行框会蹭到上面的小标题，字并没有碰上：叠掉三分之一高才算。
      if (w < 3 || h < Math.min(a.rect.height, b.rect.height) / 3 || a.el.contains(b.el) || b.el.contains(a.el))
        continue
      const [x, y] = [Math.max(a.rect.left, b.rect.left) + w / 2, Math.max(a.rect.top, b.rect.top) + h / 2]
      const top = document.elementFromPoint(x, y)
      // 两段字真的都露在外面才算：盖在上面的浮层、滚出去的行不算。
      if (!top || !(a.el.contains(top) || b.el.contains(top) || top.contains(a.el) || top.contains(b.el))) continue
      const stuck = [a.el, b.el].some((e) => e.closest('thead, [style*="sticky"], .is-sticky') !== null)
      if (stuck) continue
      // 两段字挤在一起是装着它们的那个容器排得不对，不怪其中一段。
      let both: Element | null = a.el
      while (both && !both.contains(b.el)) both = both.parentElement
      add('overlap', `跟「${b.text.slice(0, 20)}」叠在一起`, a.el, a.text, both)
    }

  for (const el of root.querySelectorAll('button, a[href], input, select, textarea, [role=button], [role=tab]')) {
    if (!shown(el)) continue
    const r = el.getBoundingClientRect()
    if ((r.left >= box.right - 2 || r.right > box.right + 2) && !scrolls(el, 'x'))
      add('off-panel', '控件跑出面板右边，滚也滚不到', el)
    if (r.top >= box.bottom - 2 && !scrolls(el, 'y')) add('off-panel', '控件跑出面板下边，滚也滚不到', el)
    if (el.tagName !== 'INPUT' && (r.width < TARGET || r.height < TARGET))
      add('small-target', `只有 ${Math.round(r.width)}×${Math.round(r.height)}`, el)
  }
  for (const el of root.querySelectorAll('[aria-busy=true], [role=progressbar], .kui-loading, .kc-loading'))
    if (shown(el)) add('stuck-loading', '等了 6 秒还在加载', el)
  if ((root as HTMLElement).innerText.trim() === '' && !root.querySelector('canvas, svg'))
    add('blank', '整个面板是空的', root)
  if (/未实装/.test((root as HTMLElement).innerText)) add('unbuilt', '还没实装', root, '未实装')
  return found
}

type AxeNode = { target: string[]; html: string }
async function audit(page: Page): Promise<{ findings: Finding[]; checked: number }> {
  if (!axe) return { findings: [], checked: 0 }
  await page.addScriptTag({ path: axe })
  return page.evaluate(async () => {
    const run = (
      window as unknown as {
        axe: {
          run: (
            root: unknown,
            options: unknown,
          ) => Promise<{ passes: unknown[]; violations: { id: string; help: string; nodes: AxeNode[] }[] }>
        }
      }
    ).axe
    const report = await run.run(document.querySelector('#pane') ?? document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'],
      resultTypes: ['violations'],
    })
    const { sweepOwner } = window as unknown as OwnerWindow
    const findings = report.violations.flatMap((v) =>
      v.nodes.map((n) => ({
        owner: sweepOwner(document.querySelector(n.target[0])),
        rule: `axe:${v.id}`,
        what: v.help,
        where: n.target.join(' ').slice(0, 160),
        text: n.html.slice(0, 120),
      })),
    )
    return { findings, checked: report.passes.length + report.violations.length }
  })
}

/** 逐个点按钮，看有没有任何反应：页面没变、没弹东西、没请求，就记成死按钮。跳过下单、平仓、撤单、急停控件。 */
async function deadButtons(page: Page): Promise<{ findings: Finding[]; checked: number; skippedUnsafe: number }> {
  const dead: Finding[] = []
  let checked = 0
  let skippedUnsafe = 0
  const buttons = page.locator(
    '#pane button:enabled:not([aria-pressed=true]):not([aria-selected=true]):not([aria-checked=true])',
  )
  // 最多点 40 个：一个约 0.3 秒，加上打开面板要在用例的 240 秒里跑完。
  const count = Math.min(await buttons.count(), 40)
  for (let i = 0; i < count; i++) {
    const button = buttons.nth(i)
    if (!(await button.isVisible().catch(() => false))) continue
    const info: TradeControlInfo & { owner?: Owner } = await button
      .evaluate((el) => ({
        text: (el.textContent ?? '').trim(),
        ariaLabel: el.getAttribute('aria-label') ?? '',
        title: el.getAttribute('title') ?? '',
        testId: el.getAttribute('data-testid') ?? '',
        className: typeof el.className === 'string' ? el.className : '',
        id: el.id ?? '',
        tradeAction: el.getAttribute('data-trade-action') ?? '',
        estop: el.getAttribute('data-estop') ?? '',
        owner: (window as unknown as OwnerWindow).sweepOwner(el),
      }))
      .catch(() => ({}))
    if (isUnsafeTradeControl(info)) {
      skippedUnsafe += 1
      continue
    }
    checked += 1
    const label = info.ariaLabel || info.text || ''
    await page.evaluate(() => {
      const w = window as unknown as { sweepHits: number; sweepWatch?: MutationObserver }
      w.sweepWatch?.disconnect()
      w.sweepHits = 0
      w.sweepWatch = new MutationObserver((list) => {
        w.sweepHits += list.length
      })
      w.sweepWatch.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      })
    })
    const requests: string[] = []
    const heard = (request: { url: () => string }) => requests.push(request.url())
    page.on('request', heard)
    const clicked = await button.click({ timeout: 1500 }).then(
      () => true,
      () => false,
    )
    await page.evaluate(() => new Promise((done) => setTimeout(done, 250)))
    page.off('request', heard)
    const hits = await page.evaluate(() => (window as unknown as { sweepHits: number }).sweepHits).catch(() => 1)
    if (!clicked)
      dead.push({
        rule: 'unclickable',
        what: '看得见但点不到（被挡住或一直在动）',
        where: `button #${i}`,
        text: label,
        owner: info.owner,
      })
    else if (hits === 0 && requests.length === 0)
      dead.push({
        rule: 'dead-button',
        what: '点了没有任何反应',
        where: `button #${i}`,
        text: label,
        owner: info.owner,
      })
    await page.keyboard.press('Escape').catch(() => {})
  }
  return { findings: dead, checked, skippedUnsafe }
}

type Moved = { value: number; where: string; text: string; owner: Owner }

/** 量布局跳动（fix-layout-shift）：没人动它，已经画出来的东西自己挪了位置。浏览器自带的记录，跟用户操作有关的它自己会剔掉。 */
function watchShift() {
  // 0.02：分值 = 受影响的面积占比 × 移动距离占比。320×300 的面板（页面 360×380）里半屏内容下移一行字（17px）：0.45 × 17/380 ≈ 0.02。
  const SHIFT = 0.02
  const w = window as unknown as { sweepShifts: Moved[] } & OwnerWindow
  w.sweepShifts = []
  type Shift = PerformanceEntry & {
    value: number
    hadRecentInput: boolean
    sources: { node: Node | null; previousRect: DOMRect; currentRect: DOMRect }[]
  }
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as Shift[]) {
      if (entry.hadRecentInput || entry.value < SHIFT) continue
      const moved = entry.sources.find((s) => s.node instanceof Element && s.node.closest('#pane'))
      if (!moved) continue
      const el = moved.node as Element
      w.sweepShifts.push({
        value: entry.value,
        owner: w.sweepOwner(el),
        where: `${el.tagName.toLowerCase()}.${[...el.classList].slice(0, 2).join('.')}`,
        text: `${Math.round(moved.previousRect.y)}→${Math.round(moved.currentRect.y)} ${(el.textContent ?? '').trim().slice(0, 40)}`,
      })
    }
  }).observe({ type: 'layout-shift', buffered: true })
}

/** 没数据时要用一句话说为什么没有：只剩「—」，或「--板」这种半句话，都算没说。 */
function bareEmpty(): Finding[] {
  const root =
    document.querySelector<HTMLElement>('#pane .kc-pane-content') ?? document.querySelector<HTMLElement>('#pane')
  const text = root?.innerText ?? ''
  const half = /(—|--|––)\s?(板|只|家|个|天|次)/.exec(text)
  const found: Finding[] = []
  if (half) found.push({ rule: 'half-empty', what: '没数据时留着半句话', where: '#pane', text: half[0] })
  if (/—/.test(text) && !/没有|暂无|还没|未|无数据|取不到|不可用/.test(text))
    found.push({
      rule: 'bare-empty',
      what: '没数据时只画「—」，没说为什么',
      where: '#pane',
      text: text.replace(/\s+/g, ' ').slice(0, 80),
    })
  return found
}

/** 检查只给了选择器的，补上是哪个组件画的；选择器认不出来就不补。 */
const locate = (page: Page, found: Finding[]): Promise<Finding[]> =>
  page.evaluate((list) => {
    const { sweepOwner } = window as unknown as OwnerWindow
    return list.map((f) => {
      if (f.owner) return f
      try {
        const el = document.querySelector(f.where === '#pane' ? '#pane > *' : f.where)
        return el ? { ...f, owner: sweepOwner(el) } : f
      } catch {
        return f
      }
    })
  }, found)

const pause = (page: Page, ms: number) => page.evaluate((t) => new Promise((done) => setTimeout(done, t)), ms)

for (const item of items) {
  const id = item.tool ? `${item.kind}:${item.tool}` : item.kind
  const ashare = item.markets?.includes('cn') ?? false
  const shot = (page: Page, name: string) =>
    process.env.SWEEP_SHOTS
      ? page.screenshot({ path: `${process.env.SWEEP_SHOTS}/${id.replace(':', '_')}-${name}.png` })
      : undefined
  const open = async (page: Page, { width, height }: { width: number; height: number }) => {
    await page.setViewportSize({ width: width + 40, height: height + 80 })
    await openPanel(page, {
      kind: item.kind,
      symbol: ashare ? null : SIM1,
      width,
      height,
      toolbar: true,
      ...(ashare ? { time: EVENING } : {}),
      settings: item.tool ? { tool: item.tool } : {},
    })
  }
  test(id, async ({ page, context }) => {
    test.setTimeout(240_000)
    const started = Date.now()
    const all: (Finding & { size: string })[] = []
    const metrics: CheckMetric[] = []
    let size = ''
    const listen = (target: Page) => {
      target.on('pageerror', (error) =>
        all.push({ rule: 'page-error', what: error.message.slice(0, 200), where: '', text: '', size }),
      )
      target.on('console', (m) => {
        // 测试台没有应用外壳的那几个地址，404 不是产品的毛病。
        if (m.type() === 'error' && !m.location().url.includes('/__katana/'))
          all.push({
            rule: 'console-error',
            what: m.text().slice(0, 200),
            where: m.location().url.slice(-60),
            text: '',
            size,
          })
      })
    }
    // 没测到走检查覆盖那条路判红，不混进毛病清单。
    const note = (found: Finding[]) =>
      all.push(...found.filter((f) => !f.rule.endsWith('not-measured')).map((f) => ({ ...f, size })))
    const seen = { comps: new Set<string>(), classes: new Set<string>(), blank: [] as string[], opened: 0 }
    const recordMetric = (metric: Omit<CheckMetric, 'panel' | 'size'>) => metrics.push({ panel: id, size, ...metric })
    const noOpen = (error: unknown) =>
      note([{ rule: 'no-open', what: String(error).split('\n')[0].slice(0, 200), where: '', text: '' }])
    listen(page)
    await context.addInitScript(installOwner)
    await page.addInitScript(watchShift)
    const runInteractiveSize = SIZES.some((s) => s.width === 520) ? 520 : SIZES[0].width
    for (const at of SIZES) {
      size = `${at.width}x${at.height}`
      try {
        await open(page, at)
      } catch (error) {
        noOpen(error)
        continue
      }
      // 6 秒：测试台的数据几百毫秒就到，等到这时还在转圈就算卡住。
      await pause(page, 6000)
      const inventory = await page.evaluate(panelInventory)
      seen.opened += 1
      for (const name of inventory.comps) seen.comps.add(name)
      for (const name of inventory.classes) seen.classes.add(name)
      // 白屏上什么毛病都量不出来：记成没测到，后面的检查不跑。
      if (inventory.blank) {
        seen.blank.push(size)
        continue
      }
      if (isCheckEnabled(enabledChecks, 'measure')) {
        const measured = await page.evaluate(measure)
        note(measured)
        recordMetric({
          check: 'measure',
          status: measured.length > 0 ? 'failed' : 'ok',
          checked: 1,
          failedCount: measured.length,
          notMeasuredCount: 0,
        })
      }
      if (isCheckEnabled(enabledChecks, 'axe')) {
        const { findings, checked } = await audit(page)
        note(findings)
        recordMetric({
          check: 'axe',
          status: checked === 0 ? 'not-measured' : findings.length ? 'failed' : 'ok',
          checked,
          failedCount: findings.length,
          notMeasuredCount: checked === 0 ? 1 : 0,
        })
      }
      if (isCheckEnabled(enabledChecks, 'layout-shift')) {
        const shifts = await page.evaluate(() => (window as unknown as { sweepShifts: Moved[] }).sweepShifts)
        note(
          shifts.map((s) => ({
            rule: 'layout-shift',
            what: `打开后自己挪了位置（${s.value.toFixed(2)}）`,
            where: s.where,
            text: s.text,
            owner: s.owner,
          })),
        )
        recordMetric({
          check: 'layout-shift',
          status: shifts.length ? 'failed' : 'ok',
          checked: 1,
          failedCount: shifts.length,
          notMeasuredCount: 0,
        })
      }
      // 截图要在点按钮之前：点过以后面板可能已经切到别的视图。520 点完重开，下一种大小从头来。
      await shot(page, size)
      if (at.width === runInteractiveSize) {
        if (isCheckEnabled(enabledChecks, 'keyboard-walk')) {
          const kb = await runKeyboardWalk(page, { within: '#pane' })
          note(await locate(page, kb.findings))
          recordMetric({
            check: kb.check,
            status: kb.status,
            checked: kb.checked,
            failedCount: kb.failedCount,
            notMeasuredCount: kb.notMeasuredCount,
            note: kb.note,
          })
        }
        if (isCheckEnabled(enabledChecks, 'a11y-tree')) {
          const a11y = await runA11yTree(page, { within: '#pane' })
          note(await locate(page, a11y.findings))
          for (const summary of [a11y.accessibleName, a11y.roleMatch]) {
            recordMetric({
              check: summary.check,
              status: summary.status,
              checked: summary.checked,
              failedCount: summary.failedCount,
              notMeasuredCount: summary.notMeasuredCount,
              note: summary.note,
            })
          }
        }
        if (isCheckEnabled(enabledChecks, 'interrupt')) {
          const intr = await runInterruptCheck(page, { within: '#pane' })
          note(intr.findings)
          recordMetric({
            check: intr.check,
            status: intr.status,
            checked: intr.checked,
            failedCount: intr.failedCount,
            notMeasuredCount: intr.notMeasuredCount,
            note: intr.note,
          })
        }
        if (isCheckEnabled(enabledChecks, 'style-cost')) {
          const sc = await runStyleCost(page, { within: '#pane' })
          note(sc.summary.findings)
          recordMetric({
            check: sc.summary.check,
            status: sc.summary.status,
            checked: sc.summary.checked,
            failedCount: sc.summary.failedCount,
            notMeasuredCount: sc.summary.notMeasuredCount,
            note: sc.summary.note,
          })
        }
        if (isCheckEnabled(enabledChecks, 'dead-buttons')) {
          const db = await deadButtons(page)
          note(db.findings)
          recordMetric({
            check: 'dead-buttons',
            status: db.checked === 0 ? 'not-measured' : db.findings.length > 0 ? 'failed' : 'ok',
            checked: db.checked,
            failedCount: db.findings.length,
            notMeasuredCount: db.checked === 0 ? 1 : 0,
            note: db.skippedUnsafe > 0 ? `skipped ${db.skippedUnsafe} unsafe trade controls` : undefined,
          })
        }
      }
    }
    // 冷加载延迟数据检查（骨架对齐 + 延迟数据布局跳动）：另开一页保证无缓存与干净观察器。
    const runSkeleton = isCheckEnabled(enabledChecks, 'skeleton-match')
    const runDelayedShift = isCheckEnabled(enabledChecks, 'delayed-layout-shift')
    if (runSkeleton || runDelayedShift) {
      const cold = await context.newPage()
      listen(cold)
      const coldAt = SIZES.find((s) => s.width === runInteractiveSize) ?? SIZES[0]
      size = `delayed-${coldAt.width}x${coldAt.height}`
      try {
        const res = await runDelayedSkeletonAndLayoutShift(cold, {
          navigate: () => open(cold, coldAt),
          within: '#pane',
        })
        if (runSkeleton) {
          note(await locate(cold, res.skeletonMatch.findings))
          recordMetric({
            check: res.skeletonMatch.check,
            status: res.skeletonMatch.status,
            checked: res.skeletonMatch.checked,
            failedCount: res.skeletonMatch.failedCount,
            notMeasuredCount: res.skeletonMatch.notMeasuredCount,
            note: res.skeletonMatch.note,
          })
        }
        if (runDelayedShift) {
          note(await locate(cold, res.layoutShift.findings))
          recordMetric({
            check: res.layoutShift.check,
            status: res.layoutShift.status,
            checked: res.layoutShift.checked,
            failedCount: res.layoutShift.failedCount,
            notMeasuredCount: res.layoutShift.notMeasuredCount,
            note: res.layoutShift.note,
          })
        }
      } catch (error) {
        noOpen(error)
      } finally {
        await cold.close()
      }
    }
    // 最坏情况的数据另开一页，不带前面的状态。没换到东西的不记。
    if (!skipWorst && isCheckEnabled(enabledChecks, 'measure')) {
      for (const mode of WORST) {
        const worst = await context.newPage()
        listen(worst)
        await worst.addInitScript(installWorst, mode)
        size = `${mode}-320x300`
        try {
          await open(worst, SIZES[0])
          await pause(worst, 4000)
          const tables = await worst.evaluate(() => (window as unknown as { sweepTables: number }).sweepTables)
          recordMetric({
            check: `worst-${mode}`,
            status: tables === 0 ? 'not-measured' : 'ok',
            checked: tables,
            failedCount: 0,
            notMeasuredCount: tables === 0 ? 1 : 0,
          })
          if (tables === 0) continue
          note((await worst.evaluate(measure)).filter((f) => f.rule !== 'wordy'))
          if (mode === 'empty') note(await locate(worst, await worst.evaluate(bareEmpty)))
          await shot(worst, size)
        } catch (error) {
          noOpen(error)
        } finally {
          await worst.close()
        }
      }
    }
    // 同一处毛病在几种大小下都有就并成一条，记下是哪几种大小。
    const merged = new Map<string, Finding & { sizes: string[]; count: number }>()
    for (const { size: at, ...f } of all) {
      const key = `${f.rule}|${f.where.replace(/\d+/g, '#')}|${f.rule.startsWith('axe') ? '' : f.text.replace(/[\d.,%+-]+/g, '#')}`
      const old = merged.get(key)
      if (!old) merged.set(key, { ...f, sizes: [at], count: 1 })
      else {
        old.count++
        if (!old.sizes.includes(at)) old.sizes.push(at)
      }
    }
    appendFileSync(
      out,
      [...merged.values()].map((f) => JSON.stringify({ panel: id, name: item.name, ...f })).join('\n') +
        (merged.size ? '\n' : ''),
    )
    if (inventoryOut)
      appendFileSync(
        inventoryOut,
        `${JSON.stringify({ panel: id, comps: [...seen.comps], classes: [...seen.classes], blank: seen.blank, opened: seen.opened, ms: Date.now() - started })}\n`,
      )
    if (metricsOut && metrics.length > 0) {
      appendFileSync(metricsOut, `${metrics.map((m) => JSON.stringify(m)).join('\n')}\n`)
    }
  })
}
