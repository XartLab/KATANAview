// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import type { EngineOrder, EnginePosition, EngineSnapshot } from '@katanaview/market/wire/engine'
import { useDirectoryView } from '../../connections/sources/data-sources'
import { heldSize, heldUnits, type HeldUnits } from './held-size'
import { HeldSize } from './HeldSize'
import { leftovers, uncovered, unattended } from './leftovers-model'
import { roleName } from './run-center-model'
import { orderTypeName } from './strategy/activity'
import './leftovers.css'

/** 本页没有平仓、撤单的通路：引擎只对开盘计划收平仓指令，界面也没接。 */
function WhereToHandle({ exec, closable }: { exec: string; closable: boolean }) {
  return (
    <p>
      {closable ? (
        <Trans>普通停止会留着仓位。要平本实例名下的仓，点下面的「平仓并停止…」；别的仓位要另外处理。</Trans>
      ) : exec === 'sandbox' ? (
        <Trans>这是引擎里的模拟撮合，账户面板和这里都不能平仓；停掉引擎，仓位会保留，下次启动还在。</Trans>
      ) : exec === 'replay' ? (
        <Trans>这是引擎里的模拟撮合，账户面板和这里都不能平仓。</Trans>
      ) : (
        <Trans>这里还不能平仓或撤单。要处理请到交易所的网页或 App。</Trans>
      )}
    </p>
  )
}

function Items({
  instruments,
  positions,
  orders,
}: {
  instruments: HeldUnits
  positions: EnginePosition[]
  orders: EngineOrder[]
}) {
  const { t } = useLingui()
  return (
    <ul className="kc-run-left-items">
      {positions.map((position) => {
        const side = position.positionSide === 'SHORT' ? t`空` : t`多`
        return (
          <li key={`${position.strategyId} ${position.instrumentId} ${position.positionSide}`}>
            <span>{t`仓位`}</span> <code>{position.instrumentId}</code> {side}{' '}
            <HeldSize instruments={instruments} instrumentId={position.instrumentId} quantity={position.quantity} />
            {position.avgPxOpen !== null && <> · {t`均价 ${position.avgPxOpen}`}</>}
          </li>
        )
      })}
      {orders.map((order) => {
        const name = order.role ? roleName(order.role) : orderTypeName(order.orderType)
        const side = order.orderSide === 'SELL' ? t`卖` : t`买`
        const trigger = order.triggerPrice ?? order.price
        return (
          <li key={order.clientOrderId}>
            <span>{t`挂单`}</span> <code>{order.instrumentId}</code> {name} {side}{' '}
            <HeldSize instruments={instruments} instrumentId={order.instrumentId} quantity={order.quantity} />
            {trigger !== null && <> @ {trigger}</>}
          </li>
        )
      })}
    </ul>
  )
}

/** 自己留下的东西：仓位、每个仓位缺不缺止损、还挂着的单（没成交的入场单单列）。 */
function Kept({
  instruments,
  positions,
  orders,
}: {
  instruments: HeldUnits
  positions: EnginePosition[]
  orders: EngineOrder[]
}) {
  const { t } = useLingui()
  const { byRef } = useDirectoryView()
  const entries = orders.filter((order) => order.role === 'entry')
  return (
    <>
      <Items
        instruments={instruments}
        positions={positions}
        orders={orders.filter((order) => order.role !== 'entry')}
      />
      {positions.map((position) => {
        const left = uncovered(position, orders)
        if (!(Number(left) > 0)) return null
        const instrument = position.instrumentId
        const bare = heldSize(instruments, instrument, left, byRef).text
        return (
          <p
            key={`${position.strategyId} ${instrument} ${position.positionSide}`}
            className="kc-run-left-bare"
            role="alert"
          >
            {left === position.quantity
              ? t`${instrument} 这个仓位没有止损单，没有任何保护。`
              : t`${instrument} 止损单不够：还有 ${bare} 没有保护。`}
          </p>
        )
      })}
      {entries.length > 0 && (
        <>
          <p className="kc-run-warn">
            <Trans>还挂着没成交的入场单，停下后请核对是否撤掉：</Trans>
          </p>
          <Items instruments={instruments} positions={[]} orders={entries} />
        </>
      )}
    </>
  )
}

/** 停止确认框里：按下去之后还留着什么。current 为假时快照过期或读不到，不能当成什么都不留。 */
export function StopLeftovers({
  snapshot,
  current,
  instanceId,
  closable = false,
}: {
  snapshot: EngineSnapshot | null
  current: boolean
  instanceId?: string
  /** 同一个框里有没有「平仓并停止」可点。 */
  closable?: boolean
}) {
  const found = snapshot && leftovers(snapshot, instanceId)
  const unknown = !current || !snapshot
  const mine = found && found.positions.length + found.orders.length > 0
  if (!unknown && !mine && found?.others.length === 0) return null
  return (
    <div className="kc-run-left">
      {unknown && (
        <p className="kc-run-left-bare" role="alert">
          <Trans>快照过期或读不到，现在不知道停止后会留下什么。请到交易所核对。</Trans>
        </p>
      )}
      {found && mine && (
        <>
          <p className="kc-run-warn">
            {unknown ? (
              <Trans>最后一次读到的仓位和挂单（停止不会平仓）：</Trans>
            ) : (
              <Trans>停下后这些还留着，不会平仓：</Trans>
            )}
          </p>
          <Kept instruments={heldUnits(snapshot)} positions={found.positions} orders={found.orders} />
          <p>
            <Trans>停下后没有策略再管这些仓位，止损不会再移动，只剩已经挂着的单。</Trans>
          </p>
        </>
      )}
      {found && found.others.length > 0 && (
        <>
          <p>
            <Trans>同品种还有不归这个实例的仓位，停止不会动它：</Trans>
          </p>
          <Items instruments={heldUnits(snapshot)} positions={found.others} orders={[]} />
        </>
      )}
      {snapshot && <WhereToHandle exec={snapshot.engine.exec} closable={closable} />}
    </div>
  )
}

/** 运行页上常驻：没有在跑的实例管着的仓位和没撤的入场单。 */
export function Unattended({ snapshot, current }: { snapshot: EngineSnapshot; current: boolean }) {
  const { t } = useLingui()
  const { positions, orders } = unattended(snapshot)
  if (positions.length === 0 && orders.length === 0) return null
  const count = positions.length
  return (
    <section className="kc-run-left is-page" aria-label={t`没人管的仓位`}>
      <p className="kc-run-warn" role="status">
        {count > 0 ? (
          <Trans>仓位还留着：{count} 个仓位没有在跑的策略管，止损不会再移动。</Trans>
        ) : (
          <Trans>有挂单没有在跑的策略管。</Trans>
        )}
      </p>
      {!current && (
        <p>
          <Trans>快照过期，下面是最后一次读到的。</Trans>
        </p>
      )}
      <Kept instruments={heldUnits(snapshot)} positions={positions} orders={orders} />
      <WhereToHandle exec={snapshot.engine.exec} closable={false} />
    </section>
  )
}
