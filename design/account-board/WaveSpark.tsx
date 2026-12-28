// SPDX-License-Identifier: AGPL-3.0-only
// 对照 RpsBoardView、RpsTrend、MultiMinuteCell 与 MiniIntraday（2026-12-23 读取）。
// 分时样例复用白板收录的 KatanaUI 0.8.0 Gallery 的 usage/intraday-demo-data.ts（MIT）。
import { useState } from 'react'
import { Switch, ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { QuoteCard, Sparkline } from '@katana-ui/react/quotes'
import { rpsMoodRows, rpsParams, type RpsMoodRow } from '../../src/analysis/rps-model'
import { minuteSeries, tradingClocks } from './unused-examples'
import './wave-spark.css'

// 沿用 rps-model.test.ts 的逐股回溯格式。“-”表示那天没有存档。
const histories = [
  '012323-211232-223',
  '001222-322100-123',
  '011120-123321-103',
  '332111-022123-321',
  '121230-333210-012',
  '013231-012321-332',
  '322100-321122-123',
  '100233-210123-112',
]
const fields = [
  ['date', '交易日', 102],
  ['red3', '三线红', 74],
  ['red2', '双线红+', 78],
  ['red1', '一线红+', 78],
  ['enter', '新入池', 70],
  ['exit', '出池', 62],
  ['known', '有数的票', 86],
] as const
const columns: GridColumn<RpsMoodRow>[] = fields.map(([id]) => ({
  id,
  text: (row) => String(row[id] ?? '—'),
}))
const layout: GridColumnLayout[] = fields.map(([id, label, width]) => ({
  id,
  label,
  width,
  visible: true,
  align: id === 'date' ? 'start' : 'end',
}))

function RpsMood() {
  const [need, setNeed] = useState('2')
  const [missing, setMissing] = useState(false)
  const rows = rpsMoodRows(
    histories.map((history) => ({
      endDate: '2026-12-04',
      redHistory: missing ? history.slice(0, -1) + '-' : history,
    })),
    rpsParams({ need }),
  )
  const days = [...rows].reverse()
  const values = days.map((day) => day.pool)
  const counts = values.filter((value) => value !== null)
  const latest = values.at(-1)
  return (
    <section className="wave-spark">
      <div className="spark-bar">
        <strong>RPS 在池家数</strong>
        <ToggleGroup aria-label="入池条件" value={need} onValueChange={setNeed}>
          <ToggleGroupItem value="1">一线红+</ToggleGroupItem>
          <ToggleGroupItem value="2">双线红+</ToggleGroupItem>
          <ToggleGroupItem value="3">三线红</ToggleGroupItem>
        </ToggleGroup>
        <label>
          最新日缺档 <Switch checked={missing} onCheckedChange={setMissing} aria-label="最新日缺档" />
        </label>
      </div>
      <div className="spark-bar">
        <span>近 {days.length} 个交易日 · 缺档处断开</span>
        <output>
          最高 {Math.max(...counts)}　最低 {Math.min(...counts)}　最新 {latest ?? '—'}
        </output>
      </div>
      <Sparkline
        className={latest == null ? 'spark-mood is-gap' : 'spark-mood'}
        label={`RPS 在池家数，最新交易日${latest == null ? '缺档' : ` ${latest} 家`}`}
        tone="flat"
        variant="line"
        values={values}
        times={days.map((day) => day.date)}
        gaps="break"
        showLast={latest != null}
        interactive
        format={(value) => `${value} 家`}
        height={62}
      />
      <DataGrid
        label="RPS 情绪"
        columns={columns}
        layout={layout}
        rows={rows}
        rowId={(row) => row.date}
        locale="zh-CN"
        stretch
      />
    </section>
  )
}

const clocks = tradingClocks()
const stamp = (time: string) => Date.parse(`2026-12-04T${time}:00+08:00`)
const sessions = [
  [stamp('09:30'), stamp('11:30')],
  [stamp('13:00'), stamp('15:00')],
] as const
const stocks = [
  { name: '贵州茅台', symbol: '600519', base: 1430, drift: 19, swing: 13, seed: 1 },
  { name: '宁德时代', symbol: '300750', base: 255, drift: -6, swing: 4, seed: 4 },
  { name: '平安银行', symbol: '000001', base: 11.42, drift: -0.03, swing: 0.13, seed: 2 },
  { name: '中芯国际', symbol: '688981', base: 95.65, drift: 1.1, swing: 1.6, seed: 3 },
].map((stock) => ({ ...stock, points: minuteSeries(clocks, { ...stock, round: 2 }) }))

// 0.8.0 的 Sparkline 按数据和基准取纵域，上下各留 3px（sparkline-model 的 SPARK_PAD_Y）。
// 在偏离昨收较小的一侧补留白，让两侧每元占的像素相等，昨收线居中。
function intradayBox(values: number[], base: number) {
  const height = 56
  const up = Math.max(base, ...values) - base
  const down = base - Math.min(base, ...values)
  const reach = Math.max(up, down)
  const scale = reach ? (height / 2 - 3) / reach : 0
  return { height, paddingTop: (reach - up) * scale, paddingBottom: (reach - down) * scale }
}

function MultiMinute() {
  const [until, setUntil] = useState('14:30')
  const [current, setCurrent] = useState(stocks[0])
  const count = clocks.indexOf(until) + 1
  const times = clocks.slice(0, count).map(stamp)
  return (
    <section className="wave-spark">
      <div className="spark-bar">
        <output>
          <strong>{current.name}</strong>　虚线为昨收 {current.base.toFixed(2)}
        </output>
        <ToggleGroup aria-label="分时截至时间" value={until} onValueChange={setUntil}>
          {['11:30', '14:30', '15:00'].map((time) => (
            <ToggleGroupItem key={time} value={time}>
              {time}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="spark-cards">
        {stocks.map((stock) => {
          const { name, symbol, base, points } = stock
          const values = points.slice(0, count).map((point) => point.value!)
          const last = values.at(-1)!
          const change = last - base
          const box = intradayBox(values, base)
          return (
            <QuoteCard
              key={symbol}
              name={name}
              symbol={symbol}
              last={last}
              change={change}
              changePct={(change / base) * 100}
              formatPrice={(value) => value.toFixed(2)}
              className={stock === current ? 'is-current' : ''}
              onSelect={() => setCurrent(stock)}
              footer={
                <span className="spark-plot" style={box}>
                  <Sparkline
                    label={`${name} 分时至 ${until}，昨收 ${base.toFixed(2)}`}
                    height={box.height - box.paddingTop - box.paddingBottom}
                    variant="baseline"
                    baseline={base}
                    values={values}
                    times={times}
                    domain={[sessions[0][0], sessions[1][1]]}
                    sessions={sessions}
                  />
                </span>
              }
            />
          )
        })}
      </div>
    </section>
  )
}

export function WaveSpark({ id }: { id: string }) {
  if (id === 'next-rps') return <RpsMood />
  if (id === 'next-minute') return <MultiMinute />
  return null
}
