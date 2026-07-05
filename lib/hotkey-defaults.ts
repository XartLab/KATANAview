// 默认热键绑定种子（issue #20）——把 lib/risk-gate.ts 已有的 14 项交易类热键默认键位
// "结构化"进 HotkeyRegistry（不重复定义键位常量，直接消费 DEFAULT_TRADING_HOTKEYS 作为唯一事实源），
// 并补上非交易类默认绑定（面板切换/工作区切换/主题/GO bar 唤起/回放控制/重置布局），
// 满足 issue #20 验收标准"非交易热键真机可用 >= 6 个"。
//
// 边界：本文件只产出 HotkeyBinding[] 数据，不做任何 window 接线——接线在
// components/terminal/use-hotkeys.ts（薄 React hook）。

import { DEFAULT_TRADING_HOTKEYS, type TradingHotkeyAction } from './risk-gate'
import type { HotkeyBinding } from './hotkey-registry'

const TRADING_LABELS: Record<TradingHotkeyAction, string> = {
  buyMarket: '市价买入',
  sellMarket: '市价卖出',
  buyAsk: '以 Ask 价买入',
  buyBid: '以 Bid 价买入',
  sellAsk: '以 Ask 价卖出',
  sellBid: '以 Bid 价卖出',
  cancelAll: '撤销全部挂单',
  cancelLimitOrders: '撤销全部限价单',
  cancelStopOrders: '撤销全部止损单',
  cancelAsks: '撤销全部卖方向挂单',
  cancelBids: '撤销全部买方向挂单',
  switchReduceOnly: '切换只减仓模式',
  tempReduceOnly: '临时只减仓（按住）',
  switchPostOnly: '切换只做 Maker 模式',
}

const HOLD_ACTIONS = new Set<TradingHotkeyAction>(['tempReduceOnly'])

/** 14 项交易类热键——键位与 lib/risk-gate.ts DEFAULT_TRADING_HOTKEYS 逐一对齐，唯一事实源不重复 */
export const TRADING_HOTKEY_BINDINGS: HotkeyBinding[] = (
  Object.entries(DEFAULT_TRADING_HOTKEYS) as [TradingHotkeyAction, string | null][]
).map(([action, key]) => ({
  id: action,
  label: TRADING_LABELS[action],
  category: 'trading',
  scope: 'global',
  key,
  allowWhenTyping: false,
  hold: HOLD_ACTIONS.has(action),
}))

/** 非交易类默认绑定——真机可用 >= 6 个（验收标准）：面板切换×3 + 工作区切换×2 + GO bar 唤起 + 重置布局 + Esc */
export const NON_TRADING_HOTKEY_BINDINGS: HotkeyBinding[] = [
  {
    id: 'goto.watchlist',
    label: '打开/聚焦 自选股面板',
    category: 'global',
    scope: 'global',
    key: '1',
  },
  {
    id: 'goto.chart',
    label: '打开/聚焦 图表面板',
    category: 'global',
    scope: 'global',
    key: '2',
  },
  {
    id: 'goto.orderbook',
    label: '打开/聚焦 盘口面板',
    category: 'global',
    scope: 'global',
    key: '3',
  },
  {
    id: 'workspace.next',
    label: '切换到下一个工作区',
    category: 'global',
    scope: 'global',
    key: 'Tab',
  },
  {
    id: 'workspace.prev',
    label: '切换到上一个工作区',
    category: 'global',
    scope: 'global',
    key: 'ArrowLeft',
  },
  {
    id: 'commandBar.focus',
    label: '唤起 GO 命令行',
    category: 'global',
    scope: 'global',
    key: '/',
  },
  {
    id: 'layout.reset',
    label: '重置当前工作区布局',
    category: 'global',
    scope: 'global',
    key: 'F9',
  },
  {
    id: 'replay.toggle',
    label: '切换回放播放/暂停',
    category: 'global',
    scope: 'global',
    key: ' ',
  },
  {
    id: 'ui.dismiss',
    label: '关闭弹层 / 取消当前操作',
    category: 'global',
    scope: 'global',
    key: 'Escape',
    allowWhenTyping: true,
  },
  {
    id: 'screenshot.copyImage',
    label: '复制当前面板截图',
    category: 'screenshot',
    scope: 'global',
    key: 'Ctrl+Shift+I',
  },
  {
    id: 'screenshot.copyLink',
    label: '复制面板链接',
    category: 'screenshot',
    scope: 'global',
    key: 'Ctrl+K',
  },
  {
    id: 'screenshot.downloadImage',
    label: '下载面板截图',
    category: 'screenshot',
    scope: 'global',
    key: 'Ctrl+Alt+C',
  },
]

/** 全部默认绑定（交易 14 项 + 非交易若干项），供 HotkeyRegistry.from() 一次性构建初始注册表 */
export const DEFAULT_HOTKEY_BINDINGS: HotkeyBinding[] = [
  ...TRADING_HOTKEY_BINDINGS,
  ...NON_TRADING_HOTKEY_BINDINGS,
]
