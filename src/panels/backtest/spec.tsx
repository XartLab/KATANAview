// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const BacktestBody = lazyBody(() => import('./BacktestBody'), 'BacktestBody')

// 回测（策略报告）：目录「量化」组（照 TradingView 策略测试器、OpenMarket Strategy Tester，#637、#1993）。
// 图上的策略脚本在本机服务的回放撮合上跑（决策记录 2026-11-15「脚本策略接口」），这里出报告。面板设置（#2170）：A 股约束开关（图上的策略跟着重跑）、无风险利率（年化 %，默认 TradingView 的 2%，A 股口径待定）；
// 离场规则与滑点（#3039，规则见执行包 strategy-sim.ts 的 X1–X5）：止损、止盈、最长持有默认 0 = 关（TSP e86be45 的 stop_loss、take_profit、
// max_hold_days 默认 None，backend/app/strategy/engine.py 198 行起、strategy.py 1534–1566 行）；滑点默认 -1 = 按脚本声明（Pine 默认 0 跳）。
// 上限只挡写错的数（同本机服务 research/route.ts 的校验），不是建议值。

export const backtestSpec: PanelSpec = {
  kind: 'backtest',
  settingsTitle: msg`图表脚本回测`,
  tabs: [],
  fields: [
    { key: 'ashare', label: msg`A 股约束`, tab: 'view', type: 'bool', default: true },
    {
      key: 'riskFree',
      label: msg`无风险利率`,
      tab: 'view',
      type: 'number',
      default: 2,
      min: -10,
      max: 30,
      step: 0.1,
      unit: '%',
    },
    {
      key: 'stopLoss',
      label: msg`止损`,
      tab: 'view',
      type: 'number',
      default: 0,
      min: 0,
      max: 99,
      step: 0.5,
      unit: '%',
    },
    {
      key: 'takeProfit',
      label: msg`止盈`,
      tab: 'view',
      type: 'number',
      default: 0,
      min: 0,
      max: 999,
      step: 0.5,
      unit: '%',
    },
    { key: 'maxHold', label: msg`最长持有`, tab: 'view', type: 'number', default: 0, min: 0, max: 10_000, step: 1 },
    { key: 'slippage', label: msg`滑点（跳）`, tab: 'view', type: 'number', default: -1, min: -1, max: 100, step: 1 },
  ],
  tools: [],
  Body: BacktestBody,
  status: () => 'ready',
}
