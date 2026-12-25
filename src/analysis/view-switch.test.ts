// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { MessageProcessor } from '@a2ui/web_core/processing'
import type { DatasetField, DatasetSpec } from '@katanaview/market/wire/dataset'
import {
  simCnAttentionSpecs,
  simCnBoardSpecs,
  simCnChangesSpecs,
  simCnDragonTigerSpecs,
  simCnIntradaySpecs,
  simCnPoolSpecs,
  simCnPremarketSpecs,
  simCnSnapshotSpecs,
} from '@katanaview/market/sim'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { checkDefinition, type AnalysisDefinition } from './definition'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { BUILT_IN_TOOLS } from './tools'
import { applyView, parseViews, viewCandidates, type ViewSource } from './view-switch'

// 同一份数据换画法（issue #2225）：候选的排序、按字段角色自动绑属性、绑不上就不进候选；纯函数，画出来的样子在浏览器里验。

const SPECS: readonly DatasetSpec[] = [
  ...simCnPoolSpecs(),
  ...simCnBoardSpecs(),
  ...simCnSnapshotSpecs(),
  ...simCnChangesSpecs(),
  ...simCnDragonTigerSpecs(),
  ...simCnPremarketSpecs(),
  ...simCnAttentionSpecs(),
  ...simCnIntradaySpecs(),
]
const source: ViewSource = (id) => SPECS.find((spec) => spec.id === id) ?? null

const definitionOf = (id: string): AnalysisDefinition => BUILT_IN_TOOLS.find((tool) => tool.id === id)!.definition
const component = (definition: AnalysisDefinition, id: string) =>
  definition.components.find((item) => item.id === id) as Record<string, unknown>

const field = (name: string, role: DatasetField['role'], type: DatasetField['type'] = 'number'): DatasetField => ({
  name,
  label: name,
  type,
  role,
})

/** 一份只有一个表格的工具，数据集是 fields 描述的那一张。 */
const tableTool = (extra = {}): AnalysisDefinition => ({
  title: '测试',
  components: [
    { id: 'root', component: 'Table', rows: { '@call': 'query', args: { dataset: 'test.rows' } }, ...extra },
  ],
})
const only =
  (fields: DatasetField[], shape: DatasetSpec['shape'] = 'table'): ViewSource =>
  (id) =>
    id === 'test.rows' ? { fields, shape } : null

beforeAll(() => activateLocale('zh-CN'))

describe('换画法的候选', () => {
  it('涨停池（没有意图）：先是原来的表格，再按目录顺序列出绑得上的，四个池子随下拉变也一样', () => {
    expect(viewCandidates(definitionOf('cn-limit-pools'), source)).toEqual([
      'Table',
      'GroupedList',
      'BarList',
      'Treemap',
    ])
  })

  it('矩形树进候选，大小绑可相加的成交额（不是现价），颜色绑涨跌幅（#2231）', () => {
    const limit = definitionOf('cn-limit-pools')
    expect(viewCandidates(limit, source)).toContain('Treemap')
    const treemap = component(applyView(limit, 'Treemap', source), 'table')
    expect(treemap).toMatchObject({
      component: 'Treemap',
      nameField: 'name',
      colors: [{ field: 'changePercent' }],
      link: 'symbol',
    })
    const sizes = (treemap.sizes as { field: string }[]).map((size) => size.field)
    // 第一项是默认：成交额；后面是别的可相加的量（流通市值、总市值）；价格不在里面。
    // 封单额炸板池没有，下拉随池子变，只留四个池子都有的。
    expect(sizes[0]).toBe('amount')
    expect(sizes).toEqual(['amount', 'floatMarketCap', 'marketCap'])
    expect(sizes).not.toContain('price')
    // 矩形树的 limit 是色例两端，不是行数，不能从表格带过来。
    expect(treemap).not.toHaveProperty('limit')
  })

  it('矩阵多一种「地形」（#3133）：五天各一列，合计不画，列头沿用表格的字；表格仍是默认', () => {
    const rotation = definitionOf('cn-theme-rotation')
    expect(viewCandidates(rotation, source)).toEqual(['Table', 'Terrain'])
    const swapped = applyView(rotation, 'Terrain', source)
    expect(checkDefinition(swapped).ok).toBe(true)
    const terrain = component(swapped, 'table')
    expect(terrain).toMatchObject({ component: 'Terrain', nameField: 'theme' })
    expect((terrain.valueFields as { field: string }[]).map((item) => item.field)).toEqual([
      'day1',
      'day2',
      'day3',
      'day4',
      'day5',
    ])
    expect((terrain.columns as { key: string; label: string }[]).find((item) => item.key === 'day5')!.label).toBe(
      '当日',
    )
  })

  it('没有标可相加的字段就没有矩形树：哪怕有数值与百分比列，也不按「第一个 value」绑到价格上', () => {
    const base = [
      field('symbol', 'key', 'text'),
      field('name', 'label', 'text'),
      field('price', 'value'),
      field('change', 'percent'),
    ]
    expect(viewCandidates(tableTool(), only(base))).toEqual(['Table', 'BarList'])
    const marked = [...base, { ...field('amount', 'value'), additive: true as const }]
    expect(viewCandidates(tableTool(), only(marked))).toEqual(['Table', 'BarList', 'Treemap'])
    // 没有百分比列：颜色没有来源，也不进候选。
    expect(viewCandidates(tableTool(), only([...base.slice(0, 3), marked[4]]))).toEqual([])
  })

  it('数据集随下拉变的：可相加要每个数据集都标了才算，只有一家标了就不绑', () => {
    const pools = definitionOf('cn-limit-pools')
    const stripped: ViewSource = (id) => {
      const spec = source(id)
      return id === 'cn.broken' && spec
        ? { ...spec, fields: spec.fields.map(({ additive: _additive, ...rest }) => rest) }
        : spec
    }
    expect(viewCandidates(pools, stripped)).not.toContain('Treemap')
  })

  it('贡献条这次仍不进候选：additive 区分不了有没有正负', () => {
    const limit = definitionOf('cn-limit-pools')
    expect(viewCandidates(limit, source)).not.toContain('Attribution')
    expect(applyView(limit, 'Attribution', source)).toBe(limit)
  })

  it('快讯是事件：原来的消息流排第一，后面是表格与时间线；绑不上的日历不出', () => {
    expect(viewCandidates(definitionOf('cn-news'), source)).toEqual(['Feed', 'Table', 'Timeline'])
  })

  it('有意图的先列意图里的：排名先条形榜，再是目录里剩下的', () => {
    const ranking = definitionOf('cn-gainers')
    expect(ranking.intent).toBe('ranking')
    // 目录顺序是 Table、GroupedList、BarList：按意图 BarList 要排在 GroupedList 前面。
    expect(viewCandidates(ranking, source).slice(0, 3)).toEqual(['Table', 'BarList', 'GroupedList'])
  })

  it('原来的组件永远是第一项，哪怕它不是目录顺序里的第一个', () => {
    const feed = viewCandidates(definitionOf('cn-news'), source)
    expect(feed[0]).toBe('Feed')
    expect(feed.filter((name) => name === 'Feed')).toHaveLength(1)
  })

  it('绑不上必填属性的组件不进候选：没有百分比列就没有条形榜，没有文字类别就没有分组列表', () => {
    const names = (fields: DatasetField[]) => viewCandidates(tableTool(), only(fields))
    const base = [field('symbol', 'key', 'text'), field('name', 'label', 'text'), field('price', 'value')]
    // 只剩原来的表格：没有可换的，不出切换。
    expect(names(base)).toEqual([])
    expect(names([...base, field('change', 'percent')])).toEqual(['Table', 'BarList'])
    expect(names([...base, field('change', 'percent'), field('industry', 'category', 'text')])).toEqual([
      'Table',
      'GroupedList',
      'BarList',
    ])
    // 没有名称（label 与 key 都没有）：画不出一行是谁，条形榜不出。
    expect(names([field('price', 'value'), field('change', 'percent')])).toEqual([])
  })

  it('布尔的类别也能当消息流的类型；没有类别、没有时间都画不了消息流', () => {
    const event = (fields: DatasetField[]) => viewCandidates(tableTool(), only(fields, 'event'))
    const base = [field('time', 'time', 'time'), field('title', 'label', 'text')]
    expect(event(base)).toEqual(['Table', 'Timeline'])
    expect(event([...base, field('important', 'category', 'boolean')])).toEqual(['Table', 'Feed', 'Timeline'])
    expect(event([field('title', 'label', 'text')])).toEqual([])
  })

  it('序列：序列图要有时间（或键）当横轴和一个数值', () => {
    const series = (fields: DatasetField[]) => viewCandidates(tableTool(), only(fields, 'series'))
    expect(series([field('day', 'time', 'time'), field('score', 'value')])).toEqual(['Table', 'Series'])
    expect(series([field('day', 'time', 'time')])).toEqual([])
  })

  it('不出切换的工具：不止一个数据组件、rows 不是单次 query、数据集查不到', () => {
    // 涨停梯队：比例条、读数、分组列表好几个数据组件。
    expect(viewCandidates(definitionOf('cn-limit-ladder'), source)).toEqual([])
    // 收益与波动：读数、迷你图、分布柱。
    expect(viewCandidates(definitionOf('returns-volatility'), source)).toEqual([])
    const fields = [field('name', 'label', 'text'), field('change', 'percent')]
    const transformed: AnalysisDefinition = {
      title: '测试',
      components: [
        {
          id: 'root',
          component: 'Table',
          rows: {
            '@call': 'transform',
            args: { table: { '@call': 'query', args: { dataset: 'test.rows' } }, steps: [] },
          },
        },
      ],
    }
    expect(viewCandidates(transformed, only(fields))).toEqual([])
    expect(viewCandidates(tableTool(), () => null)).toEqual([])
  })

  it('数据集随下拉变的：各个数据集形状不一样就不出切换', () => {
    const pools = definitionOf('cn-limit-pools')
    const mixed: ViewSource = (id) =>
      id === 'cn.broken' ? { fields: [field('name', 'label', 'text')], shape: 'event' } : source(id)
    expect(viewCandidates(pools, mixed)).toEqual([])
  })

  it('筛选用的属性只有表和分组列表认：原来的表带筛选就只能在这两个之间换', () => {
    const fields = [field('name', 'label', 'text'), field('change', 'percent'), field('industry', 'category', 'text')]
    const filtered = tableTool({ filterField: 'industry', filterValues: { '@path': '/status' } })
    expect(viewCandidates(filtered, only(fields))).toEqual(['Table', 'GroupedList'])
  })

  it('目录里每个内置工具的每个候选，换出来的定义都合法', () => {
    let swapped = 0
    for (const tool of BUILT_IN_TOOLS) {
      const candidates = viewCandidates(tool.definition, source)
      for (const view of candidates.slice(1)) {
        const next = applyView(tool.definition, view, source)
        expect(next, `${tool.id} → ${view}`).not.toBe(tool.definition)
        const check = checkDefinition(next)
        expect(check.ok, `${tool.id} → ${view}`).toBe(true)
        swapped += 1
      }
    }
    // 有换的：涨停池、快讯、各个榜都在。
    expect(swapped).toBeGreaterThan(20)
  })

  it('换出来的组件的属性过目录的校验（A2UI 建 surface 时校验，缺必填属性会抛）', () => {
    const open = (definition: AnalysisDefinition) => {
      const processor = new MessageProcessor<ReactComponentImplementation>(
        [createKatanaCatalog({ source: () => null, link: () => {}, dataset: () => null })],
        undefined,
        { version: '1.0' },
      )
      processor.processMessages([
        {
          version: '1.0',
          createSurface: {
            surfaceId: 'x',
            catalogId: CATALOG_ID,
            components: definition.components,
            dataModel: structuredClone({ symbol: null, tradeDate: null, sector: '', ...definition.dataModel }),
          },
        },
      ])
      return processor
    }
    // 对照：故意缺必填属性的 BarList 会抛，说明下面的「不抛」是真验过。
    expect(() =>
      open({
        title: 't',
        components: [{ id: 'root', component: 'BarList', rows: { '@call': 'query', args: { dataset: 'cn.limitUp' } } }],
      }),
    ).toThrow()
    for (const id of ['cn-limit-pools', 'cn-news', 'cn-gainers', 'cn-hot-boards', 'cn-sentiment-history']) {
      const tool = BUILT_IN_TOOLS.find((item) => item.id === id)
      if (!tool) continue
      for (const view of viewCandidates(tool.definition, source).slice(1))
        expect(() => open(applyView(tool.definition, view, source)), `${id} → ${view}`).not.toThrow()
    }
  })
})

describe('换了以后怎么绑字段', () => {
  const pools = definitionOf('cn-limit-pools')

  it('标签是第一个 label、数值是第一个百分比，别的组件不动，id 不变', () => {
    const next = applyView(pools, 'BarList', source)
    expect(component(next, 'table')).toMatchObject({
      id: 'table',
      component: 'BarList',
      nameField: 'name',
      valueField: 'changePercent',
      // 原来的数据（同一次 query）和联动字段带过来。
      rows: component(pools, 'table').rows,
      link: 'symbol',
    })
    expect(next.components.filter((item) => item.id !== 'table')).toEqual(
      pools.components.filter((item) => item.id !== 'table'),
    )
  })

  it('分组列表按第一个类别分组', () => {
    expect(component(applyView(pools, 'GroupedList', source), 'table')).toMatchObject({
      component: 'GroupedList',
      groupBy: 'industry',
    })
  })

  it('消息流换时间线：时间、说明绑上，读屏名写工具的名字', () => {
    const news = definitionOf('cn-news')
    expect(component(applyView(news, 'Timeline', source), 'root')).toMatchObject({
      component: 'Timeline',
      label: news.title,
      timeField: 'time',
      labelField: 'title',
    })
  })

  it('换成消息流：布尔类别的真值标字段名；第二个 label 当第二行', () => {
    const fields = [
      field('id', 'key', 'text'),
      field('time', 'time', 'time'),
      field('title', 'label', 'text'),
      field('summary', 'label', 'text'),
      field('important', 'category', 'boolean'),
    ]
    expect(
      component(applyView(tableTool(), 'Feed', only(fields, 'event'), { label: () => '重要' }), 'root'),
    ).toMatchObject({
      component: 'Feed',
      timeField: 'time',
      nameField: 'title',
      typeField: 'important',
      detailField: 'summary',
      keyField: 'id',
      map: { true: '重要', false: '' },
    })
  })

  it('选了原来的、没选、不在候选里的，原样返回同一个定义对象', () => {
    expect(applyView(pools, undefined, source)).toBe(pools)
    expect(applyView(pools, 'Table', source)).toBe(pools)
    // 日历在事件里能画，但绑不上；排版组件、不存在的名字也一样。
    expect(applyView(definitionOf('cn-news'), 'Calendar', source)).toBe(definitionOf('cn-news'))
    expect(applyView(pools, 'Column', source)).toBe(pools)
    expect(applyView(pools, 'Nope', source)).toBe(pools)
  })
})

describe('存下来的画法', () => {
  it('读 JSON：不是文字的、不是对象的丢掉', () => {
    expect(parseViews('{"cn-limit-pools":"BarList","x":3}')).toEqual({ 'cn-limit-pools': 'BarList' })
    expect(parseViews('')).toEqual({})
    expect(parseViews('[1]')).toEqual({})
    expect(parseViews('不是 JSON')).toEqual({})
    expect(parseViews(undefined)).toEqual({})
  })
})
