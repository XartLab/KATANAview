// SPDX-License-Identifier: AGPL-3.0-only
import type { CloseOrder } from '@katanaview/market/wire/trading'
import { instrumentCode } from './ledger-view'
import { orderLine } from './position-close'
import { useInstrumentPlaces } from './use-ledger'

/** 确认框里的一串挂单：内容就是服务要撤的那几张。instrument 是要平的品种，别的品种的写出名字。 */
export function CloseOrders({
  orders,
  instrument,
  label,
}: {
  orders: readonly CloseOrder[]
  instrument: string
  label: string
}) {
  const places = useInstrumentPlaces()
  return (
    <ul className="kc-pb-orders" aria-label={label}>
      {orders.map((order) => (
        <li key={order.id} className="kc-pb-plan-sub">
          {order.instrument === instrument ? '' : `${instrumentCode(order.instrument)} `}
          {orderLine(order, places(order.instrument))}
        </li>
      ))}
    </ul>
  )
}
