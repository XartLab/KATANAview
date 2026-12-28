// SPDX-License-Identifier: AGPL-3.0-only
// XartLab/KatanaUI packages/react/gallery（MIT，见 LICENSE-katanaui，2026-12-22）。
// 原例数据、交互和提交目标都在 gallery 中，和白板模拟账本、工作台执行端分开。
import type { ComponentType } from 'react'
import { katanaUIVersion } from './board-version'
import orderFlow from './gallery/patterns/order-to-confirmation'
import monitoring from './gallery/patterns/position-monitoring'
import { OrderTicketUsage } from './gallery/usage/OrderTicketUsage'
import './trade-examples.css'

type Piece = readonly [string, string, number, number, number, number]
export const tradeExamples = new Map<string, ComponentType>()
// 同一处登记原例与画板位置，避免只有菜单或只有实现。票据只挂载库原例。
function example(piece: Piece, render: ComponentType) {
  tradeExamples.set(piece[0], render)
  return piece
}

export const compareGroup = '交易面板对照'
export const compareTickets: Piece[] = [
  ['ticket-reference', 'TradingView · 官方原图', 315, 737, 0, 0],
  example(['library-ticket', `KatanaUI ${katanaUIVersion} · OrderTicket 原例`, 408, 737, 368, 0], OrderTicketUsage),
]
export const tradeFlows: [string, Piece[]][] = [
  ['下单到确认', [example(['library-order-flow', 'KatanaUI · 盘口点价、下单确认与委托回报（示例）', 1032, 806, 0, 0], orderFlow.Demo)]],
  ['持仓与委托', [example(['library-positions', 'KatanaUI · 账户、持仓与委托管理（示例）', 1112, 640, 0, 0], monitoring.Demo)]],
]

export function TradeExamples({ id }: { id: string }) {
  const Example = tradeExamples.get(id)
  if (!Example) throw new Error('请在 TradeExamples 登记画板与对应的原例：' + id)
  return (
    <div className="kb-gallery" data-example={id}>
      <Example />
    </div>
  )
}
