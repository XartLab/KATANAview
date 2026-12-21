// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { beijingClock } from '@katanaview/market/cn-auction'
import { useMemo } from 'react'
import { z } from 'zod'
import { now as clockNow } from '../connections/clock'
import { useNow } from '../ui/use-now'
import { AuctionDeskView } from './adapters/AuctionDeskView'
import { itemsOf, type AuctionFilters } from './auction-model'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 「竞价」件（AuctionDesk，#2666）的目录登记：rows 是 cn.auction（wire/cn/premarket.ts），date 绑联动组的 /tradeDate（空串是没选），
// watchlist 绑 /watchlist（自选置顶；只拿来置顶，空自选不拦整格），params 绑 /params（tiers、sides、boards 三组药丸与 pin 置顶），件里的切换整个写回去。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件只给内置工具用（agent-guide.ts 的 BUILT_IN_ONLY）；
// Agent 要竞价的数，读 cn.auction 与 cn.auctionRecap 两张表。

const VALUE = DynamicValueSchema

const AuctionDeskApi = {
  name: 'AuctionDesk',
  schema: z
    .object({
      rows: VALUE,
      date: VALUE.optional(),
      watchlist: VALUE.optional(),
      params: VALUE,
    })
    .strict(),
} satisfies ComponentApi

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** 时段每半分钟重算一次（竞价进行中「已存到 09:18」按分钟走）。 */
const TICK_MS = 30_000

export function createAuctionComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(AuctionDeskApi, ({ props }) => {
      const now = useNow(TICK_MS, clockNow)
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const write = (next: Record<string, unknown>) => {
        if (typeof setParams === 'function') (setParams as (value: unknown) => void)({ ...params, ...next })
      }
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const watchlist = strings(props.watchlist)
      const watchKey = watchlist.join(',')
      const items = useMemo(
        () => itemsOf(data.rows, new Set(watchlist)),
        // 自选按内容比（每次渲染是新数组）。
        // oxlint-disable-next-line react-hooks/exhaustive-deps
        [data.rows, watchKey],
      )
      const raw = props.rows as { asOf?: unknown } | null | undefined
      const asOf = typeof raw?.asOf === 'number' && Number.isFinite(raw.asOf) ? raw.asOf : null
      const filters: AuctionFilters = {
        tiers: strings(params.tiers),
        sides: strings(params.sides),
        boards: strings(params.boards),
      }
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <AuctionDeskView
            items={items}
            date={asOf === null ? null : beijingClock(asOf).date}
            requested={plainText(props.date)}
            asOf={asOf}
            now={now}
            reason={data.reason}
            stale={data.stale}
            filters={filters}
            onFilters={(next) => write({ ...next })}
            pin={params.pin !== false}
            onPin={(pin) => write({ pin })}
            onLink={(symbol) => env.link('symbol', symbol)}
          />
        </TableLoading>
      )
    }),
  ]
}
