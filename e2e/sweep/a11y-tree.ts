// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 控件可访问名称与角色一致性检查（a11y-tree）：通过 Chrome DevTools Protocol 读取真实可访问性树
// （Accessibility.getFullAXTree）并与 DOM 事实（DOMDebugger.getEventListeners、tabindex、cursor、ARIA 状态）对齐，查四类问题：
//   - a11y-accessible-name：可被读屏到达的控件（button/link/tab/checkbox/input 等）没有可访问名称；
//   - a11y-role-generic：带点击事件、tabindex>=0 或 pointer 光标的非原生元素却只有 generic/none/presentation 角色；
//   - a11y-role-focusable：声明了控件角色（role="button" 等）但键盘无法聚焦（既未禁用也不受 aria-activedescendant 管理）；
//   - a11y-role-state：aria-expanded / aria-pressed / aria-checked / aria-selected 挂在了不支持它的角色上。
// 若作用域未匹配或可检控件为 0，一律报 a11y-not-measured（status: 'not-measured'），不算通过（#3739）。
//
// 改编自 XartLab/design-pipeline（MIT，Copyright (c) 2026，提交 d5efbc2265e0feefa29c7a5385b5459f429a6fcd，
// 2026-12-31 读取）的 skill/scripts/interaction/a11y-tree.cjs，由 Puppeteer 改写为 Playwright TypeScript；
// 完整 MIT 许可证文本见根目录 THIRD_PARTY_NOTICES.md。
import type { Page } from '@playwright/test'
import type { CheckSummary, SweepFinding } from './sweep-safety'

const MAX_ITEMS = 100
const TAG = 'data-dp-a11y'

export const NAMED_ROLES = new Set([
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'textbox',
  'searchbox',
  'combobox',
  'slider',
  'spinbutton',
  'option',
  'treeitem',
  'PopUpButton',
  'DisclosureTriangle',
])

export const WIDGET_ROLES = new Set([
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'slider',
  'spinbutton',
  'textbox',
  'searchbox',
  'combobox',
])

const GENERIC_ROLES = new Set(['generic', 'none', 'presentation', 'GenericContainer'])

export const STATE_ROLES: Record<string, readonly string[]> = {
  'aria-expanded': [
    'application',
    'button',
    'checkbox',
    'combobox',
    'gridcell',
    'link',
    'listbox',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'row',
    'rowheader',
    'columnheader',
    'switch',
    'tab',
    'treeitem',
    'DisclosureTriangle',
    'PopUpButton',
  ],
  'aria-pressed': ['button', 'PopUpButton'],
  'aria-checked': ['checkbox', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'switch', 'treeitem'],
  'aria-selected': ['gridcell', 'option', 'row', 'tab', 'columnheader', 'rowheader', 'cell'],
}

const STATE_NAMES = ['expanded', 'checked', 'pressed', 'selected', 'busy', 'disabled'] as const
const CLICK_EVENTS = new Set(['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup'])

type A11yWindow = Window & { __dpA11y?: { els: Element[] } }

export type A11yDomFact = {
  index: number
  tag: string
  role: string | null
  tabindex: number | null
  pointer: boolean
  click: boolean
  aria: string[]
  scrollable: boolean
  native: boolean
  insideControl: boolean
  holdsControl: boolean
  disabled: boolean
  managed: boolean
}

export type AxPropertyLike = {
  name: string
  value?: { value?: unknown }
}

export type AxNodeLike = {
  nodeId: string
  ignored?: boolean
  role?: { value?: unknown }
  name?: { value?: unknown }
  properties?: AxPropertyLike[]
  backendDOMNodeId?: number
}

export type A11yTreeResult = {
  accessibleName: CheckSummary
  roleMatch: CheckSummary
  findings: SweepFinding[]
}

function prepareTree(within: string): { noScope: boolean; count: number } {
  const roots = within ? [...document.querySelectorAll(within)] : [document.body]
  if (!roots.length) return { noScope: true, count: 0 }
  const els: Element[] = []
  for (const root of roots) {
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (el.hasAttribute('data-dp-a11y')) continue
      el.setAttribute('data-dp-a11y', String(els.length))
      els.push(el)
    }
  }
  const win = window as A11yWindow
  win.__dpA11y = { els }
  return { noScope: false, count: els.length }
}

function readFacts(clicks: number[]): A11yDomFact[] {
  const store = (window as A11yWindow).__dpA11y
  if (!store) return []
  const { els } = store
  const clicked = new Set(clicks)
  const NATIVE =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [contenteditable]:not([contenteditable="false"]), label'
  const CONTROL = `${NATIVE}, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="slider"], [role="combobox"], [role="textbox"]`
  const ARIA = ['aria-expanded', 'aria-pressed', 'aria-checked', 'aria-selected']
  const managers = [...document.querySelectorAll('[aria-activedescendant]')].filter((owner) => {
    const focusable = owner instanceof HTMLElement || owner instanceof SVGElement ? owner : null
    return (focusable !== null && focusable.tabIndex >= 0) || owner.hasAttribute('tabindex')
  })
  const facts: A11yDomFact[] = []
  els.forEach((el, index) => {
    if (!el.isConnected) return
    const style = getComputedStyle(el)
    const parentStyle = el.parentElement ? getComputedStyle(el.parentElement) : null
    const rawTabindex = el.getAttribute('tabindex')
    const parsedTabindex = rawTabindex !== null ? Number.parseInt(rawTabindex, 10) : null
    const tabindex = parsedTabindex !== null && !Number.isNaN(parsedTabindex) ? parsedTabindex : null
    const pointer = style.cursor === 'pointer' && parentStyle?.cursor !== 'pointer'
    const aria = ARIA.filter((name) => el.hasAttribute(name))
    const role = el.getAttribute('role')
    const click = clicked.has(index) || el.hasAttribute('onclick')
    if (!(pointer || click || (tabindex !== null && tabindex >= 0) || aria.length > 0 || role)) return
    const closest = el.parentElement?.closest(CONTROL) ?? null
    const scrollable =
      (/^(auto|scroll)$/.test(style.overflowX) && el.scrollWidth > el.clientWidth) ||
      (/^(auto|scroll)$/.test(style.overflowY) && el.scrollHeight > el.clientHeight)
    facts.push({
      index,
      tag: el.localName,
      role,
      tabindex,
      pointer,
      click,
      aria,
      scrollable,
      native: el.matches(NATIVE),
      insideControl: Boolean(closest),
      holdsControl: Boolean(el.querySelector(CONTROL)),
      disabled: el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true',
      managed: managers.some((owner) => owner !== el && owner.contains(el)),
    })
  })
  return facts
}

function describeIndices(indices: number[]): { index: number; selector: string; text: string }[] {
  const store = (window as A11yWindow).__dpA11y
  if (!store) return []
  const { els } = store
  const selectorOf = (el: Element): string => {
    if (el === document.documentElement) return 'html'
    if (el === document.body) return 'body'
    if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) return `#${CSS.escape(el.id)}`
    const parent = el.parentElement
    if (!parent) return el.localName
    const index = [...parent.children].filter((sibling) => sibling.localName === el.localName).indexOf(el) + 1
    return `${selectorOf(parent)} > ${el.localName}:nth-of-type(${index})`
  }
  return indices.map((index) => {
    const el = els[index]
    if (!el) return { index, selector: `#${index}`, text: '' }
    return {
      index,
      selector: selectorOf(el),
      text: (el.getAttribute('aria-label') || el.textContent || el.outerHTML).trim().replace(/\s+/g, ' ').slice(0, 80),
    }
  })
}

function finishTree(): void {
  for (const el of document.querySelectorAll('[data-dp-a11y]')) el.removeAttribute('data-dp-a11y')
  const win = window as A11yWindow
  delete win.__dpA11y
}

/** 无障碍树的值都是字符串、数字或布尔；别的形状照 JSON 写出来，不写成 [object Object]。 */
function plain(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function stateValue(value: unknown): string | undefined {
  if (value === true || value === 1 || value === 'true') return 'true'
  if (value === false || value === 0 || value === 'false') return 'false'
  if (value === 'mixed') return 'mixed'
  return value === undefined ? undefined : plain(value)
}

export function readAxNode(node: AxNodeLike): {
  role: string | null
  name: string
  ignored: boolean
  focusable: boolean
  states: Record<string, string | undefined>
} {
  const props = new Map((node.properties ?? []).map((property) => [property.name, property.value?.value]))
  const states: Record<string, string | undefined> = {}
  for (const name of STATE_NAMES) states[name] = stateValue(props.get(name))
  for (const name of ['busy', 'disabled']) {
    if (states[name] === undefined) states[name] = 'false'
  }
  const roleVal = node.role?.value
  return {
    role: roleVal == null ? null : plain(roleVal),
    name: plain(node.name?.value ?? ''),
    ignored: node.ignored === true,
    focusable: props.get('focusable') === true,
    states,
  }
}

type IndexedFinding = SweepFinding & { index: number }

export function analyzeA11yTree({
  axNodes,
  indexOf,
  facts,
}: {
  axNodes: AxNodeLike[]
  indexOf: Map<number, number>
  facts: A11yDomFact[]
}): {
  nameChecked: number
  nameFailedCount: number
  nameFindings: IndexedFinding[]
  roleChecked: number
  roleFailedCount: number
  roleFindings: IndexedFinding[]
} {
  let nameChecked = 0
  let nameFailedCount = 0
  const nameFindings: IndexedFinding[] = []
  let roleChecked = 0
  let roleFailedCount = 0
  const roleFindings: IndexedFinding[] = []

  const pushName = (index: number, what: string, text: string) => {
    nameFailedCount += 1
    if (nameFindings.length < MAX_ITEMS) {
      nameFindings.push({ index, rule: 'a11y-accessible-name', what, where: '', text })
    }
  }
  const pushRole = (index: number, rule: string, what: string, text: string) => {
    roleFailedCount += 1
    if (roleFindings.length < MAX_ITEMS) {
      roleFindings.push({ index, rule, what, where: '', text })
    }
  }

  const factOf = new Map(facts.map((fact) => [fact.index, fact]))
  for (const node of axNodes) {
    if (node.backendDOMNodeId === undefined || node.ignored) continue
    const index = indexOf.get(node.backendDOMNodeId)
    if (index === undefined) continue
    const read = readAxNode(node)
    if (read.role !== null && NAMED_ROLES.has(read.role)) {
      nameChecked += 1
      if (!read.name.trim()) {
        pushName(index, `可访问角色 ${read.role} 缺少可访问名称（屏幕阅读器读不到用途）`, `role=${read.role}`)
      }
    }
    const fact = factOf.get(index)
    if (!fact) continue
    roleChecked += 1
    if (read.role !== null && GENERIC_ROLES.has(read.role) && !fact.native && !fact.insideControl) {
      const how: string[] = []
      if (fact.click && !fact.holdsControl) how.push('click 监听')
      if (fact.tabindex !== null && fact.tabindex >= 0 && !fact.scrollable) how.push(`tabindex="${fact.tabindex}"`)
      if (fact.pointer && !fact.holdsControl) how.push('cursor: pointer')
      if (how.length > 0) {
        pushRole(
          index,
          'a11y-role-generic',
          `<${fact.tag}> 带 ${how.join('、')}，但可访问角色仍是 ${read.role}（缺少控件语义）`,
          `<${fact.tag}> role=${read.role}`,
        )
      }
    }
    if (
      read.role !== null &&
      WIDGET_ROLES.has(read.role) &&
      !fact.native &&
      !read.focusable &&
      !fact.disabled &&
      !fact.managed &&
      read.states.disabled !== 'true'
    ) {
      pushRole(
        index,
        'a11y-role-focusable',
        `<${fact.tag}> 声明了 role="${read.role}" 但无法获得键盘焦点`,
        `<${fact.tag}> role=${read.role}`,
      )
    }
    for (const ariaName of fact.aria) {
      const allowed = STATE_ROLES[ariaName]
      if (allowed && read.role !== null && allowed.includes(read.role)) continue
      pushRole(
        index,
        'a11y-role-state',
        `${ariaName} 挂在角色 ${read.role ?? 'null'} 的 <${fact.tag}> 上，读屏不会暴露该状态`,
        `${ariaName} on role=${read.role ?? 'null'}`,
      )
    }
  }

  return { nameChecked, nameFailedCount, nameFindings, roleChecked, roleFailedCount, roleFindings }
}

function buildSummary(
  check: string,
  checked: number,
  failedCount: number,
  findings: SweepFinding[],
  within: string,
  emptyLabel: string,
): CheckSummary {
  if (checked === 0) {
    return {
      check,
      status: 'not-measured',
      checked: 0,
      failedCount: 0,
      notMeasuredCount: 1,
      findings: [
        {
          rule: 'a11y-not-measured',
          what: `${emptyLabel}（没测到，不算通过）`,
          where: within,
          text: `${check}: 0 checked`,
        },
      ],
      note: `${check}: 0 elements checked in ${within}`,
    }
  }
  return {
    check,
    status: failedCount > 0 ? 'failed' : 'ok',
    checked,
    failedCount,
    notMeasuredCount: 0,
    findings,
  }
}

export async function runA11yTree(page: Page, options: { within?: string } = {}): Promise<A11yTreeResult> {
  const within = options.within ?? '#pane'
  const prepared = await page.evaluate(prepareTree, within)
  if (prepared.noScope) {
    await page.evaluate(finishTree).catch(() => {})
    const noScopeFinding: SweepFinding = {
      rule: 'a11y-not-measured',
      what: `作用域选择器 ${within} 未匹配到任何元素（没测到，不算通过）`,
      where: within,
      text: 'no scope match',
    }
    const accessibleName: CheckSummary = {
      check: 'a11y-accessible-name',
      status: 'not-measured',
      checked: 0,
      failedCount: 0,
      notMeasuredCount: 1,
      findings: [noScopeFinding],
      note: `scope selector ${within} matched no element`,
    }
    const roleMatch: CheckSummary = {
      check: 'a11y-role-match',
      status: 'not-measured',
      checked: 0,
      failedCount: 0,
      notMeasuredCount: 1,
      findings: [noScopeFinding],
      note: `scope selector ${within} matched no element`,
    }
    return { accessibleName, roleMatch, findings: [noScopeFinding] }
  }

  const session = await page.context().newCDPSession(page)
  try {
    await session.send('DOM.enable')
    await session.send('Accessibility.enable')
    const { nodes: domNodes } = await session.send('DOM.getFlattenedDocument', { depth: -1, pierce: true })
    const indexOf = new Map<number, number>()
    for (const node of domNodes) {
      const attributes = node.attributes ?? []
      const at = attributes.indexOf(TAG)
      if (at >= 0 && at % 2 === 0 && attributes[at + 1] !== undefined) {
        indexOf.set(node.backendNodeId, Number(attributes[at + 1]))
      }
    }
    const { nodes: axNodes } = await session.send('Accessibility.getFullAXTree')
    const { result } = await session.send('Runtime.evaluate', { expression: 'document.body' })
    const listenerResp = result.objectId
      ? await session.send('DOMDebugger.getEventListeners', { objectId: result.objectId, depth: -1, pierce: true })
      : { listeners: [] }
    const clicks = [
      ...new Set(
        listenerResp.listeners
          .filter((listener) => CLICK_EVENTS.has(listener.type))
          .map((listener) => (listener.backendNodeId !== undefined ? indexOf.get(listener.backendNodeId) : undefined))
          .filter((index): index is number => index !== undefined),
      ),
    ]
    const facts = await page.evaluate(readFacts, clicks)
    const analyzed = analyzeA11yTree({ axNodes, indexOf, facts })
    const allIndexed = [...analyzed.nameFindings, ...analyzed.roleFindings]
    const indices = [...new Set(allIndexed.map((item) => item.index))]
    const described = indices.length > 0 ? await page.evaluate(describeIndices, indices) : []
    const metaByIndex = new Map(described.map((item) => [item.index, item]))

    const materialize = (list: IndexedFinding[]): SweepFinding[] =>
      list.map(({ index, rule, what, text }) => {
        const meta = metaByIndex.get(index)
        return {
          rule,
          what,
          where: meta?.selector ?? `#${index}`,
          text: meta?.text ? `${text} | ${meta.text}`.slice(0, 120) : text,
        }
      })

    const nameFindings = materialize(analyzed.nameFindings)
    const roleFindings = materialize(analyzed.roleFindings)
    const accessibleName = buildSummary(
      'a11y-accessible-name',
      analyzed.nameChecked,
      analyzed.nameFailedCount,
      nameFindings,
      within,
      '作用域内没有带可访问名称角色的控件',
    )
    const roleMatch = buildSummary(
      'a11y-role-match',
      analyzed.roleChecked,
      analyzed.roleFailedCount,
      roleFindings,
      within,
      '作用域内没有可核对角色一致性的交互元素',
    )
    return {
      accessibleName,
      roleMatch,
      findings: [...accessibleName.findings, ...roleMatch.findings],
    }
  } finally {
    await page.evaluate(finishTree).catch(() => {})
    await session.send('Accessibility.disable').catch(() => {})
    await session.detach().catch(() => {})
  }
}
