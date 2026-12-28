// SPDX-License-Identifier: AGPL-3.0-only
import type { Drawing } from '@katanaview/chart'
import type { Layer, PanelAction, PanelInstance, Settings } from '../../panels/kit/types'

// 图表的撤销与重做（#696）：每个面板一份历史，记在控制器的 panelAction 这一层（界面与 window.katana 共用的入口）。
// 参照：
// - VS Code 的 UndoRedoService（src/vs/platform/undoRedo/common/undoRedoService.ts 的 ResourceEditStack，2026-10-26 读自 main）：
//   按资源分开的 _past / _future 两个栈，pushElement 记新的一步时清掉 _future，撤销把一项从 _past 挪到 _future；
// - TradingView：顶栏有撤销、重做按钮，Ctrl+Z / Ctrl+Y；画图、指标、图表样式能撤销，换品种、换周期不进历史（票 #696 的范围；
//   Charting Library 的 UndoRedoState 接口页是脚本渲染，本次没读到正文，细节待核对）。
// 这里每一项记的是「改之前的那一部分」（快照，不是命令）：设置、图层、某个品种的画图三种，撤销时把眼下那一部分存进重做，再换回去。
// 连着改同一个设置（拖滑块、拖颜色）一秒内算一步，留最早的「改之前」，免得拖一下要撤几十次。

/** 一步可撤销的改动：改之前那一部分的样子。settings 的 keep 是不进历史的键（带同步通道的设置：周期、板块、交易日），换回时留眼下的值。 */
export type UndoEntry =
  | { type: 'settings'; settings: Settings; keep: readonly string[] }
  | { type: 'layers'; layers: readonly Layer[] }
  | { type: 'drawings'; symbol: string; drawings: readonly Drawing[] }

/** 一份撤销历史；E 是一步记的东西（面板的是 UndoEntry，工作区布局的见 layout-history.ts，#2278）。 */
export type History<E = UndoEntry> = { undo: E[]; redo: E[]; last: { key: string; at: number } | null }

export const EMPTY_HISTORY: History = { undo: [], redo: [], last: null }

const LIMIT = 100
const MERGE_MS = 1000

/** 这个动作进不进历史；进的话记改之前的哪一部分、按什么键合并（空串不合并）。keep 是不进历史的设置键（带同步通道的周期、板块、交易日）。 */
export function entryFor(
  action: PanelAction,
  before: PanelInstance,
  keep: readonly string[],
): { entry: UndoEntry; key: string } | null {
  switch (action.type) {
    case 'set':
      if (keep.includes(action.key)) return null
      return { entry: { type: 'settings', settings: before.config.settings, keep }, key: `set:${action.key}` }
    case 'resetTab':
      return { entry: { type: 'settings', settings: before.config.settings, keep }, key: '' }
    case 'layer':
      return { entry: { type: 'layers', layers: before.config.layers }, key: action.params ? `layer:${action.id}` : '' }
    case 'addLayer':
    case 'moveLayer':
    case 'clearLayers':
      return { entry: { type: 'layers', layers: before.config.layers }, key: '' }
    case 'indicatorTemplate':
      // 套用模板换掉这张图的指标，算一步；存、删改的是个人偏好，不进这张图的历史
      return action.op === 'apply' ? { entry: { type: 'layers', layers: before.config.layers }, key: '' } : null
    case 'drawings': {
      const symbol = action.symbol.trim()
      return { entry: { type: 'drawings', symbol, drawings: before.drawings?.[symbol] ?? [] }, key: '' }
    }
    default:
      return null
  }
}

/** entry 管的那一部分眼下的样子（撤销时存进重做，重做时存进撤销）。 */
export function current(entry: UndoEntry, widget: PanelInstance): UndoEntry {
  switch (entry.type) {
    case 'settings':
      return { ...entry, settings: widget.config.settings }
    case 'layers':
      return { type: 'layers', layers: widget.config.layers }
    case 'drawings':
      return { type: 'drawings', symbol: entry.symbol, drawings: widget.drawings?.[entry.symbol] ?? [] }
  }
}

/** 动作真的改了这一部分没有（没改的不记：选了已经是这个值的设置、没动的画图）。 */
export function differs(entry: UndoEntry, widget: PanelInstance): boolean {
  const now = current(entry, widget)
  switch (entry.type) {
    case 'settings':
      return now.type === 'settings' && now.settings !== entry.settings
    case 'layers':
      return now.type === 'layers' && now.layers !== entry.layers
    case 'drawings':
      return (
        now.type === 'drawings' &&
        (now.drawings.length > 0 || entry.drawings.length > 0) &&
        now.drawings !== entry.drawings
      )
  }
}

/** 记一步：同一个键在一秒内连着改算一步（留最早的「改之前」）；做了新的改动就清掉重做。limit 是最多留几步。 */
export function record<E>(history: History<E>, entry: E, key: string, now: number, limit = LIMIT): History<E> {
  const merge = key !== '' && history.last?.key === key && now - history.last.at < MERGE_MS && history.undo.length > 0
  return {
    undo: merge ? history.undo : [...history.undo, entry].slice(-limit),
    redo: [],
    last: key ? { key, at: now } : null,
  }
}

/** 撤销或重做一步：拿出要换回的那一项，眼下的样子存进另一个栈。没有可撤的返回 null。 */
export function step(
  history: History,
  direction: 'undo' | 'redo',
  widget: PanelInstance,
): { history: History; entry: UndoEntry } | null {
  const from = direction === 'undo' ? history.undo : history.redo
  const entry = from.at(-1)
  if (!entry) return null
  const back = current(entry, widget)
  const rest = from.slice(0, -1)
  return {
    entry,
    history:
      direction === 'undo'
        ? { undo: rest, redo: [...history.redo, back], last: null }
        : { undo: [...history.undo, back].slice(-LIMIT), redo: rest, last: null },
  }
}

/** 换回设置时：keep 里的键（带同步通道的周期、板块、交易日）留眼下的值，其余换成记下的。 */
export function restoredSettings(entry: Extract<UndoEntry, { type: 'settings' }>, now: Settings): Settings {
  const next: Settings = { ...entry.settings }
  for (const key of entry.keep) {
    if (key in now) next[key] = now[key]
    else delete next[key]
  }
  return next
}
