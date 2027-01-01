// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检的基本量法：字和控件的摆放、axe、死按钮、布局跳动、没数据时的话。每条的坏样例在 scripts/panel-sweep-measure.test.ts。
import type { Page } from '@playwright/test'
import type { Owner, OwnerWindow } from './owner'
import { isUnsafeTradeControl, type SweepFinding, type TradeControlInfo } from './sweep-safety'

export type Finding = SweepFinding & { owner?: Owner }

/** 在页面里量：字被切、字压字、控件出界、控件没名字、坏掉的数字、一直在加载。 */
export function measure(): Finding[] {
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
  for (const el of root.querySelectorAll('[aria-busy=true], [role=progressbar], .k-loading-wait'))
    if (shown(el)) add('stuck-loading', '等了 6 秒还在加载', el)
  if ((root as HTMLElement).innerText.trim() === '' && !root.querySelector('canvas, svg'))
    add('blank', '整个面板是空的', root)
  // 故意显示「未实装」而不编数据的，是产品的决定，登记在 scripts/sweep/false-positives.json。
  if (/未实装/.test((root as HTMLElement).innerText)) add('unbuilt', '还没实装', root, '未实装')
  return found
}

/**
 * 量颜色时让动画都停在终点。盘口「价差 / 失衡」每 3 秒淡入一次，恰好在淡入中间量，透明度只有几成，对比度就不够；
 * 停稳以后是够的。等动画走完再量不行，量的途中还会换一次，所以量完之前新起的动画也直接到终点。
 */
export async function settled<T>(page: Page, run: () => Promise<T>): Promise<T> {
  const still = await page.addStyleTag({
    content:
      '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important}',
  })
  await page.evaluate(() => {
    for (const a of document.getAnimations()) if (Number.isFinite(a.effect?.getComputedTiming().endTime)) a.finish()
  })
  try {
    return await run()
  } finally {
    await still.evaluate((el) => (el as HTMLElement).remove())
  }
}

type AxeNode = { target: string[]; html: string }
export async function audit(page: Page, axe: string | undefined): Promise<{ findings: Finding[]; checked: number }> {
  if (!axe) return { findings: [], checked: 0 }
  await page.addScriptTag({ path: axe })
  return settled(page, () =>
    page.evaluate(async () => {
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
    }),
  )
}

type SweepWindow = {
  sweepHits: number
  sweepAsked: number
  sweepWatch?: MutationObserver
  panelHarness?: { dialogs: unknown[]; actions: unknown[] }
}

/** 逐个点按钮，看有没有任何反应：页面没变、没弹东西、没请求，就记成死按钮。跳过下单、平仓、撤单、急停控件。 */
/** 一次都没点之前，看得见的按钮左、中、右三个点上都是面板里别的东西：被挡住了。整行的按钮中间可以压着刻度线，点别处照样能点。 */
function coveredButtons(): Finding[] {
  const { sweepOwner } = window as unknown as OwnerWindow
  const found: Finding[] = []
  for (const [i, el] of [...document.querySelectorAll<HTMLButtonElement>('#pane button:enabled')].entries()) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    el.scrollIntoView({ block: 'center', inline: 'center' })
    const box = el.getBoundingClientRect()
    if (box.width < 2 || box.height < 2) continue
    const covered = [0.25, 0.5, 0.75].every((at) => {
      const top = document.elementFromPoint(box.x + box.width * at, box.y + box.height / 2)
      return !!top && !el.contains(top) && !top.contains(el) && !!top.closest('#pane')
    })
    if (!covered) continue
    found.push({
      rule: 'unclickable',
      what: '看得见但点不到（被挡住）',
      where: `button #${i}`,
      text: el.getAttribute('aria-label') || (el.textContent ?? '').trim(),
      owner: sweepOwner(el),
    })
  }
  return found
}

export async function deadButtons(
  page: Page,
): Promise<{ findings: Finding[]; checked: number; skippedUnsafe: number }> {
  const dead: Finding[] = []
  let checked = 0
  let skippedUnsafe = 0
  const buttons = page.locator(
    '#pane button:enabled:not([aria-pressed=true]):not([aria-selected=true]):not([aria-checked=true])',
  )
  // 最多点 40 个：一个约 0.3 秒，加上打开面板要在用例的 240 秒里跑完。
  const count = Math.min(await buttons.count(), 40)
  dead.push(...(await page.evaluate(coveredButtons)).filter((f) => !isUnsafeTradeControl({ text: f.text })))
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
      const w = window as unknown as SweepWindow
      w.sweepWatch?.disconnect()
      w.sweepAsked = (w.panelHarness?.dialogs.length ?? 0) + (w.panelHarness?.actions.length ?? 0)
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
    // 请外壳开弹窗、改设置，测试台只记下来不画，也算有反应。
    const hits = await page
      .evaluate(() => {
        const w = window as unknown as SweepWindow
        const asked = (w.panelHarness?.dialogs.length ?? 0) + (w.panelHarness?.actions.length ?? 0)
        return w.sweepHits + Math.abs(asked - w.sweepAsked)
      })
      .catch(() => 1)
    // 超时不等于点不到：机器忙、按钮在重画、上一次点开的层没收起都会超时。挡没挡住在点之前已经量过。
    if (!clicked) checked -= 1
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

export type Moved = { value: number; where: string; text: string; owner: Owner }

/** 量布局跳动（fix-layout-shift）：没人动它，已经画出来的东西自己挪了位置。浏览器自带的记录，跟用户操作有关的它自己会剔掉。 */
export function watchShift() {
  // 0.02：分值 = 受影响的面积占比 × 移动距离占比。320×300 的面板（页面 360×380）里半屏内容下移一行字（17px）：0.45 × 17/380 ≈ 0.02。
  const SHIFT = 0.02
  const w = window as unknown as { sweepShifts: Moved[] } & OwnerWindow
  w.sweepShifts = []
  /** 自己没变高、只是上下挪了位置的，是被上面那一块顶开的：算上面那一块的。 */
  const pusher = (el: Element, before: DOMRect, after: DOMRect) => {
    // 顶出屏幕的，后来的框读出来是空的，也算被顶开。
    const gone = after.height === 0
    if (!gone && (before.y === after.y || Math.abs(before.height - after.height) > 1)) return el
    let at: Element | null = el
    while (at && at.id !== 'pane' && !at.previousElementSibling) at = at.parentElement
    const above = at && at.id !== 'pane' ? at.previousElementSibling : null
    return above ?? el
  }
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
        owner: w.sweepOwner(w.sweepInner(pusher(el, moved.previousRect, moved.currentRect))),
        where: `${el.tagName.toLowerCase()}.${[...el.classList].slice(0, 2).join('.')}`,
        text: `${Math.round(moved.previousRect.y)}→${Math.round(moved.currentRect.y)} ${(el.textContent ?? '').trim().slice(0, 40)}`,
      })
    }
  }).observe({ type: 'layout-shift', buffered: true })
}

/** 没数据时要用一句话说为什么没有：只剩「—」，或「--板」这种半句话，都算没说。 */
export function bareEmpty(): Finding[] {
  const { sweepOwner } = window as unknown as OwnerWindow
  const root = document.querySelector<HTMLElement>('#pane')
  const said = /没有|暂无|还没|未|无数据|取不到|不可用/.test(root?.innerText ?? '')
  const found: Finding[] = []
  const walker = document.createTreeWalker(root ?? document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement
    if (!el?.checkVisibility() || !/—|--|––/.test(node.textContent ?? '')) continue
    // 「—」和「板」常在两个元素里，看上一层的整句话。
    const text = (el.parentElement?.innerText ?? '').replace(/\s+/g, ' ')
    const at = { where: el.tagName.toLowerCase(), text: text.slice(0, 80), owner: sweepOwner(el) }
    if (/(—|--|––)\s?(板|只|家|个|天|次)/.test(text))
      found.push({ rule: 'half-empty', what: '没数据时留着半句话', ...at })
    if (!said && (node.textContent ?? '').trim() === '—')
      found.push({ rule: 'bare-empty', what: '没数据时只画「—」，没说为什么', ...at })
  }
  return found
}

/** 检查只给了选择器的，补上是哪个组件画的；选择器认不出来就不补。 */
export const locate = (page: Page, found: Finding[]): Promise<Finding[]> =>
  page.evaluate((list) => {
    const { sweepOwner, sweepInner } = window as unknown as OwnerWindow
    return list.map((f) => {
      if (f.owner) return f
      try {
        const el = document.querySelector(f.where === '#pane' ? '#pane > *' : f.where)
        return el ? { ...f, owner: sweepOwner(f.rule === 'delayed-layout-shift' ? sweepInner(el) : el) } : f
      } catch {
        return f
      }
    })
  }, found)
