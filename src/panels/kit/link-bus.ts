// SPDX-License-Identifier: AGPL-3.0-only
import type { LinkGroup } from '../../ui/Led'
import type { SyncFlag } from './types'

// 联动组内的短暂消息：同一组的图之间同步十字线和可见时间范围（TradingView 的 Sync in layout、ATAS 的 Sync Crosshair）。
// 这是视图状态，不是面板的设置：十字线随鼠标每秒几十次，可见范围拖动时每帧一次，既不能进存档（每次都会写存储），也不该进
// panelAction 的修改与撤销记录。所以它不走控制器的修改通道，走宿主上的这条短暂通道：发出去就投递，不留任何东西；
// 面板之间不直接引用，谁在同一组、开关开没开都由宿主说了算（ADR 0012）。

/**
 * 十字线：time 是发的那张图十字线所在那根的开盘时间；symbol、price 让同品种的图连价格横线一起画（在主图上才带价格）；
 * at 为 null 是光标离开了那张图。
 * 价格范围（链接价格轴）：主图价格轴的低、高价，带品种，收的图只在同品种时才跟（不同品种价格不可比）。
 * 可见范围：from、to 是左右边缘的时刻（毫秒，可带小数，可在最早一根之前或最新一根之后），按时间对齐不同周期的图。
 */
export type LinkMessage =
  | { type: 'crosshair'; at: { time: number; symbol: string | null; price: number | null } | null }
  /** 回测曲线只对准生成报告的图表，不经过同组广播。time 是该根开盘时间，null 表示移出。 */
  | { type: 'reportTime'; workspaceId: string; reportId: string; symbol: string; time: number | null }
  | { type: 'range'; from: number; to: number }
  | { type: 'priceRangeEnd'; group: LinkGroup; symbol: string }
  | { type: 'priceRangeAsk'; symbol: string }
  | { type: 'priceRange'; symbol: string | null; low: number; high: number }
  /**
   * 把组里的图表摆到某品种的某一段（面板动作 showRange，照 TradingView 点交易列表的一笔、图滚到那一笔）：from、to 是要看的这一段的起止时刻（毫秒），
   * 图要先是这个品种（symbol）；换品种由 symbol 动作做，图换好、数据到了再摆，所以收的图自己等。trip 给了是要聚焦的那一笔交易的 id（图在它的进出场之间画矩形与盈亏标签条），不给就清掉原来的聚焦。不归同步开关管（是一次明确的「看这里」，不是视图状态的同步）。
   */
  | { type: 'show'; symbol: string; from: number; to: number; trip?: string }
  /**
   * 拿起（tool 为 null 是放下）一个绘图工具（面板动作 drawingTool，命令搜索 #697 用）：宿主只递给动作指着的那一个面板，不发给同组、不过窗口。
   */
  | { type: 'drawingTool'; tool: string | null }
  /** 图左上角的快捷买卖（面板动作 quickTrade，Shift+B / Shift+S）：宿主只递给这一个面板，面板按确认门槛自己下单。 */
  | { type: 'quickTrade'; side: 'buy' | 'sell' }
  /**
   * 下单面板正在填的那张单（照 TradingView 新版：开着下单面板时图上有一颗草稿药丸）：同组同品种的图画它；null 是收起（面板关了、换了不带价的类型）。
   * 图拖草稿改价、从它上下拖出止盈止损，发 orderDraftMove 回去；图刚挂上时发 orderDraftAsk，面板再报一次。
   */
  | { type: 'orderDraft'; symbol: string; draft: OrderDraftLook | null }
  | { type: 'orderDraftAsk' }
  | { type: 'orderDraftDismiss'; symbol: string; accountId: string }
  | {
      type: 'orderDraftMove'
      symbol: string
      accountId?: string
      field: 'price' | 'stopPrice' | 'takeProfit' | 'stopLoss'
      price: string
    }
  /**
   * 图上拖了一张挂单、等确认（照 TradingView 新版：下单面板跟着进改单模式，确认 / 放弃）：edit 为 null 是改单结束了。
   * 面板点确认 / 放弃发 orderEditDecide 回给图。
   */
  | { type: 'orderEdit'; symbol: string; edit: OrderEditLook | null }
  | { type: 'orderEditDecide'; line: string; confirm: boolean }

/** 草稿药丸要画的：价（限价或触发价，field 说是哪个）、数量与名字，已填的止盈止损。 */
export type OrderDraftLook = {
  /** 本机模拟盘草稿按票据同一份费用和基础数量试算，未提交时始终允许调整。 */
  paper?: { currency: string; lotSize: number; fees: { open: number; close: number } }
  /** 市价参考只定位保护线，不能把拖动的参考价写回委托。 */
  market?: boolean
  accountId?: string
  field: 'price' | 'stopPrice'
  price: string
  qty: string
  title: string
  takeProfit: string | null
  stopLoss: string | null
}
/** 改单模式要写的：哪条线、名字（买 限价）、数量、原价与拖到的价。 */
export type OrderEditLook = {
  line: string
  title: string
  qty: string
  from: string
  price: string
  /** 改的是挂单：台账委托号、方向，与它挂着的止盈止损（没有的是 null）；改单卡上能改、撤这两条腿。 */
  order?: string
  side?: 'buy' | 'sell'
  legs?: { takeProfit: string | null; stopLoss: string | null }
}

/**
 * 一种消息归哪个工作区同步开关管；null 是不归工作区开关管，只看同组（价格范围：开关是每张图自己的设置「链接价格轴」，
 * 由面板在发和收两头各自查，见 panels/chart/use-group-sync.ts）。
 */
export const LINK_FLAG: Record<LinkMessage['type'], SyncFlag | null> = {
  crosshair: 'crosshair',
  reportTime: null,
  range: 'time',
  priceRangeEnd: null,
  priceRangeAsk: null,
  priceRange: null,
  show: null,
  drawingTool: null,
  quickTrade: null,
  orderDraft: null,
  orderDraftAsk: null,
  orderDraftDismiss: null,
  orderDraftMove: null,
  orderEdit: null,
  orderEditDecide: null,
}

/** 发给同组所有面板、不只同类的（下单面板与图表之间的草稿与改单，图表与运行中心时间带的十字线）；其余只发给同组同类的面板。 */
export const ACROSS_KINDS: ReadonlySet<LinkMessage['type']> = new Set([
  'crosshair',
  'priceRangeEnd',
  'priceRangeAsk',
  'priceRange',
  'orderDraft',
  'orderDraftAsk',
  'orderDraftDismiss',
  'orderDraftMove',
  'orderEdit',
  'orderEditDecide',
])

export type LinkBus = {
  /** widgetId 往同组别的面板发：开关没开、没进联动组就谁也收不到。发的人自己不会收到。 */
  publish(widgetId: string, message: LinkMessage): void
  /** widgetId 收同组别的面板发来的；返回退订的函数。 */
  subscribe(widgetId: string, listener: (message: LinkMessage) => void): () => void
  /** 定向交给指定面板（如回测来源图、绘图工具或其他窗口发来的消息），不广播。 */
  deliver(widgetIds: readonly string[], message: LinkMessage): void
  /** 定向的「摆到某一段」投来时面板还没订阅（刚开的图、藏在别的标签后的图）：存着，面板挂上以后用它取走（只一条，过了 15 秒不要）。 */
  takeShow(widgetId: string): LinkMessage | null
}

/**
 * peers(from, flag, across)：from 发一条归 flag 管的消息（flag 为 null 只看同组；across 是 ACROSS_KINDS 里的、不只同类），该投递给哪些面板；开关关着就是空的。谁在同一组由宿主按工作区定
 * （控制器用 groupPeers 与工作区的同步开关）。同步投递，监听的人在收到的那一刻就能改自己的画面。
 * outbound：本窗口里发出的每一条消息再交给它一次（控制器用它把消息经 BroadcastChannel 转给别的窗口，决策记录 0028），
 * 本窗口里没有同组的面板也照交；deliver 进来的消息不再交给 outbound，所以两个窗口之间不会互相回声。
 */
export function createLinkBus(
  peers: (from: string, flag: SyncFlag | null, across: boolean) => readonly string[],
  outbound?: (from: string, message: LinkMessage) => void,
): LinkBus {
  const listeners = new Map<string, Set<(message: LinkMessage) => void>>()
  // 定向的「摆到某一段」投给还没订阅的面板（刚开的图、藏在别的标签后还没挂上的图）：存着，它一订阅就取走（只留最新一条，过期不要）。
  const waiting = new Map<string, { message: LinkMessage; at: number }>()
  const WAIT_MS = 15_000
  const send = (ids: readonly string[], message: LinkMessage, except?: string) => {
    for (const id of ids) {
      if (id === except) continue
      for (const listener of listeners.get(id) ?? []) listener(message)
    }
  }
  return {
    publish(widgetId, message) {
      // 图表退组或被删除后宿主查不到旧组。只广播失效通知，盘口按旧组和品种重新询问，不广播实际价格。
      if (message.type === 'priceRangeEnd') send([...listeners.keys()], message, widgetId)
      else send(peers(widgetId, LINK_FLAG[message.type], ACROSS_KINDS.has(message.type)), message, widgetId)
      outbound?.(widgetId, message)
    },
    takeShow(widgetId) {
      const held = waiting.get(widgetId)
      waiting.delete(widgetId)
      return held && Date.now() - held.at <= WAIT_MS ? held.message : null
    },
    deliver: (widgetIds, message) => {
      send(widgetIds, message)
      if (message.type === 'show')
        for (const id of widgetIds) if (!listeners.get(id)?.size) waiting.set(id, { message, at: Date.now() })
    },
    subscribe(widgetId, listener) {
      const set = listeners.get(widgetId) ?? new Set()
      set.add(listener)
      listeners.set(widgetId, set)
      return () => {
        set.delete(listener)
        if (set.size === 0 && listeners.get(widgetId) === set) listeners.delete(widgetId)
      }
    },
  }
}
