// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import type { EngineOrder, EnginePosition, EngineSnapshot } from '@katanaview/market/wire/engine'
import { leftovers, unattended } from './leftovers-model'
import { roleName } from './run-center-model'
import './leftovers.css'

/** 本页没有平仓、撤单的通路：引擎只对开盘计划收平仓指令，界面也没接。 */
function WhereToHandle({ exec }: { exec: string }) {
  return (
    <p>
      {exec === 'sandbox' || exec === 'replay' ? (
        <Trans>这是引擎里的模拟撮合，账户面板和这里都不能平仓；停掉引擎后这些就清掉了。</Trans>
      ) : (
        <Trans>这里还不能平仓或撤单。要处理请到交易所的网页或 App。</Trans>
      )}
    </p>
  )
}

function Items({ positions, orders }: { positions: EnginePosition[]; orders: EngineOrder[] }) {
  const { t } = useLingui()
  return (
    <ul className="kc-run-left-items">
      {positions.map((position) => {
        const side = position.positionSide === 'SHORT' ? t`空` : t`多`
        return (
          <li key={`${position.strategyId} ${position.instrumentId} ${position.positionSide}`}>
            <span>{t`仓位`}</span> <code>{position.instrumentId}</code> {side} {position.quantity}
            {position.avgPxOpen !== null && <> · {t`均价 ${position.avgPxOpen}`}</>}
          </li>
        )
      })}
      {orders.map((order) => {
        const name = order.role ? roleName(order.role) : order.orderType
        const side = order.orderSide === 'SELL' ? t`卖` : t`买`
        const trigger = order.triggerPrice ?? order.price
        return (
          <li key={order.clientOrderId}>
            <span>{t`挂单`}</span> <code>{order.instrumentId}</code> {name} {side} {order.quantity}
            {trigger !== null && <> @ {trigger}</>}
          </li>
        )
      })}
    </ul>
  )
}

/** 停止确认框里：按下去之后还留着什么。 */
export function StopLeftovers({ snapshot, instanceId }: { snapshot: EngineSnapshot; instanceId?: string }) {
  const { positions, orders, others } = leftovers(snapshot, instanceId)
  // 引擎停实例会撤没成交的入场单，它们不算留下的。
  const kept = orders.filter((order) => order.role !== 'entry')
  if (positions.length === 0 && kept.length === 0 && others.length === 0) return null
  return (
    <div className="kc-run-left">
      {(positions.length > 0 || kept.length > 0) && (
        <>
          <p className="kc-run-warn">
            <Trans>停下后这些仓位和保护单还留着，不会平仓：</Trans>
          </p>
          <Items positions={positions} orders={kept} />
        </>
      )}
      {others.length > 0 && (
        <>
          <p>
            <Trans>同品种还有不归这个实例的仓位，停止不会动它：</Trans>
          </p>
          <Items positions={others} orders={[]} />
        </>
      )}
      <WhereToHandle exec={snapshot.engine.exec} />
    </div>
  )
}

/** 运行页上常驻：没有在跑的实例管着的仓位。 */
export function Unattended({ snapshot, current }: { snapshot: EngineSnapshot; current: boolean }) {
  const { t } = useLingui()
  const { positions, orders } = unattended(snapshot)
  if (positions.length === 0) return null
  const count = positions.length
  return (
    <section className="kc-run-left is-page" aria-label={t`没人管的仓位`}>
      <p className="kc-run-warn" role="status">
        <Trans>仓位和保护单还留着：{count} 个仓位没有在跑的策略管。</Trans>
      </p>
      {!current && (
        <p>
          <Trans>快照过期，下面是最后一次读到的。</Trans>
        </p>
      )}
      <Items positions={positions} orders={orders} />
      <WhereToHandle exec={snapshot.engine.exec} />
    </section>
  )
}
