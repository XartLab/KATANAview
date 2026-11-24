// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { PanelSpec } from '../kit/types'
import { BacktestBody } from './BacktestBody'

// 回测（策略报告）：目录「量化」组（照 TradingView 策略测试器、OpenMarket Strategy Tester，#637、#1993）。
// 图上的策略脚本在本机服务的回放撮合上跑（决策记录 2026-11-15「脚本策略接口」），这里出报告；没有面板设置。

export const backtestSpec: PanelSpec = {
  kind: 'backtest',
  settingsTitle: msg`回测`,
  tabs: [],
  fields: [],
  tools: [],
  Body: BacktestBody,
  status: () => 'ready',
}
