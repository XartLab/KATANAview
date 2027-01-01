// SPDX-License-Identifier: AGPL-3.0-only
import { ChipGroup, EmphasisProvider, type Emphasis } from '@katana-ui/react'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { serverProblem } from '../../i18n/problem'
import { i18n } from '../../i18n/i18n'
import { setDisplayZone } from '../../time/current'
import { histogram } from '../calc'
import { formatValue, unavailable } from '../format'
import { groupRows } from '../groups'
import { seriesRegimes } from '../pieces'
import { autoColumns, tableData } from '../table-rows'
import { BarListView } from './BarListView'
import { DistributionChart } from '../adapters/DistributionChart'
import { FeedView } from './FeedView'
import { SeriesView } from './SeriesView'
import { MarketHeat } from '../adapters/MarketHeat'
import { WaterfallView } from './WaterfallView'
import { waterfallBars } from '../waterfall'
import { GaugeView } from './GaugeView'
import { GroupedTable } from '../adapters/GroupedTable'
import { SegmentGauge } from '../adapters/SegmentGauge'
import { KpiTile } from '../adapters/KpiTile'
import { LcdFigure } from '../adapters/LcdFigure'
import { MeterGauge, meterTone } from '../adapters/MeterGauge'
import { lightOf, StatusLight } from '../adapters/StatusLight'
import { HistogramView } from './HistogramView'
import { PlotView } from './PlotView'
import { BoardCellContext } from '../adapters/board-cell'
import { ReadoutCard } from '../adapters/ReadoutCard'
import { SparklineView } from './SparklineView'
import { columnWidths, DataTable, daySections } from '../adapters/DataTable'

// 停住的说明（StaleNote）要翻文案，得有 I18nProvider。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

// 显示时区是全局的，shared project 里各文件共用一个环境：用完要还原，否则带红后面读「全局显示时区」的测试（#1388）。
afterEach(() => setDisplayZone('local'))

/** 渲染成字符串，去掉 React 在相邻文字之间插的注释，好按用户看到的字断言。 */
const textOf = (node: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(node).replaceAll('<!-- -->', '')

// KatanaUI 0.8.0 的 quant/distribution-bars.tsx（2026-12-22 读取）给档位加了 title、data-edge 等属性。
// 按档位核对同一根柱的颜色、高度、可见家数和柱体，不依赖属性紧邻或读屏用的隐藏文本。
function expectDistributionBin(html: string, key: number, tone: string, fill: number, count: string) {
  const bin = html.match(new RegExp(`<div [^>]*data-key="${key}"[^>]*>[^]*?</div>`))?.[0]
  expect(bin).toContain('data-slot="distribution-bin"')
  expect(bin).toContain(`data-tone="${tone}"`)
  expect(bin).toContain(`style="--fill:${fill}"`)
  expect(bin).toContain(`<span class="k-dist-count">${count}</span>`)
  expect(bin).toContain('<i class="k-dist-fill"></i>')
}

describe('分析组件的画法', () => {
  it('读数：百分比按正负上色，没有值写「—」', () => {
    const down = renderToStaticMarkup(<ReadoutCard label="24h" value={formatValue(-0.031, 'percent')} />)
    expect(down).toContain('kc-an-readout is-sm is-down')
    expect(down).toContain('−3.10%')
    expect(
      renderToStaticMarkup(<ReadoutCard label="最新价" value={formatValue(undefined, 'price')} size="lg" />),
    ).toContain('is-lg')
  })

  it('看板里大字档只给报头（0059）：同一个 lg 读数在 hero 下是 display 档，standard 与 compact 下压到 title 档；单开的面板照写的画', () => {
    const inCell = (emphasis: Emphasis) =>
      renderToStaticMarkup(
        <BoardCellContext value>
          <EmphasisProvider value={emphasis}>
            <ReadoutCard label="成交额" value={formatValue(1100, 'number')} size="lg" />
          </EmphasisProvider>
        </BoardCellContext>,
      )
    expect(inCell('hero')).toContain('kc-an-readout is-lg')
    for (const emphasis of ['standard', 'compact'] as const) {
      expect(inCell(emphasis)).toContain('kc-an-readout is-title')
      expect(inCell(emphasis)).not.toContain('is-lg')
    }
    // 小号读数在哪都是小号；没有看板（没有分量）时 lg 仍是 lg。
    expect(
      renderToStaticMarkup(
        <BoardCellContext value>
          <ReadoutCard label="x" value={formatValue(1, 'number')} />
        </BoardCellContext>,
      ),
    ).toContain('is-sm')
    expect(renderToStaticMarkup(<ReadoutCard label="x" value={formatValue(1, 'number')} size="lg" />)).toContain(
      'is-lg',
    )
  })

  it('迷你线：按头尾涨跌上色，没数据只留「—」并在读屏里说清', () => {
    expect(renderToStaticMarkup(<SparklineView values={[1, 3, 2]} label="收盘" />)).toContain('kc-an-spark is-up')
    const empty = renderToStaticMarkup(<SparklineView values={[]} label="收盘" />)
    expect(empty).not.toContain('<svg')
    expect(empty).toContain('aria-label="收盘：没有数据"')
    expect(empty).toContain('kc-an-spark-empty')
  })

  it('分布：signed 时按正负上色、在 0 处画线', () => {
    const html = renderToStaticMarkup(
      <HistogramView bins={histogram([-0.02, -0.01, 0, 0.01, 0.03], 4)} signed format="percent" />,
    )
    expect(html).toContain('class="is-down"')
    expect(html).toContain('class="is-up"')
    expect(html).toContain('kc-an-hist-zero')
    expect(renderToStaticMarkup(<HistogramView bins={histogram([1, 2, 3], 4)} signed />)).not.toContain(
      'kc-an-hist-zero',
    )
    expect(renderToStaticMarkup(<HistogramView bins={[]} label="收益分布" />)).toContain('kc-an-hist-empty')
  })

  it('PlotView 待数时预留图区高度，避免先塌成 18px 再跳动', () => {
    const pending = renderToStaticMarkup(
      <PlotView spec={{ height: 180 }} state={{ kind: 'pending' }} params={{}} label="收益分布" />,
    )
    expect(pending).toContain('class="kc-an-plot"')
    expect(pending).toContain('min-height:180px')
    expect(pending).not.toContain('kc-an-plot-empty')
    const unavailable = renderToStaticMarkup(
      <PlotView spec={{}} state={{ kind: 'unavailable', reason: '无数据' }} params={{}} label="收益分布" />,
    )
    expect(unavailable).toContain('kc-an-plot-empty')
    expect(unavailable).toContain('无数据')
  })

  it('表格：给了 onRow 的行能点、能用键盘，数按格式写', () => {
    const rows = [{ symbol: 'SIM1USDT-PERP.SIM', change: 0.012 }]
    const columns = [
      { key: 'symbol', label: '品种' },
      { key: 'change', label: '涨跌', format: 'percent' as const },
    ]
    const html = renderToStaticMarkup(
      <DataTable
        columns={columns}
        sections={[{ key: 's', rows: rows }]}
        onRow={() => {}}
        rowLabel={(row) => `换到 ${String(row.symbol)}`}
      />,
    )
    expect(html).toContain('aria-label="换到 SIM1USDT-PERP.SIM"')
    expect(html).toContain('is-end is-up" style="line-height:24px">+1.20%')
    expect(renderToStaticMarkup(<DataTable columns={columns} sections={[{ key: 's', rows: rows }]} />)).not.toContain(
      'is-interactive',
    )
    expect(renderToStaticMarkup(<DataTable columns={columns} sections={[{ key: 's', rows: [] }]} />)).toContain(
      'kc-an-table-reason',
    )
  })

  it('列声明了 channel 的格子是按钮，读屏名说写哪个通道；没给 pick 时照常是字（#444）', () => {
    const columns = [
      { key: 'name', label: 'Name', format: 'text' as const },
      { key: 'theme', label: 'Theme', format: 'text' as const, channel: 'sector' as const },
    ]
    const rows = [{ name: 'A', theme: 'Robots' }, { name: 'B' }]
    const pick = { onPick: () => {}, label: (channel: string, value: string) => `${channel} ${value}` }
    const html = renderToStaticMarkup(<DataTable columns={columns} sections={[{ key: 's', rows: rows }]} pick={pick} />)
    expect(html).toContain('<button type="button" class="kc-an-cell-link" aria-label="sector Robots">Robots</button>')
    // 没有值的格子不是按钮。
    expect(html.match(/kc-an-cell-link/g)).toHaveLength(1)
    expect(renderToStaticMarkup(<DataTable columns={columns} sections={[{ key: 's', rows: rows }]} />)).not.toContain(
      'kc-an-cell-link',
    )
  })

  it('取不到时读数与表格写原因，不写「—」（#442）', () => {
    const reason = unavailable('上游超时，60 秒后重试')
    const readout = renderToStaticMarkup(<ReadoutCard label="涨停数" value={formatValue(reason, 'number')} />)
    expect(readout).toContain('is-unavailable')
    expect(readout).toContain('上游超时，60 秒后重试')
    const fields = [{ name: 'symbol', label: 'Symbol', type: 'text' as const, role: 'key' as const }]
    const data = tableData(unavailable('非交易日', fields))
    const table = renderToStaticMarkup(
      <DataTable
        columns={autoColumns(data.fields ?? [])}
        sections={[{ key: 's', rows: data.rows }]}
        reason={data.reason}
      />,
    )
    expect(table).toContain('role="columnheader"')
    expect(table).toContain('<span>Symbol</span>')
    expect(table).toContain('非交易日')
    expect(table).not.toContain('>—<')
    // 连字段说明都没有：只写原因。
    expect(renderToStaticMarkup(<DataTable columns={[]} sections={[]} reason="没有连接" />)).toContain(
      'kc-an-table-reason">没有连接',
    )
  })

  it('停住的表与读数：数是最后一次的，上面或下面写停在什么时候和原因，别的读数不受影响（决策记录 0037）', () => {
    setDisplayZone('utc')
    const stale = { at: Date.UTC(2026, 9, 8, 14, 32), reason: serverProblem('上游格式变了，5 秒后重试') }
    const data = tableData({ fields: [], rows: [{ symbol: 'A' }], stale })
    expect(data.stale).toEqual(stale)
    expect(data.reason).toBeNull()
    const table = renderToStaticMarkup(
      <DataTable
        columns={[{ key: 'symbol', label: 'Symbol', format: 'text' }]}
        sections={[{ key: 's', rows: data.rows }]}
        stale={data.stale}
      />,
    )
    expect(table).toContain('停在 14:32 · 上游格式变了，5 秒后重试')
    expect(table).toContain('>A</div>')
    const held = renderToStaticMarkup(
      <ReadoutCard label="涨幅" value={formatValue({ stale, value: 0.0312 }, 'percent')} />,
    )
    expect(held).toContain('+3.12%')
    expect(held).toContain('停在 14:32 · 上游格式变了')
    const fresh = renderToStaticMarkup(<ReadoutCard label="最新价" value={formatValue(12.5, 'price')} />)
    expect(fresh).toContain('12.5')
    expect(fresh).not.toContain('停在')
  })

  it('不写列：按字段说明出列（标签、单位、百分比、时间）', () => {
    const fields = [
      { name: 'symbol', label: 'Symbol', type: 'text' as const, role: 'key' as const },
      { name: 'price', label: 'Price', type: 'number' as const, role: 'value' as const, unit: 'CNY' },
      { name: 'changePercent', label: 'Change', type: 'number' as const, role: 'percent' as const, unit: 'ratio' },
      {
        name: 'turnoverRate',
        label: 'Turnover rate',
        type: 'number' as const,
        role: 'percent' as const,
        unit: 'ratio',
      },
      { name: 'firstSealedAt', label: 'First sealed', type: 'time' as const, role: 'time' as const },
    ]
    const columns = autoColumns(fields)
    expect(columns.map((column) => column.label)).toEqual([
      'Symbol',
      'Price (CNY)',
      'Change',
      'Turnover rate',
      'First sealed',
    ])
    const data = tableData({
      fields,
      rows: [{ symbol: '600519.XSHG', price: 1500.5, changePercent: 0.1, turnoverRate: 0.035, firstSealedAt: 0 }],
    })
    const html = renderToStaticMarkup(<DataTable columns={columns} sections={[{ key: 's', rows: data.rows }]} />)
    expect(html).toContain('>600519.XSHG</div>')
    expect(html).toContain('>1,500.50</div>')
    expect(html).toContain('is-up" style="line-height:24px">+10.00%')
    expect(html).toContain('>3.50%</div>')
    expect(html).toMatch(/>\d\d:\d\d:\d\d<\/div>/)
  })

  it('单元格的数据项：徽标按值上色，进度条按 max 填，居中条按这一列最大的绝对值（#443）', () => {
    const rows = [
      { status: 'sealed', rate: 0.25, change: 0.04 },
      { status: 'broken', rate: 0.5, change: -0.02 },
    ]
    const columns = [
      {
        key: 'status',
        label: 'Status',
        item: 'badge' as const,
        tones: { sealed: 'up' as const, broken: 'warn' as const },
      },
      { key: 'rate', label: 'Rate', format: 'percent' as const, signed: false, item: 'bar' as const, max: 0.5 },
      { key: 'change', label: 'Change', format: 'percent' as const, item: 'centerBar' as const },
    ]
    const html = renderToStaticMarkup(<DataTable columns={columns} sections={[{ key: 's', rows: rows }]} />)
    expect(html).toContain('<span class="kc-an-badge is-up">sealed</span>')
    expect(html).toContain('<span class="kc-an-badge is-warn">broken</span>')
    expect(html).toContain('style="width:50%"></span></span><span class="kc-an-cell-num">25.00%')
    expect(html).toContain('style="width:100%"></span></span><span class="kc-an-cell-num">50.00%')
    expect(html).toContain('<span class="is-pos" style="width:50%"></span>')
    expect(html).toContain('<span class="is-neg" style="width:25%"></span>')
  })

  it('按日分组：groupBy 是毫秒时间戳，每到新的一天起一节、标题写日期', () => {
    const day = (d: number, h: number) => Date.UTC(2026, 9, d, h)
    const sections = daySections([{ at: day(2, 9) }, { at: day(2, 10) }, { at: day(1, 9) }], 'at', 'utc')
    expect(sections.map((section) => section.rows.length)).toEqual([2, 1])
    const html = renderToStaticMarkup(
      <DataTable columns={[{ key: 'at', label: 'At', format: 'time' }]} sections={sections} />,
    )
    expect(html.match(/kc-an-table-group/g)).toHaveLength(2)
    expect(html).toContain('2026-10-02')
    expect(html).toContain('2026-10-01')
    // 只有第一节有表头。
    expect(html.match(/role="columnheader"/g)).toHaveLength(1)
  })

  it('分组列表：第一组是值最大的，标题写组名、个数与进度，淡的放组尾（#443）', () => {
    const rows = [
      { symbol: 'a', tier: 1, status: 'sealed', promoted: 5, candidates: 20 },
      { symbol: 'b', tier: 2, status: 'sealed', promoted: 1, candidates: 4 },
      { symbol: 'c', tier: 2, status: 'missed', promoted: 1, candidates: 4 },
    ]
    const groups = groupRows(rows, { groupBy: 'tier', mutedField: 'status', mutedValues: ['missed'] })
    const html = textOf(
      <GroupedTable
        columns={[{ key: 'symbol', label: 'Symbol' }]}
        groups={groups}
        template="{value} up"
        progress={{ label: 'Promoted', done: 'promoted', total: 'candidates' }}
        mutedLabel="Missed"
      />,
    )
    const titles = [...html.matchAll(/kc-an-group-title"[^>]*>([^<]+)</g)].map((match) => match[1])
    expect(titles).toEqual(['2 up', '1 up'])
    expect(html).toContain('Promoted 1/4')
    expect(html).toContain('Missed · 1')
    expect(html).toContain('is-muted')
    expect(html.match(/kc-an-group-head/g)).toHaveLength(2)
  })

  it('筛选药丸：选中的 aria-pressed；单选再点选中的回到全部，多选各自开关', () => {
    const options = [
      { label: 'Sealed', value: 'sealed' },
      { label: 'Broken', value: 'broken' },
    ]
    const html = renderToStaticMarkup(
      <ChipGroup label="Status" items={options} value={['broken']} selection="single" onValueChange={() => {}} />,
    )
    expect(html).toContain('aria-pressed="false"')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('Broken')
  })

  it('分段条（#2192 换成多段 GaugeBar）：按家数比例分段，每段写家数和占比，warn 落到强调色；总数是 0 时写原因', () => {
    const segments = [
      { label: 'Up', value: 30, tone: 'up' as const },
      { label: 'Flat', value: 10, tone: 'neutral' as const },
      { label: 'Broken', value: 0, tone: 'warn' as const },
      { label: 'Down', value: 60, tone: 'down' as const },
    ]
    const html = renderToStaticMarkup(<SegmentGauge label="Breadth" segments={segments} />)
    expect(html).toContain('k-gauge kc-an-segbar')
    expect(html).toContain('data-tone="up" style="flex-grow:30"')
    expect(html).toContain('data-tone="muted" style="flex-grow:10"')
    expect(html).toContain('data-tone="down" style="flex-grow:60"')
    expect(html).toContain('<li data-tone="up">Up 30 · 30.0%</li>')
    expect(html).toContain('<li data-tone="accent">Broken 0 · 0.0%</li>')
    expect(html).toContain('<li data-tone="down">Down 60 · 60.0%</li>')
    const empty = renderToStaticMarkup(
      <SegmentGauge segments={segments.map((segment) => ({ ...segment, value: 0 }))} reason="not ready" />,
    )
    expect(empty).not.toContain('k-gauge-seg')
    expect(empty).toContain('not ready')
    // 取不到的段写「—」不当成 0；负数不是家数，同样写「—」、不算进占比；家数带千分位（#2192 独立审查）。
    const partial = renderToStaticMarkup(
      <SegmentGauge
        label="Breadth"
        segments={[
          { label: 'Up', value: 3000, tone: 'up' },
          { label: 'Flat', value: null, tone: 'neutral' },
          { label: 'Down', value: -5, tone: 'down' },
          { label: 'Broken', value: 1000, tone: 'warn' },
        ]}
      />,
    )
    expect(partial).toContain('<li data-tone="up">Up 3,000 · 75.0%</li>')
    expect(partial).toContain('<li data-tone="muted">Flat —</li>')
    expect(partial).toContain('<li data-tone="down">Down —</li>')
    expect(partial).toContain('<li data-tone="accent">Broken 1,000 · 25.0%</li>')
  })

  it('分段条在看板边栏（compact）里仍写出各段：GaugeBar 的 compact 不画图例，这里自己写一行（#2192 独立审查）', () => {
    const html = textOf(
      <EmphasisProvider value="compact">
        <SegmentGauge
          label="Breadth"
          segments={[
            { label: 'Up', value: 30, tone: 'up' },
            { label: 'Flat', value: null, tone: 'neutral' },
            { label: 'Down', value: 70, tone: 'down' },
          ]}
        />
      </EmphasisProvider>,
    )
    expect(html).toContain('data-emphasis="compact"')
    expect(html).toContain('Breadth')
    expect(html).toContain('<li data-tone="up">Up 30 · 30.0%</li>')
    expect(html).toContain('<li data-tone="muted">Flat —</li>')
    expect(html).toContain('<li data-tone="down">Down 70 · 70.0%</li>')
    // 一行：不画轨道。
    expect(html).not.toContain('k-gauge-track')
  })

  it('进度条：标出数的位置、档位词与说明；取不到时写原因、不画填充', () => {
    const html = renderToStaticMarkup(
      <GaugeView
        label="Seal rate"
        value={formatValue(0.72, 'percent', { signed: false })}
        share={0.72}
        level="Warm"
        note="limit-up / (limit-up + broken)"
      />,
    )
    expect(html).toContain('kc-an-gauge-value">72.00%')
    expect(html).toContain('k-gauge-fill kc-an-gauge-fill" style="--fill:0.72"')
    expect(html).toContain('kc-an-badge is-neutral">Warm')
    expect(html).toContain('kc-an-gauge-note">limit-up / (limit-up + broken)')
    const missing = renderToStaticMarkup(
      <GaugeView label="Seal rate" value={formatValue(unavailable('not ready'), 'percent')} share={null} />,
    )
    expect(missing).toContain('is-unavailable">not ready')
    expect(missing).not.toContain('kc-an-gauge-fill')
  })

  it('居中条列表：条长按最大的绝对值，正的往右、负的往左；列表模式写涨跌家数与成分股（#443 第二批）', () => {
    const items = [
      { row: {}, name: 'Chips', value: 0.04, up: 30, down: 10, members: [{ name: 'A', change: 0.1 }] },
      { row: {}, name: 'Banks', value: -0.01 },
    ]
    const html = textOf(<BarListView items={items} detailed />)
    expect(html).toContain('<span class="is-pos" style="width:50%"></span>')
    expect(html).toContain('<span class="is-neg" style="width:12.5%"></span>')
    expect(html).toContain('kc-an-barlist-value is-up">+4.00%')
    expect(html).toContain('style="flex-grow:30;flex-basis:0"')
    expect(html).toContain('kc-an-barlist-member">A <span class="is-up">+10.00%')
    expect(textOf(<BarListView items={[]} reason="not ready" />)).toContain('not ready')
  })

  it('分好档的分布柱（#2192 换成 DistributionBars）：柱高按最多的那档，柱顶写家数，取不到的档写「—」，汇总按颜色加起来', () => {
    const buckets = [
      { label: '<-7%', count: 10, tone: 'down' as const },
      { label: '0', count: 5, tone: 'neutral' as const },
      { label: '0-3%', count: 20, tone: 'up' as const },
      { label: '>7%', count: 4, tone: 'up' as const },
      { label: 'Limit', count: null, tone: 'up' as const },
    ]
    const summary = [
      { label: 'Down', tone: 'down' as const },
      { label: 'Flat', tone: 'neutral' as const },
      { label: 'Up', tone: 'up' as const },
    ]
    const html = textOf(<DistributionChart label="Breadth" buckets={buckets} summary={summary} asOf="15:00" />)
    // 柱区默认 96px、柱顶那一行占 16px，柱最高 80px（--k-dist-h）；柱高写成占它的比例（--fill）：最多的一档是 1，一半的是 0.5。
    expect(html).toContain('height:96px;--k-dist-h:80px')
    expectDistributionBin(html, 2, 'up', 1, '20')
    expectDistributionBin(html, 0, 'down', 0.5, '10')
    expectDistributionBin(html, 4, 'up', 0, '—')
    expect(html).toContain('<span data-tone="down">Down <b>10</b></span>')
    expect(html).toContain('<span data-tone="muted">Flat <b>5</b></span>')
    expect(html).toContain('<span data-tone="up">Up <b>24</b></span>')
    expect(html).toContain('kc-an-buckets-time">15:00')
    // 给空的汇总就不写那一行（涨跌分布工具靠它，#2229），柱与档名照画；一档都没有数时写原因。
    const bare = textOf(<DistributionChart buckets={buckets} summary={[]} />)
    expect(bare).toContain('k-dist-count">20</span>')
    expect(bare).not.toContain('distribution-totals')
    const missing = textOf(
      <DistributionChart
        buckets={buckets.map((bucket) => ({ ...bucket, count: null }))}
        summary={summary}
        reason="not ready"
      />,
    )
    expect(missing).toContain('data-empty="true"')
    expect(missing).toContain('not ready')
    // 各档都读到 0（盘前、休市）也照旧画法：不画一排 0 柱和汇总，只写原因或「—」（#2192 独立审查）。
    const zeros = textOf(
      <DistributionChart
        buckets={buckets.map((bucket) => ({ ...bucket, count: bucket.count === null ? null : 0 }))}
        summary={summary}
        reason="market closed"
      />,
    )
    expect(zeros).toContain('data-empty="true"')
    expect(zeros).toContain('market closed')
    expect(zeros).not.toContain('k-dist-fill')
    expect(zeros).not.toContain('distribution-totals')
    // KatanaUI 0.6.0（图表契约）：空态盖在绘图区上、外框高度不变，不再是图下面的一行字。
    expect(
      textOf(<DistributionChart buckets={buckets.map((bucket) => ({ ...bucket, count: 0 }))} summary={summary} />),
    ).toMatch(
      /data-slot="chart-state" data-state="empty"[^]*<span class="k-cstate-title" title="没有数据">没有数据<\/span>/,
    )
  })

  it('分布柱的负家数跟取不到一样写「—」、不画柱、不进汇总，同分段条的口径（#2192 独立审查）', () => {
    const html = textOf(
      <DistributionChart
        buckets={[
          { label: 'Down', count: -3, tone: 'down' },
          { label: 'Flat', count: 2, tone: 'neutral' },
          { label: 'Up', count: 8, tone: 'up' },
        ]}
        summary={[
          { label: 'Down', tone: 'down' },
          { label: 'Flat', tone: 'neutral' },
          { label: 'Up', tone: 'up' },
        ]}
      />,
    )
    expectDistributionBin(html, 0, 'down', 0, '—')
    expect(html).not.toContain('-3')
    expect(html).toContain('<span data-tone="down">Down <b>0</b></span>')
    expect(html).toContain('<span data-tone="up">Up <b>8</b></span>')
  })

  it('时间流：新的在上面，写时间、名字、类型、数值', () => {
    const rows = [
      { at: Date.UTC(2026, 9, 8, 1, 0), name: 'A', kind: 'Rocket up', change: 0.03 },
      { at: Date.UTC(2026, 9, 8, 2, 0), name: 'B', kind: 'Big sell', change: -0.02 },
    ]
    const html = textOf(
      <FeedView rows={rows} fields={{ time: 'at', name: 'name', type: 'kind', value: 'change' }} format="percent" />,
    )
    expect(html.indexOf('>B<')).toBeLessThan(html.indexOf('>A<'))
    expect(html).toContain('kc-an-feed-type">Big sell')
    expect(html).toContain('kc-an-feed-value is-down">−2.00%')
  })

  it('时间流：类型按 map 换成显示的字，没列的原样写；给了 detail 字段的行多一行说明', () => {
    const rows = [
      { at: Date.UTC(2026, 9, 8, 1, 0), name: 'A', kind: 'rocket_launch', change: 0.03, why: 'Robots+Space' },
      { at: Date.UTC(2026, 9, 8, 2, 0), name: 'B', kind: 'odd_kind', change: -0.02, why: '' },
    ]
    const html = textOf(
      <FeedView
        rows={rows}
        fields={{ time: 'at', name: 'name', type: 'kind', value: 'change', detail: 'why' }}
        typeLabels={{ rocket_launch: 'Rocket launch' }}
        format="percent"
      />,
    )
    expect(html).toContain('kc-an-feed-type">Rocket launch')
    expect(html).not.toContain('rocket_launch')
    expect(html).toContain('kc-an-feed-type">odd_kind')
    expect(html).toContain('kc-an-feed-detail" title="Robots+Space')
    expect(html.match(/kc-an-feed-detail/g)).toHaveLength(1)
    expect(html.match(/has-detail/g)).toHaveLength(1)
  })

  it('A 股的时间流：默认的本地时区下也按北京时间写（09:30 不显示成 01:30），用户选了 UTC 才听用户的', () => {
    // 北京时间 09:30:15 = 01:30:15 UTC；测试进程的时区是 UTC，全局显示时区默认是「本地」。
    const rows = [{ at: Date.parse('2026-09-30T09:30:15+08:00'), name: 'A', kind: 'rocket_launch' }]
    const feed = (exchangeZone: string | null) =>
      textOf(<FeedView rows={rows} fields={{ time: 'at', name: 'name', type: 'kind' }} exchangeZone={exchangeZone} />)
    expect(feed(null)).toContain('kc-an-feed-time">01:30:15')
    expect(feed('Asia/Shanghai')).toContain('kc-an-feed-time">09:30:15')
    setDisplayZone('utc')
    expect(feed('Asia/Shanghai')).toContain('kc-an-feed-time">01:30:15')
    setDisplayZone('America/New_York')
    expect(feed('Asia/Shanghai')).toContain('kc-an-feed-time">21:30:15')
  })

  it('A 股的表：时刻列（首封）默认按北京时间写；不带交易所时区的表跟全局', () => {
    const columns = [
      { key: 'name', label: '名称', format: 'text' as const },
      { key: 'firstSealedAt', label: '首封', format: 'clock' as const },
    ]
    const rows = [{ name: 'A', firstSealedAt: Date.parse('2026-09-30T09:30:15+08:00') }]
    const table = (exchangeZone?: string | null) =>
      textOf(<DataTable columns={columns} sections={[{ key: 's', rows }]} exchangeZone={exchangeZone} />)
    expect(table()).toContain('>01:30<')
    expect(table('Asia/Shanghai')).toContain('>09:30<')
    expect(table('Asia/Shanghai')).not.toContain('>01:30<')
    setDisplayZone('utc')
    expect(table('Asia/Shanghai')).toContain('>01:30<')
  })

  it('序列图：几条涨跌幅一起画，全在涨也各用各的颜色，图例跟着；只有一条才按涨跌分色', () => {
    const up = (label: string, value: number) => ({ label, kind: 'line' as const, values: [0.001, value, value] })
    const names = ['上证', '深成', '创业板', '科创 50']
    const draw = (lines: string[]) =>
      textOf(
        <SeriesView
          labels={['09:30', '09:31', '09:32']}
          format="percent"
          series={lines.map((name, i) => up(name, 0.01 * (i + 1)))}
        />,
      )
    const four = draw(names)
    for (const [i, name] of names.entries()) {
      expect(four).toContain(`<polyline class="is-s${i + 1}"`)
      expect(four).toContain(`<li class="is-s${i + 1}">${name}</li>`)
    }
    expect(four).not.toContain('<polyline class="is-up"')
    expect(draw(['上证'])).toContain('<polyline class="is-up"')
  })

  it('序列图：一条线一条柱同一纵轴，跨 0 画 0 线，图例写名字', () => {
    const html = textOf(
      <SeriesView
        labels={['2026-10-01', '2026-10-02', '2026-10-03']}
        series={[
          { label: 'Limit-ups', kind: 'bar', values: [10, 20, 30] },
          { label: 'Net', kind: 'line', values: [-5, 0, 15] },
        ]}
      />,
    )
    expect(html.match(/<rect /g)).toHaveLength(3)
    expect(html).toContain('<polyline class="is-s2"')
    expect(html).toContain('kc-an-series-zero')
    expect(html).toContain('<li class="is-s1">Limit-ups</li>')
    expect(html).toContain('<span>2026-10-01</span><span>2026-10-03</span>')
    expect(textOf(<SeriesView labels={[]} series={[]} reason="not ready" />)).toContain('not ready')
  })

  it('序列图的面积（#2423）：线下填到 0 线，缺的点不插值', () => {
    const html = textOf(
      <SeriesView labels={['a', 'b', 'c']} series={[{ label: 'Avg', kind: 'area', values: [-1, 2, 3] }]} />,
    )
    expect(html).toContain('class="kc-an-series-area"')
    expect(html).toContain('<polyline')
    expect(textOf(<SeriesView labels={['a']} series={[{ label: 'Avg', kind: 'line', values: [1] }]} />)).not.toContain(
      'kc-an-series-area',
    )
  })

  it('序列图缺一天（#2430 审查 P2）：面积与线在缺口两侧各画一段，不跨过缺口连起来、不填色；单独一点画成点', () => {
    const area = textOf(
      <SeriesView
        labels={['a', 'b', 'c', 'd', 'e']}
        series={[{ label: 'Avg', kind: 'area', values: [1, 2, null, -1, -2] }]}
      />,
    )
    expect(area.match(/<polygon /g)).toHaveLength(2)
    const segments = area.match(/<polyline class="is-s1" points="[^"]*"/g) ?? []
    expect(segments).toHaveLength(2)
    // 缺口两侧的点（b 在 x=100、d 在 x=300）不在同一段里
    for (const segment of segments) {
      expect(segment.includes('100.00,') && segment.includes('300.00,'), segment).toBe(false)
    }
    const line = textOf(
      <SeriesView labels={['a', 'b', 'c']} series={[{ label: 'Avg', kind: 'line', values: [2, null, -2] }]} />,
    )
    expect(line).not.toMatch(/<polyline class="is-s1" points="[^"]* [^"]*"/)
    expect(line.match(/kc-an-series-dot/g)).toHaveLength(2)
  })

  it('序列图缺档日看得见（#2430）：单独一天与最后一个值画成带底色描边的点，缺档的日子画竖带', () => {
    const html = textOf(
      <SeriesView
        labels={['a', 'b', 'c', 'd', 'e']}
        series={[{ label: 'Avg', kind: 'line', values: [1, 2, 3, null, 4] }]}
      />,
    )
    // 最右端那天前后都缺：一个点，先画一圈底色再画点；缺的 d 是一条竖带（从 c、d 之间到 d、e 之间）。
    expect(html.match(/kc-an-series-halo/g)).toHaveLength(1)
    expect(html).toContain('<polyline class="is-s1 kc-an-series-dot" points="400.00,0.00 400.00,0.00"')
    expect(html.match(/class="kc-an-series-gap"/g)).toHaveLength(1)
    expect(html).toContain('<rect x="250" y="0" width="100" height="120"')
    // 最后一个值在一段线的末尾时也标一个点；不缺的图没有竖带。
    const whole = textOf(<SeriesView labels={['a', 'b']} series={[{ label: 'S', kind: 'line', values: [1, 2] }]} />)
    expect(whole.match(/kc-an-series-dot/g)).toHaveLength(1)
    expect(whole).not.toContain('kc-an-series-gap')
  })

  it('序列图的涨跌幅走涨跌色（#2430）：线与面积画两遍，各裁到 0 线以上（涨色）、以下（跌色）；柱与点按正负；别的格式用系列色', () => {
    const html = textOf(
      <SeriesView
        labels={['a', 'b', 'c']}
        series={[{ label: 'Avg', kind: 'area', values: [0.02, -0.01, 0.01] }]}
        format="percent"
      />,
    )
    expect(html.match(/<clipPath /g)).toHaveLength(2)
    expect(html).toContain('<polyline class="is-up" points=')
    expect(html).toContain('<polyline class="is-down" points=')
    expect(html).toContain('<polyline class="is-up kc-an-series-dot"')
    expect(html).toContain('class="is-s1 is-signed">Avg</li>')
    const bars = textOf(
      <SeriesView
        labels={['a', 'b']}
        series={[{ label: 'Chg', kind: 'bar', values: [0.01, -0.02] }]}
        format="percent"
      />,
    )
    expect(bars).toContain('<rect class="is-up"')
    expect(bars).toContain('<rect class="is-down"')
    const plain = textOf(<SeriesView labels={['a', 'b']} series={[{ label: 'N', kind: 'line', values: [-1, 2] }]} />)
    expect(plain).not.toContain('clipPath')
    expect(plain).not.toContain('is-up')
  })

  it('序列图的刻度与外框（#2430）：按量程定小数位、跨 0 写 0、A 股金额写亿；柱多连成一片；空态与加载中留同样的绘图区', () => {
    const score = textOf(<SeriesView labels={['a', 'b']} series={[{ label: 'S', kind: 'line', values: [36, 83] }]} />)
    expect(score).toContain('<span>83</span>')
    expect(score).toContain('<span>36</span>')
    const signed = textOf(
      <SeriesView
        labels={['a', 'b']}
        series={[{ label: 'S', kind: 'line', values: [-0.05, 0.05] }]}
        format="percent"
      />,
    )
    expect(signed).toContain('kc-an-series-axis-zero')
    expect(signed).toContain('>0%</span>')
    const amount = textOf(
      <SeriesView labels={['a', 'b']} series={[{ label: 'A', kind: 'bar', values: [5e9, 4e9] }]} format="compact" cn />,
    )
    expect(amount).toContain('亿')
    expect(amount).toContain('<span>0</span>')
    const minutes = Array.from({ length: 240 }, (_, i) => i + 1)
    const dense = textOf(
      <SeriesView
        labels={minutes.map(String)}
        series={[{ label: 'V', kind: 'bar', values: minutes }]}
        format="compact"
      />,
    )
    expect(dense).not.toContain('<rect')
    expect(dense.match(/<path /g)).toHaveLength(1)
    const empty = textOf(<SeriesView labels={[]} series={[{ label: 'S', kind: 'line', values: [] }]} events={[]} />)
    expect(empty).toContain('kc-an-series has-events')
    expect(empty).toContain('kc-an-series-empty')
    expect(empty).toContain('kc-an-series-legend')
  })

  it('序列图的事件旗（#2423）：画在图表包的可画层上，不另做 HTML 覆盖层；落在图外的写条数', () => {
    const html = textOf(
      <SeriesView
        labels={['09:30', '09:31', '09:32']}
        series={[{ label: 'SSE', kind: 'line', values: [0, 1, 2] }]}
        events={[{ index: 1, label: 'AI', onPick: () => {} }]}
        eventsOutside={2}
      />,
    )
    expect(html).toContain('class="kc-an-series-events-chart"')
    expect(html).not.toContain('kc-an-series-flag')
    expect(html).not.toContain('<svg')
    expect(html).toContain('kc-an-series-note')
    expect(html).toContain('kc-an-series-legend')
  })

  it('序列图的状态带（#2192，RegimeStrip）：连着同一状态的几行并成一段，跟线共用横轴；没有段就不画', () => {
    const rows = [{ mood: 'cold' }, { mood: 'cold' }, { mood: 'hot' }]
    const regimes = seriesRegimes(rows, {
      field: 'mood',
      states: [
        { value: 'cold', label: 'Cold' },
        { value: 'hot', label: 'Hot', color: 3 },
      ],
    })
    const series = [{ label: 'Score', kind: 'line' as const, values: [10, 20, 30] }]
    const labels = ['2026-10-01', '2026-10-02', '2026-10-03']
    const html = textOf(<SeriesView labels={labels} series={series} regimes={{ ...regimes, label: 'Mood' }} />)
    // 三个点在 0、50%、100%：前两行一段（让半格到 75%），第三行从 75% 到头。
    expect(html).toContain('role="img" aria-label="Mood"')
    expect(html).toContain('data-state="cold" style="left:0%;width:75%;background-color:var(--series-1)"')
    expect(html).toContain('data-state="hot" style="left:75%;width:25%;background-color:var(--series-3)"')
    expect(html).toContain('<span class="k-regime-name">Cold</span>')
    const none = seriesRegimes([{ mood: 'odd' }], { field: 'mood', states: [{ value: 'cold', label: 'Cold' }] })
    expect(textOf(<SeriesView labels={['a']} series={series} regimes={{ ...none, label: 'Mood' }} />)).not.toContain(
      'k-regime',
    )
  })

  it('序列图只有一个点、只有线时，状态带占满整条（#2192 独立审查）：不然起止都落在正中、段宽是 0，只剩图例', () => {
    const regimes = seriesRegimes([{ mood: 'hot' }], { field: 'mood', states: [{ value: 'hot', label: 'Hot' }] })
    const html = textOf(
      <SeriesView
        labels={['2026-10-01']}
        series={[{ label: 'Score', kind: 'line', values: [10] }]}
        regimes={{ ...regimes, label: 'Mood' }}
      />,
    )
    expect(html).toContain('data-state="hot" style="left:0%;width:100%;background-color:var(--series-1)"')
  })

  it('序列图的状态带跟柱对齐（#2192 独立审查）：有柱时第 i 行占第 i 根柱那一格，不按折线的点排', () => {
    const regimes = seriesRegimes([{ mood: 'cold' }, { mood: 'hot' }, { mood: 'hot' }, { mood: 'hot' }], {
      field: 'mood',
      states: [
        { value: 'cold', label: 'Cold' },
        { value: 'hot', label: 'Hot', color: 3 },
      ],
    })
    const html = textOf(
      <SeriesView
        labels={['a', 'b', 'c', 'd']}
        series={[{ label: 'Count', kind: 'bar', values: [1, 2, 3, 4] }]}
        regimes={{ ...regimes, label: 'Mood' }}
      />,
    )
    // 四根柱各占四分之一：第一行在第一格（0 到 25%），后三行在后三格；按折线排会是 0 到 16.7%。
    expect(html).toContain('data-state="cold" style="left:0%;width:25%;background-color:var(--series-1)"')
    expect(html).toContain('data-state="hot" style="left:25%;width:75%;background-color:var(--series-3)"')
  })

  it('市场热图：一格一只票，按板块分块，工具条有大小、颜色（#2192 换成 MarketHeatmap）', () => {
    const rows = [
      { name: 'A', cap: 600, change: 0.031, sector: 'Tech' },
      { name: 'B', cap: 300, change: -0.012, sector: 'Tech' },
      { name: 'C', cap: 100, change: 0, sector: 'Banks' },
    ]
    const html = textOf(
      <MarketHeat
        rows={rows}
        nameField="name"
        sizes={[{ label: 'Cap', field: 'cap' }]}
        colors={[{ label: 'Change', field: 'change' }]}
        groups={[{ label: 'Sector', field: 'sector' }]}
      />,
    )
    for (const name of ['A', 'B', 'C']) expect(html).toContain(`>${name}<`)
    expect(html).toContain('Tech')
    expect(html).toContain('Banks')
    expect(
      renderToStaticMarkup(
        <MarketHeat rows={[]} nameField="name" sizes={[]} colors={[]} groups={[]} reason="没有连接" />,
      ),
    ).toContain('没有连接')
  })

  it('瀑布：柱顶写数（起点终点写总数，中间带正负号），柱下写名字', () => {
    const bars = waterfallBars({ label: 'Start', value: 1000 }, [{ label: 'Fees', value: -40 }], 'End')
    const html = textOf(<WaterfallView bars={bars} format="number" />)
    expect(html).toContain(
      '<span class="is-total">1000.00</span><span class="is-down">−40.00</span><span class="is-total">960.00</span>',
    )
    expect(html).toContain('<span>Start</span><span>Fees</span><span>End</span>')
    expect(html.match(/<rect /g)).toHaveLength(3)
  })
})

// 组件卡的画法（#669）：Readout 的 lcd、Gauge 的 meter / needle / sync、Sparkline 的 tile、Badge 的 light，各由 KatanaUI 的件画。
describe('组件卡的画法（#669）', () => {
  it('读数窗（LCDReadout）：点阵小标签、LCD 数，带正负的按涨跌上色；没有数写「—」，原因写在下面那行', () => {
    const html = textOf(
      <LcdFigure label="NAV" shown={formatValue(0.025, 'percent')} present note="since open" cite={<i>cite</i>} />,
    )
    expect(html).toContain(
      '<span class="k-lcd tone-up"><span class="t">NAV</span><span class="v"><span class="k-live-flash">+2.50%</span></span>',
    )
    expect(html).toContain('<span class="n">since open</span>')
    expect(html).toContain('<i>cite</i>')
    const missing = textOf(
      <LcdFigure label="NAV" shown={formatValue(unavailable('not ready'), 'percent')} present={false} note="x" />,
    )
    expect(missing).toContain('k-lcd is-empty')
    expect(missing).toContain('<span class="v">—</span><span class="n">not ready</span>')
  })

  it('仪表（Meter）：点阵条按位置填，指针形态落在刻度上；过了 warnAbove 转琥珀、低于 dangerBelow 转红、取不到是停用', () => {
    expect(meterTone(0.9, { warnAbove: 0.8 })).toBe('warn')
    expect(meterTone(0.1, { dangerBelow: 0.3 })).toBe('danger')
    expect(meterTone(0.5, { warnAbove: 0.8, dangerBelow: 0.3 })).toBe('accent')
    expect(meterTone(null, {})).toBe('off')
    const bar = textOf(
      <MeterGauge
        label="Load"
        shown={formatValue(0.72, 'percent', { signed: false })}
        share={0.72}
        display="bar"
        tone="accent"
        markShare={0.9}
        markLabel="Limit"
        level="Warm"
      />,
    )
    expect(bar).toContain('k-meter is-bar" data-tone="accent"')
    expect(bar).toContain('k-meter-fill" style="--fill:0.72"')
    expect(bar).toContain('k-meter-mark" style="left:90%"')
    expect(bar).toContain('k-meter-value">72.00%')
    expect(bar).toContain('kc-an-badge is-neutral">Warm')
    const needle = textOf(
      <MeterGauge label="RS" shown={formatValue(25, 'number')} share={0.25} display="gauge" tone="danger" />,
    )
    expect(needle).toContain('k-meter is-gauge')
    expect(needle).toContain('data-tone="danger"')
    expect(needle).toContain('k-meter-pin" style="--fill:0.25"')
    const sync = textOf(
      <MeterGauge
        label="Paper"
        shown={formatValue(0.4, 'percent', { signed: false })}
        share={0.4}
        display="sync"
        tone="accent"
      />,
    )
    expect(sync).toContain('k-meter-big">40.00%')
  })

  it('KPI 瓦片（SparkTile）：标签、数、迷你线、带符号的变化；少于两个数线的位置写「—」', () => {
    const html = textOf(
      <KpiTile
        label="NAV"
        shown={formatValue(1.25, 'number')}
        present
        series={[1, 1.1, 1.25]}
        change={0.012}
        threshold={1.2}
      />,
    )
    expect(html).toContain('k-spark-tile-tag">NAV')
    expect(html).toContain('k-spark-tile-value"><span class="k-live-flash">1.25')
    expect(html).toContain('k-spark-tile-line is-series')
    expect(html).toContain('k-spark-tile-limit')
    expect(html).toContain('+1.20%')
    const empty = textOf(
      <KpiTile label="NAV" shown={formatValue(undefined)} present={false} series={[1]} lowerIsBetter />,
    )
    expect(empty).toContain('k-spark-tile-value is-empty">—')
    expect(empty).toContain('k-spark-tile-chart is-empty')
  })

  it('指示灯（StatusLED）：灯配着字，读屏只读字一遍（灯对读屏藏起来）', () => {
    const html = textOf(<StatusLight text="Locked" state="warn" />)
    expect(html).toContain(
      '<span aria-hidden="true"><span class="k-led warn" role="img" aria-label="Locked"></span></span><span>Locked</span>',
    )
    expect(textOf(<StatusLight text="Idle" state="off" />)).toContain(
      '<span aria-hidden="true"><span class="k-led" role="img" aria-label="Idle">',
    )
  })

  it('指示灯的取值只认 light 自己列的键：constructor、toString、__proto__ 这类原型上的名字都熄（#669 独立审查）', () => {
    const light = { locked: 'warn', open: 'ok' } as const
    expect(lightOf(light, 'locked')).toBe('warn')
    expect(lightOf(light, 'open')).toBe('ok')
    for (const text of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'unknown'])
      expect(lightOf(light, text), text).toBe('off')
  })

  it('停住的值（决策记录 0037）：读数窗、仪表、瓦片照最后一次的数画，下面写停在什么时候和原因（#669 独立审查）', () => {
    setDisplayZone('utc')
    const stale = { at: Date.UTC(2026, 9, 8, 14, 32), reason: serverProblem('上游格式变了') }
    const lcd = textOf(<LcdFigure label="NAV" shown={formatValue({ stale, value: 0.025 }, 'percent')} present />)
    expect(lcd).toContain('<span class="v"><span class="k-live-flash">+2.50%</span></span>')
    expect(lcd).toContain('停在 14:32 · 上游格式变了')
    const meter = textOf(
      <MeterGauge
        label="Load"
        shown={formatValue({ stale, value: 0.72 }, 'percent', { signed: false })}
        share={0.72}
        display="bar"
        tone="accent"
      />,
    )
    expect(meter).toContain('k-meter-value">72.00%')
    expect(meter).toContain('停在 14:32 · 上游格式变了')
    const tile = textOf(
      <KpiTile label="NAV" shown={formatValue({ stale, value: 1.25 }, 'number')} present series={[1, 1.25]} />,
    )
    expect(tile).toContain('k-spark-tile-value"><span class="k-live-flash">1.25')
    expect(tile).toContain('停在 14:32 · 上游格式变了')
    // 没停住的不写。
    expect(textOf(<LcdFigure label="NAV" shown={formatValue(0.025, 'percent')} present />)).not.toContain('停在')
  })

  it('默认的进度条收到停住的值也写停住（#669 第二轮独立审查）：条照最后一次的数画，下面写停在什么时候和原因，不像现价', () => {
    setDisplayZone('utc')
    const stale = { at: Date.UTC(2026, 9, 8, 14, 32), reason: serverProblem('上游格式变了') }
    const html = textOf(
      <GaugeView
        label="Seal rate"
        value={formatValue({ stale, value: 0.72 }, 'percent', { signed: false })}
        share={0.72}
      />,
    )
    expect(html).toContain('kc-an-gauge-value">72.00%')
    expect(html).toContain('k-gauge-fill kc-an-gauge-fill" style="--fill:0.72"')
    expect(html).toContain('停在 14:32 · 上游格式变了')
    expect(
      textOf(<GaugeView label="Seal rate" value={formatValue(0.72, 'percent', { signed: false })} share={0.72} />),
    ).not.toContain('停在')
  })

  it('仪表停住时不按阈值转琥珀、红，换成停用的灰（#669 第二轮独立审查）', () => {
    const stale = { at: Date.UTC(2026, 9, 8, 14, 32), reason: serverProblem('上游格式变了') }
    for (const tone of ['warn', 'danger'] as const) {
      const held = textOf(
        <MeterGauge
          label="Load"
          shown={formatValue({ stale, value: 0.9 }, 'percent', { signed: false })}
          share={0.9}
          display="bar"
          tone={tone}
        />,
      )
      expect(held, tone).toContain('data-tone="off"')
      expect(held, tone).not.toContain(`data-tone="${tone}"`)
    }
    // 没停住的照阈值的颜色。
    expect(
      textOf(
        <MeterGauge
          label="Load"
          shown={formatValue(0.9, 'percent', { signed: false })}
          share={0.9}
          display="bar"
          tone="warn"
        />,
      ),
    ).toContain('data-tone="warn"')
  })

  it('指针形态不画刻度线，读屏也不说有刻度线；点阵条照旧画（#669 第二轮独立审查）', () => {
    const needle = textOf(
      <MeterGauge
        label="RS"
        shown={formatValue(25, 'number')}
        share={0.25}
        display="gauge"
        tone="accent"
        markShare={0.5}
        markLabel="Limit"
      />,
    )
    expect(needle).not.toContain('k-meter-mark')
    expect(needle).not.toContain('Limit')
    const bar = textOf(
      <MeterGauge
        label="RS"
        shown={formatValue(25, 'number')}
        share={0.25}
        display="bar"
        tone="accent"
        markShare={0.5}
        markLabel="Limit"
      />,
    )
    expect(bar).toContain('k-meter-mark" style="left:50%"')
    expect(bar).toContain('(Limit 50%)')
  })

  it('瓦片没写标题时，读屏说走势，不留空名字加冒号（#669 独立审查）', () => {
    const empty = textOf(<KpiTile label="" shown={formatValue(undefined)} present={false} series={[]} />)
    expect(empty).toContain('没有走势数据')
    expect(empty).not.toContain('：没有走势数据')
    expect(textOf(<KpiTile label="" shown={formatValue(1)} present series={[1, 2, 3]} />)).toContain('走势，3 个点')
  })
})

describe('表格列宽按内容算（#2192）', () => {
  const column = (key: string, label: string, format?: 'text' | 'percent') => ({ key, label, format })
  const grid = (texts: Record<string, string[]>) =>
    Object.entries(texts).map(([id, list]) => ({
      id,
      type: 'text' as const,
      text: (item: { index: number }) => list[item.index] ?? '',
    }))
  const items = [0, 1].map((index) => ({ index, row: {}, muted: false }))

  it('数字列比默认的 100 窄，文字列至少放得下 4 个汉字，跟着格子里最长的字走', () => {
    const widths = columnWidths(
      [column('name', '名称', 'text'), column('chg', '涨跌幅', 'percent'), column('big', '成交额', 'percent')],
      grid({ name: ['沪', '模拟沪主板'], chg: ['+1.2%', '-10.00%'], big: ['1.2B', '306.3M'] }),
      items,
      'compact',
    )
    expect(widths[1]).toBeLessThan(100)
    expect(widths[0]).toBeGreaterThanOrEqual(12 * 4 + 14)
    expect(widths[2]).toBeGreaterThan(widths[1] - 30)
  })

  it('格子里的字更长，列就更宽；看板的紧凑档比单放的窄', () => {
    const cols = [column('v', '值', 'percent')]
    const short = columnWidths(cols, grid({ v: ['1', '2'] }), items, 'default')[0] ?? 0
    const long = columnWidths(cols, grid({ v: ['1', '123,456,789.00'] }), items, 'default')[0] ?? 0
    const tight = columnWidths(cols, grid({ v: ['1', '123,456,789.00'] }), items, 'compact')[0] ?? 0
    expect(long).toBeGreaterThan(short)
    expect(tight).toBeLessThan(long)
  })
})
