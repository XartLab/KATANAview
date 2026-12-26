// SPDX-License-Identifier: AGPL-3.0-only
import type { LaunchBacktest } from './engine-launch.ts'

/** 测试用的一份启动凭据。 */
export const TEST_BACKTEST: LaunchBacktest = {
  timeframe: 'M1',
  from: 1,
  to: 60_001,
  bars: 2,
  source: 'service:okx',
  costs: {
    commission: 0.05,
    commissionFrom: 'venue',
    slippage: 0,
    slippageFrom: 'none',
    funding: 'wanted',
    fundingShort: false,
  },
  capital: 1000,
  result: { profit: 12, profitRate: 0.012, drawdown: 8, drawdownRate: 0.008, trades: 3 },
  tuning: { tried: 20, from: 1, split: 40_001, to: 60_001 },
  report: {
    chartId: 'c1',
    layerId: 'l1',
    symbol: 'BTCUSDT-PERP.OKX',
    asked: 'x',
    span: { slot: 's', from: 1, to: 60_001, chart: false },
  },
}
