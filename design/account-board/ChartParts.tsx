// SPDX-License-Identifier: AGPL-3.0-only
// 样例改自 XartLab/KatanaUI v0.8.0（MIT，见 LICENSE-katanaui，2026-12-22 读取）
// packages/react/gallery/usage/{EquityCurve,CalendarHeatmap,DistributionBars}Usage.tsx。
// 只在白板使用。分布按同一组示例权益逐笔求差，日历沿用库中独立的十月样例。
import { useState } from 'react'
import { ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import {
  CalendarHeatmap,
  DistributionBars,
  EquityCurve,
  type CalendarDay,
  type CalendarEvent,
  type DistributionBin,
  type EquityCurvePoint,
} from '@katana-ui/react/quant'

function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const EQ_T0 = Date.UTC(2026, 9, 8, 1, 30)

const EQ_POINTS: EquityCurvePoint[] = (() => {
  const rand = seeded(1931)
  let time = EQ_T0
  let equity = 50_000
  let peak = equity
  return Array.from({ length: 90 }, (_, i) => {
    time += (3 + Math.floor(rand() * 40)) * 60_000
    equity += Math.round((rand() - 0.42) * 420 - (i > 40 && i < 58 ? 260 : 0))
    peak = Math.max(peak, equity)
    const dd = equity - peak
    return {
      time,
      equity,
      drawdown: dd,
      title: `第 ${i + 1} 笔 · ${new Date(time).toISOString().slice(0, 16).replace('T', ' ')}`,
      equityText: equity.toLocaleString('en-US'),
      drawdownText: dd.toLocaleString('en-US'),
    }
  })
})()

const EQ_BENCH = EQ_POINTS.map((_, i) => 50_000 + i * 38)

function Equity() {
  return (
    <EquityCurve
      points={EQ_POINTS}
      title="权益曲线"
      hint="初始资金 + 已平净盈亏，每平一笔一个点，横轴是回放时间（演示）"
      name="权益"
      benchmark={{ name: '基准', values: EQ_BENCH }}
      label="权益曲线与镜像回撤"
      axis={(v) => v.toLocaleString('en-US')}
      formatTime={(t) => new Date(t).toISOString().slice(11, 16)}
      labels={{
        drawdown: '回撤',
        time: '时刻',
        scale: { group: '纵轴', linear: '线性', log: '对数' },
        brush: { start: '窗口起点', end: '窗口终点', window: '窗口位置' },
        actions: { group: '图工具', table: '表格视图', exportCsv: '导出 CSV', fullscreen: '全屏' },
      }}
    />
  )
}
// 逐笔盈亏按整百分档，零值单列。图、数量与盈亏合计都由库件绘制。
const changes = EQ_POINTS.map((point, i) => point.equity - (EQ_POINTS[i - 1]?.equity ?? 50_000))
function binsOf(values: number[]): DistributionBin[] {
  const keys = values.map((value) => Math.sign(value) * Math.ceil(Math.abs(value) / 100))
  const min = Math.min(0, ...keys)
  return Array.from({ length: Math.max(0, ...keys) - min + 1 }, (_, i) => {
    const key = min + i
    const edge = key * 100
    const label = key < 0 ? `${edge}～${edge + 99}` : key > 0 ? `+${edge - 99}～+${edge}` : '0'
    return {
      key: String(key),
      label,
      title: `单笔收益 ${label}`,
      count: keys.filter((k) => k === key).length,
      tone: key < 0 ? 'down' : key > 0 ? 'up' : 'muted',
    }
  })
}

const all = binsOf(changes)
const recent = binsOf(changes.slice(-30))
function Returns() {
  const [range, setRange] = useState('all')
  return (
    <>
      <ToggleGroup
        size="sm"
        aria-label="成交范围"
        value={range}
        onValueChange={(value) => {
          if (value) setRange(value)
        }}
      >
        <ToggleGroupItem value="all">全部 90 笔</ToggleGroupItem>
        <ToggleGroupItem value="recent">最近 30 笔</ToggleGroupItem>
      </ToggleGroup>
      <DistributionBars
        label="每笔平仓的收益额分布"
        height={170}
        bins={range === 'all' ? all : recent}
        totals={{ up: '盈利', muted: '持平', down: '亏损' }}
      />
    </>
  )
}

const CAL_EVENTS: Record<string, CalendarEvent[]> = {
  '2026-09-30': [{ label: '300750 财报', kind: '财报' }],
  '2026-10-08': [{ label: '600519 分红', kind: '分红', tone: 'holding' }],
  '2026-10-09': [
    { label: '00700 财报', kind: '财报' },
    { label: '宏观数据', kind: '宏观' },
  ],
  '2026-10-13': [{ label: '002475 解禁', kind: '解禁', tone: 'high' }],
  '2026-10-15': [{ label: 'CPI', kind: '宏观' }],
  '2026-10-19': [
    { label: '300750 分红', kind: '分红' },
    { label: '宏观数据', kind: '宏观' },
    { label: '002475 解禁', kind: '解禁', tone: 'holding' },
  ],
  '2026-10-21': [{ label: '600519 财报', kind: '财报' }],
  '2026-10-27': [
    { label: 'A', kind: '财报' },
    { label: 'B', kind: '财报' },
    { label: 'C', kind: '分红' },
    { label: 'D', kind: '解禁', tone: 'high' },
    { label: 'E', kind: '宏观' },
  ],
}

const CAL_DAYS: CalendarDay[] = (() => {
  const next = seeded(7)
  const out: CalendarDay[] = []
  for (let ms = Date.UTC(2025, 10, 15); ms <= Date.UTC(2026, 10, 14); ms += 86_400_000) {
    const weekday = new Date(ms).getUTCDay()
    const date = new Date(ms).toISOString().slice(0, 10)
    const events = CAL_EVENTS[date]
    if (weekday === 0 || weekday === 6) out.push({ date, value: null, open: false, events })
    else out.push({ date, value: Math.round((next() - 0.46) * 2000), events })
  }
  return out
})()

const CAL_PROPS = {
  weekdayLabels: ['日', '一', '二', '三', '四', '五', '六'],
  monthLabels: Array.from({ length: 12 }, (_, i) => `${i + 1}月`),
  weekLabel: (week: number) => `W${week}`,
  closedLabel: '休',
  formatValue: (value: number) => (value > 0 ? '+' : '') + value,
  describe: (date: string, value: number | null) =>
    `${date}  ${value === null ? '休市或没有数据' : (value > 0 ? '+' : '') + value}`,
  legend: { down: '亏', up: '盈' },
  actionLabels: { group: '图工具', table: '表格视图', exportCsv: '导出 CSV', fullscreen: '全屏' },
  tableHeads: { date: '日期', value: '数值' },
} as const

const month = CAL_DAYS.filter((day) => day.date.startsWith('2026-10'))
const sum = month.reduce((total, day) => total + (day.value ?? 0), 0)
function PnlCalendar() {
  const [date, setDate] = useState('')
  const picked = month.find((day) => day.date === date)
  return (
    <CalendarHeatmap
      {...CAL_PROPS}
      days={month}
      month="2026-10"
      view="pnl"
      label="2026 年 10 月盈亏日历"
      toolbar={
        <>
          <span>2026 年 10 月</span>
          {picked && (
            <output>
              {picked.date.slice(5)}　{picked.value === null ? '休市' : CAL_PROPS.formatValue(picked.value)}
            </output>
          )}
        </>
      }
      total={{ text: `全月 ${CAL_PROPS.formatValue(sum)}`, value: sum }}
      onSelect={setDate}
    />
  )
}

export function ChartParts({ part }: { part: string }) {
  if (part === 'equity') return <Equity />
  if (part === 'distribution') return <Returns />
  if (part === 'calendar') return <PnlCalendar />
  return null
}
