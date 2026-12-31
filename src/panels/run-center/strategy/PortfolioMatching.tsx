// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { Datafeed } from '@katanaview/chart'
import { openSourceIds } from '../../../connections/connect/connection'
import { liveSourceFor } from '../../../connections/sources/sources'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { NumberInput } from '../../../ui/NumberInput'
import { openSimulation, type SimCommand } from './portfolio-matching-gateway'
import { usePanelHost } from '../../kit/host'
import { ListTable } from '../../kit/table/ListTable'
import { pct } from '../../ledger-tables/rebalance-rows'
import { readExecutionBook } from './interval-cost'
import {
  bindPlanDepth,
  fundLocks,
  sellLock,
  matchedHolding,
  matchedTargets,
  outstanding,
  pendingMatch,
  type MatchedDepth,
  type MatchingPlan,
} from './portfolio-matching'

// 不调用交易服务。每个品种只保留同一行情源的一本盘口，增量、过期快照和无时间的报价不能成交。
function snapshot(feed: Datafeed, instrument: string, source: string, now: number, signal: AbortSignal) {
  return new Promise<MatchedDepth | null>((resolve) => {
    if (!feed.subscribeDepth || signal.aborted) return resolve(null)
    let stop: (() => void) | undefined
    let finished = false
    const abort = () => finish(null)
    signal.addEventListener('abort', abort, { once: true })
    const finish = (book: MatchedDepth | null) => {
      if (finished) return
      finished = true
      resolve(book)
      signal.removeEventListener('abort', abort)
      queueMicrotask(() => stop?.())
    }
    stop = feed.subscribeDepth(
      { symbol: instrument },
      (update) => {
        if (!update.snapshot) return
        if (Math.abs(update.time - now) > 10000) return finish(null)
        const top = (side: 'bids' | 'asks') =>
          [...update[side]].sort((a, b) => (side === 'bids' ? b.price - a.price : a.price - b.price)).slice(0, 10)
        finish({ instrument, source, time: update.time, bids: top('bids'), asks: top('asks') })
      },
      (live) => {
        if (!live) finish(null)
      },
    )
  })
}
async function readDepth(instrument: string, ids: readonly string[], signal: AbortSignal) {
  const source = liveSourceFor(instrument, ids)
  if (!source || source.state !== 'ready' || source.offline || source.replay) return null
  const feed = source.feed()
  const time = Math.floor(source.now())
  const book = await readExecutionBook(feed, instrument, time, signal, 10).catch(() => null)
  if (book) return { ...book, source: source.id }
  return snapshot(feed, instrument, source.id, Math.floor(source.now()), signal)
}

export function PortfolioMatching({ initial, close }: { initial: MatchingPlan; close: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const zone = useDisplayZone()
  const [plan, setPlan] = useState(initial)
  const [gateway, setGateway] = useState<ReturnType<typeof openSimulation>>(null)
  const [offline, setOffline] = useState(false)
  const [message, setMessage] = useState('')
  const [edit, setEdit] = useState<{ id: number; value: number; tick: number }>()
  useEffect(() => () => gateway?.dispose(), [gateway])
  const confirm = () => {
    try {
      const session = openSimulation(plan, sessionStorage, 'katana.sim.rebalance.' + crypto.randomUUID())
      if (session) {
        setGateway(session)
        setPlan(session.current())
        setMessage(t`隔离模拟网关已连接`)
      }
    } catch {
      setMessage(t`无法保存本机模拟日志，未确认委托`)
    }
  }
  const send = (cmd: SimCommand) => {
    if (!gateway || offline) return
    if (!gateway.dispatch(cmd)) {
      setMessage(
        cmd.action === 'amend'
          ? t`改价未生效，请检查价格步长、涨跌停和可用资金`
          : t`没有新增回报，请核对限价与可用深度`,
      )
      return
    }
    setEdit(undefined)
    setPlan(gateway.current())
    setMessage(
      cmd.action === 'amend' ? t`余量改价已确认` : cmd.action === 'cancel' ? t`已撤销未成交余量` : t`已更新模拟成交`,
    )
  }
  useEffect(() => {
    const controller = new AbortController()
    const ids = openSourceIds(host.store.get().prefs.connections)
    const symbols = [...new Set(initial.orders.map((o) => o.instrument))]
    let active = true
    const books: MatchedDepth[] = []
    const done = () => {
      if (!active) return
      active = false
      controller.abort()
      window.clearTimeout(timer)
      setPlan((p) => bindPlanDepth(p, books))
    }
    const timer = window.setTimeout(done, 8000)
    void Promise.all(
      symbols.map(async (s) => {
        const book = await readDepth(s, ids, controller.signal).catch(() => null)
        if (active && book) books.push(book)
      }),
    ).then(done)
    return () => {
      active = false
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [host, initial])
  const reasons = {
    depth: t`没有更多对手盘`,
    price: t`超出涨跌停范围`,
    cash: t`可用余额不足`,
    settlement: t`交收受限`,
    terms: t`规格或账户不匹配`,
  }
  const any = plan.orders.some(pendingMatch)
  const canRun = plan.orders.some((o) => pendingMatch(o) && !o.reason)
  const side = (s: 'buy' | 'sell') => (s === 'buy' ? t`买入` : t`卖出`)
  const orders = plan.orders.map((o) => {
    const book = plan.books.get(o.instrument)
    const level = (o.side === 'buy' ? book?.asks : book?.bids)?.[0]
    const state = !plan.ready
      ? t`读取盘口`
      : o.cancelled
        ? t`已撤余量`
        : !pendingMatch(o)
          ? t`已成交`
          : o.reason
            ? reasons[o.reason]
            : !plan.confirmed
              ? t`待确认`
              : o.filled.gt(0)
                ? t`部分成交`
                : t`待撮合`
    return { ...o, book, level, state, position: matchedHolding(o) }
  })
  return (
    <section aria-label={t`再平衡隔离撮合`}>
      <div className="kc-cost-chips">
        <Button size="sm" onClick={close}>{t`返回再平衡试算`}</Button>
        {!plan.confirmed ? (
          <Button size="sm" disabled={!plan.ready || !canRun} onClick={confirm}>{t`确认模拟委托`}</Button>
        ) : (
          <>
            <Button
              size="sm"
              disabled={!canRun || offline}
              onClick={() => send({ action: 'next' })}
            >{t`撮合下一档`}</Button>
            <Button
              size="sm"
              disabled={!canRun || offline}
              onClick={() => send({ action: 'all' })}
            >{t`撮合可用深度`}</Button>
            <Button
              size="sm"
              disabled={!any || offline}
              onClick={() => send({ action: 'cancel' })}
            >{t`撤销剩余`}</Button>
            {offline ? (
              <Button
                size="sm"
                onClick={() => {
                  if (!gateway?.reconnect()) {
                    setMessage(t`模拟日志与断开前结算不符，保持断开`)
                    return
                  }
                  setOffline(false)
                  setPlan(gateway.current())
                  setMessage(t`重连核对一致，现金、锁定量、成交回报与目标差已复核`)
                }}
              >{t`重新连接并核对`}</Button>
            ) : (
              <Button
                size="sm"
                onClick={() => {
                  gateway?.disconnect()
                  setOffline(true)
                  setEdit(undefined)
                  setMessage(t`模拟网关已断开，暂停操作`)
                }}
              >{t`断开模拟网关`}</Button>
            )}
          </>
        )}
      </div>
      {message && (
        <div role="status" aria-label={t`模拟网关状态`}>
          {message}
        </div>
      )}
      {edit && (
        <div className="kc-cost-chips">
          {t`委托序号`} {edit.id} · {t`余量限价`}
          <NumberInput
            label={t`余量限价`}
            value={edit.value}
            step={edit.tick}
            min={edit.tick}
            width={128}
            size="sm"
            onValue={(value) => setEdit({ ...edit, value })}
          />
          <Button
            size="sm"
            onClick={() => send({ action: 'amend', id: edit.id, price: String(edit.value) })}
          >{t`确认改价`}</Button>
          <Button size="sm" onClick={() => setEdit(undefined)}>{t`取消改价`}</Button>
        </div>
      )}
      <div className="kc-cost-note">{t`仅在副本内按锁定的前十档依次成交。先卖后买，不预支未成交卖款。返回即丢弃副本，不发单、不改账户和草稿。`}</div>
      {orders.some((o) => !o.rates) && (
        <div className="kc-cost-note">
          {t`无纸盘费率的子单沿用单边假设费率`} · {plan.feeBp} bp
        </div>
      )}
      {orders.some((o) => o.stock && !o.limits) && (
        <div className="kc-cost-note">{t`部分股票缺少涨跌停价，只按锁定的盘口撮合`}</div>
      )}
      <ListTable
        label={t`隔离模拟委托`}
        rows={orders}
        rowId={(o) => String(o.id)}
        columns={[
          { id: 'id', label: t`序号`, width: 56, cell: (o) => o.id },
          { id: 'account', label: t`副本账户`, width: 143, cell: (o) => o.name },
          { id: 'instrument', label: t`品种`, width: 125, cell: (o) => o.instrument },
          { id: 'side', label: t`方向`, width: 65, cell: (o) => side(o.side) },
          { id: 'qty', label: t`申报量`, width: 78, cell: (o) => o.qty.toFixed() },
          { id: 'filled', label: t`已成`, width: 76, cell: (o) => o.filled.toFixed() },
          { id: 'open', label: t`未成`, width: 76, cell: (o) => outstanding(o).toFixed() },
          {
            id: 'status',
            label: t`状态`,
            width: 132,
            cell: (o) => (
              <span
                data-order={o.id}
                data-wallet={o.accountId}
                data-instrument={o.instrument}
                data-side={o.side}
                data-notional={o.amount.toFixed()}
                data-fee={o.fee.toFixed()}
                data-filled={o.filled.toFixed()}
                data-locked={o.position.locked.toFixed()}
                data-reserved={plan.confirmed ? sellLock(o).toFixed() : '0'}
                data-remaining={pendingMatch(o) ? outstanding(o).toFixed() : '0'}
                data-limit={o.limit?.toFixed() ?? ''}
              >
                {o.state}
              </span>
            ),
          },
          {
            id: 'cancel',
            label: t`操作`,
            width: 142,
            cell: (o) =>
              plan.confirmed && pendingMatch(o) ? (
                <>
                  <Button
                    size="sm"
                    disabled={offline}
                    onClick={() => send({ action: 'cancel', id: o.id })}
                  >{t`撤余量`}</Button>
                  {o.level && o.tick?.gt(0) && o.reason !== 'terms' && o.reason !== 'settlement' && (
                    <Button
                      size="sm"
                      disabled={offline}
                      onClick={() =>
                        setEdit({ id: o.id, tick: o.tick!.toNumber(), value: (o.limit ?? o.level!.price).toNumber() })
                      }
                    >{t`改价`}</Button>
                  )}
                </>
              ) : (
                '—'
              ),
          },
          {
            id: 'limit',
            label: t`余量限价`,
            width: 98,
            cell: (o) => o.limit?.toFixed() ?? '—',
          },
          {
            id: 'reserved',
            label: t`挂卖锁定`,
            width: 98,
            cell: (o) => (plan.confirmed ? sellLock(o).toFixed() : '—'),
          },
          {
            id: 'level',
            label: t`下一档价量`,
            width: 139,
            cell: (o) => (o.level ? o.level.price.toFixed() + ' × ' + o.level.qty.toFixed() : '—'),
          },
          {
            id: 'price',
            label: t`成交均价`,
            width: 99,
            cell: (o) => (o.filled.gt(0) ? o.amount.div(o.filled.times(o.multiplier!)).toFormat(6) : '—'),
          },
          { id: 'source', label: t`盘口来源`, width: 149, cell: (o) => o.book?.source ?? t`无盘口` },
          {
            id: 'time',
            label: t`锁定时刻`,
            width: 184,
            cell: (o) => (o.book ? formatDateTime(o.book.time, zone) : '—'),
          },
          { id: 'sellable', label: t`成交后可卖`, width: 101, cell: (o) => o.position.available.toFixed() },
          { id: 'held', label: t`成交后持仓`, width: 108, cell: (o) => o.position.held.toFixed() },
          { id: 'locked', label: t`新增交收锁定`, width: 118, cell: (o) => o.position.locked.toFixed() },
        ]}
      />
      {plan.fills.length > 0 && (
        <ListTable
          label={t`隔离成交回报`}
          rows={plan.fills}
          rowId={(r) => String(r.seq)}
          maxHeight={198}
          columns={[
            { id: 'receipt', label: t`回报序号`, width: 84, cell: (r) => r.seq },
            { id: 'ticket', label: t`委托序号`, width: 83, cell: (r) => r.id },
            { id: 'account', label: t`副本账户`, width: 145, cell: (r) => r.account },
            { id: 'symbol', label: t`品种`, width: 129, cell: (r) => r.instrument },
            { id: 'side', label: t`方向`, width: 70, cell: (r) => side(r.side) },
            { id: 'qty', label: t`本次成交`, width: 94, cell: (r) => r.qty.toFixed() },
            { id: 'price', label: t`成交价`, width: 86, cell: (r) => r.price.toFixed() },
            { id: 'fee', label: t`本次费用`, width: 113, cell: (r) => r.fee.toFixed() },
            { id: 'cash', label: t`成交后可用`, width: 140, cell: (r) => r.cash.toFixed() },
          ]}
        />
      )}
      <ListTable
        label={t`隔离账户结算`}
        rows={fundLocks(plan)}
        rowId={(w) => w.id}
        columns={[
          { id: 'account', label: t`副本账户`, width: 163, cell: (w) => w.name },
          { id: 'unit', label: t`币种`, width: 90, cell: () => plan.currency },
          { id: 'initial', label: t`期初可用`, width: 133, cell: (w) => w.opening?.toFixed() ?? '—' },
          { id: 'fees', label: t`已扣费用`, width: 130, cell: (w) => w.fee.toFixed() },
          {
            id: 'cash',
            label: t`剩余可用`,
            width: 142,
            cell: (w) => (
              <span
                data-balance={w.id}
                data-opening={w.opening?.toFixed()}
                data-cash={w.cash?.toFixed()}
                data-reserved={w.locked.toFixed()}
                data-free={w.free?.toFixed()}
                data-fees={w.fee.toFixed()}
              >
                {w.free?.toFixed() ?? '—'}
              </span>
            ),
          },
          { id: 'frozen', label: t`限价买单预留`, width: 120, cell: (w) => w.locked.toFixed() },
        ]}
      />
      <ListTable
        label={t`成交后目标缺口`}
        rows={matchedTargets(plan)}
        rowId={(r) => r.instrument}
        columns={[
          { id: 'ref', label: t`品种`, width: 138, cell: (r) => r.instrument },
          { id: 'projected', label: t`原含在途`, width: 108, cell: (r) => r.projected.toFixed() },
          { id: 'done', label: t`净成交`, width: 92, cell: (r) => r.net.toFixed() },
          { id: 'weight', label: t`成交后权重`, width: 118, cell: (r) => pct(r.weight.toNumber()) },
          { id: 'goal', label: t`目标权重`, width: 103, cell: (r) => pct(r.goal.toNumber()) },
          {
            id: 'gap',
            label: t`数量缺口`,
            width: 111,
            cell: (r) => (
              <span
                data-gap={r.gap.toFixed()}
                data-instrument={r.instrument}
                data-unit={r.unit.toFixed()}
                data-base={plan.base.toFixed()}
                data-goal={r.goal.toFixed()}
                data-projected={r.projected.toFixed()}
                data-net={r.net.toFixed()}
                data-working={r.working.toFixed()}
                data-uncovered={r.uncovered.toFixed()}
              >
                {r.gap.toFormat(4)}
              </span>
            ),
          },
          { id: 'pending', label: t`待撮合净量`, width: 114, cell: (r) => r.working.toFixed() },
          { id: 'uncovered', label: t`未覆盖缺口`, width: 118, cell: (r) => r.uncovered.toFormat(4) },
        ]}
      />
    </section>
  )
}
