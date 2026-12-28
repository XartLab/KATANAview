// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'

// 盘中异动聚合与 5 分钟涨速（#2689，对齐表 TSP A03、复盘吧 Z09）。字段与单位只在这里定义；怎么算在市场包的纯函数
// （cn-intraday-signals.ts、cn-speed.ts），本机服务与模拟源跑同一份。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const noParams = z.object({}).strict()
const CNY = 'CNY'
const PERCENT = '%'

/**
 * 盘中异动聚合：此刻的全市场快照逐只判七种信号（涨停、炸板、跌停翘板、跌停、60 日新高、60 日新低、放量），命中的一只票一行，
 * 按最高信号的优先级排、同级按 |涨跌幅| 从大到小。signals 是命中的信号编号按优先级用逗号连起来（limitUp,newHigh,volumeSurge），
 * top 是最高的那一种，priority 是它的次序（0 涨停 … 6 放量）。60 日新高新低只用今天以前的日线（PIT）；日线存档不够的票不判这两种。
 */
export const CN_INTRADAY_SIGNALS: DatasetDefinition<typeof noParams> = {
  id: 'cn.intradaySignals',
  name: 'Intraday signal board',
  shape: 'table',
  params: noParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('last', 'Last', 'number', 'value', CNY),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('amount', 'Turnover', 'number', 'value', CNY),
    field('turnoverRate', 'Turnover rate', 'number', 'percent', PERCENT),
    field('volumeRatio', 'Volume ratio', 'number', 'value'),
    field('signals', 'Signals', 'text', 'category'),
    field('top', 'Top signal', 'text', 'category'),
    field('priority', 'Priority', 'number', 'value'),
  ],
}

/**
 * 5 分钟涨速：全市场一只票一行，speed = 此刻价 ÷ 不晚于 5 分钟前的最近一次快照价 − 1（%）。
 * 服务按轮存下的快照不够 5 分钟时 speed 是空，sampleMinutes 写实际攒了几分钟；够了时 sampleMinutes 是比的那两份快照相隔几分钟。
 */
export const CN_SPEED: DatasetDefinition<typeof noParams> = {
  id: 'cn.speed',
  name: 'Five-minute speed',
  shape: 'table',
  params: noParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('last', 'Last', 'number', 'value', CNY),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('speed', '5-minute change', 'number', 'percent', PERCENT),
    field('sampleMinutes', 'Sample minutes', 'number', 'value'),
    field('amount', 'Turnover', 'number', 'value', CNY),
    field('turnoverRate', 'Turnover rate', 'number', 'percent', PERCENT),
  ],
}
