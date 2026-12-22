// SPDX-License-Identifier: AGPL-3.0-only
import { MAX_COMPARE } from '../../panels/kit/compare-link'
import type { PanelInstance } from '../../panels/kit/types'
import type { WorkspaceLayout, WorkspacePane } from '../model'
import type { SplitNode } from '../pane/split-tree'

// 多股对比（复盘吧 Z97「多股联动」，#3005）一键排版的纯逻辑：几只股票排几列几行、每只一格（上日 K、下分时），搭成一棵普通的分割树。
// 搭出来就是普通工作区：格子能拖、能改比例、能存成我的模板。复盘吧的多股联动是固定排版（84x.cn/t/duogu，2026-11-12 读对齐表的记录）；
// TSP 一次只看一只（frontend/src/components/StockPanel.tsx：日 K 与分时成对，宽屏左右 1.3 : 1、窄了上下叠，提交 2fcd397，MIT，只看思路）。
// 多只同屏时每只分到的宽度只有窄屏那么宽，所以照它窄屏的摆法：一只一格，日 K 在上、分时在下。
// 不碰引擎、DOM 和存储，单测在 compare-layout.test.ts；用在 store.ts 的 openCompare。

/** 一只股票那一格里日 K 占的高度比例：上下对半（分时要看清午休两边的走势，日 K 要看得出几个月的形态，两边一样重；体验值，没有出处）。 */
export const DAILY_SHARE = 0.5

/**
 * 输入的代码清一遍：去掉空的、重复的（保持先后），只留前 MAX_COMPARE 只。dropped 是多出来没放进去的只数（界面上要说）。
 */
export function compareSymbols(input: readonly string[]): { symbols: string[]; dropped: number } {
  const seen = new Set<string>()
  const all: string[] = []
  for (const raw of input) {
    const symbol = raw.trim()
    if (symbol === '' || seen.has(symbol)) continue
    seen.add(symbol)
    all.push(symbol)
  }
  return { symbols: all.slice(0, MAX_COMPARE), dropped: Math.max(0, all.length - MAX_COMPARE) }
}

/**
 * n 只排成几行、每行几只。规则：3 只以内排一行（每只一列，屏幕横着宽，一行放得下三列 K 线）；4 只以上排两行，每行 ⌈n/2⌉ 列，
 * 第二行放剩下的（奇数时第二行少一只，那一行的格子按自己的只数等分整行宽，不留空格）。
 * 为什么最多两行：每只一格里还要上下再分日 K 与分时，三行就是六层图，900 高的屏每张图不到 150 像素，K 线挤成一条（推导：900 ÷ 6）。
 * 10 只是两行各 5 列，1600 宽下每列约 320 像素，放得下几十根日 K。
 */
export function compareGrid(n: number): number[] {
  const count = Math.max(0, Math.min(MAX_COMPARE, Math.floor(n)))
  if (count === 0) return []
  if (count <= 3) return [count]
  const first = Math.ceil(count / 2)
  return [first, count - first]
}

/** 一只股票的那两张图：role 说是日 K 还是分时，index 是第几只（从 0 数，阅读顺序）。 */
export type CompareRole = 'daily' | 'intraday'

/** k 份等分：一串二分，第一刀切下 1/k，剩下的再切（比例全是等分，拖动后「恢复默认比例」也回到等分）。 */
function evenly(axis: 'row' | 'column', nodes: readonly SplitNode[]): SplitNode {
  if (nodes.length === 1) return nodes[0]
  const ratio = 1 / nodes.length
  return {
    kind: 'split',
    axis,
    ratio,
    defaultRatio: ratio,
    children: [nodes[0], evenly(axis, nodes.slice(1))],
  }
}

/**
 * 搭出多股对比的布局：每只一格（上下分：日 K 在上、分时在下），按 compareGrid 排成行列。make 新建那一张图（设置、联动组、品种由调用方给）。
 * 格子编号 p1、p2… 照阅读顺序（同 workspace-spec.ts 的 buildLayout），第一只的日 K 是焦点。
 */
export function buildCompareLayout(
  symbols: readonly string[],
  make: (role: CompareRole, symbol: string, index: number) => PanelInstance,
): WorkspaceLayout {
  const rows = compareGrid(symbols.length)
  if (rows.length === 0) throw new Error('buildCompareLayout: no symbols')
  const panes: WorkspacePane[] = []
  const pane = (instance: PanelInstance): SplitNode => {
    const id = `p${panes.length + 1}`
    panes.push({ id, widgets: [instance], activeWidgetIndex: 0 })
    return { kind: 'pane', instanceId: id }
  }
  let next = 0
  const rowNodes = rows.map((count) =>
    evenly(
      'row',
      Array.from({ length: count }, () => {
        const index = next++
        const symbol = symbols[index]
        const daily = pane(make('daily', symbol, index))
        const intraday = pane(make('intraday', symbol, index))
        return {
          kind: 'split',
          axis: 'column',
          ratio: DAILY_SHARE,
          defaultRatio: DAILY_SHARE,
          children: [daily, intraday],
        } satisfies SplitNode
      }),
    ),
  )
  return { panes, tree: evenly('column', rowNodes), focusedPaneId: panes[0].id, maximizedPaneId: null }
}
