// SPDX-License-Identifier: AGPL-3.0-only
import type { PaneInfo } from '../model/panes'
import type { ButtonsMode, ChartColors } from '../model/types'
import { BUTTON, createButton, createGroup, ICONS, paintGroup, setLabel, showGroup } from './button-kit'

// 窗格按钮（照 TradingView 的 Canvas › Buttons 与「How to collapse separate panes?」，2026-10-10 读自帮助中心：
// 「Pane buttons allow you to manage chart panes — move them up and down, collapse, maximize, and remove them.」
// 折叠的按钮在每个窗格的右上角）：每个副图右上角一排四个——上移、下移、折叠 / 展开、最大化 / 还原；显示方式总是 / 悬停 / 隐藏，
// 悬停时指针在哪一格就显示哪一格的。删除不做：图例上已经有「移除」。主图没有窗格按钮（它不能移动、折叠，最大化别的格时跟着收起）。
// 帮助页没写按钮的样子和细条多高，按钮的样子跟导航按钮一样，细条高度见 model/panes.ts。「隐藏」时按钮不在 DOM 里。

/** 按钮组（20px 的按钮 + 2px 内边距 + 1px 边框 = 26px）离窗格顶边、离价格轴各几像素：顶边 1px 让它放得进 28px 的细条，并跟一行图例对齐。 */
const INSET = { top: 1, right: 6 }

export type PaneButtonActions = {
  move(id: string, delta: -1 | 1): void
  collapse(id: string): void
  maximize(id: string): void
  /** 指针移到按钮上（外面藏起十字线）。 */
  enter(): void
}

export type PaneButtonsState = {
  mode: ButtonsMode
  /** 全部窗格（主图在前）。 */
  panes: readonly PaneInfo[]
  /** 指针在哪一格上（窗格 id）；不在图上是 null。 */
  hover: string | null
  /** 价格轴宽（按钮组贴在它左边）。 */
  axisWidth: number
}

export type PaneButtons = {
  paint(colors: ChartColors): void
  sync(state: PaneButtonsState): void
  dispose(): void
}

type Row = {
  group: HTMLDivElement
  up: HTMLButtonElement
  down: HTMLButtonElement
  collapse: HTMLButtonElement
  maximize: HTMLButtonElement
  /** 上次摆的状态（变了才重写图标与提示）。 */
  shape: string
}

export function createPaneButtons(root: HTMLElement, actions: PaneButtonActions): PaneButtons {
  const rows = new Map<string, Row>()
  let colors: ChartColors | null = null

  function build(id: string): Row {
    const group = createGroup('窗格按钮')
    group.dataset.pane = id
    const button = (svg: string, run: () => void) => {
      const element = createButton('', svg, BUTTON.pane, run, actions.enter)
      group.append(element)
      return element
    }
    const row: Row = {
      group,
      up: button(ICONS.moveUp, () => actions.move(id, -1)),
      down: button(ICONS.moveDown, () => actions.move(id, 1)),
      collapse: button(ICONS.collapse, () => actions.collapse(id)),
      maximize: button(ICONS.maximize, () => actions.maximize(id)),
      shape: '',
    }
    group.style.transform = 'translateX(-100%)'
    root.append(group)
    if (colors) paintGroup(group, colors)
    return row
  }

  function describe(row: Row, pane: PaneInfo, first: boolean, last: boolean) {
    const shape = `${first}:${last}:${pane.collapsed}:${pane.maximized}`
    if (shape === row.shape) return
    row.shape = shape
    const set = (button: HTMLButtonElement, label: string, svg: string, disabled = false) => {
      setLabel(button, label)
      button.innerHTML = svg
      button.disabled = disabled
      button.style.opacity = disabled ? '0.35' : '1'
      button.style.cursor = disabled ? 'default' : 'pointer'
    }
    set(row.up, '上移窗格', ICONS.moveUp, first)
    set(row.down, '下移窗格', ICONS.moveDown, last)
    set(row.collapse, pane.collapsed ? '展开窗格' : '折叠窗格', pane.collapsed ? ICONS.expand : ICONS.collapse)
    set(row.maximize, pane.maximized ? '还原窗格' : '最大化窗格', pane.maximized ? ICONS.restore : ICONS.maximize)
  }

  function clear() {
    for (const row of rows.values()) row.group.remove()
    rows.clear()
  }

  return {
    paint(next) {
      colors = next
      for (const row of rows.values()) paintGroup(row.group, next)
    },
    sync({ mode, panes, hover, axisWidth }) {
      if (mode === 'hidden') {
        clear()
        return
      }
      const subs = panes.slice(1)
      for (const [id, row] of rows)
        if (!subs.some((pane) => pane.id === id)) {
          row.group.remove()
          rows.delete(id)
        }
      subs.forEach((pane, index) => {
        let row = rows.get(pane.id)
        if (!row) {
          row = build(pane.id)
          rows.set(pane.id, row)
        }
        describe(row, pane, index === 0, index === subs.length - 1)
        row.group.style.top = `${pane.top + INSET.top}px`
        row.group.style.left = `calc(100% - ${axisWidth + INSET.right}px)`
        showGroup(row.group, mode === 'always' || hover === pane.id)
      })
    },
    dispose: clear,
  }
}
