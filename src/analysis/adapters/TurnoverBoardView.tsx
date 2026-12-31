// SPDX-License-Identifier: AGPL-3.0-only
import { Cluster, EmphasisProvider, Stack } from '@katana-ui/react'
import { cnLabelsZh, TurnoverForecast } from '@katana-ui/react/cn'
import { ChangeText } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { StaleNote } from '../../ui/StaleNote'
import { formatValue, type Stale } from '../format'
import { fill } from './fill'
import type { ProjectionRow } from '../limit-desk-model'

// 「预测成交」的画法：组件库的 TurnoverForecast，每分钟一个点，悬停或拖动看那一分钟。
// 预测是服务按近几日分时节奏算的，件只画，不自己外推。

export type TurnoverForecastProps = {
  rows: readonly ProjectionRow[]
  reason?: string | Problem | null
  /** 刷新失败、留着上一次的行（决策记录 0037）：大数照最后一次的写，上面写「停在 14:32 · 原因」，不当成此刻的读数。 */
  stale?: Stale | null
  /** 昨日涨停今日平均涨跌幅与红盘率（小数）；取不到是 null。 */
  prevChange: number | null
  prevRedRate: number | null
}

export function TurnoverBoardView(props: TurnoverForecastProps) {
  const { t } = useLingui()
  const series = useMemo(
    () =>
      props.rows.map((row) => ({
        time: row.clock.slice(0, 5),
        today: row.cumAmount,
        forecast: row.projected,
        note:
          row.status === 'too_early'
            ? t`开盘太早，暂不估算`
            : row.status === 'few_days'
              ? t`近几日分时只有 ${row.profileDays ?? 0} 天，暂不估算`
              : row.status === 'no_data'
                ? t`这一分钟的累计成交取不到`
                : t`估算 · 按近 ${row.profileDays ?? 0} 日分时节奏`,
      })),
    [props.rows, t],
  )
  return (
    <Stack gap="space-1" className="kc-an-fill" style={fill(140)}>
      {props.stale && <StaleNote className="is-inline" at={props.stale.at} reason={props.stale.reason} />}
      {props.rows.length === 0 ? (
        <div>{props.reason ? <ReasonText reason={props.reason} /> : t`还没有分时`}</div>
      ) : (
        <EmphasisProvider value="compact">
          <TurnoverForecast
            series={series}
            yesterdayTotal={props.rows.at(-1)?.prevTotal ?? null}
            labels={{ ...cnLabelsZh.turnoverForecast, yesterdayTotal: t`上一交易日全天`, versusTotal: t`比上一交易日` }}
          />
        </EmphasisProvider>
      )}
      <Cluster gap="space-2" data-slot="turnover-forecast-prev">
        <span>{t`昨日涨停今日`}</span>
        {props.prevChange === null ? <b>—</b> : <ChangeText value={props.prevChange * 100} />}
        <span>{t`红盘率`}</span>
        <b>
          {props.prevRedRate === null
            ? '—'
            : formatValue(props.prevRedRate, 'percent', { digits: 0, signed: false }).text}
        </b>
      </Cluster>
    </Stack>
  )
}
