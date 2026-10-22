// SPDX-License-Identifier: AGPL-3.0-only
import '../../styles/run-center.css'
import type { EngineSnapshot } from '@katanaview/market/wire'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { describeEngine, engine as sharedEngine, EXEC_NAMES, type EngineStore } from '../../connections/engine'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Led } from '../../ui/Led'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import {
  lastOrderAt,
  planRows,
  recentFills,
  ROLE_NAMES,
  SIDE_NAMES,
  STATE_NAMES,
  workingOrders,
} from './run-center-model'

// 运行中心（目录「量化」组，#409）：看外部引擎（Nautilus）的自动运行在不在干活、做了什么、做得怎么样，能叫它停。
// 引擎在自己的专用账户上跑、自己当网关（docs/architecture/trading/engines.md）：这里只读，唯一的动作是「停止」。
// 停止只撤引擎没成交的入场单，止损留在交易所；引擎没回执就写明「引擎未确认停止」，不让人以为全停了。

const DASH = '—'

/** 每秒重画一次：桥不推帧时也要把「没有回音」显示出来。 */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function RunCenterBody({ ctx: _ctx, store = sharedEngine }: { ctx: PanelContext; store?: EngineStore }) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  const now = useNow()
  // 时间按显示时区写：时区变了要重画（子组件跟着这一层重画）。
  useDisplayZone()
  const light = describeEngine(state, now)
  const snapshot = state.view?.snapshot ?? null
  const [confirming, setConfirming] = useState(false)
  const running = snapshot?.engine.state === 'running'

  return (
    <div className="kc-run">
      <header className="kc-run-head">
        <span className="kc-run-light">
          <Led state={light.led} label={`引擎：${light.text}`} />
          <strong>{light.text}</strong>
          <span className="kc-run-detail">{light.detail}</span>
        </span>
        {snapshot && (
          <span
            className={`kc-run-exec${snapshot.engine.exec === 'okx-live' ? ' is-live' : ''}`}
            title="执行端：回放、模拟、实盘不混"
          >
            {EXEC_NAMES[snapshot.engine.exec] ?? snapshot.engine.exec}
          </span>
        )}
        <Button
          variant="danger"
          size="sm"
          disabled={!running || state.stop.status === 'pending'}
          onClick={() => setConfirming(true)}
        >
          {state.stop.status === 'pending' ? '正在停…' : '停止引擎'}
        </Button>
      </header>
      <StopLine state={state.stop} />
      {snapshot ? (
        <SnapshotView snapshot={snapshot} />
      ) : (
        <PanelState tag="ENGINE" title={light.text === '未配置' ? '本机服务没有配外部引擎' : '没有引擎的数据'}>
          <p>
            自动运行由 k-atana 的引擎节点执行：在本机跑 <code>python scripts/katana.py engine --plan plan.json</code>（
            <code>--exec replay</code> 回放一段价格，不连交易所），本机服务会自己连上它的桥。
          </p>
        </PanelState>
      )}
      <ConsoleDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="停止引擎"
        description="叫引擎节点停下"
        led="warn"
        width={420}
        footer={
          <>
            <Button onClick={() => setConfirming(false)}>取消</Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirming(false)
                void store.stop()
              }}
            >
              停止
            </Button>
          </>
        }
      >
        <p className="kc-run-confirm">
          引擎会撤掉没成交的入场单，然后停下。已经挂在交易所的止损和止盈留着，持仓不会被平掉。
        </p>
      </ConsoleDialog>
    </div>
  )
}

function StopLine({ state }: { state: ReturnType<EngineStore['get']>['stop'] }) {
  if (state.status === 'idle' || state.status === 'pending') return null
  return state.status === 'ok' ? (
    <p className="kc-run-note" role="status">
      引擎已确认停止（{formatTime(state.at)}）。交易所上的止损仍在。
    </p>
  ) : (
    <p className="kc-run-note is-warn" role="alert">
      引擎未确认停止（{formatTime(state.at)}）：{state.message}。它可能还在跑，到运行引擎的那台机器上看一眼。
    </p>
  )
}

function SnapshotView({ snapshot }: { snapshot: EngineSnapshot }) {
  const plans = planRows(snapshot)
  const orders = workingOrders(snapshot)
  const fills = recentFills(snapshot)
  const last = lastOrderAt(snapshot)
  return (
    <div className="kc-run-body">
      <section aria-label="计划">
        <h4 className="kc-run-title">
          计划 <span>最近下单 {last === null ? DASH : formatTime(last)}</span>
        </h4>
        {plans.length === 0 ? (
          <p className="kc-run-empty">引擎里没有计划</p>
        ) : (
          <ul className="kc-run-plans">
            {plans.map(({ strategy, stopOrder, locked, working }) => (
              <li key={strategy.strategyId} className={`kc-run-plan${strategy.errors.length > 0 ? ' is-error' : ''}`}>
                <div className="kc-run-plan-head">
                  <strong>{strategy.planId}</strong>
                  <span>{strategy.instrumentId}</span>
                  <span>{SIDE_NAMES[strategy.side]}</span>
                  <span>{strategy.done ? '已了结' : (STATE_NAMES[strategy.state] ?? strategy.state)}</span>
                  <span>挂单 {working}</span>
                </div>
                <dl className="kc-run-plan-nums">
                  <dt>入场</dt>
                  <dd>{strategy.entryPrice ?? DASH}</dd>
                  <dt>止损</dt>
                  <dd data-testid="run-stop">{strategy.stopPrice ?? DASH}</dd>
                  <dt>{strategy.side === 'long' ? '最高' : '最低'}</dt>
                  <dd>{strategy.extreme ?? DASH}</dd>
                  <dt>止损已上移</dt>
                  <dd>{locked ?? DASH}</dd>
                  <dt>交易所止损单</dt>
                  <dd>{stopOrder ? `${stopOrder.triggerPrice ?? DASH} · ${stopOrder.orderStatus}` : DASH}</dd>
                </dl>
                {strategy.errors.length > 0 && (
                  <ul className="kc-run-errors" role="alert" aria-label="策略错误">
                    {strategy.errors.map((error, index) => (
                      <li key={index}>{error}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="持仓">
        <h4 className="kc-run-title">持仓</h4>
        {snapshot.positions.length === 0 ? (
          <p className="kc-run-empty">没有持仓</p>
        ) : (
          <table className="kc-run-table">
            <thead>
              <tr>
                <th>品种</th>
                <th>方向</th>
                <th>数量</th>
                <th>开仓均价</th>
                <th>浮动盈亏</th>
                <th>已实现</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.positions.map((position) => (
                <tr key={`${position.instrumentId}|${position.strategyId}`}>
                  <td>{position.instrumentId}</td>
                  <td>{SIDE_NAMES[position.positionSide] ?? position.positionSide}</td>
                  <td>{position.quantity}</td>
                  <td>{position.avgPxOpen ?? DASH}</td>
                  <td>{position.unrealizedPnl ?? DASH}</td>
                  <td>{position.realizedPnl ?? DASH}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-label="挂单">
        <h4 className="kc-run-title">挂单</h4>
        {orders.length === 0 ? (
          <p className="kc-run-empty">没有挂单</p>
        ) : (
          <table className="kc-run-table">
            <thead>
              <tr>
                <th>用途</th>
                <th>方向</th>
                <th>类型</th>
                <th>数量</th>
                <th>价格</th>
                <th>触发价</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.clientOrderId}>
                  <td>{(order.role && ROLE_NAMES[order.role]) ?? order.role ?? DASH}</td>
                  <td>{SIDE_NAMES[order.orderSide] ?? order.orderSide}</td>
                  <td>{order.orderType}</td>
                  <td>{order.quantity}</td>
                  <td>{order.price ?? DASH}</td>
                  <td>{order.triggerPrice ?? DASH}</td>
                  <td>{order.orderStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-label="成交">
        <h4 className="kc-run-title">成交</h4>
        {fills.length === 0 ? (
          <p className="kc-run-empty">还没有成交</p>
        ) : (
          <table className="kc-run-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>品种</th>
                <th>方向</th>
                <th>数量</th>
                <th>价格</th>
                <th>手续费</th>
              </tr>
            </thead>
            <tbody>
              {fills.map((fill) => (
                <tr key={fill.tradeId}>
                  <td>{fill.tsEvent === null ? DASH : formatTime(fill.tsEvent)}</td>
                  <td>{fill.instrumentId}</td>
                  <td>{SIDE_NAMES[fill.orderSide] ?? fill.orderSide}</td>
                  <td>{fill.lastQty}</td>
                  <td>{fill.lastPx}</td>
                  <td>{fill.commission === null ? DASH : `${fill.commission} ${fill.commissionCurrency ?? ''}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-label="账户">
        <h4 className="kc-run-title">
          账户 <span>{snapshot.account.accountId ?? DASH}</span>
        </h4>
        {snapshot.account.balances.length === 0 ? (
          <p className="kc-run-empty">没有余额</p>
        ) : (
          <table className="kc-run-table">
            <thead>
              <tr>
                <th>币种</th>
                <th>总额</th>
                <th>可用</th>
                <th>占用</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.account.balances.map((balance) => (
                <tr key={balance.currency}>
                  <td>{balance.currency}</td>
                  <td>{balance.total}</td>
                  <td>{balance.free}</td>
                  <td>{balance.locked}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}
