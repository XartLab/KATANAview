// SPDX-License-Identifier: AGPL-3.0-only
import { allPricesSpec } from '../all-prices/spec'
import { bidAskSpec } from '../bid-ask-tape/spec'
import { bookDeltaSpec } from '../book-delta/spec'
import { depthChartSpec } from '../depth-chart/spec'
import { domSpec } from '../dom/spec'
import { heatmapSpec } from '../heatmap/spec'
import { liquidityStatsSpec } from '../liquidity-stats/spec'
import { marketStatsSpec } from '../market-stats/spec'
import { orderBookSpec } from '../order-book/spec'
import { tapeSpec } from '../tape/spec'
import { tradesLiquidationsSpec } from '../trades-liquidations/spec'
import { volumeStatsSpec } from '../volume-stats/spec'
import { panelPack } from './define'

// dom 能下单：先让 core-trading 激活（现在只影响登记次序，以后包之间有真依赖时靠它）。
export const orderflow = panelPack(
  'orderflow',
  [
    domSpec,
    tapeSpec,
    bidAskSpec,
    allPricesSpec,
    heatmapSpec,
    orderBookSpec({ dom: domSpec, delta: bookDeltaSpec }),
    bookDeltaSpec,
    tradesLiquidationsSpec,
    volumeStatsSpec,
    liquidityStatsSpec,
    marketStatsSpec,
    depthChartSpec,
  ],
  ['core-trading'],
)
