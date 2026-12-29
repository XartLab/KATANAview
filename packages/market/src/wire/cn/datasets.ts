// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetDefinition } from '../dataset.ts'
import { CN_BOARD_CHANGES } from './board-changes.ts'
import { CN_CHANGES } from './changes.ts'
import { CN_EARNINGS } from './earnings.ts'
import { CN_SHORT_TERM } from './short-term.ts'
import { CN_BOARDS, CN_BREADTH } from './boards.ts'
import { CN_DERIVED } from './derived.ts'
import { CN_ADJUST_FACTORS, CN_INDICES, CN_SNAPSHOT } from './market.ts'
import { CN_DRAGON_TIGER_DATASETS } from './dragon-tiger.ts'
import { CN_LIMIT_UP_REASONS, CN_POOLS } from './pools.ts'
import { CN_THEME_MATRIX, CN_THEMES } from './themes.ts'
import { CN_FUND_FLOW, CN_STOCK_FLOW } from './flows.ts'
import { CN_HOT_STOCKS, CN_KEY_NEWS, CN_NEWS } from './attention.ts'
import { CN_DAILY_BARS, CN_INTRADAY } from './intraday.ts'
import { CN_INTRADAY_SERIES } from './intraday-series.ts'
import { CN_PREMARKET_DATASETS } from './premarket.ts'
import { CN_REGIME } from './regime.ts'
import { CN_HISTORY_DATASETS } from './history.ts'
import { CN_CYCLE_DATASETS } from './cycle.ts'
import { CN_CLOSE_COMPARE, CN_DAILY_DIGEST } from './digest.ts'
import { CN_BOARD_INTRADAY_DATASETS } from './board-intraday.ts'
import { CN_FORMULA_DATASETS } from './formulas.ts'
import { CN_FINANCIALS } from './financials.ts'
import { CN_TURNOVER_PROJECTION } from './turnover.ts'
import { CN_SEALS } from './seals.ts'
import { CN_MARKET_STATS_DATASETS } from './market-stats.ts'
import { CN_NEAR_LIMIT } from './near-limit.ts'
import { CN_EVENTS } from './events.ts'
import { CN_BULL_DATASETS } from './bull.ts'
import { CN_AUCTION_BASE } from './auction-base.ts'
import { CN_INTRADAY_SIGNALS, CN_SPEED } from './signals.ts'

// A 股的全部标准数据集（#450）：按配置接的数据源只能映射到这里列着的编号，新加一个标准数据集要在这里登记一项。

export const CN_DATASETS: readonly DatasetDefinition[] = [
  ...CN_POOLS,
  ...CN_DERIVED,
  CN_LIMIT_UP_REASONS,
  CN_THEMES,
  CN_THEME_MATRIX,
  ...CN_DRAGON_TIGER_DATASETS,
  CN_SNAPSHOT,
  CN_INDICES,
  CN_ADJUST_FACTORS,
  CN_CHANGES,
  CN_BOARD_CHANGES,
  CN_BOARDS,
  CN_BREADTH,
  CN_FUND_FLOW,
  CN_STOCK_FLOW,
  CN_HOT_STOCKS,
  CN_INTRADAY,
  CN_INTRADAY_SERIES,
  CN_NEWS,
  CN_KEY_NEWS,
  ...CN_PREMARKET_DATASETS,
  ...CN_HISTORY_DATASETS,
  CN_REGIME,
  CN_EARNINGS,
  CN_SHORT_TERM,
  // 日 K（#2661）：追加在末尾。
  CN_DAILY_BARS,
  ...CN_CYCLE_DATASETS,
  CN_DAILY_DIGEST,
  CN_CLOSE_COMPARE,
  ...CN_BOARD_INTRADAY_DATASETS,
  ...CN_FORMULA_DATASETS,
  CN_FINANCIALS,
  CN_TURNOVER_PROJECTION,
  CN_SEALS,
  ...CN_MARKET_STATS_DATASETS,
  CN_NEAR_LIMIT,
  CN_EVENTS,
  ...CN_BULL_DATASETS,
  CN_AUCTION_BASE,
  CN_INTRADAY_SIGNALS,
  CN_SPEED,
]

/** A 股数据集里的钟点（首封、回封、快讯、报价时刻）是哪个时区的墙上时间：交易所所在的上海，北京时间。 */
export const CN_TIME_ZONE = 'Asia/Shanghai'

const CN_DATASET_IDS: ReadonlySet<string> = new Set(CN_DATASETS.map((definition) => definition.id))

/**
 * 这个数据集的时刻按哪个时区读：A 股的 cn.* 是 Asia/Shanghai，别的数据集没有自己的钟点（null，由显示时区决定）。
 * 隔夜外盘（cn.overseas）的报价时刻也算在内：它是给 A 股盘前看的，报价时刻照北京时间写，跟 A 股同一个钟。
 */
export const datasetTimeZone = (dataset: string): string | null => (CN_DATASET_IDS.has(dataset) ? CN_TIME_ZONE : null)
