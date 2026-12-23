// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const BacktestBody = lazyBody(() => import('./BacktestBody'), 'BacktestBody')

// 回测（策略报告）：目录「量化」组（照 TradingView 策略测试器、OpenMarket Strategy Tester，#637、#1993）。
// 图上的策略脚本在本机服务的回放撮合上跑（决策记录 2026-11-15「脚本策略接口」），这里出报告。面板设置（#2170）：A 股约束开关（图上的策略跟着重跑）、无风险利率（年化 %，默认 TradingView 的 2%，A 股口径待定）；交易列表的排序（#2852）。

export const backtestSpec: PanelSpec = {
  kind: 'backtest',
  settingsTitle: msg`回测`,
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
    // 交易列表的排序（#2852）：「列 id:asc|desc」，空是回测的原始顺序；弹层的上一笔 / 下一笔跟它走。
    { key: 'sortTrades', label: msg`交易列表排序`, tab: 'view', type: 'text', default: '', maxLength: 40 },
  ],
  tools: [],
  Body: BacktestBody,
  status: () => 'ready',
}
