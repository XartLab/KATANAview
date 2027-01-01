// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import type { PanelAction } from '../types'

// 图上的对象（照 TradingView 的 Object tree）：每张图把自己的数据源、比较品种、指标、绘图写成一份行表登在这里，
// 对象树面板和图表自己的对象树对话框都读它。面板之间不互相引入（.dependency-cruiser.cjs），所以图表的名字、说明由图表自己算好再登记。
// 指标与比较品种在面板配置里，改它们照常走 panelAction；绘图按品种存在面板里（#694），改绘图走图表登记的 drawings 回调，由图表换进绘图层再存回去。
// 这是同一个窗口里的运行状态：图表没在显示（没挂上）时查不到；弹出窗口里的图各登记在自己的窗口里。

export type ChartObjectSection = 'source' | 'compare' | 'indicator' | 'drawing'

export type ChartObjectRow = {
  /** 图层 id（比较品种、指标）、绘图 id；数据源是 'source'。 */
  id: string
  section: ChartObjectSection
  /** 独立副图的图层编号；省略时属于主图。 */
  paneId?: string
  name: string
  note?: string
  hidden: boolean
  /** 只有绘图能单独锁定。 */
  locked: boolean
  /** 绘图所在的分组名（照 TradingView 对象树的分组，#896）；不在组里没有。 */
  group?: string
}

/** 对象树里一个绘图分组上的动作（按组名找组员）。 */
export type ChartGroupOps = {
  /** 在图上选中组里全部绘图。 */
  select(name: string): void
  /** 整组隐藏 / 显示、锁定 / 解锁。 */
  patch(name: string, patch: { hidden?: boolean; locked?: boolean }): void
  /** 删掉组里没锁定的绘图（图上开着「锁定全部绘图」时不删）。 */
  remove(name: string): void
  /** 现在能不能整组删（「锁定全部绘图」开着时不能）：组名一行的移除按钮据此灰掉。 */
  canRemove(): boolean
  /** 改组名；留空、没变、跟别的组撞名返回 false，不改。 */
  rename(from: string, to: string): boolean
  /** 解散：组员留在图上，不再成组。 */
  dissolve(name: string): void
}

export type ChartDrawingOps = {
  patch(id: string, patch: { hidden?: boolean; locked?: boolean }): void
  remove(id: string): void
  /** 在图上选中它（照 TradingView 对象树里点一行）。 */
  select(id: string): void
  groups: ChartGroupOps
}

export type ChartObjects = { rows: readonly ChartObjectRow[]; drawings: ChartDrawingOps }

/** 对象树一行上的动作（kit/ObjectTreeList 画按钮）。 */
export type ObjectTreeHandlers = {
  onHidden: (row: ChartObjectRow) => void
  onLocked: (row: ChartObjectRow) => void
  onRemove: (row: ChartObjectRow) => void
  onSelect: (row: ChartObjectRow, additive?: boolean) => void
  selectedIds?: readonly string[]
  /** 打开图表、图层或绘图的设置；未注册时不显示入口。 */
  onSettings?: (row: ChartObjectRow) => void
  /** 绘图分组标题行上的动作。 */
  groups: ChartGroupOps
}

/** 指标与比较品种是面板配置里的图层，经 layer（那张图的 dispatch 或 panelAction）改；绘图经图表登记的回调改。 */
export function objectTreeHandlers(
  layer: (action: PanelAction) => unknown,
  drawings: ChartDrawingOps,
): ObjectTreeHandlers {
  return {
    onHidden: (row) =>
      row.section === 'drawing'
        ? drawings.patch(row.id, { hidden: !row.hidden })
        : layer({ type: 'layer', id: row.id, hidden: !row.hidden }),
    onLocked: (row) => drawings.patch(row.id, { locked: !row.locked }),
    onRemove: (row) =>
      row.section === 'drawing' ? drawings.remove(row.id) : layer({ type: 'layer', id: row.id, remove: true }),
    onSelect: (row) => drawings.select(row.id),
    groups: drawings.groups,
  }
}

let objects: ReadonlyMap<string, ChartObjects> = new Map()
const listeners = new Set<() => void>()

/** 图表登记（或更新）自己的对象；null 是撤掉（图表卸下了）。 */
export function publishChartObjects(widgetId: string, value: ChartObjects | null): void {
  const next = new Map(objects)
  if (value) next.set(widgetId, value)
  else if (!next.delete(widgetId)) return
  objects = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const snapshot = () => objects

/** 订阅整张登记表（任何一张图的对象变了都重渲染）。 */
export function useChartObjectsMap(): ReadonlyMap<string, ChartObjects> {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export function useChartObjects(widgetId: string | null): ChartObjects | null {
  const map = useChartObjectsMap()
  return widgetId === null ? null : (map.get(widgetId) ?? null)
}
