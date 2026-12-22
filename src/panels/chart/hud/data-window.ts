// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { parseSymbolRef } from '@katanaview/market/catalog'
import type { Layer } from '../../kit/types'
import { isCompare } from '../appearance/compare'
import type { LegendValues } from '../LiveChart'
import { barReadout, compareText, layerTitle, layerValues } from './readout'

// 数据窗口（#197）：十字线那一根（十字线不在图上是最新一根）的日期与时刻、开高低收、涨跌、量，再往下是比较的品种与每个指标各条线的值，
// 副图里的指标也在。照 TradingView 的 Data Window，2026-10-10 读自其帮助中心与 Charting Library 文档（只参考行为与排版）。
// 数值一律来自 readout.ts，跟图例是同一套取值与格式。

export type DataRow = {
  key: string
  label: string
  text: string
  /** 值的颜色：指标的线色。 */
  color?: string
  /** 涨跌着色。 */
  tone?: 'up' | 'down'
  /** 悬停提示。 */
  title?: string
}

/** 一节：比较的品种或一个指标。note 有字时写它，不写 rows（还不能算、隐藏了、没有值）。 */
export type DataSection = {
  id: string
  title: string
  /** 标题的颜色：比较品种的线色。 */
  color?: string
  muted: boolean
  note: string | null
  rows: DataRow[]
}

export type DataWindowModel = {
  /** 跟着最新一根（十字线不在图上）。没有数据时是 false。 */
  latest: boolean
  rows: DataRow[]
  sections: DataSection[]
}

export type DataWindowInput = {
  values: LegendValues | null
  /** 数据源连着、图建好了；没有时每一项都是「—」，不放样本数。 */
  live: boolean
  layers: readonly Layer[]
  /** 设置里的「成交量」：关着不写量（跟图例一致）。 */
  showVolume: boolean
  /** 设置里的「隐藏指标」：指标不写（跟图例一致）。 */
  hideIndicators: boolean
  /** 比较品种的线色与接不上的原因，按图层 id（图例也读这两份）。 */
  compares: { colors: ReadonlyMap<string, string>; notes: ReadonlyMap<string, string> }
}

export function dataWindowModel({
  values,
  live,
  layers,
  showVolume,
  hideIndicators,
  compares,
}: DataWindowInput): DataWindowModel {
  const bar = barReadout(values)
  // 日期和时刻分两行（窄栏里一行写不下，时刻会被截掉）；日线及以上的柱只有日期，不列时刻；没有数据时两行都是「—」。
  const rows: DataRow[] = [
    { key: 'date', label: t`日期`, text: values?.barTime.date ?? '—' },
    ...(values === null || values.barTime.clock !== null
      ? [{ key: 'time', label: t`时间`, text: values?.barTime.clock ?? '—' }]
      : []),
    { key: 'open', label: t`开盘`, text: bar.ohlc.open.text },
    { key: 'high', label: t`最高`, text: bar.ohlc.high.text },
    { key: 'low', label: t`最低`, text: bar.ohlc.low.text },
    { key: 'close', label: t`收盘`, text: bar.ohlc.close.text },
    { key: 'change', label: t`涨跌`, text: bar.change.text, ...(bar.change.tone && { tone: bar.change.tone }) },
    ...(showVolume ? [{ key: 'volume', label: t`成交量`, text: bar.volume }] : []),
  ]

  const sections: DataSection[] = []
  for (const layer of layers.filter(isCompare)) {
    const note = (live && compares.notes.get(layer.id)) || (layer.hidden ? t`已隐藏` : null)
    sections.push({
      id: layer.id,
      title: parseSymbolRef(String(layer.params?.symbol ?? '')).code,
      color: compares.colors.get(layer.id),
      muted: layer.hidden,
      note,
      rows: note
        ? []
        : [{ key: 'close', label: t`收盘`, text: compareText(live ? values?.compares[layer.id] : undefined) }],
    })
  }

  if (!hideIndicators) {
    const readouts = new Map(values?.studies.map((item) => [item.id, item]))
    for (const layer of layers.filter((item) => !isCompare(item))) {
      const shown = layerValues(layer, readouts.get(layer.id), live)
      // 画成表格的副图（集群统计）没有一条条的线，数在图上的表里，这里不列。
      if (shown.kind === 'values' && shown.values.length === 0) continue
      sections.push({
        id: layer.id,
        title: layerTitle(layer),
        muted: layer.hidden,
        note:
          shown.kind === 'note'
            ? shown.text
            : shown.kind === 'hidden'
              ? t`已隐藏`
              : shown.kind === 'empty'
                ? '—'
                : null,
        rows:
          shown.kind === 'values'
            ? shown.values.map((value) => ({
                key: value.key,
                label: value.title,
                text: value.text,
                color: value.color,
                title: value.title,
              }))
            : [],
      })
    }
  }

  return { latest: live && values?.latest === true, rows, sections }
}
