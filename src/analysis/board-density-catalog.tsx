// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { useMemo, type ReactNode } from 'react'
import { z } from 'zod'
import { now as clockNow } from '../connections/clock'
import { ReasonText } from '../ui/ReasonText'
import { StaleNote } from '../ui/StaleNote'
import { useRelatedName } from './adapters/board-focus'
import { MarketHeadView } from './adapters/MarketHeadView'
import { SealOutcomeView } from './adapters/SealOutcomeView'
import { ThemeLanesView } from './adapters/ThemeLanesView'
import { staleIn } from './cn-pieces'
import type { AnalysisEnv } from './functions'
import { ladderDay, ladderEnd } from './ladder-replay-model'
import { latestDataDay } from './board-clock'
import { marketHead } from './market-head-model'
import { downIndustries, outcomeStocks } from './seal-outcome-model'
import { tableData } from './table-rows'
import { laneStocks, themeLanes } from './theme-lanes-model'

// 「盘前盘中盘后」看板的三个件（#3124）：报头 MarketHead、「题材龙头」ThemeLanes、「打板盈亏」SealOutcome。点一只票写进联动组的品种。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这几个件是内置工具用的。

const VALUE = DynamicValueSchema

const MarketHeadApi = {
  name: 'MarketHead',
  schema: z
    .object({ indices: VALUE, breadth: VALUE, sentiment: VALUE, history: VALUE, intraday: VALUE, date: VALUE })
    .strict(),
} satisfies ComponentApi

const ThemeLanesApi = {
  name: 'ThemeLanes',
  schema: z.object({ reasons: VALUE, limitUp: VALUE, matrix: VALUE }).strict(),
} satisfies ComponentApi

const SealOutcomeApi = {
  name: 'SealOutcome',
  schema: z.object({ prev: VALUE, limitUp: VALUE, broken: VALUE, limitDown: VALUE }).strict(),
} satisfies ComponentApi

/** 取到过、重取失败：数留着最后一次的，写停在几点、为什么（决策记录 0037）。 */
const staleNote = (values: readonly unknown[]) => {
  const stale = staleIn(values)
  return stale && <StaleNote className="is-inline" at={stale.at} reason={stale.reason} />
}

/** 取到头了还有空着的理由：有表带原因写第一个；一张也没给行写「没有数据」；还在路上的什么也不写。 */
export function lackNote(values: readonly unknown[]): ReactNode {
  if (values.includes(undefined)) return undefined
  const tables = values.map((value) => tableData(value))
  const reason = tables.find((table) => table.reason)?.reason
  if (reason || tables.every((table) => table.rows.length === 0)) return <ReasonText reason={reason} />
  return undefined
}

const asOfOf = (value: unknown): number | null => {
  const asOf = (value as { asOf?: unknown } | null | undefined)?.asOf
  return typeof asOf === 'number' && Number.isFinite(asOf) ? asOf : null
}

export function createBoardDensityComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(MarketHeadApi, ({ props }) => {
      const { indices, breadth, sentiment, history, intraday, date } = props
      const head = useMemo(
        () =>
          marketHead({
            indices: tableData(indices).rows,
            breadth: tableData(breadth).rows,
            sentiment: tableData(sentiment).rows,
            history: tableData(history).rows,
            intraday: tableData(intraday).rows,
            date: typeof date === 'string' && date !== '' ? date : null,
            latest: latestDataDay(clockNow()),
            breadthAsOf: asOfOf(breadth),
          }),
        [indices, breadth, sentiment, history, intraday, date],
      )
      const tables = [indices, breadth, sentiment, history, intraday]
      return <MarketHeadView head={head} stale={staleNote(tables)} lack={lackNote(tables)} />
    }),
    createComponentImplementation(ThemeLanesApi, ({ props }) => {
      const { t } = useLingui()
      const reasons = useMemo(() => tableData(props.reasons), [props.reasons])
      const matrix = useMemo(() => tableData(props.matrix), [props.matrix])
      const limitUp = useMemo(() => tableData(props.limitUp), [props.limitUp])
      const stocks = useMemo(() => laneStocks(reasons.rows, limitUp.rows), [reasons, limitUp])
      const lanes = useMemo(() => themeLanes(stocks, matrix.rows), [stocks, matrix])
      const asOf = asOfOf(props.reasons)
      const day = ladderDay(reasons.rows, asOf)
      const picked = useRelatedName()
      return (
        <ThemeLanesView
          key={day}
          lanes={lanes}
          stale={staleNote([props.reasons, props.limitUp, props.matrix])}
          total={stocks.length}
          empty={
            props.reasons === undefined ? (
              t`正在读取`
            ) : reasons.reason ? (
              <ReasonText reason={reasons.reason} />
            ) : (
              t`这一天还没有涨停`
            )
          }
          day={day ?? ''}
          end={ladderEnd(day, asOf)}
          picked={picked}
          onStock={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
    createComponentImplementation(SealOutcomeApi, ({ props }) => {
      const { t } = useLingui()
      const { prev, limitUp, broken, limitDown } = props
      const tables = useMemo(
        () => ({
          prev: tableData(prev),
          limitUp: tableData(limitUp),
          broken: tableData(broken),
          limitDown: tableData(limitDown),
        }),
        [prev, limitUp, broken, limitDown],
      )
      const stocks = useMemo(
        () =>
          outcomeStocks({
            prev: tables.prev.rows,
            limitUp: tables.limitUp.rows,
            broken: tables.broken.rows,
            limitDown: tables.limitDown.rows,
          }),
        [tables],
      )
      const reason = tables.prev.reason ?? tables.limitUp.reason ?? tables.broken.reason
      return (
        <SealOutcomeView
          stocks={stocks}
          stale={staleNote([prev, limitUp, broken, limitDown])}
          down={{ count: tables.limitDown.rows.length, industries: downIndustries(tables.limitDown.rows) }}
          empty={prev === undefined ? t`正在读取` : reason ? <ReasonText reason={reason} /> : t`昨天和今天都没有涨停`}
          onStock={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
  ]
}
