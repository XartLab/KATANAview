// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetDefinition } from '../dataset.ts'
import { CN_CHANGES } from './changes.ts'
import { CN_BOARDS, CN_BREADTH } from './boards.ts'
import { CN_DERIVED } from './derived.ts'
import { CN_ADJUST_FACTORS, CN_INDICES, CN_SNAPSHOT } from './market.ts'
import { CN_DRAGON_TIGER_DATASETS } from './dragon-tiger.ts'
import { CN_LIMIT_UP_REASONS, CN_POOLS } from './pools.ts'
import { CN_THEME_MATRIX, CN_THEMES } from './themes.ts'
import { CN_FUND_FLOW, CN_STOCK_FLOW } from './flows.ts'
import { CN_HOT_STOCKS, CN_NEWS } from './attention.ts'
import { CN_INTRADAY } from './intraday.ts'
import { CN_PREMARKET_DATASETS } from './premarket.ts'
import { CN_HISTORY_DATASETS } from './history.ts'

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
  CN_BOARDS,
  CN_BREADTH,
  CN_FUND_FLOW,
  CN_STOCK_FLOW,
  CN_HOT_STOCKS,
  CN_INTRADAY,
  CN_NEWS,
  ...CN_PREMARKET_DATASETS,
  ...CN_HISTORY_DATASETS,
]
