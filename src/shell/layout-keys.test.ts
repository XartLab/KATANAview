// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../i18n/i18n'
import type { PanelInstance } from '../panels/kit/types'
import { PaneFrame } from '../workspace/PaneFrame'
import { layoutKeyStep } from './layout-keys'

// 布局撤销的键按焦点分（#2278）：图表里留给图表，输入框、菜单、对话框里不拦，别处撤布局。

/** 假的事件目标：closest 的选择器里有 hits 里写的片段时算命中。 */
const target = (hits: string[] = [], tagName = 'DIV') => ({
  tagName,
  closest: (selector: string) => (hits.some((hit) => selector.includes(hit)) ? {} : null),
})
const key = (
  init: Partial<{ key: string; code: string; ctrlKey: boolean; shiftKey: boolean; metaKey: boolean }>,
  on: unknown = target(),
  defaultPrevented = false,
) => ({
  key: 'z',
  code: 'KeyZ',
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...init,
  target: on as EventTarget,
  defaultPrevented,
})

describe('布局撤销的键', () => {
  it('焦点在别处：Ctrl+Z 撤销，Ctrl+Y、Ctrl+Shift+Z 重做', () => {
    expect(layoutKeyStep(key({ ctrlKey: true }), 'windows')).toBe('undo')
    expect(layoutKeyStep(key({ ctrlKey: true, key: 'y', code: 'KeyY' }), 'windows')).toBe('redo')
    expect(layoutKeyStep(key({ ctrlKey: true, shiftKey: true, key: 'Z' }), 'windows')).toBe('redo')
    expect(layoutKeyStep(key({ metaKey: true }), 'mac')).toBe('undo')
  })

  it('焦点在图表、菜单、对话框、输入框里，或别处已经办过：不归布局', () => {
    expect(layoutKeyStep(key({ ctrlKey: true }, target(['.kc-chart'])), 'windows')).toBeNull()
    // 图表工具栏在格子标题栏里、不在 .kc-chart 里面：按格子里有没有图表算（#2283 审查）
    expect(layoutKeyStep(key({ ctrlKey: true }, target(['.kc-pane:has(.kc-chart)'])), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true }, target(['[role="dialog"]'])), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true }, target(['[role="menu"]'])), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true }, target([], 'INPUT')), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true }, target(), true), 'windows')).toBeNull()
  })

  it('不是撤销的键不管', () => {
    expect(layoutKeyStep(key({}), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true, key: 'k', code: 'KeyK' }), 'windows')).toBeNull()
  })
})

// 上面的假 closest 只看选择器字符串，测不出焦点在 DOM 里的位置（#2283 审查：工具栏在格子标题栏里、不在 .kc-chart 里面）。
// 这里渲染真的 PaneFrame，把 react-dom/server 的输出读成一棵小树，closest 沿真的祖先链按选择器找。
// 选择器只认这里用得到的几种写法（类、属性、标签、:not()、:has()），认不出的直接报错，不静默放过。

type Node = { tagName: string; attrs: Map<string, string>; parent: Node | null; children: Node[] }

function parseMarkup(html: string): Node {
  const root: Node = { tagName: '#ROOT', attrs: new Map(), parent: null, children: [] }
  let at = root
  for (const [, close, tag, rest, self] of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g)) {
    if (close) {
      at = at.parent ?? root
      continue
    }
    const attrs = new Map(
      [...rest.matchAll(/([^\s=/]+)(?:="([^"]*)")?/g)].map(([, name, value]) => [name, value ?? '']),
    )
    const node: Node = { tagName: tag.toUpperCase(), attrs, parent: at, children: [] }
    at.children.push(node)
    if (!self) at = node
  }
  return root
}

/** 按顶层的逗号切开（括号里的不切）。 */
function splitList(selector: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < selector.length; i++) {
    if (selector[i] === '(') depth++
    else if (selector[i] === ')') depth--
    else if (selector[i] === ',' && depth === 0) {
      parts.push(selector.slice(start, i).trim())
      start = i + 1
    }
  }
  return [...parts, selector.slice(start).trim()]
}

const descendants = (node: Node): Node[] => node.children.flatMap((child) => [child, ...descendants(child)])

function matches(node: Node, selector: string): boolean {
  return splitList(selector).some((compound) => matchesCompound(node, compound))
}

function matchesCompound(node: Node, compound: string): boolean {
  let rest = compound
  while (rest !== '') {
    const cls = /^\.([\w-]+)/.exec(rest)
    const attr = /^\[([\w-]+)(?:="([^"]*)")?\]/.exec(rest)
    const pseudo = /^:(not|has)\(/.exec(rest)
    const tag = /^[a-z][\w-]*/i.exec(rest)
    if (cls) {
      if (!(node.attrs.get('class') ?? '').split(/\s+/).includes(cls[1])) return false
      rest = rest.slice(cls[0].length)
    } else if (attr) {
      const value = node.attrs.get(attr[1])
      if (value === undefined || (attr[2] !== undefined && value !== attr[2])) return false
      rest = rest.slice(attr[0].length)
    } else if (pseudo) {
      let depth = 1
      let end = pseudo[0].length
      for (; depth > 0; end++) depth += rest[end] === '(' ? 1 : rest[end] === ')' ? -1 : 0
      const inner = rest.slice(pseudo[0].length, end - 1)
      const hit = pseudo[1] === 'has' ? descendants(node).some((item) => matches(item, inner)) : !matches(node, inner)
      if (!hit) return false
      rest = rest.slice(end)
    } else if (tag) {
      if (node.tagName !== tag[0].toUpperCase()) return false
      rest = rest.slice(tag[0].length)
    } else throw new Error(`测试里的选择器认不出：${compound}`)
  }
  return true
}

/** 当事件目标用：closest 跟浏览器一样从自己起往上找。 */
const element = (node: Node) => ({
  tagName: node.tagName,
  closest: (selector: string) => {
    for (let at: Node | null = node; at && at.tagName !== '#ROOT'; at = at.parent) if (matches(at, selector)) return at
    return null
  },
})

const instance = (kind: string): PanelInstance => ({
  id: `w-${kind}`,
  kind,
  symbol: null,
  group: null,
  config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
})

/** 一个格子：标题栏里放一个工具栏按钮（图表的周期、指标按钮就在这里），主体是 body。 */
function pane(kind: string, body: ReactNode) {
  const noop = () => {}
  const closed = () => true
  const html = renderToStaticMarkup(
    createElement(
      I18nProvider,
      { i18n },
      createElement(
        PaneFrame,
        {
          widgets: [instance(kind)],
          activeWidgetIndex: 0,
          position: 1,
          catalog: [],
          focused: true,
          maximized: false,
          canMaximize: true,
          canClose: true,
          canClone: true,
          canMove: { left: false, right: false, up: false, down: false },
          canOpen: true,
          hasOtherPanes: true,
          canMerge: { left: false, right: false, up: false, down: false },
          toolbar: createElement('button', { type: 'button', 'data-probe': 'toolbar' }, '5m'),
          actions: {
            onFocus: noop,
            onChoose: noop,
            onSelectTab: noop,
            onCloseTab: closed,
            onMoveTab: closed,
            onMaximize: noop,
            onClose: closed,
            onRename: noop,
            onReplace: noop,
            onClone: noop,
            onMove: noop,
            onOpen: noop,
            onCloseOthers: noop,
            onCloseAll: noop,
            onVerify: noop,
            onPresentArea: noop,
            onSplit: noop,
            onMerge: noop,
          },
        },
        body,
      ),
    ),
  )
  const all = descendants(parseMarkup(html))
  const find = (selector: string) => {
    const node = all.find((item) => matches(item, selector))
    if (!node) throw new Error(`格子里没有 ${selector}`)
    return element(node)
  }
  return { toolbarButton: find('[data-probe="toolbar"]'), body: find('[data-probe="body"]') }
}

describe('布局撤销的键：按真的格子结构判断焦点（#2283 审查）', () => {
  // 图表主体的根是 .kc-chart（ChartBody.tsx），这里用同样的类代替整个图表。
  const chart = pane('chart', createElement('div', { className: 'kc-chart', 'data-probe': 'body', tabIndex: 0 }))
  const orders = pane('orders', createElement('div', { className: 'kc-orders', 'data-probe': 'body', tabIndex: 0 }))

  it('图表的工具栏在格子标题栏里，不在 .kc-chart 里面', () => {
    expect(chart.toolbarButton.closest('.kc-chart')).toBeNull()
  })

  it('焦点在图表格子的工具栏按钮或绘图区上：Ctrl+Z 不撤布局', () => {
    expect(layoutKeyStep(key({ ctrlKey: true }, chart.toolbarButton), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true, key: 'y', code: 'KeyY' }, chart.toolbarButton), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true }, chart.body), 'windows')).toBeNull()
  })

  it('别的面板格子里同样位置的工具栏按钮：照旧撤布局', () => {
    expect(layoutKeyStep(key({ ctrlKey: true }, orders.toolbarButton), 'windows')).toBe('undo')
    expect(layoutKeyStep(key({ ctrlKey: true }, orders.body), 'windows')).toBe('undo')
  })
})
