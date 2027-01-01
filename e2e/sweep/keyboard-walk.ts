// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 键盘遍历检查（keyboard-walk）：用真实 Tab 键走一遍面板内的可交互控件，查四类问题：
//   - keyboard-unreachable：可聚焦控件在整轮 Tab 遍历里从未获得焦点；
//   - keyboard-no-focus-indicator：获得焦点后自身样式（outline/box-shadow/border/background/color）无可见变化；
//   - keyboard-order：焦点顺序逆着阅读顺序跳动（跳回上方或同行左侧，RTL 反向）；
//   - keyboard-trap：按 Tab 后焦点原地不动或在局部控件间循环出不去。
// 若作用域未匹配或可检控件为 0，一律报 keyboard-not-measured（status: 'not-measured'），不算通过（#3739）。
//
// 改编自 XartLab/design-pipeline（MIT，Copyright (c) 2026，提交 d5efbc2265e0feefa29c7a5385b5459f429a6fcd，
// 2026-12-31 读取）的 skill/scripts/interaction/keyboard-walk.cjs，由 Puppeteer 改写为 Playwright TypeScript；
// 完整 MIT 许可证文本见根目录 THIRD_PARTY_NOTICES.md。
import type { Page } from '@playwright/test'
import type { CheckSummary, SweepFinding } from './sweep-safety'

export const MAX_STOPS = 80
const MAX_ITEMS = 100
const INTERACTIVE =
  'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex], summary, [contenteditable]:not([contenteditable="false"])'
const ROW_BAND_MIN_PX = 4
const ORDER_SLACK_PX = 4

export type WalkBox = {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}

export type WalkTarget = {
  index: number
  selector: string
  rtl: boolean
  hidden: boolean
  box: WalkBox
}

export type WalkStop =
  | { kind: 'document' }
  | {
      kind: 'element'
      index: number
      selector: string
      tag: string
      key: string
      indicator: string | null
    }

type WalkLook = {
  outline: string
  outlineStyle: string
  outlineWidth: number
  outlineColor: string
  boxShadow: string
  border: string
  background: string
  text: string
  shape: string
}

type WalkState = {
  targets: Element[]
  rest: Map<Element, WalkLook>
  scrolls: Map<Element, [number, number]>
  scroll: [number, number]
  selectorOf: (el: Element) => string
  look: (el: Element) => WalkLook
}

type WalkWindow = Window & { __dpWalk?: WalkState }

type PreparedWalk = {
  noScope: boolean
  targets: WalkTarget[]
}

export type KeyboardWalkInput = {
  targets: WalkTarget[]
  stops: Extract<WalkStop, { kind: 'element' }>[]
  ended: 'document' | 'wrap' | 'trap' | 'limit'
  trap?: { selector: string; actual: string } | null
}

function prepareWalk({ within, interactive }: { within: string; interactive: string }): PreparedWalk {
  const selectorOf = (el: Element): string => {
    if (el === document.documentElement) return 'html'
    if (el === document.body) return 'body'
    if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) return `#${CSS.escape(el.id)}`
    const parent = el.parentElement
    if (!parent) return el.localName
    const index = [...parent.children].filter((sibling) => sibling.localName === el.localName).indexOf(el) + 1
    return `${selectorOf(parent)} > ${el.localName}:nth-of-type(${index})`
  }
  const look = (el: Element): WalkLook => {
    const style = getComputedStyle(el)
    return {
      outline: [style.outlineStyle, style.outlineWidth, style.outlineColor, style.outlineOffset].join(' '),
      outlineStyle: style.outlineStyle,
      outlineWidth: Number.parseFloat(style.outlineWidth),
      outlineColor: style.outlineColor,
      boxShadow: style.boxShadow,
      border: [
        `${style.borderTopStyle} ${style.borderTopWidth} ${style.borderTopColor}`,
        `${style.borderRightStyle} ${style.borderRightWidth} ${style.borderRightColor}`,
        `${style.borderBottomStyle} ${style.borderBottomWidth} ${style.borderBottomColor}`,
        `${style.borderLeftStyle} ${style.borderLeftWidth} ${style.borderLeftColor}`,
      ].join('|'),
      background: `${style.backgroundColor} ${style.backgroundImage}`,
      text: `${style.color} ${style.textDecorationLine} ${style.textDecorationColor}`,
      // 图形控件常由里面的线条亮起来。
      shape:
        el instanceof SVGElement
          ? [el, ...el.querySelectorAll('*')]
              .map((e) => getComputedStyle(e))
              .map((s) => `${s.stroke} ${s.strokeWidth} ${s.strokeOpacity} ${s.fill} ${s.opacity}`)
              .join('|')
          : '',
    }
  }
  const state: WalkState = {
    targets: [],
    rest: new Map(),
    scrolls: new Map(),
    scroll: [window.scrollX, window.scrollY],
    selectorOf,
    look,
  }
  const win = window as WalkWindow
  win.__dpWalk = state
  for (const el of document.querySelectorAll('*')) {
    if (el.scrollTop || el.scrollLeft) state.scrolls.set(el, [el.scrollLeft, el.scrollTop])
  }
  if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
    document.activeElement.blur()
  }
  window.scrollTo(0, 0)
  // 在 body 最前面短暂放一个焦点锚点再移走，让顺序焦点起点回到文档开头。
  const anchor = document.createElement('span')
  anchor.tabIndex = -1
  document.body.prepend(anchor)
  anchor.focus({ preventScroll: true })
  anchor.remove()

  const roots = within ? [...document.querySelectorAll(within)] : [document.body]
  if (!roots.length) return { noScope: true, targets: [] }
  const modal = document.querySelector('dialog[open]:modal')
  const radios = new Map<string, HTMLInputElement[]>()
  const tabbable: Element[] = []
  for (const el of document.querySelectorAll(interactive)) {
    const focusable = el instanceof HTMLElement || el instanceof SVGElement ? el : null
    if (!focusable) continue
    const stop =
      !el.hasAttribute('tabindex') && el instanceof HTMLElement && el.isContentEditable ? 0 : focusable.tabIndex
    if (stop < 0 || el.matches(':disabled') || el.closest('[inert]')) continue
    if (modal && !modal.contains(el)) continue
    if (!el.checkVisibility({ checkVisibilityCSS: true })) continue
    if (
      el.localName === 'summary' &&
      !(el.parentElement?.localName === 'details' && el.parentElement.querySelector(':scope > summary') === el)
    ) {
      continue
    }
    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
      const group = `${el.form ? [...document.forms].indexOf(el.form) : -1}|${el.name}`
      const members = radios.get(group) ?? []
      members.push(el)
      radios.set(group, members)
    }
    tabbable.push(el)
  }
  const skipped = new Set<Element>()
  for (const members of radios.values()) {
    const chosen = members.find((radio) => radio.checked) ?? members[0]
    for (const radio of members) {
      if (radio !== chosen) skipped.add(radio)
    }
  }
  const hidden = (el: Element, box: DOMRect) =>
    box.width < 2 || box.height < 2 || Number.parseFloat(getComputedStyle(el).opacity) === 0
  state.targets = tabbable.filter((el) => !skipped.has(el) && roots.some((root) => root.contains(el)))
  const targets: WalkTarget[] = state.targets.map((el, index) => {
    const box = el.getBoundingClientRect()
    state.rest.set(el, look(el))
    for (const box of [el.parentElement, el.parentElement?.parentElement])
      if (box && box.id !== 'pane' && !state.rest.has(box)) state.rest.set(box, look(box))
    return {
      index,
      selector: selectorOf(el),
      rtl: getComputedStyle(el).direction === 'rtl',
      hidden: hidden(el, box),
      box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height },
    }
  })
  return { noScope: false, targets }
}

function readStop(): WalkStop {
  const state = (window as WalkWindow).__dpWalk
  if (!state) return { kind: 'document' }
  let active: Element | null = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  if (!active || active === document.body || active === document.documentElement) return { kind: 'document' }
  const index = state.targets.indexOf(active)
  let host: Element = active
  while (host.getRootNode() instanceof ShadowRoot) {
    host = (host.getRootNode() as ShadowRoot).host
  }
  const selector = state.selectorOf(host)
  const stop: Extract<WalkStop, { kind: 'element' }> = {
    kind: 'element',
    index,
    selector,
    tag: active.localName,
    key: `${selector}${host === active ? '' : ' (shadow)'}`,
    indicator: null,
  }
  const rest = state.rest.get(active)
  if (rest) {
    const now = state.look(active)
    const clear = (color: string) => /^rgba\(.*,\s*0\)$/.test(color) || color === 'transparent'
    const found: string[] = []
    if (
      now.outlineStyle !== 'none' &&
      now.outlineWidth > 0 &&
      (now.outlineStyle === 'auto' || !clear(now.outlineColor)) &&
      now.outline !== rest.outline
    ) {
      found.push('outline')
    }
    if (now.boxShadow !== rest.boxShadow && now.boxShadow !== 'none') found.push('box-shadow')
    if (now.border !== rest.border) found.push('border')
    if (now.background !== rest.background) found.push('background')
    if (now.text !== rest.text) found.push('text')
    if (now.shape !== rest.shape) found.push('shape')
    // 输入框常由外面的框亮起来（:focus-within），往上看两层。
    for (const box of [active.parentElement, active.parentElement?.parentElement]) {
      const before = box && box !== document.body && state.rest.get(box)
      if (!before) continue
      const after = state.look(box)
      if (after.border !== before.border || after.boxShadow !== before.boxShadow || after.outline !== before.outline)
        found.push('wrapper')
    }
    stop.indicator = found.join(', ') || null
  }
  return stop
}

function finishWalk(): void {
  const win = window as WalkWindow
  const state = win.__dpWalk
  if (!state) return
  if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
    document.activeElement.blur()
  }
  for (const el of document.querySelectorAll('*')) {
    const [left, top] = state.scrolls.get(el) ?? [0, 0]
    if (el.scrollLeft !== left || el.scrollTop !== top) {
      el.scrollLeft = left
      el.scrollTop = top
    }
  }
  window.scrollTo(state.scroll[0], state.scroll[1])
  delete win.__dpWalk
}

const round2 = (value: number) => Math.round(value * 100) / 100
const place = (box: WalkBox) => `${round2(box.left)},${round2(box.top)}`

function sameRow(first: WalkTarget, second: WalkTarget): boolean {
  const overlap = Math.min(first.box.bottom, second.box.bottom) - Math.max(first.box.top, second.box.top)
  return overlap >= Math.max(ROW_BAND_MIN_PX, Math.min(first.box.height, second.box.height) / 2)
}

export function readsBefore(prev: WalkTarget, next: WalkTarget): boolean {
  // 往上走、同时整个到了另一侧：是读完一列（一张卡片）换到下一列，不算乱。
  const nextColumn = next.rtl ? next.box.right <= prev.box.left : next.box.left >= prev.box.right
  if (!sameRow(prev, next)) return !nextColumn && next.box.top + next.box.bottom < prev.box.top + prev.box.bottom
  return next.rtl ? next.box.right > prev.box.right + ORDER_SLACK_PX : next.box.left < prev.box.left - ORDER_SLACK_PX
}

export function analyzeWalk({ targets, stops, ended, trap = null }: KeyboardWalkInput): CheckSummary {
  const findings: SweepFinding[] = []
  let failedCount = 0
  let notMeasuredCount = 0
  const fail = (rule: string, what: string, where: string, text: string) => {
    failedCount += 1
    if (findings.length < MAX_ITEMS) findings.push({ rule, what, where, text })
  }
  const noteUnmeasured = () => {
    notMeasuredCount += 1
  }

  if (targets.length === 0) {
    return {
      check: 'keyboard-walk',
      status: 'not-measured',
      checked: 0,
      failedCount: 0,
      notMeasuredCount: 1,
      findings: [
        {
          rule: 'keyboard-not-measured',
          what: '作用域内没有可 Tab 聚焦的可见控件（没测到，不算通过）',
          where: '#pane',
          text: '0 targets',
        },
      ],
      note: '0 focusable interactive elements found in scope',
    }
  }

  const reached = new Set(stops.map((stop) => stop.index).filter((index) => index >= 0))
  const missed = targets.filter((target) => !reached.has(target.index))
  let limitSkipped = 0

  if (trap) {
    fail('keyboard-trap', '焦点被困住，按 Tab 无法离开该区域', trap.selector, trap.actual)
    missed.forEach(() => noteUnmeasured())
  } else if (ended === 'limit') {
    limitSkipped = missed.length
    missed.forEach(() => noteUnmeasured())
    if (reached.size === 0) {
      return {
        check: 'keyboard-walk',
        status: 'not-measured',
        checked: 0,
        failedCount: 0,
        notMeasuredCount: targets.length,
        findings: [
          {
            rule: 'keyboard-not-measured',
            what: `按了 ${MAX_STOPS} 次 Tab 仍未进入作用域，0 个控件被实际测到`,
            where: '#pane',
            text: `0/${targets.length} reached`,
          },
        ],
        note: `0/${targets.length} targets reached within ${MAX_STOPS} Tab presses`,
      }
    }
    if (limitSkipped > 0 && findings.length < MAX_ITEMS) {
      findings.push({
        rule: 'keyboard-not-measured',
        what: `超过 Tab 遍历上限，${limitSkipped} 个控件未测到（不算通过）`,
        where: '#pane',
        text: `${reached.size}/${targets.length} visited before limit`,
      })
    }
  } else {
    for (const target of missed) {
      fail(
        'keyboard-unreachable',
        '可见可交互控件在整轮 Tab 遍历中无法到达',
        target.selector,
        `never received focus in ${stops.length} Tab presses`,
      )
    }
  }

  for (const stop of stops) {
    if (stop.index < 0 || stop.indicator !== null) continue
    const target = targets[stop.index]
    if (!target) continue
    if (target.hidden) noteUnmeasured()
    else {
      fail(
        'keyboard-no-focus-indicator',
        '获得焦点后自身样式没有可见焦点指示（outline/shadow/border/bg/text 均未变化）',
        stop.selector,
        'no style change on focus',
      )
    }
  }

  const ordered = stops.filter((stop) => stop.index >= 0).map((stop) => targets[stop.index])
  for (let at = 1; at < ordered.length; at += 1) {
    const prev = ordered[at - 1]
    const next = ordered[at]
    if (!prev || !next || !readsBefore(prev, next)) continue
    const where = sameRow(prev, next) ? '同行左侧' : '上方'
    fail(
      'keyboard-order',
      `焦点顺序逆着阅读方向跳到了${where}`,
      next.selector,
      `${prev.selector} (${place(prev.box)}) -> ${next.selector} (${place(next.box)})`,
    )
  }

  const checked = trap || ended === 'limit' ? reached.size : targets.length
  const status = failedCount > 0 ? 'failed' : checked === 0 || limitSkipped > 0 ? 'not-measured' : 'ok'
  return {
    check: 'keyboard-walk',
    status,
    checked,
    failedCount,
    notMeasuredCount,
    findings,
  }
}

export async function runKeyboardWalk(
  page: Page,
  options: { within?: string; maxStops?: number } = {},
): Promise<CheckSummary> {
  const within = options.within ?? '#pane'
  const maxStops = options.maxStops ?? MAX_STOPS
  const prepared = await page.evaluate(prepareWalk, { within, interactive: INTERACTIVE })
  if (prepared.noScope) {
    await page.evaluate(finishWalk).catch(() => {})
    return {
      check: 'keyboard-walk',
      status: 'not-measured',
      checked: 0,
      failedCount: 0,
      notMeasuredCount: 1,
      findings: [
        {
          rule: 'keyboard-not-measured',
          what: `作用域选择器 ${within} 未匹配到任何元素（没测到，不算通过）`,
          where: within,
          text: 'no scope match',
        },
      ],
      note: `scope selector ${within} matched no element`,
    }
  }

  if (prepared.targets.length === 0) {
    await page.evaluate(finishWalk).catch(() => {})
    return analyzeWalk({ targets: [], stops: [], ended: 'document', trap: null })
  }

  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const stops: Extract<WalkStop, { kind: 'element' }>[] = []
  const seen = new Map<string, number>()
  let ended: KeyboardWalkInput['ended'] = 'limit'
  let trap: { selector: string; actual: string } | null = null
  try {
    for (let press = 0; press < maxStops; press += 1) {
      await page.keyboard.press('Tab')
      const stop = await page.evaluate(readStop)
      if (stop.kind === 'document') {
        ended = 'document'
        break
      }
      const last = stops.at(-1)
      if (last && last.key === stop.key) {
        if (stop.tag === 'iframe') continue
        ended = 'trap'
        trap = { selector: stop.selector, actual: `Tab pressed on ${stop.selector} leaves focus on it` }
        break
      }
      const prevIdx = seen.get(stop.key)
      if (prevIdx !== undefined) {
        if (prevIdx === 0) {
          ended = 'wrap'
          break
        }
        ended = 'trap'
        const loop = stops.slice(prevIdx).map((item) => item.selector)
        trap = {
          selector: stop.selector,
          actual: `Tab cycles among ${loop.length} elements (${loop.slice(0, 4).join(', ')}${loop.length > 4 ? ', ...' : ''})`,
        }
        break
      }
      seen.set(stop.key, stops.length)
      stops.push(stop)
    }
  } finally {
    await page.evaluate(finishWalk).catch(() => {})
    await session.send('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {})
    await session.detach().catch(() => {})
    await page.bringToFront().catch(() => {})
  }
  return analyzeWalk({ targets: prepared.targets, stops, ended, trap })
}
