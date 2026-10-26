// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 画图设置窗里 kind-config 的英文名（行标题、选项、统计项）的中文叫法。kind-config 是原样搬来的纯逻辑，里面的名字是 OpenTrader 的英文；
// 界面上走这张表翻成中文，英文界面直接用原文。叫法照 TradingView 中文版，没有的自拟；表里没有的名字原样显示。
// 同一个英文在不同工具里意思不同的（叉子线的 Inside、矩形的 Inside）用 "上下文:名字" 分开。

import { msg } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react/macro'

const LABELS: Record<string, MessageDescriptor> = {
  // 样式页行标题
  Line: msg`线`,
  Lines: msg`线`,
  Median: msg`中线`,
  'Price labels': msg`价格标签`,
  'Price label': msg`价格标签`,
  Border: msg`边框`,
  Color: msg`颜色`,
  Arrow: msg`箭头`,
  Label: msg`标签`,
  Flag: msg`旗`,
  VWAP: msg`VWAP`,
  // 延长
  'Extend left': msg`向左延长`,
  'Extend right': msg`向右延长`,
  'Extend lines left': msg`线向左延长`,
  'Extend lines right': msg`线向右延长`,
  'Extend left line': msg`向左延长线`,
  'Extend right line': msg`向右延长线`,
  // 统计
  'Price range': msg`价格范围`,
  'Percent change': msg`百分比变化`,
  'Pips range': msg`点数范围`,
  'Bars range': msg`K 线数`,
  'Date/time range': msg`日期/时间范围`,
  Distance: msg`距离`,
  Angle: msg`角度`,
  Left: msg`左`,
  Center: msg`中`,
  Right: msg`右`,
  Auto: msg`自动`,
  Top: msg`上`,
  Middle: msg`中`,
  Bottom: msg`下`,
  Inside: msg`里面`,
  Horizontal: msg`水平`,
  Vertical: msg`垂直`,
  // 叉子线
  'pitchfork:Original': msg`原始`,
  'pitchfork:Schiff': msg`Schiff`,
  'pitchfork:Modified Schiff': msg`改良 Schiff`,
  'pitchfork:Inside': msg`内部`,
  // 仓位统计
  'TP price offset': msg`止盈价格偏移`,
  'TP percent offset': msg`止盈百分比偏移`,
  'TP tick offset': msg`止盈跳动点偏移`,
  'TP amount': msg`止盈金额`,
  'TP PL': msg`止盈盈亏`,
  'Open/closed PL': msg`开仓/平仓盈亏`,
  Qty: msg`数量`,
  'Risk/reward ratio': msg`风险回报比`,
  'SL price offset': msg`止损价格偏移`,
  'SL percent offset': msg`止损百分比偏移`,
  'SL tick offset': msg`止损跳动点偏移`,
  'SL amount': msg`止损金额`,
  'SL PL': msg`止损盈亏`,
  // 艾略特级别
  Supermillennium: msg`超千年`,
  Millennium: msg`千年`,
  Submillennium: msg`次千年`,
  'Grand supercycle': msg`大超级周期`,
  Supercycle: msg`超级周期`,
  Cycle: msg`周期`,
  Primary: msg`主要`,
  Intermediate: msg`中级`,
  Minor: msg`次级`,
  Minute: msg`小`,
  Minuette: msg`细`,
  Subminuette: msg`次细`,
  Micro: msg`微`,
  Submicro: msg`次微`,
  Minuscule: msg`极微`,
  // K 线形态
  'HL bars': msg`高低柱`,
  'OC bars': msg`开收柱`,
  'Line - close': msg`线 - 收盘价`,
  'Line - open': msg`线 - 开盘价`,
  'Line - high': msg`线 - 最高价`,
  'Line - low': msg`线 - 最低价`,
  'Line - HL/2': msg`线 - 高低中值`,
  // 价格来源
  Open: msg`开盘价`,
  High: msg`最高价`,
  Low: msg`最低价`,
  Close: msg`收盘价`,
  // 仓位数量精度
  Default: msg`默认`,
  Integer: msg`整数`,
  '1 decimal': msg`1 位小数`,
  // 锚定 VWAP 带宽算法
  'Standard Deviation': msg`标准差`,
  Percentage: msg`百分比`,
}

/** 英文名 → 当前语言的叫法；表里没有的原样返回。 */
export function useLabel(): (english: string) => string {
  const { i18n } = useLingui()
  return (english) => {
    const descriptor = LABELS[english]
    return descriptor ? i18n._(descriptor) : english
  }
}

/** 水平、垂直对齐的选项：值是 kind-config 里的英文名，字样是中文。 */
export function useAlignOptions() {
  const label = useLabel()
  return {
    horz: ['Left', 'Center', 'Right'].map((name) => [name, label(name)] as const),
    vert: ['Top', 'Middle', 'Bottom'].map((name) => [name, label(name)] as const),
  }
}
