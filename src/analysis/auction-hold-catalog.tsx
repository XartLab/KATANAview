// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import { ReasonText } from '../ui/ReasonText'
import { AuctionHoldView } from './adapters/AuctionHoldView'
import { holdStocks, recordedOf, showOf, sidesOf } from './auction-hold-model'
import type { AnalysisEnv } from './functions'
import { dayOf } from './ladder-replay-model'
import { tableData } from './table-rows'
import { Waiting } from './views/Waiting'

// 「涨停留存」件（AuctionHold，#3124）的目录登记：queue 绑 cn.auctionQueue，prev 给昨天几板，ladder 给开盘后封住没有。
// params 绑数据模型的 /params；点一只票写进联动组的品种。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的。

const VALUE = DynamicValueSchema

const AuctionHoldApi = {
  name: 'AuctionHold',
  schema: z.object({ queue: VALUE, prev: VALUE.optional(), ladder: VALUE.optional(), params: VALUE }).strict(),
} satisfies ComponentApi

const asOfOf = (value: unknown): number | null => {
  const time = (value as { asOf?: unknown } | null | undefined)?.asOf
  return typeof time === 'number' && Number.isFinite(time) ? time : null
}

export function createAuctionHoldComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(AuctionHoldApi, ({ props }) => {
      const { t } = useLingui()
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const queue = useMemo(() => tableData(props.queue), [props.queue])
      const prev = useMemo(() => tableData(props.prev), [props.prev])
      const ladder = useMemo(() => tableData(props.ladder), [props.ladder])
      const asOf = asOfOf(props.queue)
      const ladderAsOf = asOfOf(props.ladder)
      const day = asOf === null ? '' : dayOf(asOf)
      const stocks = useMemo(() => {
        const sides = sidesOf(prev.rows, ladder.rows, ladderAsOf, day)
        return holdStocks(queue.rows, sides.prev, sides.after)
      }, [queue, prev, ladder, ladderAsOf, day])
      const recorded = useMemo(() => recordedOf(queue.rows), [queue])
      return (
        <AuctionHoldView
          stocks={stocks}
          recorded={recorded}
          empty={
            props.queue === undefined ? (
              <Waiting>{t`正在读取`}</Waiting>
            ) : queue.reason ? (
              <ReasonText reason={queue.reason} />
            ) : (
              t`这一天竞价里没有挂在涨停价上的票`
            )
          }
          // 换了一天是另一批票：拖着的那一刻从头来。
          key={day}
          day={day}
          show={showOf(params.show)}
          onShow={(show) => {
            if (typeof setParams === 'function') (setParams as (value: unknown) => void)({ ...params, show })
          }}
          onStock={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
  ]
}
