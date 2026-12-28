// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { Text } from '../../i18n/text'
import type { FieldSpec } from '../kit/types'

// 原页 OrderbookDOM-CnOIR4S9.js 的抽屉初值和输入范围，2026-12-22 核对。
// 不支持逐单的数据源仅列出所需的数据能力，不能把分档挂单转换成队列。
const stack = msg`挂单增减`,
  lot = msg`大额挂单 ●`,
  reload = msg`补单估计 ↻`,
  vap = msg`时段成交分布`,
  imbalance = msg`对角失衡 ▲ ▼`,
  vol = msg`大额成交 ◆`,
  recent = msg({ message: '近期成交', context: 'depth trades' })
const toggle = (group: Text, key: string, label: Text, enabled = false): FieldSpec => ({
  tab: 'signals',
  group,
  key,
  label,
  type: 'bool',
  default: enabled,
})
const number = (
  group: Text,
  key: string,
  label: Text,
  value: number,
  min = 0,
  max?: number,
  step?: number,
): FieldSpec => ({ tab: 'signals', group, key, label, type: 'number', default: value, min, max, step })
const unit = (group: Text, key: string, notional = false): FieldSpec => ({
  group,
  key,
  label: msg`门槛单位`,
  tab: 'signals',
  type: 'enum',
  default: notional ? 'notional' : 'native',
  options: [
    ['native', msg`原始数量`],
    ['notional', msg`名义金额`],
  ],
})
export const signalFields: FieldSpec[] = [
  toggle(stack, 'pullStack', msg`显示两侧挂撤量`, true),
  {
    group: stack,
    tab: 'signals',
    key: 'pullStackWindow',
    type: 'enum',
    label: msg`统计窗口`,
    default: '5',
    options: [
      ['1', msg`1 秒`],
      ['5', msg`5 秒`],
      ['30', msg`30 秒`],
    ],
  },
  number(stack, 'pullStackThreshold', msg`最小显示量`, 0),
  toggle(lot, 'bigLot', msg`标记大额挂单`),
  number(lot, 'bigLotThreshold', msg`挂单门槛`, 1000000),
  unit(lot, 'bigLotUnit', true),
  toggle(lot, 'bigLotSound', msg`出现大单时提示音`),
  { ...toggle(reload, 'reload', msg`标记估计补单`), hint: msg`按成交与可见深度变化估计，无法识别订单身份。` },
  number(reload, 'reloadWindow', msg`窗口（秒）`, 15, 1, 40, 1),
  number(reload, 'reloadMultiple', msg`相对可见挂量的倍数`, 3),
  number(reload, 'reloadThreshold', msg`最小估计补量`, 100000),
  unit(reload, 'reloadUnit', true),
  { ...toggle(vap, 'sessionVap', msg`显示时段成交量`, true), hint: msg`只累计连接后收到的逐笔成交。` },
  toggle(vap, 'pocVa', msg`POC 与价值区边界`, true),
  toggle(vap, 'sessionVapTotals', msg`买入、卖出与合计`),
  toggle(vap, 'dualProfile', msg`锚定后叠加原时段分布`, true),
  toggle(vap, 'singles', msg`标记两端低成交量价位 •`),
  number(vap, 'singlesThreshold', msg`两端成交量上限`, 4, 1),
  number(vap, 'sessionBoundaryUtcMinutes', msg`日切时间（UTC 零点后分钟）`, 0, 0, 1439, 1),
  { ...number(vap, 'vapAnchor', msg`锚定起点`, 0), tab: 'internal', noHistory: true },
  toggle(imbalance, 'imbalance', msg`对比相邻价位主动买卖量`),
  number(imbalance, 'imbalanceRatio', msg`失衡倍数`, 3, 1.1, 99, 0.1),
  number(imbalance, 'imbalanceFloor', msg`最小成交量`, 25),
  unit(imbalance, 'imbalanceUnit'),
  toggle(vol, 'bigVol', msg`标记大额成交`),
  number(vol, 'bigVolThreshold', msg`成交量门槛`, 250),
  unit(vol, 'bigVolUnit'),
  toggle(recent, 'recentTraded', msg`显示最近成交`, true),
  number(recent, 'recentTtl', msg`保留时间（秒）`, 5, 1, 60, 1),
  toggle(recent, 'recentSplit', msg`主动买卖分色`, true),
]
