// SPDX-License-Identifier: AGPL-3.0-only
import { engineFresh, type EngineView } from '@katanaview/market/wire/engine'
import type { LedgerState } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { createStore, useSelector } from '@tanstack/react-store'
import { useContext, useEffect, useEffectEvent, useMemo, useState } from 'react'
import { PanelHostContext } from '../../kit/host'
import { usePublishInstanceFocus } from '../../kit/order/instance-focus'
import type { PanelContext } from '../../kit/types'
import { costFillsOf, engineInstances, strategyReview } from './analysis'
import { engineKey, fillSelection, instanceKey, orderSelection, selectionFor, type Selection } from './selection'
import type { StrategyInstance, StrategyView } from './types'

// 页签切换会卸载面板。只按宿主和窗格记选择，行情与台账始终从新快照解析。
const selections = new WeakMap<object, Map<string, Selection>>()

const NO_LEDGER = createStore<LedgerState>({ version: 0, status: 'unavailable', formatFound: null, exported: false })

export function useInstanceView(ctx: PanelContext, source: EngineView | null, now: number) {
  const { t, i18n } = useLingui()
  const host = useContext(PanelHostContext)
  const ledger = host?.ledger
  const { version, status } = useSelector<LedgerState>(ledger?.store ?? NO_LEDGER)
  const data = status === 'ready' || status === 'unsaved' ? (ledger ?? null) : null
  const fresh = !!source && engineFresh(source, now)
  // 台账原地更新，版本和语言变化时也要重算追踪与译文。
  const instances = useMemo(
    () => engineInstances(fresh ? source : null, data),
    // oxlint-disable-next-line react/exhaustive-deps
    [source, fresh, data, version, i18n.locale],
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
  const costFills = useMemo(() => costFillsOf(selected, data), [data, selected])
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
    selected,
    scope,
    costFills,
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
  const pickInstance = (id: string) => {
    const target = instances.find((row) => row.id === id)
    if (target) setSelection({ key: instanceKey(target) })
  }
  const created = (row: Pick<StrategyInstance, 'id' | 'account' | 'catalogId' | 'catalogVersion'>) => {
    if (source) setSelection({ key: instanceKey({ ...row, engine: engineKey(source) }) })
  }
  return { view, trips, fresh, pickInstance, created, hasSelection: !!selection.key }
}
