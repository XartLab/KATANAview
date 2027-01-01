// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import type { TableColumn } from '../table-rows'
import { FULL_CHIPS, type ChipFit } from './cn-columns'
import { columnPriorities, DataTable, fitChips, stillListed } from './DataTable'
import { BoardFocusContext, BoardRelatedContext, BoardStockContext } from './board-focus'

const render = (node: ReactNode) =>
  renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>).replaceAll('<!-- -->', '')

// 涨停池的列形状：名称、涨跌幅、现价、连板……后面还有七列。
const columns: TableColumn[] = [
  { key: 'name', label: '名称', format: 'text' },
  { key: 'industry', label: '行业', format: 'text' },
  { key: 'changePercent', label: '涨跌幅', format: 'percent' },
  { key: 'price', label: '现价', format: 'price', signed: false },
  { key: 'streak', label: '连板', format: 'number', digits: 0 },
  { key: 'amount', label: '成交额', format: 'compact' },
  { key: 'turnoverRate', label: '换手', format: 'percent', signed: false },
]
const rows = [
  {
    name: '模拟科创板',
    industry: '模拟',
    changePercent: 0.125,
    price: 66.5,
    streak: 2,
    amount: 3e8,
    turnoverRate: 0.05,
  },
]

describe('分析表的列优先级（#2274，KatanaUI#122）', () => {
  it('名称列 1、主数列（第一个数值列）2，其余按声明顺序接着数；名称与主数同时标 compact', () => {
    expect(columnPriorities(columns)).toEqual([
      { priority: 1, core: true },
      { priority: 3, core: false },
      { priority: 2, core: true },
      { priority: 4, core: false },
      { priority: 5, core: false },
      { priority: 6, core: false },
      { priority: 7, core: false },
    ])
  })

  it('没有数值列时第二列当主数；只有一列时只有名称', () => {
    const text = (key: string): TableColumn => ({ key, label: key, format: 'text' })
    expect(columnPriorities([text('a'), text('b'), text('c')])).toEqual([
      { priority: 1, core: true },
      { priority: 2, core: true },
      { priority: 3, core: false },
    ])
    expect(columnPriorities([text('a')])).toEqual([{ priority: 1, core: true }])
    expect(columnPriorities([])).toEqual([])
  })
  it('标了 pin 的列排在其余列前面（名称与主数之后），写在最后也不先收', () => {
    const text = (key: string, pin?: boolean) => ({ key, label: key, format: 'text' as const, ...(pin ? { pin } : {}) })
    expect(columnPriorities([text('a'), text('b'), text('c'), text('d', true)]).map((rank) => rank.priority)).toEqual([
      1, 2, 4, 3,
    ])
  })

  it('窄格放不下时收低优先级的列，表头写中文的「+N 列」；名称与主数（不是声明顺序的第二列）留着', () => {
    const html = render(<DataTable columns={columns} sections={[{ key: 's', rows }]} containerWidth={240} />)
    expect(html).toMatch(/\+\d+ 列/)
    expect(html).not.toMatch(/\+\d+ cols/)
    expect(html).toContain('名称')
    expect(html).toContain('涨跌幅')
    expect(html).not.toContain('换手')
    expect(html).not.toContain('行业')
  })

  it('分组的表（两节以上）收了列，写明收起的是哪几列', () => {
    const sections = [
      { key: 'a', rows },
      { key: 'b', rows },
    ]
    const html = render(<DataTable columns={columns} sections={sections} containerWidth={240} />)
    expect(html).toMatch(/\+\d+ 列没显示：[^<]*换手/)
    expect(render(<DataTable columns={columns} sections={sections} containerWidth={4000} />)).not.toContain('列没显示')
  })

  it('分组的表收起很多列时，可见提示控制在 60 字以内，完整列名保留在 title（RC-19）', () => {
    const many: TableColumn[] = [
      { key: 'name', label: '名称', format: 'text' },
      { key: 'changePercent', label: '涨跌幅', format: 'percent' },
      ...Array.from({ length: 14 }, (_, i) => ({
        key: `col_${i}`,
        label: [
          '板块',
          '分时',
          '连板',
          '几天几板',
          '状态',
          '首封',
          '末封',
          '封单额',
          '成交额',
          '封成比',
          '换手',
          '炸板',
          '流通市值',
          '涨停原因',
        ][i]!,
        format: 'text' as const,
      })),
    ]
    const manyRows = [
      Object.fromEntries([
        ['name', '模拟股'],
        ['changePercent', 0.1],
        ...many.slice(2).map((c) => [c.key, '示例']),
      ]),
    ]
    const html = render(
      <DataTable
        columns={many}
        sections={[
          { key: 'a', rows: manyRows },
          { key: 'b', rows: manyRows },
        ]}
        containerWidth={240}
      />,
    )
    const match = html.match(/<p class="kc-an-table-reason kc-an-table-hidden" title="([^"]+)">([^<]+)<\/p>/)
    expect(match).not.toBeNull()
    const [, title, visible] = match!
    expect(visible!.length).toBeLessThan(60)
    expect(visible).toContain('…')
    expect(title).toContain('涨停原因')
    expect(title!.length).toBeGreaterThan(visible!.length)
  })

  it('放得下就不收，也没有胶囊', () => {
    const html = render(<DataTable columns={columns} sections={[{ key: 's', rows }]} containerWidth={4000} />)
    expect(html).not.toMatch(/\+\d+ 列/)
    expect(html).toContain('换手')
  })

  it('有两节以上带行的表（按日分组、分组列表）各节收同样的列，没有胶囊（后面的节没有表头）；放得下就不收（#2878）', () => {
    const grouped = (containerWidth: number) =>
      render(
        <DataTable
          columns={columns}
          sections={[
            { key: 'a', rows },
            { key: 'b', rows },
          ]}
          containerWidth={containerWidth}
        />,
      )
    // 表上面那行「+N 列没显示：…」另有用例，这里只看表本身。
    const html = grouped(240).replace(/<p class="[^"]*kc-an-table-hidden".*?<\/p>/, '')
    expect(html).not.toMatch(/\+\d+ 列/)
    expect(html).not.toContain('换手')
    // 两节都只留名称与涨跌幅：每节一行，「模拟科创板」与「+12.50%」各出现两次。
    expect(html.match(/模拟科创板/g)).toHaveLength(2)
    expect(html.match(/\+12\.50%/g)).toHaveLength(2)
    expect(grouped(4000)).toContain('换手')
  })
})

describe('看板选中的题材（#3124）：一行一个板块的表', () => {
  const boards = [{ name: '芯片' }, { name: '白酒' }]
  const table = (name: string) =>
    render(
      <BoardFocusContext value={{ name, field: 'name', pick: () => {} }}>
        <DataTable columns={columns.slice(0, 1)} sections={[{ key: 'all', rows: boards }]} containerWidth={400} />
      </BoardFocusContext>,
    )
  it('选中的亮着，别的变暗；表里没有选中的那个就都不变暗', () => {
    expect(table('芯片').match(/is-muted/g)).toHaveLength(1)
    expect(table('芯片').match(/aria-current="true"/g)).toHaveLength(1)
    expect(table('')).not.toContain('is-muted')
    expect(table('没有的')).not.toContain('is-muted')
  })
  it('每一行的读屏名说点了会怎样', () => {
    expect(table('')).toContain('整屏亮出「白酒」')
  })
})

describe('看板选中的题材（#3124）：一行一只票的表', () => {
  const stocks = [
    { symbol: 'A', name: '甲' },
    { symbol: 'B', name: '乙' },
    { symbol: 'C', name: '丙' },
  ]
  const table = (members: string[] | null) =>
    render(
      <BoardRelatedContext value={members && { name: '芯片', members: new Set(members) }}>
        <DataTable columns={columns.slice(0, 1)} sections={[{ key: 'all', rows: stocks }]} containerWidth={400} />
      </BoardRelatedContext>,
    )
  const order = (html: string) => (html.match(/[甲乙丙]/g) ?? []).join('')
  it('有关的排前面，其余变暗跟在后面，一只都不少', () => {
    expect(order(table(['C']))).toBe('丙甲乙')
    expect(table(['C']).match(/data-dim/g)).toHaveLength(2)
    expect(table(['C']).match(/data-related/g)).toHaveLength(1)
  })
  it('这张表里没有它的票：照常显示全部，都变暗；没选题材什么都不动', () => {
    expect(order(table(['Z']))).toBe('甲乙丙')
    expect(table(['Z']).match(/data-dim/g)).toHaveLength(3)
    expect(order(table(null))).toBe('甲乙丙')
    expect(table(null)).not.toContain('data-dim')
  })
})

it('标了 lead 的列当主列：窄格里跟名称一起留到最后', () => {
  const ranks = columnPriorities([
    { key: 'name', label: '名称' },
    { key: 'signals', label: '信号', item: 'signals', lead: true },
    { key: 'changePercent', label: '涨跌幅', format: 'percent' },
  ])
  expect(ranks.map((rank) => rank.core)).toEqual([true, true, false])
})

describe('表头排序', () => {
  it('点的是带条的数值列：表里从高到低就是数从高到低', () => {
    const html = render(
      <DataTable
        columns={[
          { key: 'name', label: '名称' },
          { key: 'change', label: '涨跌幅', format: 'percent', item: 'centerBar' },
        ]}
        sections={[
          {
            key: 'all',
            rows: [
              { name: '小', change: 0.02 },
              { name: '负', change: -0.3 },
              { name: '大', change: 0.1 },
            ],
          },
        ]}
        reason={null}
        stale={null}
        sort={{ id: 'change', desc: true }}
        onSortChange={() => {}}
      />,
    )
    const at = ['大', '小', '负'].map((name) => html.indexOf(`>${name}<`))
    expect(at.every((index) => index > 0)).toBe(true)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })
})

describe('一排小块画几个（#2663）', () => {
  // 龙虎榜上榜个股的列形状：名称、净买入（主数）、涨跌幅、席位（pin）、题材。宽度假设：名称 140、净买入 120、涨跌幅 80、题材 100，
  // 席位每块 90 加「+N」40。
  const board: TableColumn[] = [
    { key: 'name', label: 'Name', item: 'symbol' },
    { key: 'net', label: 'Net', format: 'cnAmount', item: 'centerBar' },
    { key: 'change', label: 'Change', format: 'percent' },
    { key: 'seats', label: 'Seats', item: 'seats', pin: true },
    { key: 'theme', label: 'Theme', format: 'text' },
  ]
  const widthsOf = (fit: ChipFit) => [140, 120, 80, fit.seats * 90 + 40, 100]

  it('放得下就画满；还没量到（0）也画满', () => {
    expect(fitChips(board, widthsOf, 2000)).toEqual(FULL_CHIPS)
    expect(fitChips(board, widthsOf, 0)).toEqual(FULL_CHIPS)
  })

  it('窄了少画几块，让名称、主数与席位加「+N 列」胶囊放得下（席位不被收走）；再窄也留一块', () => {
    // 140 + 120 + (2 × 90 + 40) + 68 = 548 ≤ 570；三块是 638，放不下。
    expect(fitChips(board, widthsOf, 570)).toEqual({ ...FULL_CHIPS, seats: 2 })
    expect(fitChips(board, widthsOf, 300)).toEqual({ ...FULL_CHIPS, seats: 1 })
  })

  it('票名小块可以一块都不画，只留「N 只」按钮；没有这两种列照满的', () => {
    const top: TableColumn[] = [
      { key: 'seat', label: 'Seat', item: 'seatName' },
      { key: 'net', label: 'Net', format: 'cnAmount', item: 'centerBar' },
      { key: 'stocks', label: 'Stocks', item: 'stocks', pin: true },
      { key: 'buy', label: 'Buy', format: 'cnAmount' },
    ]
    const widths = (fit: ChipFit) => [150, 170, 50 + fit.stocks * 80, 100]
    // 150 + 170 + 50 + 68 = 438 ≤ 480；一块是 518。
    expect(fitChips(top, widths, 480)).toEqual({ ...FULL_CHIPS, stocks: 0 })
    expect(fitChips(columns, () => [100, 100, 100, 100, 100, 100, 100], 200)).toEqual(FULL_CHIPS)
  })
})

describe('联动组当前的那一行（#2661）', () => {
  it('opened 认的行标为当前（is-opened），别的行不标；跟点过的选中样式分开', () => {
    const two = [
      { ...rows[0], name: '上证指数', symbol: '000001.XSHG' },
      { ...rows[0], name: '创业板指', symbol: '399006.XSHE' },
    ]
    const html = render(
      <DataTable
        columns={columns}
        sections={[{ key: 's', rows: two }]}
        containerWidth={4000}
        onRow={() => {}}
        opened={(row) => row.symbol === '000001.XSHG'}
      />,
    )
    expect(html.match(/is-opened/g)).toHaveLength(1)
    expect(html.slice(html.indexOf('is-opened'))).toContain('上证指数')
    expect(html.slice(html.indexOf('is-opened'), html.indexOf('创业板指'))).toContain('上证指数')
  })
})

describe('看板里只有一只「当前选中」', () => {
  const two = [
    { ...rows[0], name: '天融信', symbol: '002212.XSHE' },
    { ...rows[0], name: '三六零', symbol: '601360.XSHG' },
  ]
  const draw = (stock: string | null) =>
    render(
      <BoardStockContext value={stock}>
        <DataTable
          columns={columns}
          sections={[{ key: 's', rows: two }]}
          containerWidth={4000}
          onRow={() => {}}
          symbolOf={(row) => String(row.symbol)}
        />
      </BoardStockContext>,
    )

  it('跟右栏那只走；右栏的票不在表里、右栏关着，就一行都不标', () => {
    const html = draw('601360.XSHG')
    expect(html.match(/is-opened/g)).toHaveLength(1)
    expect(html.slice(html.indexOf('is-opened'))).toContain('三六零')
    expect(html.slice(html.indexOf('is-opened'))).not.toContain('天融信')
    for (const other of ['600519.XSHG', '']) {
      expect(draw(other)).not.toContain('is-opened')
      expect(draw(other)).toContain('data-follow')
    }
  })

  it('不在带右栏的看板里照旧', () => {
    expect(draw(null)).not.toContain('data-follow')
  })
})

describe('预览关掉后空格开哪一只', () => {
  const table = [{ code: 'A' }, { code: 'C' }]
  const symbolOf = (row: Record<string, unknown>) => String(row.code)

  it('最后看的那只还在表里才算数；移出表了就按键盘所在的行', () => {
    expect(stillListed('C', table, symbolOf)).toBe('C')
    expect(stillListed('B', table, symbolOf)).toBeNull()
    expect(stillListed(null, table, symbolOf)).toBeNull()
  })
})

describe('按数据隐藏空列', () => {
  it('标了 hideEmpty 的列整列没有数就不出，有一行有数就照出；没有行时表头照出', () => {
    const state: TableColumn = { key: 'state', label: '大盘', format: 'text', hideEmpty: true }
    const show = (list: Record<string, unknown>[]) =>
      render(<DataTable columns={[...columns, state]} sections={[{ key: 's', rows: list }]} containerWidth={4000} />)
    expect(show(rows.map((row) => ({ ...row, state: null })))).not.toContain('大盘')
    expect(
      show([
        { ...rows[0]!, state: null },
        { ...rows[0]!, state: 'weak' },
      ]),
    ).toContain('大盘')
    expect(show([])).toContain('大盘')
  })
})
