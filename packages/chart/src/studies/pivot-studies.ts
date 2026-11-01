// SPDX-License-Identifier: AGPL-3.0-only
import { gapsStudy } from './gaps'
import { PIVOT_LEVELS, pivotPointsHighLow, pivotPointsStandard } from './pivot-points'
import type { StudyDef } from './types'
import { zigzag } from './zigzag'

// 标准枢轴点、高低点枢轴、之字转向、缺口（照 TradingView，#676）：算法与出处在 pivot-points.ts、zigzag.ts、gaps.ts，这里是参数表。
const PIVOT_POINTS_STANDARD: StudyDef = {
  id: 'pivots',
  title: 'Pivot Points Standard · Pivots',
  short: 'Pivots',
  overlay: true,
  precision: null,
  inputs: [
    {
      key: 'type',
      label: 'Algorithm',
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
      label: 'Pivot period',
      type: 'enum',
      default: '1D',
      options: [
        ['auto', 'Auto'],
        ['1D', 'Daily'],
        ['1W', 'Weekly'],
        ['1M', 'Monthly'],
        ['3M', 'Quarterly'],
        ['12M', 'Yearly'],
      ],
    },
    { key: 'back', label: 'Segments back', type: 'int', default: 15, min: 1, max: 5000 },
    { key: 'showLabels', label: 'Show labels', type: 'bool', default: true },
    { key: 'showPrices', label: 'Show prices', type: 'bool', default: true },
    {
      key: 'labelsPosition',
      label: 'Label position',
      type: 'enum',
      default: 'left',
      options: [
        ['left', 'Left'],
        ['right', 'Right'],
      ],
      legend: false,
    },
    { key: 'width', label: 'Line width', type: 'int', default: 1, min: 1, max: 4, legend: false },
    { key: 'color', label: 'Line color', type: 'color', default: '#fb8c00' },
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
  title: 'Pivot Points High Low',
  short: 'Pivots HL',
  overlay: true,
  precision: null,
  inputs: [
    pivotBars('highLeft', 'High left bars'),
    pivotBars('highRight', 'High right bars'),
    pivotBars('lowLeft', 'Low left bars'),
    pivotBars('lowRight', 'Low right bars'),
    { key: 'highTextColor', label: 'High text color', type: 'color', default: '#000000' },
    { key: 'highLabelColor', label: 'High label color', type: 'color', default: '#ffffff' },
    { key: 'lowTextColor', label: 'Low text color', type: 'color', default: '#000000' },
    { key: 'lowLabelColor', label: 'Low label color', type: 'color', default: '#ffffff' },
  ],
  compute: pivotPointsHighLow,
}

const ZIGZAG: StudyDef = {
  id: 'zigzag',
  title: 'Zig Zag',
  short: 'ZigZag',
  overlay: true,
  precision: null,
  inputs: [
    { key: 'deviation', label: 'Reverse deviation (%)', type: 'float', default: 5, min: 0.00001, max: 100, step: 0.5 },
    { key: 'depth', label: 'Pivot leg', type: 'int', default: 10, min: 2, max: 1000 },
    { key: 'lineColor', label: 'Line color', type: 'color', default: '#2962ff' },
    { key: 'extendLast', label: 'Extend to last bar', type: 'bool', default: true },
    { key: 'showPrice', label: 'Show reverse price', type: 'bool', default: true },
    { key: 'showVolume', label: 'Show cumulative volume', type: 'bool', default: true },
    { key: 'showChange', label: 'Show reverse price change', type: 'bool', default: true },
    {
      key: 'priceDiff',
      label: 'Price change by',
      type: 'enum',
      default: 'Absolute',
      options: [
        ['Absolute', 'Absolute'],
        ['Percent', 'Percent'],
      ],
      legend: false,
    },
  ],
  compute: zigzag,
}

const GAPS: StudyDef = {
  id: 'gaps',
  title: 'Gaps',
  short: 'Gaps',
  overlay: true,
  precision: null,
  inputs: [
    { key: 'partial', label: 'Partial fill', type: 'bool', default: false },
    { key: 'max', label: 'Max gaps shown', type: 'int', default: 20, min: 1, max: 500 },
    { key: 'minDeviation', label: 'Minimum deviation (%)', type: 'float', default: 30, min: 0, max: 1000, step: 1 },
    { key: 'limitTrail', label: 'Limit gap length', type: 'bool', default: false },
    { key: 'trailLength', label: 'Max length (bars)', type: 'int', default: 300, min: 1, max: 100_000 },
    { key: 'upColor', label: 'Up gap color', type: 'color', default: '#08998140' },
    { key: 'downColor', label: 'Down gap color', type: 'color', default: '#f2364540' },
  ],
  compute: gapsStudy,
}

export const PIVOT_STUDIES: readonly StudyDef[] = [GAPS, PIVOT_POINTS_HIGH_LOW, PIVOT_POINTS_STANDARD, ZIGZAG]
