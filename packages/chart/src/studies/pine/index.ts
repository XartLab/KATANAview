// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyDef } from '../types'
import { pineStudy } from './adapter'
import { PATTERN_TITLES, PINE_STANDARD } from './catalog'
import { communityStudy, PINE_COMMUNITY } from './community'
import { candlestickPortAllPatterns, candlestickPortEntries } from './vendor/candlestick-port/adapter'

// 从 lightweight-charts-indicators 搬来的 TradingView 内置指标与 K 线形态，接进指标注册表。
// 我们自己已经有的（同 id，或同一个指标换了 id）不再重复注册，用我们的；两套合并见 #158。
const OURS = new Set([
  'sma',
  'ema',
  'rsi',
  'macd',
  'cci',
  'mfi',
  'obv',
  'adx',
  'ichimoku',
  'cvd',
  'bb', // bollinger
  'bop', // balance-of-power
  'stoch', // stochastic
  'parabolic-sar', // psar
  'zigzag', // 用它的算法、我们自己画（../zigzag.ts）
])
// 只用画图对象（line.new、label.new）出图的，等图表的画图层能画这些再接；自动关键价位改由 ../auto-levels.ts 画成水平线（#677）。
const DRAWINGS_ONLY = new Set(['auto-key-levels'])

/** 指标目录里给前端看的：英文原名（包自己的默认名；界面上的名字由宿主按语言给）、是指标还是 K 线形态。 */
export type PineInfo = { id: string; title: string; kind: 'indicator' | 'pattern' | 'community' }

const PATTERNS = [...candlestickPortEntries, candlestickPortAllPatterns].map(({ id, indicator }) => ({
  id: `pattern-${id}`,
  title: PATTERN_TITLES[id]?.title ?? indicator.metadata.title,
  short: indicator.metadata.shortTitle,
  module: indicator,
}))

const STANDARD = PINE_STANDARD.filter((entry) => !OURS.has(entry.id) && !DRAWINGS_ONLY.has(entry.id))

export const PINE_CATALOG: readonly PineInfo[] = [
  ...STANDARD.map(({ id, title }) => ({ id, title, kind: 'indicator' as const })),
  ...PATTERNS.map(({ id, title }) => ({ id, title, kind: 'pattern' as const })),
  ...PINE_COMMUNITY.map(({ id, title }) => ({ id, title, kind: 'community' as const })),
]

export const PINE_STUDIES: readonly StudyDef[] = [
  ...[...STANDARD, ...PATTERNS].map(({ id, title, short, module }) => pineStudy(id, title, short, module)),
  ...PINE_COMMUNITY.map(communityStudy),
]
