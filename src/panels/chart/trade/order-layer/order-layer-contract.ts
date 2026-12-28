// SPDX-License-Identifier: AGPL-3.0-only
// 图上订单层（委托药丸、持仓标签条与 TP / SL 把手、止盈止损草稿药丸、下单面板的草稿药丸）的契约：组件只认这几个类型，不读面板上下文与台账。
// 图表里由 ../TradeOverlay.tsx、../TicketDraftLines.tsx 从 ctx 与台账填，组件工作台用夹具与模拟网关填。
import type { ChartApi, PriceLine, PriceLineDragEvent } from '@katanaview/chart'
import type { Ref } from 'react'
import type { ExitLegName } from '@katanaview/ledger'
import type { OrderDraftLook, OrderEditLook } from '../../../kit/link-bus'
import type { PnlText } from '../position-pnl'
import type { TradeLineSpec } from '../trade-overlay'
import type { ChartCursorOrderPreview } from './cursor-order-preview'
import type { PillEvent, PillState } from './pill-state'

/** 网关的回答：成没成（原因由宿主写在买卖条右边）。 */
export type GatewayAnswer = { ok: boolean }

/** 能挂止盈止损的那份持仓（回放账户、本机模拟盘）。key 换了（换账户、换品种），草稿与撤销作废。 */
export type ProtectionInput = {
  key: string
  /** 模拟盘从持仓主线拉出新保护时按最新价确定止盈或止损。 */
  paper?: boolean
  /** 持仓线的 id：草稿在时它不给 TP / SL 把手。 */
  lineId: string
  held: string
  last: number | null
  /** 仓位名义价值超过确认门槛：拖出来的止盈止损先留草稿，点 ✓ 才挂。 */
  confirm: boolean
}

export type OrderLayerPorts = {
  /** 委托药丸松手在 price：按确认门槛要不要先进待定。 */
  confirmMove: (line: TradeLineSpec, price: number) => boolean
  moveOrder: (line: TradeLineSpec, price: number) => Promise<GatewayAnswer>
  /** 挂、改、撤（null）持仓上的止盈或止损。 */
  setLeg: (leg: ExitLegName, price: number | null) => Promise<GatewayAnswer>
  /** 从持仓线上（不是把手）拖出来，松手正好在均价上：不挂单，宿主报原因。 */
  dropAtEntry: (entry: number, price: number) => void
  /** 成交在 price 上的盈亏（拖着委托、止盈止损时第二段写它）；没有持仓是 null。 */
  pnlAt: (price: number, remaining?: string) => PnlText | null
  /**
   * 挂单上的止盈或止损（照 TradingView 从委托药丸上拖出 TP / SL）：line 是入场单那条线（带 entry），给价是挂或改，null 是撤。
   * 腿的量跟入场单的成交走，网关的 setBrackets 管。
   */
  attachLeg: (line: TradeLineSpec, leg: ExitLegName, price: number | null) => Promise<GatewayAnswer>
  /** 挂单上的一条腿成交在 price 上的盈亏，按入场价 × 入场单数量算；line 是入场单那条线或腿那条线。算不出是 null。 */
  legPnlAt: (line: TradeLineSpec, price: number) => PnlText | null
  /** 线上的 ✕、⇅、点标签条：宿主撤单、平仓、反手、换盈亏单位。 */
  click: (hovered: string) => void
}

export type OrderLayerHandle = {
  /** 同图的票据草稿与挂单、持仓共同排标签。 */
  ticketLines: (lines: TicketLines) => void
  /** 下单面板的改单模式点了确认 / 放弃。 */
  decide: (line: string, confirm: boolean) => void
  /** 不经指针给一颗委托药丸发事件（组件工作台按状态演示用）：状态机、画法、发单跟真拖一样。 */
  step: (line: string, event: PillEvent) => void
  /** 直接留一颗止盈止损草稿药丸（组件工作台用）；entry 给了是挂在那条入场单线上的草稿。 */
  draft: (leg: ExitLegName, price: number, entry?: string) => void
  /** 不经指针给一条线发拖动事件（组件工作台演示从委托药丸上拖出 TP / SL）：跟真拖同一条路。 */
  drag: (line: string, event: PriceLineDragEvent) => void
}

export type OrderLayerProps = {
  api: ChartApi | null
  lines: readonly TradeLineSpec[]
  protection: ProtectionInput | null
  ports: OrderLayerPorts
  /** 后复权：图上的价不是成交价，都不能拖（#460）。 */
  frozen?: boolean
  /** 有一颗药丸在待定（同组的下单面板跟着进改单模式）；null 是改单结束了。 */
  onEdit?: (edit: OrderEditLook | null) => void
  /** 每颗药丸的状态（没有的是空闲）。 */
  onPills?: (pills: ReadonlyMap<string, PillState>) => void
  /** 图表光标下单类型实时预览（ATAS Chart Trader #842/#845）。 */
  cursorPreview?: ChartCursorOrderPreview | null
  ref?: Ref<OrderLayerHandle>
}

export type TicketDraftField = 'price' | 'stopPrice' | 'takeProfit' | 'stopLoss'

export type TicketLines = ReadonlyMap<string, { line: PriceLine; dragging: boolean }>

export type TicketDraftProps = {
  api: ChartApi | null
  draft: OrderDraftLook | null
  onLines?: (lines: TicketLines) => void
  /** 最小价位（拖到的价吸附到它）；不知道是 0。 */
  step: number
  onDismiss?: () => void
  onMove: (field: TicketDraftField, price: number) => void
}
