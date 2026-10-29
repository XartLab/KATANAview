// SPDX-License-Identifier: AGPL-3.0-only
import { gapsStudy } from './gaps'
import { PIVOT_LEVELS, pivotPointsHighLow, pivotPointsStandard } from './pivot-points'
import type { StudyDef } from './types'
import { zigzag } from './zigzag'

// 标准枢轴点、高低点枢轴、之字转向、缺口（照 TradingView，#676）：算法与出处在 pivot-points.ts、zigzag.ts、gaps.ts，这里是参数表。
const PIVOT_POINTS_STANDARD: StudyDef = {
  id: 'pivots',
  title: '标准枢轴点（Pivot Points Standard）',
  short: 'Pivots',
  overlay: true,
  precision: null,
  inputs: [
    {
      key: 'type',
      label: '算法',
      type: 'enum',
      default: 'traditional',
      options: [
        ['traditional', 'Traditional'],
        ['fibonacci', 'Fibonacci'],
        ['woodie', 'Woodie'],
        ['classic', 'Classic'],
        ['dm', 'DM'],
        ['camarilla', 'Camarilla'],
      ],
    },
    {
      key: 'timeframe',
      label: '枢轴周期',
      type: 'enum',
      default: '1D',
      options: [
        ['auto', '自动'],
        ['1D', '日'],
        ['1W', '周'],
        ['1M', '月'],
        ['3M', '季'],
        ['12M', '年'],
      ],
    },
    { key: 'back', label: '往回画几段', type: 'int', default: 15, min: 1, max: 5000 },
    { key: 'showLabels', label: '显示标签', type: 'bool', default: true },
    { key: 'showPrices', label: '显示价格', type: 'bool', default: true },
    {
      key: 'labelsPosition',
      label: '标签位置',
      type: 'enum',
      default: 'left',
      options: [
        ['left', '左'],
        ['right', '右'],
      ],
      legend: false,
    },
    { key: 'width', label: '线宽', type: 'int', default: 1, min: 1, max: 4, legend: false },
    { key: 'color', label: '线色', type: 'color', default: '#fb8c00' },
    ...PIVOT_LEVELS.map((name) => ({ key: `show${name}`, label: name, type: 'bool' as const, default: true })),
  ],
  compute: pivotPointsStandard,
}

const pivotBars = (key: string, label: string) => ({
  key,
  label,
  type: 'int' as const,
  default: 10,
  min: 1,
  max: 500,
})

const PIVOT_POINTS_HIGH_LOW: StudyDef = {
  id: 'pivots-high-low',
  title: '高低点枢轴（Pivot Points High Low）',
  short: 'Pivots HL',
  overlay: true,
  precision: null,
  inputs: [
    pivotBars('highLeft', '高点 左边几根'),
    pivotBars('highRight', '高点 右边几根'),
    pivotBars('lowLeft', '低点 左边几根'),
    pivotBars('lowRight', '低点 右边几根'),
    { key: 'highTextColor', label: '高点 字色', type: 'color', default: '#000000' },
    { key: 'highLabelColor', label: '高点 标签色', type: 'color', default: '#ffffff' },
    { key: 'lowTextColor', label: '低点 字色', type: 'color', default: '#000000' },
    { key: 'lowLabelColor', label: '低点 标签色', type: 'color', default: '#ffffff' },
  ],
  compute: pivotPointsHighLow,
}

const ZIGZAG: StudyDef = {
  id: 'zigzag',
  title: '之字转向 ZigZag（Zig Zag）',
  short: 'ZigZag',
  overlay: true,
  precision: null,
  inputs: [
    { key: 'deviation', label: '反转价格偏离（%）', type: 'float', default: 5, min: 0.00001, max: 100, step: 0.5 },
    { key: 'depth', label: '枢轴腿', type: 'int', default: 10, min: 2, max: 1000 },
    { key: 'lineColor', label: '线色', type: 'color', default: '#2962ff' },
    { key: 'extendLast', label: '延伸到最后一根', type: 'bool', default: true },
    { key: 'showPrice', label: '显示反转价', type: 'bool', default: true },
    { key: 'showVolume', label: '显示累计成交量', type: 'bool', default: true },
    { key: 'showChange', label: '显示反转价格变化', type: 'bool', default: true },
    {
      key: 'priceDiff',
      label: '价格变化按',
      type: 'enum',
      default: 'Absolute',
      options: [
        ['Absolute', '价差'],
        ['Percent', '百分比'],
      ],
      legend: false,
    },
  ],
  compute: zigzag,
}

const GAPS: StudyDef = {
  id: 'gaps',
  title: '缺口（Gaps）',
  short: 'Gaps',
  overlay: true,
  precision: null,
  inputs: [
    { key: 'partial', label: '部分回补', type: 'bool', default: false },
    { key: 'max', label: '最多显示几个缺口', type: 'int', default: 20, min: 1, max: 500 },
    { key: 'minDeviation', label: '最小偏离（%）', type: 'float', default: 30, min: 0, max: 1000, step: 1 },
    { key: 'limitTrail', label: '限制缺口最长几根', type: 'bool', default: false },
    { key: 'trailLength', label: '最长几根', type: 'int', default: 300, min: 1, max: 100_000 },
    { key: 'upColor', label: '向上缺口', type: 'color', default: '#08998140' },
    { key: 'downColor', label: '向下缺口', type: 'color', default: '#f2364540' },
  ],
  compute: gapsStudy,
}

export const PIVOT_STUDIES: readonly StudyDef[] = [GAPS, PIVOT_POINTS_HIGH_LOW, PIVOT_POINTS_STANDARD, ZIGZAG]
