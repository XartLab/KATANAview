// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { BUILTIN_SIGNALS } from '@katanaview/market/cn-minute-signals'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Instrument } from '@katanaview/market/instruments'
import { z } from 'zod'
import { MinuteSignalReplayView } from './adapters/MinuteSignalReplayView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { replayParams, type ListScope, type ReplayParams } from './minute-signal-replay'

// 盘中信号回放件（MinuteSignalReplay，TSP G03 / G04，#2760）的目录登记。symbol 绑联动组的品种，params 绑 /params（件里的选择整份写回，渲染器给 setParams）。
// 品种的简称、板块与 ST 标记从数据源的品种目录取（取一次，换了数据源再取）。属性不写说明：内置工具用的件，Agent 照抄「盘中信号回放」的定义就行。

const MinuteSignalReplayApi = {
  name: 'MinuteSignalReplay',
  schema: z.object({ symbol: DynamicValueSchema, params: DynamicValueSchema }).strict(),
} satisfies ComponentApi

/** 范围里这些品种的目录条目（简称、板块、ST 标记，算涨跌停价要）：问各自的数据源要品种目录（同一个源只问一次）。 */
function useInstruments(env: AnalysisEnv, refs: readonly string[]): ReadonlyMap<string, Instrument> {
  const [found, setFound] = useState<ReadonlyMap<string, Instrument>>(new Map())
  const key = refs.join(',')
  useEffect(() => {
    let live = true
    const sources = new Map(refs.flatMap((ref) => (env.source(ref) ? [[env.source(ref)!.id, env.source(ref)!]] : [])))
    void Promise.all(
      [...sources.values()].map((source) =>
        source.directory().then(
          ({ instruments }) => instruments,
          () => [],
        ),
      ),
    ).then((lists) => {
      if (!live) return
      const wanted = new Set(refs)
      const next = new Map<string, Instrument>()
      for (const list of lists) for (const item of list) if (wanted.has(item.ref)) next.set(item.ref, item)
      setFound(next)
    })
    return () => {
      live = false
    }
    // refs 由 key 表达
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [env, key])
  return found
}

const EMPTY_LIST: ListScope = { name: '', symbols: [] }
const noList = () => EMPTY_LIST
const noSubscribe = () => () => {}

export function createMinuteSignalComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(MinuteSignalReplayApi, ({ props }) => {
      const raw =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const params = replayParams(raw, BUILTIN_SIGNALS)
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const onParams = (next: ReplayParams) => {
        if (typeof setParams === 'function') (setParams as (value: unknown) => void)({ ...raw, ...next })
      }
      const symbol = plainText(props.symbol) || null
      const watchlist = useSyncExternalStore(env.watchlist?.subscribe ?? noSubscribe, env.watchlist?.get ?? noList)
      const refs = params.scope === 'watchlist' ? watchlist.symbols : symbol ? [symbol] : []
      const instruments = useInstruments(env, refs)
      return (
        <MinuteSignalReplayView
          params={params}
          onParams={onParams}
          symbol={symbol}
          watchlist={env.watchlist ? watchlist : undefined}
          source={env.source}
          instruments={instruments}
          onShow={env.minuteSignals?.show}
          onMarks={env.minuteSignals?.mark}
          actions={env.rowActions}
        />
      )
    }),
  ]
}
