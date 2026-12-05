// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { auctionCloseRows, auctionCloseSummary } from '@katanaview/market/cn-auction-close'
import { recapSessions } from '@katanaview/market/cn-recap-sessions'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import { renderProblem } from '../i18n/problem'
import { AuctionCloseView } from './adapters/AuctionCloseView'
import { SessionRecapView } from './adapters/SessionRecapView'
import type { AnalysisEnv } from './functions'
import { now } from '../connections/clock'
import { auctionCloseInput, auctionCloseReady, earliestStale, recapInput, RECAP_INDICES } from './recap-model'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 复盘的两个件（#2704）的目录登记：SessionRecap 四个时段（分时 cn.intraday 加盘口异动 cn.changes），AuctionClose 竞价 vs 收盘
// （竞价榜 cn.auction、那天的快照 cn.snapshot、那天的涨停池 cn.limitUp）。date 绑 /tradeDate：只用那一天的数；没写日子用分时里最近的那一天。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这两个件是内置工具用的（同 board-rotation-catalog.tsx）。

const VALUE = DynamicValueSchema

const SessionRecapApi = {
  name: 'SessionRecap',
  schema: z.object({ intraday: VALUE, changes: VALUE.optional(), date: VALUE.optional() }).strict(),
} satisfies ComponentApi

const AuctionCloseApi = {
  name: 'AuctionClose',
  schema: z
    .object({
      auction: VALUE,
      close: VALUE,
      limitUp: VALUE.optional(),
      date: VALUE.optional(),
      limit: z.number().int().min(1).max(500),
    })
    .strict(),
} satisfies ComponentApi

const BEIJING = 8 * 3_600_000
/** 取不到的原因：tableData 给的是原文或待翻的描述符。 */
const reasonText = (reason: Parameters<typeof renderProblem>[0] | string, i18n: Parameters<typeof renderProblem>[1]) =>
  typeof reason === 'string' ? reason : renderProblem(reason, i18n)
const asOfOf = (value: unknown): number | null => {
  const asOf = (value as { asOf?: unknown } | null)?.asOf
  return typeof asOf === 'number' ? asOf : null
}

export function createRecapComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(SessionRecapApi, ({ props }) => {
      const { i18n } = useLingui()
      const intraday = tableData(props.intraday)
      const changes = props.changes === undefined ? null : tableData(props.changes)
      const chosen = typeof props.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(props.date) ? props.date : null
      // 没写日子：分时里最近的那一天（分时本来就只给一天）。
      const date =
        chosen ??
        intraday.rows.reduce<string | null>((latest, row) => {
          if (typeof row.time !== 'number') return latest
          const day = new Date(row.time + BEIJING).toISOString().slice(0, 10)
          return latest === null || day > latest ? day : latest
        }, null)
      const changesAsOf = asOfOf(props.changes)
      const input = useMemo(
        () =>
          date === null
            ? null
            : recapInput(intraday.rows, changes && !changes.reason ? changes.rows : null, changesAsOf, date),
        [intraday.rows, changes, changesAsOf, date],
      )
      const day = useMemo(() => (input ? recapSessions(input) : null), [input])
      const reason = intraday.reason ? reasonText(intraday.reason, i18n) : null
      return (
        <TableLoading pending={props.intraday === undefined} fetching={env.fetching} onRetry={env.retry}>
          {reason || !day || !input ? (
            <p className="kc-an-table-reason is-unavailable">{reason ?? '—'}</p>
          ) : (
            <SessionRecapView
              day={day}
              main={input.indices.find((series) => series.symbol === RECAP_INDICES[0])!}
              stale={earliestStale(props.intraday, props.changes)}
              onLink={(symbol) => env.link('symbol', symbol)}
            />
          )}
        </TableLoading>
      )
    }),
    createComponentImplementation(AuctionCloseApi, ({ props }) => {
      const { t, i18n } = useLingui()
      const auction = tableData(props.auction)
      const close = tableData(props.close)
      const limitUp = props.limitUp === undefined ? null : tableData(props.limitUp)
      const rows = useMemo(
        () =>
          auctionCloseRows(
            auctionCloseInput(auction.rows, close.rows, limitUp && !limitUp.reason ? limitUp.rows : null, props.limit),
          ),
        [auction.rows, close.rows, limitUp, props.limit],
      )
      const chosen = typeof props.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(props.date) ? props.date : null
      // 收盘定稿前的当天：快照与涨停池是盘中的，不当「收盘」写（recap-model.ts 的 auctionCloseReady）。随取数重画时重判。
      const ready = auctionCloseReady(chosen, now())
      const problem = auction.reason ?? close.reason
      return (
        <TableLoading
          pending={props.auction === undefined || props.close === undefined}
          fetching={env.fetching}
          onRetry={env.retry}
        >
          <AuctionCloseView
            rows={problem || !ready ? [] : rows}
            summary={auctionCloseSummary(problem || !ready ? [] : rows)}
            reason={
              problem
                ? reasonText(problem, i18n)
                : ready
                  ? null
                  : t`收盘定稿（15:05）前不对照：现在的涨幅、涨停池还会变。要看已收盘的，在工具条上选上一个交易日。`
            }
            stale={ready ? earliestStale(props.auction, props.close, props.limitUp) : null}
            onLink={(symbol) => env.link('symbol', symbol)}
            actions={env.rowActions}
          />
        </TableLoading>
      )
    }),
  ]
}
