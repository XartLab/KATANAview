// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- .describe() 的中文是写给 Agent 看的组件说明（同 cn-catalog.tsx），不是界面文案 */
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import type { AnalysisEnv } from './functions'
import { minuteSeries } from './index-charts'
import { plainText } from './format'
import { tableData } from './table-rows'
import { CandlesView } from './views/CandlesView'
import { IntradayView } from './views/IntradayView'

// 指数页的两个件（#2661）：日 K（Candles）与分时（Intraday）。都是新交互（点一根换交易日、按昨收对称的一天横轴），
// 照决策记录 0058 的判据才进目录；画法用图表包（views/CandlesView、IntradayView）。说明写短：给 Agent 的说明有总长预算（agent-guide.test.ts）。

const text = (value: unknown): string | null => {
  const read = value === undefined || value === null ? '' : plainText(value)
  return read === '' ? null : read
}

const CandlesApi = {
  name: 'Candles',
  schema: z
    .object({
      rows: DynamicValueSchema.describe('日 K（如 cn.dailyBars）：date、open、high、low、close、volume'),
      selected: DynamicStringSchema.optional().describe('选中的日子，绑 /tradeDate；点一根写进去'),
      symbol: DynamicStringSchema.optional().describe('绑 /symbol，空时提示先选品种'),
    })
    .strict(),
} satisfies ComponentApi

const IntradayApi = {
  name: 'Intraday',
  schema: z
    .object({
      rows: DynamicValueSchema.describe('分时（如 cn.intraday）'),
      compare: z.boolean().optional().describe('几只的涨跌幅叠在一起比'),
      symbol: DynamicStringSchema.optional().describe('单只画它；对比时加粗它'),
      date: DynamicStringSchema.optional().describe('绑 /tradeDate，写进空态'),
      names: z.record(z.string(), z.string()).optional(),
    })
    .strict(),
} satisfies ComponentApi

export function createIndexComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(CandlesApi, ({ props }) => {
      const { t } = useLingui()
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const symbol = text(props.symbol)
      const selected = text(props.selected)
      // 选了交易日的组件才写得回去：没绑 selected 的只看不选。
      const bound = props.selected !== undefined
      return (
        <CandlesView
          rows={data.rows}
          selected={selected}
          onPick={bound ? (date) => env.link('tradeDate', date) : undefined}
          label={symbol ? t`${symbol} 日 K` : t`日 K`}
          reason={data.reason}
          empty={props.symbol !== undefined && !symbol ? t`先在指数表里点一只指数` : undefined}
        />
      )
    }),
    createComponentImplementation(IntradayApi, ({ props }) => {
      const { t } = useLingui()
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const symbol = text(props.symbol)
      const date = text(props.date)
      const all = useMemo(() => minuteSeries(data.rows), [data.rows])
      const compare = props.compare === true
      // 单只：表里是一包时挑联动的那只，挑不到画第一只。
      const series = useMemo(
        () =>
          compare
            ? all
            : all
                .filter((item) => item.symbol === symbol)
                .concat(all)
                .slice(0, 1),
        [all, compare, symbol],
      )
      return (
        <IntradayView
          series={series}
          mode={compare ? 'compare' : 'single'}
          highlight={symbol}
          names={props.names ?? {}}
          label={compare ? t`分时对比` : t`分时`}
          reason={data.reason}
          empty={date ? t`${date} 的分时取不到` : t`没有分时`}
        />
      )
    }),
  ]
}
