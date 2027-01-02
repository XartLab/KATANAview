// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import { now as clockNow } from '../connections/clock'
import { ReasonText } from '../ui/ReasonText'
import { useBoardFocus } from './adapters/board-focus'
import { DeskFocusView } from './adapters/DeskFocusView'
import { PrevSealedView } from './adapters/PrevSealedView'
import { RecapHeadView } from './adapters/RecapHeadView'
import { latestDataDay } from './board-clock'
import { focusThemes, prevTiers, recapSeries, recapSpans, sealedToday } from './desk-model'
import type { AnalysisEnv } from './functions'
import { ladderDay } from './ladder-replay-model'
import { dayBreadth, marketHead } from './market-head-model'
import { moodLack, tableLack } from './mood-lack'
import { tableData } from './table-rows'

// 「盘前盘中盘后」看板照样例加的三个件（#3124）：DeskFocus 今天看什么、PrevSealed 昨天涨停的、RecapHead 盘后报头。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），内置工具用的，Agent 不照它写新工具。

const VALUE = DynamicValueSchema
/** 一屏放得下的题材数：两行四列。 */
const FOCUS_THEMES = 8
/** 盘后报头每一段写几个题材。 */
const SPAN_THEMES = 3

const DeskFocusApi = {
  name: 'DeskFocus',
  schema: z.object({ themes: VALUE, reasons: VALUE, ladder: VALUE, date: VALUE }).strict(),
} satisfies ComponentApi
const PrevSealedApi = {
  name: 'PrevSealed',
  schema: z.object({ prev: VALUE, reasons: VALUE }).strict(),
} satisfies ComponentApi
const RecapHeadApi = {
  name: 'RecapHead',
  schema: z
    .object({
      indices: VALUE,
      breadth: VALUE,
      sentiment: VALUE,
      history: VALUE,
      intraday: VALUE,
      turnover: VALUE,
      reasons: VALUE,
      limitUp: VALUE,
      date: VALUE,
    })
    .strict(),
} satisfies ComponentApi

const asOfOf = (value: unknown): number | null => {
  const asOf = (value as { asOf?: unknown } | null | undefined)?.asOf
  return typeof asOf === 'number' && Number.isFinite(asOf) ? asOf : null
}

export function createDeskComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(DeskFocusApi, ({ props }) => {
      const { t } = useLingui()
      const focus = useBoardFocus()
      const themes = useMemo(() => tableData(props.themes), [props.themes])
      const reasons = useMemo(() => tableData(props.reasons), [props.reasons])
      const ladder = useMemo(() => tableData(props.ladder), [props.ladder])
      const cards = useMemo(
        () => focusThemes(themes.rows, reasons.rows, ladder.rows, FOCUS_THEMES),
        [themes, reasons, ladder],
      )
      const day = ladderDay(reasons.rows, asOfOf(props.reasons)) ?? ''
      return (
        <DeskFocusView
          themes={cards}
          // 日 K 画到那一天为止：看往日时不露出后来的走势。
          day={typeof props.date === 'string' && props.date !== '' ? props.date : null}
          of={day}
          source={env.source}
          empty={
            props.themes === undefined ? (
              t`正在读取`
            ) : themes.reason ? (
              <ReasonText reason={themes.reason} />
            ) : (
              t`这一天没有涨停，认不出题材`
            )
          }
          picked={focus?.name ?? ''}
          onTheme={
            focus
              ? ({ name, stocks }) => focus.pick(name, { name, day, symbols: stocks.map((stock) => stock.code) })
              : undefined
          }
          onStock={(symbol, name) => {
            if (focus && focus.name !== name) focus.pick(name)
            env.link('symbol', symbol)
          }}
        />
      )
    }),
    createComponentImplementation(PrevSealedApi, ({ props }) => {
      const { t } = useLingui()
      const prev = useMemo(() => tableData(props.prev), [props.prev])
      const reasons = useMemo(() => tableData(props.reasons), [props.reasons])
      const tiers = useMemo(() => prevTiers(prev.rows, reasons.rows), [prev, reasons])
      return (
        <PrevSealedView
          tiers={tiers}
          empty={
            props.prev === undefined ? (
              t`正在读取`
            ) : prev.reason ? (
              <ReasonText reason={prev.reason} />
            ) : (
              t`前一个交易日没有涨停`
            )
          }
          onStock={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
    createComponentImplementation(RecapHeadApi, ({ props }) => {
      const { indices, breadth, sentiment, history, intraday, turnover, reasons, limitUp, date } = props
      const data = useMemo(() => {
        const past = tableData(history).rows
        const today = tableData(sentiment).rows
        return {
          head: marketHead({
            indices: tableData(indices).rows,
            breadth: dayBreadth(past, tableData(breadth).rows, today[0]?.date),
            sentiment: today,
            history: past,
            intraday: tableData(intraday).rows,
            turnover: tableData(turnover).rows,
            date: typeof date === 'string' && date !== '' ? date : null,
            latest: latestDataDay(clockNow()),
            breadthAsOf: asOfOf(breadth),
          }),
          series: (key: string) => recapSeries(past, today[0], key),
          spans: recapSpans(sealedToday(tableData(limitUp).rows, tableData(reasons).rows), SPAN_THEMES),
        }
      }, [indices, breadth, sentiment, history, intraday, turnover, reasons, limitUp, date])
      const why = tableData(sentiment).reason ?? tableData(history).reason
      return (
        <RecapHeadView
          {...data}
          reason={why ? <ReasonText reason={why} /> : null}
          lack={moodLack(sentiment)}
          shareLack={tableLack(breadth)}
          amountLack={tableLack(turnover) ?? tableLack(breadth)}
          spansLack={tableLack(reasons)}
        />
      )
    }),
  ]
}
