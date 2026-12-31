// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { AiInsightCard } from '@katana-ui/react/blocks'
import { fieldName } from '../../connections/sources/dataset-names'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { datasetZone } from '../../time/zone'
import { StaleNote } from '../../ui/StaleNote'
import { ReasonText } from '../../ui/ReasonText'
import { useInsightLabels } from '../../ui/use-insight-labels'
import { formatValue, plainText, type ValueFormat } from '../format'
import type { TableData, TableRow } from '../table-rows'

function numeric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** 只排相邻两点的真实变化，缺口两边不作比较。 */
export function insightChanges(values: readonly (number | null)[]) {
  return values
    .flatMap((value, point) => {
      const prev = values[point - 1]
      if (prev == null || value == null || value === prev || !Number.isFinite(value - prev)) return []
      return [{ point, amount: value - prev }]
    })
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .slice(0, 3)
}

export function InsightView({
  data,
  label,
  xField,
  valueField,
  format,
  summary,
  onRow,
}: {
  data: TableData
  label: string
  xField?: string
  valueField?: string
  format?: ValueFormat
  summary?: string
  onRow?: (row: TableRow) => void
}) {
  const { i18n, t } = useLingui()
  const labels = useInsightLabels()
  const zone = datasetZone(useDisplayZone(), data.exchangeZone)
  if (!xField || !valueField) {
    if (data.reason) return <ReasonText reason={data.reason} />
    return <p role="status">{data.rows.length ? t`请指定时间列和数值列` : labels.empty}</p>
  }
  const name = (key: string) => fieldName(i18n, key, data.fields?.find((f) => f.name === key)?.label ?? key)
  const print = (value: number, signed = false) => formatValue(value, format, { cn: data.cn, signed }).text
  const points = data.rows.map((row) => {
    const x = row[xField]
    return {
      label: typeof x === 'number' && Number.isFinite(x) ? formatDateTime(x, zone) : plainText(x),
      value: numeric(row[valueField]),
    }
  })
  const latest = points.at(-1)
  const previous = points.at(-2)
  const delta = latest?.value != null && previous?.value != null ? latest.value - previous.value : null
  const drivers = insightChanges(points.map((p) => p.value)).map(({ point, amount }) => ({
    id: String(point),
    point,
    amount,
    label: points[point].label,
    value: print(amount, true),
  }))
  const pick = onRow
    ? (index: number) => {
        if (data.rows[index]) onRow(data.rows[index])
      }
    : undefined
  return (
    <>
      {data.stale && <StaleNote className="is-inline" at={data.stale.at} reason={data.stale.reason} />}
      {data.reason ? (
        <ReasonText reason={data.reason} />
      ) : (
        <AiInsightCard
          labels={labels}
          metric={{
            id: JSON.stringify([label, xField, valueField]),
            label,
            series: name(valueField),
            points,
            format: print,
            value: latest?.value == null ? '—' : print(latest.value),
            period: latest?.label,
            comparison:
              delta !== null && Number.isFinite(delta) ? { value: print(delta, true), label: t`较上期` } : undefined,
          }}
          insight={{
            summary:
              summary ||
              (drivers.length
                ? t`相邻两期变动最大的是 ${drivers[0].label}，变化 ${drivers[0].value}。`
                : t`没有可比较的变动`),
            drivers,
          }}
          onPoint={pick}
          onSelect={pick ? (d) => pick(d.point!) : undefined}
        />
      )}
    </>
  )
}
