// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import { ReasonText } from '../ui/ReasonText'
import { NearLimitView } from './adapters/NearLimitView'
import type { AnalysisEnv } from './functions'
import { ladderEnd } from './ladder-replay-model'
import { nearPickOf, nearStocks } from './near-limit-model'
import { tableData } from './table-rows'
import { Waiting } from './views/Waiting'

// 「临近涨停」件（NearLimit，#2453）的目录登记：near 绑 cn.nearLimit，params 绑 /params，门槛和筛选写回去；点一只票写进联动组的品种。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的。

const VALUE = DynamicValueSchema
const BEIJING = 8 * 3_600_000

const NearLimitApi = {
  name: 'NearLimit',
  schema: z.object({ near: VALUE, params: VALUE }).strict(),
} satisfies ComponentApi

export function createNearLimitComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(NearLimitApi, ({ props }) => {
      const { t } = useLingui()
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const near = useMemo(() => tableData(props.near), [props.near])
      const raw = (props.near as { asOf?: unknown } | null | undefined)?.asOf
      const asOf = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
      const day = asOf === null ? null : new Date(asOf + BEIJING).toISOString().slice(0, 10)
      const end = ladderEnd(day, asOf)
      const gap = (props.near as { source?: { incomplete?: unknown } } | null | undefined)?.source?.incomplete
      const stocks = useMemo(() => nearStocks(near.rows, end), [near, end])
      const { within, tier, st, wide } = params
      const pick = useMemo(() => nearPickOf({ within, tier, st, wide }), [within, tier, st, wide])
      return (
        <NearLimitView
          key={day}
          stocks={stocks}
          empty={
            props.near === undefined ? (
              <Waiting>{t`正在读取，第一次要补齐今天的分钟线，约一分钟`}</Waiting>
            ) : near.reason ? (
              <ReasonText reason={near.reason} />
            ) : (
              t`今天还没有票离涨停到过 3% 以内`
            )
          }
          day={day ?? ''}
          end={end}
          pick={pick}
          incomplete={typeof gap === 'string' ? gap : undefined}
          onPick={(next) => {
            if (typeof setParams === 'function') (setParams as (value: unknown) => void)({ ...params, ...next })
          }}
          onStock={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
  ]
}
