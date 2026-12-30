// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineView } from '@katanaview/market/wire/engine'
import type { LedgerState } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { createStore, useSelector } from '@tanstack/react-store'
import { useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useDirectoryView } from '../../../connections/sources/data-sources'
import { createPriorTradeClient, PRIOR_TRADE_BATCH } from '../../../connections/sources/trade-prices'
import { PanelHostContext } from '../../kit/host'
import { usePublishInstanceFocus } from '../../kit/order/instance-focus'
import type { PanelContext } from '../../kit/types'
import {
  applyPriorTrades,
  costFillsOf,
  engineInstances,
  priorTradeKey,
  priorTradeQueries,
  strategyReview,
  type PriorTradeAnswer,
} from './analysis'
import {
  engineKey,
  fillSelection,
  instanceCostTrips,
  instanceKey,
  orderSelection,
  selectionFor,
  type Selection,
} from './selection'
import { currentPositionAccount } from './strategy-positions'
import type { StrategyInstance, StrategyView } from './types'

// 页签切换会卸载面板。只按宿主和窗格记选择，行情与台账始终从新快照解析。
const selections = new WeakMap<object, Map<string, Selection>>()

const priorTrades = createPriorTradeClient()

const NO_LEDGER = createStore<LedgerState>({ version: 0, status: 'unavailable', formatFound: null, exported: false })

export function useInstanceView(ctx: PanelContext, source: EngineView | null, now: number, compareCosts = false) {
  const { t, i18n } = useLingui()
  const host = useContext(PanelHostContext)
  const ledger = host?.ledger
  const { byRef } = useDirectoryView()
  const { version, status } = useSelector<LedgerState>(ledger?.store ?? NO_LEDGER)
  const data = status === 'ready' || status === 'unsaved' ? (ledger ?? null) : null
  const positionAccount = currentPositionAccount(source, now)
  const fresh = !!positionAccount
  // 台账原地更新，版本和语言变化时也要重算追踪与译文。
  const instances = useMemo(
    () => engineInstances(fresh ? source : null, data, byRef),
    // oxlint-disable-next-line react/exhaustive-deps
    [source, fresh, data, version, i18n.locale, byRef],
  )
  const panel = JSON.stringify([ctx.workspaceId, ctx.instance?.id])
  const [selection, setSelection] = useState<Selection>(
    () => (host && selections.get(host)?.get(panel)) ?? { key: null },
  )
  useEffect(() => {
    if (!host || !selection.key) return
    const saved = selections.get(host) ?? new Map<string, Selection>()
    saved.set(panel, selection)
    selections.set(host, saved)
  }, [host, panel, selection])
  const { selected, symbol, order, fill } = selectionFor(instances, selection)
  const fillId = fill?.tradeId
  const key = selected && instanceKey(selected)
  // 第一帧才默认选首行。之后固定实例身份，避免重排、删除、失联时误切别的实例。
  if (!selection.key && key) setSelection({ key })
  const { scope, trips, trip, focus } = useMemo(
    () => strategyReview({ selected, symbol, order, fill }, data),
    [data, selected, symbol, order, fill],
  )
  const costTrips = useMemo(() => instanceCostTrips(data, selected), [data, selected])
  const baseCosts = useMemo(() => costFillsOf(selected, data), [data, selected])
  const peers = useMemo(
    () =>
      compareCosts
        ? instances.filter((x) => x !== selected).map((instance) => ({ instance, fills: costFillsOf(instance, data) }))
        : [],
    [compareCosts, instances, selected, data],
  )
  // 引擎策略的成交没有到达价：事后问服务存的逐笔成交。问过的不再问；服务读不到就保持缺基准，手续费部分照常。
  const [prior, setPrior] = useState<ReadonlyMap<string, PriorTradeAnswer>>(new Map())
  const loading = useRef(false)
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  const queries = useMemo(() => {
    // 订单号只在实例内唯一。先各自找首笔成交，再按品种和时刻合并同一条行情查询。
    const recent = (a: { at: number }, b: { at: number }) => b.at - a.at
    const selectedFirst = priorTradeQueries(baseCosts).sort(recent)
    const other = peers.flatMap(({ fills }) => priorTradeQueries(fills)).sort(recent)
    return [...new Map([...selectedFirst, ...other].map((q) => [priorTradeKey(q), q])).values()]
  }, [baseCosts, peers])
  // 成功的批次立即进入统计，失败的留到显式重试。心跳带来新快照时仍只派一批。
  const pending = useMemo(
    () => queries.filter((q) => !prior.has(priorTradeKey(q)) && !failed.has(priorTradeKey(q))),
    [queries, prior, failed],
  )
  useEffect(() => {
    if (loading.current || !pending.length) return
    const batch = pending.slice(0, PRIOR_TRADE_BATCH)
    loading.current = true
    void priorTrades(batch).then((results) => {
      loading.current = false
      if (!results) {
        setFailed((current) => new Set([...current, ...batch.map(priorTradeKey)]))
        return
      }
      setPrior((current) => {
        const next = new Map(current)
        for (const { instrument, at, price, time } of results)
          next.set(priorTradeKey({ instrument, at }), price === null || time === null ? null : { price, time })
        return next
      })
    })
  }, [pending])
  const costFills = useMemo(() => applyPriorTrades(baseCosts, prior), [baseCosts, prior])
  const instanceCosts = useMemo(() => {
    if (!compareCosts) return
    const map = new Map(peers.map(({ instance, fills }) => [instance, applyPriorTrades(fills, prior)] as const))
    if (selected) map.set(selected, costFills)
    return map
  }, [compareCosts, peers, prior, selected, costFills])
  const failedPrices = queries.filter((q) => failed.has(priorTradeKey(q))).length
  usePublishInstanceFocus(ctx, focus)

  // 仅在切换实例、品种或选中成交时联动。心跳不能把用户手动查看的图表再拉回来。
  const follow = useEffectEvent((instrument: string, at: number | null) => {
    if (ctx.instance?.group == null) return
    if (ctx.instance.symbol !== instrument) ctx.dispatch({ type: 'symbol', symbol: instrument })
    if (at !== null)
      ctx.dispatch({ type: 'showRange', symbol: instrument, from: at, to: at, ...(trip ? { trip } : {}) })
  })
  const at = fill?.tsEvent ?? null
  useEffect(() => {
    if (symbol) follow(symbol, at)
  }, [key, symbol, order, fillId, at, selection])

  const view: StrategyView = {
    now,
    instances,
    positionAccount,
    focusIssue: (instance, target) => setSelection(orderSelection(instanceKey(instance), target)),
    selected,
    scope,
    costFills,
    instanceCosts,
    costTrips,
    costPending: pending.length > 0,
    failedPrices,
    retryPrices: () => setFailed(new Set()),
    symbol,
    order,
    fill,
    empty: !fresh ? t`引擎快照已过时` : selection.key ? t`该实例已不在当前引擎快照中` : '',
    pickSymbol: (symbol) => setSelection({ key, symbol }),
    pickOrder: (row) => {
      if (!row) setSelection({ key, symbol: symbol ?? undefined })
      else if (key && row.instrumentId && row.clientOrderId) setSelection(orderSelection(key, row))
    },
    pickFill: (fill) => {
      if (key && fill.instrumentId && fill.clientOrderId) setSelection(fillSelection(key, fill))
    },
    trace: (params) => ctx.openPanelDialog('trace', params),
  }
  const pickInstance = (id: string, symbol?: string) => {
    const target = instances.find((row) => row.id === id)
    if (target) setSelection({ key: instanceKey(target), symbol })
  }
  const created = (row: Pick<StrategyInstance, 'id' | 'account' | 'catalogId' | 'catalogVersion'>) => {
    if (source) setSelection({ key: instanceKey({ ...row, engine: engineKey(source) }) })
  }
  return { view, trips, fresh, pickInstance, created, hasSelection: !!selection.key }
}
