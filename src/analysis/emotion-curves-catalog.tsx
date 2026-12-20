// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import { EmotionCurvesView } from './adapters/EmotionCurvesView'
import {
  daysOf,
  MEMBER_KINDS,
  parseCurves,
  parseIndexes,
  parseWindow,
  type CurveKey,
  type MemberKind,
} from './emotion-curves-model'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { useIndexCandles } from './use-index-candles'

// 「情绪走势」件（EmotionCurves，#2703）的目录登记：rows 是 cn.sentimentHistory，members 是 cn.emotionStocks（点开的那天），
// params 绑数据模型的 /params（window 区间、curves 曲线、indexes 叠的指数、day / kind 展开的那一格），件里的切换整个写回去（渲染器给 setParams，同 BoardRotation）。
// tradeDate 是联动的交易日：界面按它截掉之后的行（PIT 第二道）。不绑联动品种：绑了 /symbol 的工具会被当成「要先选品种」（definition.ts 的绑定探测）。
// 属性不写说明、不进给 Agent 的说明（agent-guide.ts 的 BUILT_IN_ONLY）：内置工具用，Agent 照抄「情绪走势」的定义就行。

const VALUE = DynamicValueSchema

const EmotionCurvesApi = {
  name: 'EmotionCurves',
  schema: z
    .object({
      rows: VALUE,
      members: VALUE,
      params: VALUE,
      tradeDate: VALUE.optional(),
    })
    .strict(),
} satisfies ComponentApi

const DATE = /^\d{4}-\d{2}-\d{2}$/

export function createEmotionCurvesComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(EmotionCurvesApi, ({ props }) => {
      const { t } = useLingui()
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const write = (patch: Record<string, unknown>) => {
        if (typeof setParams === 'function') (setParams as (next: unknown) => void)({ ...params, ...patch })
      }
      const rows = useMemo(() => tableData(props.rows), [props.rows])
      const members = useMemo(() => tableData(props.members), [props.members])
      const tradeDate = plainText(props.tradeDate)
      const upTo = DATE.test(tradeDate) ? tradeDate : null
      const days = useMemo(() => daysOf(rows.rows, upTo), [rows.rows, upTo])
      const dates = useMemo(() => days.map((day) => day.date), [days])
      const curves = parseCurves(params.curves)
      const indexes = parseIndexes(params.indexes)
      const indexOptions: (readonly [string, string])[] = [
        ['000001.XSHG', t`上证指数`],
        ['399001.XSHE', t`深证成指`],
        ['399006.XSHE', t`创业板指`],
        ['000688.XSHG', t`科创 50`],
      ]
      for (const symbol of indexes) if (!indexOptions.some(([id]) => id === symbol)) indexOptions.push([symbol, symbol])
      const candles = useIndexCandles(env, indexes, dates)
      const kindText = plainText(params.kind)
      const day = plainText(params.day)
      const expanded =
        DATE.test(day) && (MEMBER_KINDS as readonly string[]).includes(kindText)
          ? { date: day, kind: kindText as MemberKind }
          : null
      return (
        <EmotionCurvesView
          days={days}
          reason={rows.reason}
          pending={props.rows === undefined}
          curves={curves}
          onCurves={(next: CurveKey[]) => write({ curves: next.join(',') })}
          window={parseWindow(params.window)}
          onWindow={(window) => write({ window })}
          indexOptions={indexOptions}
          indexes={indexes.map((symbol) => ({
            symbol,
            name: indexOptions.find(([id]) => id === symbol)?.[1] ?? symbol,
            candles: candles[symbol]?.candles,
            reason: candles[symbol]?.reason,
          }))}
          onIndexes={(next) => write({ indexes: next.join(',') })}
          expanded={expanded}
          onExpand={(target) => write(target ? { day: target.date, kind: target.kind } : { kind: '' })}
          members={{ rows: members.rows, pending: props.members === undefined, reason: members.reason }}
          onLink={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
  ]
}
