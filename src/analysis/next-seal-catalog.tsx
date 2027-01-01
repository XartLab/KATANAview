// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { previousTradingDay } from '@katanaview/market/rules'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import { ReasonText } from '../ui/ReasonText'
import { NextSealView } from './adapters/NextSealView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { ladderDay, ladderEnd } from './ladder-replay-model'
import { nextStocks, pickOf } from './next-seal-model'
import { tableData } from './table-rows'
import { Waiting } from './views/Waiting'

// 「明日连板概率」件（NextSeal，#3124）的目录登记：ladder 绑 cn.ladder，reasons 给题材，before 是上一个交易日的梯队。
// params 绑数据模型的 /params，件里的框、筛选整个写回去（渲染器给 setParams）；点一只票写进联动组的品种。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的。

const VALUE = DynamicValueSchema
/** 收盘是第几分钟（ladderEnd 的口径：09:30 是 0，午休不占）。 */
const CLOSE = 240

const NextSealApi = {
  name: 'NextSeal',
  schema: z
    .object({
      ladder: VALUE,
      reasons: VALUE.optional(),
      before: VALUE.optional(),
      beforeReasons: VALUE.optional(),
      params: VALUE,
    })
    .strict(),
} satisfies ComponentApi

const asOfOf = (value: unknown): number | null => {
  const asOf = (value as { asOf?: unknown } | null | undefined)?.asOf
  return typeof asOf === 'number' && Number.isFinite(asOf) ? asOf : null
}

export function createNextSealComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(NextSealApi, ({ props }) => {
      const { t } = useLingui()
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const write = (next: Record<string, unknown>) => {
        if (typeof setParams === 'function') (setParams as (value: unknown) => void)({ ...params, ...next })
      }
      const ladder = useMemo(() => tableData(props.ladder), [props.ladder])
      const reasons = useMemo(() => tableData(props.reasons), [props.reasons])
      const before = useMemo(() => tableData(props.before), [props.before])
      const beforeReasons = useMemo(() => tableData(props.beforeReasons), [props.beforeReasons])
      const asOf = asOfOf(props.ladder)
      const today = useMemo(() => ladderDay(ladder.rows, asOf), [ladder, asOf])
      const last = today === null ? null : previousTradingDay(today, 'cn')
      // 存着的日子跟现在的上一个交易日对不上（换了日期），就当没点。
      const known = last !== null && plainText(params.back) === last
      const shown = known ? before : ladder
      const loaded = known ? props.before !== undefined && ladderDay(before.rows, null) === last : true
      const stocks = useMemo(
        () =>
          known
            ? nextStocks(before.rows, beforeReasons.rows, ladder.rows)
            : nextStocks(ladder.rows, reasons.rows, null),
        [known, ladder, before, reasons, beforeReasons],
      )
      return (
        <NextSealView
          stocks={loaded ? stocks : []}
          empty={
            (known ? props.before : props.ladder) === undefined ? (
              <Waiting>{t`正在读取`}</Waiting>
            ) : shown.reason ? (
              <ReasonText reason={shown.reason} />
            ) : (
              t`这一天没有封住的票，或者上游没给封单额`
            )
          }
          day={(known ? last : today) ?? ''}
          before={last}
          known={known}
          onKnown={(next) => write({ back: next ? last : null })}
          open={ladderEnd(today, asOf) < CLOSE}
          pick={pickOf(params)}
          onPick={(pick) => write(pick)}
          onStock={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
  ]
}
