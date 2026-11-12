// SPDX-License-Identifier: AGPL-3.0-only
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
import { autoColumns, tableData } from '../table-rows'
import { BarListView } from './BarListView'
import { BucketsView } from './BucketsView'
import { FeedView } from './FeedView'
import { FilterPillsView } from './FilterPillsView'
import { SeriesView } from './SeriesView'
import { TreemapView } from './TreemapView'
import { WaterfallView } from './WaterfallView'
import { waterfallBars } from '../waterfall'
import { GaugeView } from './GaugeView'
import { GroupedListView } from './GroupedListView'
import { SegmentBarView } from './SegmentBarView'
import { HistogramView } from './HistogramView'
import { ReadoutView } from './ReadoutView'
import { SparklineView } from './SparklineView'
import { TableView } from './TableView'

// 停住的说明（StaleNote）要翻文案，得有 I18nProvider。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

// 显示时区是全局的，shared project 里各文件共用一个环境：用完要还原，否则带红后面读「全局显示时区」的测试（#1388）。
afterEach(() => setDisplayZone('local'))

/** 渲染成字符串，去掉 React 在相邻文字之间插的注释，好按用户看到的字断言。 */
const textOf = (node: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(node).replaceAll('<!-- -->', '')

describe('分析组件的画法', () => {
  it('读数：百分比按正负上色，没有值写「—」', () => {
    expect(renderToStaticMarkup(<ReadoutView label="24h" value={formatValue(-0.031, 'percent')} />)).toContain(
      'kc-an-readout-value is-down">−3.10%',
    )
    expect(
      renderToStaticMarkup(<ReadoutView label="最新价" value={formatValue(undefined, 'price')} size="lg" />),
    ).toContain('is-lg')
  })

  it('迷你线：按头尾涨跌上色，没数据只留「—」并在读屏里说清', () => {
    expect(renderToStaticMarkup(<SparklineView values={[1, 3, 2]} label="收盘" />)).toContain('kc-an-spark is-up')
    const empty = renderToStaticMarkup(<SparklineView values={[]} label="收盘" />)
    expect(empty).not.toContain('<svg')
    expect(empty).toContain('aria-label="收盘：没有数据"')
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
  })

  it('表格：给了 onRow 的行能点、能用键盘，数按格式写', () => {
    const rows = [{ symbol: 'SIM1USDT-PERP.SIM', change: 0.012 }]
    const columns = [
      { key: 'symbol', label: '品种' },
      { key: 'change', label: '涨跌', format: 'percent' as const },
    ]
    const html = renderToStaticMarkup(
      <TableView columns={columns} rows={rows} onRow={() => {}} rowLabel={(row) => `换到 ${String(row.symbol)}`} />,
    )
    expect(html).toContain('class="is-link" tabindex="0" aria-label="换到 SIM1USDT-PERP.SIM"')
    expect(html).toContain('is-num is-up">+1.20%')
    expect(renderToStaticMarkup(<TableView columns={columns} rows={rows} />)).not.toContain('is-link')
    expect(renderToStaticMarkup(<TableView columns={columns} rows={[]} />)).toContain('class="is-empty"')
  })

  it('列声明了 channel 的格子是按钮，读屏名说写哪个通道；没给 pick 时照常是字（#444）', () => {
    const columns = [
      { key: 'name', label: 'Name', format: 'text' as const },
      { key: 'theme', label: 'Theme', format: 'text' as const, channel: 'sector' as const },
    ]
    const rows = [{ name: 'A', theme: 'Robots' }, { name: 'B' }]
    const pick = { onPick: () => {}, label: (channel: string, value: string) => `${channel} ${value}` }
    const html = renderToStaticMarkup(<TableView columns={columns} rows={rows} pick={pick} />)
    expect(html).toContain('<button type="button" class="kc-an-cell-link" aria-label="sector Robots">Robots</button>')
    // 没有值的格子不是按钮。
    expect(html.match(/kc-an-cell-link/g)).toHaveLength(1)
    expect(renderToStaticMarkup(<TableView columns={columns} rows={rows} />)).not.toContain('kc-an-cell-link')
  })

  it('取不到时读数与表格写原因，不写「—」（#442）', () => {
    const reason = unavailable('上游超时，60 秒后重试')
    const readout = renderToStaticMarkup(<ReadoutView label="涨停数" value={formatValue(reason, 'number')} />)
    expect(readout).toContain('kc-an-readout-value is-unavailable">上游超时，60 秒后重试')
    const fields = [{ name: 'symbol', label: 'Symbol', type: 'text' as const, role: 'key' as const }]
    const data = tableData(unavailable('非交易日', fields))
    const table = renderToStaticMarkup(
      <TableView columns={autoColumns(data.fields ?? [])} rows={data.rows} reason={data.reason} />,
    )
    expect(table).toContain('<th scope="col">Symbol</th>')
    expect(table).toContain('非交易日')
    expect(table).not.toContain('>—<')
    // 连字段说明都没有：只写原因。
    expect(renderToStaticMarkup(<TableView columns={[]} rows={[]} reason="没有连接" />)).toContain(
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
      <TableView columns={[{ key: 'symbol', label: 'Symbol', format: 'text' }]} rows={data.rows} stale={data.stale} />,
    )
    expect(table).toContain('停在 14:32 · 上游格式变了，5 秒后重试')
    expect(table).toContain('<td>A</td>')
    const held = renderToStaticMarkup(
      <ReadoutView label="涨幅" value={formatValue({ stale, value: 0.0312 }, 'percent')} />,
    )
    expect(held).toContain('+3.12%')
    expect(held).toContain('停在 14:32 · 上游格式变了')
    const fresh = renderToStaticMarkup(<ReadoutView label="最新价" value={formatValue(12.5, 'price')} />)
    expect(fresh).toContain('>12.5<')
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
    const html = renderToStaticMarkup(<TableView columns={columns} rows={data.rows} />)
    expect(html).toContain('<td>600519.XSHG</td>')
    expect(html).toContain('is-num">1,500.50')
    expect(html).toContain('is-num is-up">+10.00%')
    expect(html).toContain('is-num">3.50%')
    expect(html).toMatch(/is-num">\d\d:\d\d:\d\d</)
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
    const html = renderToStaticMarkup(<TableView columns={columns} rows={rows} />)
    expect(html).toContain('<span class="kc-an-badge is-up">sealed</span>')
    expect(html).toContain('<span class="kc-an-badge is-warn">broken</span>')
    expect(html).toContain('style="width:50%"></span></span><span class="kc-an-cell-num">25.00%')
    expect(html).toContain('style="width:100%"></span></span><span class="kc-an-cell-num">50.00%')
    expect(html).toContain('<span class="is-pos" style="width:50%"></span>')
    expect(html).toContain('<span class="is-neg" style="width:25%"></span>')
  })

  it('分组列表：第一组是值最大的，标题写组名、个数与进度，淡的放组尾（#443）', () => {
    const rows = [
      { symbol: 'a', tier: 1, status: 'sealed', promoted: 5, candidates: 20 },
      { symbol: 'b', tier: 2, status: 'sealed', promoted: 1, candidates: 4 },
      { symbol: 'c', tier: 2, status: 'missed', promoted: 1, candidates: 4 },
    ]
    const groups = groupRows(rows, { groupBy: 'tier', mutedField: 'status', mutedValues: ['missed'] })
    const html = textOf(
      <GroupedListView
        columns={[{ key: 'symbol', label: 'Symbol' }]}
        groups={groups}
        template="{value} up"
        progress={{ label: 'Promoted', done: 'promoted', total: 'candidates' }}
        mutedLabel="Missed"
      />,
    )
    const titles = [...html.matchAll(/kc-an-group-title">([^<]+)</g)].map((match) => match[1])
    expect(titles).toEqual(['2 up', '1 up'])
    expect(html).toContain('Promoted 1/4')
    expect(html).toContain('Missed · 1')
    expect(html).toContain('class="is-muted"><td>c</td>')
    expect(html.match(/<tbody>/g)).toHaveLength(2)
  })

  it('筛选药丸：选中的 aria-pressed；单选再点选中的回到全部，多选各自开关', () => {
    const options = [
      { label: 'Sealed', value: 'sealed' },
      { label: 'Broken', value: 'broken' },
    ]
    const html = renderToStaticMarkup(
      <FilterPillsView label="Status" options={options} value={['broken']} onValue={() => {}} />,
    )
    expect(html).toContain('aria-pressed="false">Sealed')
    expect(html).toContain('aria-pressed="true">Broken')
  })

  it('分段条：按家数比例分段，每段写家数和占比；总数是 0 时写原因', () => {
    const segments = [
      { label: 'Up', value: 30, tone: 'up' as const },
      { label: 'Flat', value: 10, tone: 'neutral' as const },
      { label: 'Down', value: 60, tone: 'down' as const },
    ]
    const html = renderToStaticMarkup(<SegmentBarView label="Breadth" segments={segments} />)
    expect(html).toContain('class="is-up" style="flex-grow:30;flex-basis:0"')
    expect(html).toContain('class="is-down" style="flex-grow:60;flex-basis:0"')
    expect(html).toContain('30 · 30.0%')
    expect(html).toContain('60 · 60.0%')
    const empty = renderToStaticMarkup(
      <SegmentBarView segments={segments.map((segment) => ({ ...segment, value: 0 }))} reason="not ready" />,
    )
    expect(empty).not.toContain('kc-an-segbar-track')
    expect(empty).toContain('not ready')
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
    expect(html).toContain('style="width:72%"')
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

  it('分好档的分布柱：柱高按最多的那档，柱顶写家数，汇总按颜色加起来', () => {
    const buckets = [
      { label: '<-7%', count: 10, tone: 'down' as const },
      { label: '0', count: 5, tone: 'neutral' as const },
      { label: '0-3%', count: 20, tone: 'up' as const },
      { label: '>7%', count: 4, tone: 'up' as const },
    ]
    const summary = [
      { label: 'Down', tone: 'down' as const },
      { label: 'Flat', tone: 'neutral' as const },
      { label: 'Up', tone: 'up' as const },
    ]
    const html = textOf(<BucketsView label="Breadth" buckets={buckets} summary={summary} asOf="15:00" />)
    expect(html).toContain('kc-an-bucket-count">20</span><span class="kc-an-bucket-bar" style="height:64px"')
    expect(html).toContain('kc-an-bucket-count">10</span><span class="kc-an-bucket-bar" style="height:32px"')
    expect(html).toContain('Down 10')
    expect(html).toContain(' · Up 24')
    expect(html).toContain('kc-an-buckets-time">15:00')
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
    expect(html).toContain('kc-an-feed-detail">Robots+Space')
    expect(html.match(/kc-an-feed-detail/g)).toHaveLength(1)
    expect(html.match(/has-detail/g)).toHaveLength(1)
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

  it('市场热图：一格一只票，颜色按档，色例七格（#443 第三批）', () => {
    const rows = [
      { name: 'A', cap: 600, change: 0.031, sector: 'Tech' },
      { name: 'B', cap: 300, change: -0.012, sector: 'Tech' },
      { name: 'C', cap: 100, change: 0, sector: 'Banks' },
    ]
    const html = textOf(
      <TreemapView
        rows={rows}
        nameField="name"
        sizes={[{ label: 'Cap', field: 'cap' }]}
        colors={[{ label: 'Change', field: 'change' }]}
        groups={[{ label: 'Sector', field: 'sector' }]}
        labels={{ size: 'Size', color: 'Color', group: 'Group', sameSize: 'Same', noGroup: 'None', back: 'Back' }}
      />,
    )
    expect(html.match(/kc-an-treemap-cell /g)).toHaveLength(3)
    expect(html).toContain('kc-an-treemap-cell is-step3')
    expect(html).toContain('kc-an-treemap-cell is-step-1')
    expect(html).toContain('kc-an-treemap-cell is-step0')
    expect(html.match(/kc-an-treemap-head/g)).toHaveLength(2)
    expect(html.match(/<li class="is-step/g)).toHaveLength(7)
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
