// SPDX-License-Identifier: AGPL-3.0-only
import { MessageProcessor } from '@a2ui/web_core/processing'
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../i18n/i18n'
import { renderProblem } from '../i18n/problem'
import { AttributionChart } from './adapters/AttributionChart'
import { DateRangeField, asRange } from './adapters/DateRangeField'
import { EventCalendarView } from './adapters/EventCalendarView'
import { LadderBoard } from './adapters/LadderBoard'
import { RatingBreakdown } from './adapters/RatingBreakdown'
import { RatingDial } from './adapters/RatingDial'
import { TimelineStrip } from './adapters/TimelineStrip'
import { analysisGuide } from './agent-guide'
import { checkDefinition, COMPONENT_NAMES } from './definition'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { PIECE_SAMPLES } from './piece-samples'
import {
  attributionItems,
  calendarEvents,
  ladderLevels,
  ratingGroups,
  ratingItems,
  seriesEventPlaces,
  seriesRegimes,
  timelineEvents,
} from './pieces'
import { ratingRow, technicalRating } from './technical-rating'

const render = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const env = { source: () => null, link: () => {}, dataset: () => null }
const NEW_PIECES = ['Ladder', 'Timeline', 'Attribution', 'DateRange', 'Calendar', 'Rating'] as const

describe('新增件：样例定义与目录', () => {
  for (const name of NEW_PIECES) {
    const sample = PIECE_SAMPLES[name]
    it(`${name}：样例定义过 checkDefinition，目录收得下`, () => {
      expect(COMPONENT_NAMES).toContain(name)
      expect(checkDefinition(sample, COMPONENT_NAMES)).toEqual({ ok: true, definition: sample })
      const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
        version: '1.0',
      })
      expect(() =>
        processor.processMessages([
          {
            version: '1.0',
            createSurface: {
              surfaceId: `sample-${name}`,
              catalogId: CATALOG_ID,
              components: sample.components as never,
              dataModel: 'dataModel' in sample ? sample.dataModel : undefined,
            },
          },
        ]),
      ).not.toThrow()
    })

    it(`${name}：每个属性都带 describe，Agent 说明里有它`, () => {
      const schema = createKatanaCatalog(env).catalogSchema as {
        components: Record<string, { properties?: Record<string, { description?: string }> }>
      }
      const props = schema.components[name]?.properties ?? {}
      for (const [prop, spec] of Object.entries(props))
        if (prop !== 'id' && prop !== 'component') expect(spec.description, `${name}.${prop}`).toBeTruthy()
      expect(analysisGuide()).toContain(`- ${name}：`)
    })
  }

  it('DateRange 的值要绑到 /params 下的路径，写死的值被挑出来', () => {
    const bad = {
      title: 'x',
      components: [
        { id: 'root', component: 'Column', children: ['r'] },
        { id: 'r', component: 'DateRange', value: { start: '2026-09-01', end: '2026-09-30' } },
      ],
    }
    expect(checkDefinition(bad).ok).toBe(false)
  })

  it('A 股要用的可选属性目录收得下：Ladder 的首封、封单额、开板、行业，Timeline 的 kindMap 与联动通道，Calendar 的地区名', () => {
    const extra: Record<string, Record<string, unknown>> = {
      Ladder: { firstSealField: 'a', sealAmountField: 'b', opensField: 'c', industryField: 'd' },
      Timeline: { kindMap: { 异动: 'anomaly' }, linkAs: 'sector' },
      Calendar: { regionNameField: 'e' },
    }
    for (const [name, props] of Object.entries(extra)) {
      const sample = PIECE_SAMPLES[name as keyof typeof PIECE_SAMPLES]
      const components = sample.components.map((c) =>
        (c as { component: string }).component === name ? { ...c, ...props } : c,
      )
      const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
        version: '1.0',
      })
      expect(() =>
        processor.processMessages([
          {
            version: '1.0',
            createSurface: { surfaceId: `extra-${name}`, catalogId: CATALOG_ID, components: components as never },
          },
        ]),
      ).not.toThrow()
    }
  })

  it('Series 的状态带 regimes（#2192）：带 regimes 的定义过 checkDefinition、目录收得下，属性都有 describe；states 写错的被挑出来', () => {
    const series = (regimes: unknown) => ({
      title: '情绪日趋势',
      components: [
        { id: 'root', component: 'Column', children: ['s'] },
        {
          id: 's',
          component: 'Series',
          rows: { '@call': 'query', args: { dataset: 'cn.sentiment.daily' } },
          xField: 'date',
          series: [{ field: 'score', label: '情绪分' }],
          regimes,
        },
      ],
    })
    const good = series({
      field: 'level',
      states: [
        { value: 'cold', label: '冰点', color: 1 },
        { value: 'hot', label: '高潮' },
      ],
    })
    expect(checkDefinition(good, COMPONENT_NAMES)).toEqual({ ok: true, definition: good })
    const surface = (surfaceId: string, definition: { components: unknown[] }) => () =>
      new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
        version: '1.0',
      }).processMessages([
        {
          version: '1.0',
          createSurface: { surfaceId, catalogId: CATALOG_ID, components: definition.components as never },
        },
      ])
    expect(surface('regimes', good)).not.toThrow()
    expect(
      surface('regimes-bad', series({ field: 'level', states: [{ value: 'cold', label: '冰点', color: 9 }] })),
    ).toThrow()
    const schema = createKatanaCatalog(env).catalogSchema as {
      components: Record<string, { properties?: Record<string, { description?: string }> }>
    }
    expect(schema.components.Series?.properties?.regimes?.description).toBeTruthy()
    // 嵌套的字段说明不进 Agent 的说明（只印顶层的 describe），所以顶层要写出形状。
    expect(analysisGuide()).toContain('regimes?（值；横轴下的状态带 { field, label?, states: [{ value, label, color?')
  })

  it('目录里缺一个必填字段的定义被挑出来（Ladder 没写 boardField）', () => {
    const { boardField: _skip, ...rest } = PIECE_SAMPLES.Ladder.components[1] as Record<string, unknown>
    const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
      version: '1.0',
    })
    expect(() =>
      processor.processMessages([
        {
          version: '1.0',
          createSurface: {
            surfaceId: 'bad',
            catalogId: CATALOG_ID,
            components: [{ id: 'root', component: 'Column', children: ['ladder'] }, rest as never],
          },
        },
      ]),
    ).toThrow()
  })
})

describe('组件卡的画法（#669）：定义与目录', () => {
  const call = (name: string, args: Record<string, unknown> = {}) => ({ '@call': name, args })
  const quote = call('quote', { symbol: { '@path': '/symbol' }, field: 'last' })
  const definitionWith = (component: Record<string, unknown>) => ({
    title: '组件卡',
    components: [
      { id: 'root', component: 'Column', children: ['x'] },
      { id: 'x', ...component },
    ],
  })
  const surface = (surfaceId: string, definition: { components: unknown[] }) => () =>
    new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
      version: '1.0',
    }).processMessages([
      {
        version: '1.0',
        createSurface: { surfaceId, catalogId: CATALOG_ID, components: definition.components as never },
      },
    ])
  const samples = {
    lcd: definitionWith({ component: 'Readout', label: '总资产', value: quote, display: 'lcd', note: 'USDT' }),
    meter: definitionWith({
      component: 'Gauge',
      label: '敞口',
      value: quote,
      display: 'meter',
      warnAbove: 0.8,
      mark: 0.9,
    }),
    needle: definitionWith({
      component: 'Gauge',
      label: 'RS',
      value: quote,
      max: 100,
      display: 'needle',
      dangerBelow: 30,
    }),
    tile: definitionWith({
      component: 'Sparkline',
      label: '净值',
      values: call('closes', {
        symbol: { '@path': '/symbol' },
        interval: { '@path': '/interval' },
        count: { '@path': '/count' },
      }),
      display: 'tile',
      value: quote,
      change: quote,
      threshold: 1,
      lowerIsBetter: false,
    }),
    light: definitionWith({
      component: 'Badge',
      text: call('field', { table: call('query', { dataset: 'cn.lock' }), column: 'state' }),
      light: { locked: 'warn', open: 'ok' },
    }),
  }

  for (const [name, sample] of Object.entries(samples))
    it(`${name}：定义过 checkDefinition，目录收得下`, () => {
      expect(checkDefinition(sample, COMPONENT_NAMES)).toEqual({ ok: true, definition: sample })
      expect(surface(`card-${name}`, sample)).not.toThrow()
    })

  it('瓦片的数与变化写死、表盘写错形态、灯写错状态的被挑出来', () => {
    const literal = definitionWith({ component: 'Sparkline', values: quote, display: 'tile', value: 1.2 })
    expect(checkDefinition(literal, COMPONENT_NAMES).ok).toBe(false)
    const change = definitionWith({ component: 'Sparkline', values: quote, display: 'tile', value: quote, change: 0.1 })
    expect(checkDefinition(change, COMPONENT_NAMES).ok).toBe(false)
    expect(
      surface('bad-display', definitionWith({ component: 'Gauge', label: 'x', value: quote, display: 'ring' })),
    ).toThrow()
    expect(surface('bad-light', definitionWith({ component: 'Badge', text: 'x', light: { x: 'green' } }))).toThrow()
  })

  it('写了却画不出来的被挑出来，说清怎么改：bar 上的阈值与刻度线、不写 value 的瓦片（#669 独立审查）', () => {
    const problems = (definition: unknown) => {
      const result = checkDefinition(definition, COMPONENT_NAMES)
      return result.ok ? [] : result.problems.map((problem) => renderProblem(problem, i18n))
    }
    for (const display of [undefined, 'bar'])
      expect(
        problems(definitionWith({ component: 'Gauge', label: 'x', value: quote, display, warnAbove: 0.8, mark: 0.9 })),
        String(display),
      ).toEqual([
        '组件 x 的 warnAbove：只在 display 是 meter、needle 或 sync 时画，默认的进度条（bar）不画阈值；要用就写 "display": "meter"（或 needle、sync），不用就删掉 warnAbove',
        '组件 x 的 mark：只在 display 是 meter 或 sync 时画，进度条（bar）和指针（needle）不画刻度线；要用就写 "display": "meter"（或 sync），不用就删掉 mark',
      ])
    expect(problems(definitionWith({ component: 'Gauge', label: 'x', value: quote, dangerBelow: 0.3 }))).toHaveLength(1)
    expect(problems(samples.meter)).toEqual([])
    expect(problems(definitionWith({ component: 'Sparkline', values: quote, display: 'tile' }))).toEqual([
      '组件 x 画成 tile（KPI 瓦片）要写 value（平台函数的调用，如 { "@call": "field", … }）：不写的话瓦片上的数永远是「—」',
    ])
    expect(problems(definitionWith({ component: 'Sparkline', values: quote }))).toEqual([])
  })

  it('同类的静默忽略也拦（#669 第二轮独立审查）：指针上的刻度线、迷你线上的瓦片属性、卡片读数的 note、带灯徽标的 tone', () => {
    const problems = (definition: unknown) => {
      const result = checkDefinition(definition, COMPONENT_NAMES)
      return result.ok ? [] : result.problems.map((problem) => renderProblem(problem, i18n))
    }
    // 指针形态（needle）不画刻度线；阈值照样画。meter、sync 的刻度线照旧放行。
    expect(
      problems(
        definitionWith({ component: 'Gauge', label: 'x', value: quote, display: 'needle', dangerBelow: 30, mark: 50 }),
      ),
    ).toEqual([
      '组件 x 的 mark：只在 display 是 meter 或 sync 时画，进度条（bar）和指针（needle）不画刻度线；要用就写 "display": "meter"（或 sync），不用就删掉 mark',
    ])
    expect(
      problems(definitionWith({ component: 'Gauge', label: 'x', value: quote, display: 'sync', mark: 0.5 })),
    ).toEqual([])
    // Sparkline 不写 display 或写 line：瓦片的数、写法、变化、阈值、越低越好都不画。
    for (const display of [undefined, 'line'])
      expect(
        problems(
          definitionWith({
            component: 'Sparkline',
            values: quote,
            display,
            value: quote,
            format: 'percent',
            change: quote,
            threshold: 1,
            lowerIsBetter: true,
          }),
        ),
        String(display),
      ).toEqual(
        ['value', 'format', 'change', 'threshold', 'lowerIsBetter'].map(
          (prop) =>
            `组件 x 的 ${prop}：只在 display 是 tile（KPI 瓦片）时画，迷你线（line）只画走势；要用就写 "display": "tile"，不用就删掉 ${prop}`,
        ),
      )
    expect(problems(samples.tile)).toEqual([])
    // Readout 不是 lcd 时 note 不画。
    for (const display of [undefined, 'card'])
      expect(
        problems(definitionWith({ component: 'Readout', label: 'x', value: quote, display, note: 'USDT' })),
        String(display),
      ).toEqual([
        '组件 x 的 note：只在 display 是 lcd（读数窗）时画，默认的读数卡不画；要用就写 "display": "lcd"，不用就删掉 note',
      ])
    expect(problems(samples.lcd)).toEqual([])
    // Badge 写了 light 就是灯，tone 不起作用。
    expect(problems(definitionWith({ component: 'Badge', text: 'x', tone: 'warn', light: { x: 'warn' } }))).toEqual([
      '组件 x 的 tone：写了 light 就画成指示灯，灯的颜色由 light 定，tone 不起作用；删掉 tone，或不要灯就删掉 light',
    ])
    expect(problems(definitionWith({ component: 'Badge', text: 'x', tone: 'warn' }))).toEqual([])
  })

  it('新属性都带 describe，Agent 说明里有它们', () => {
    const schema = createKatanaCatalog(env).catalogSchema as {
      components: Record<string, { properties?: Record<string, { description?: string }> }>
    }
    const added: Record<string, readonly string[]> = {
      Readout: ['display', 'note'],
      Gauge: ['display', 'warnAbove', 'dangerBelow', 'mark'],
      Sparkline: ['display', 'value', 'format', 'change', 'threshold', 'lowerIsBetter'],
      Badge: ['light'],
    }
    for (const [name, props] of Object.entries(added))
      for (const prop of props)
        expect(schema.components[name]?.properties?.[prop]?.description, `${name}.${prop}`).toBeTruthy()
    const guide = analysisGuide()
    for (const said of ['lcd 读数窗', 'needle 指针刻度', 'tile KPI 瓦片', '指示灯 { 取值: off|on|ok|warn|danger }'])
      expect(guide).toContain(said)
  })
})

describe('新增件：行 → 件的数据', () => {
  it('Ladder：按连板数分层，涨跌幅乘 100，状态按 statusMap，缺代码或涨跌幅的行跳过', () => {
    const rows = [
      { tier: 3, symbol: 'a', name: 'A', pct: 0.1, st: 'sealed', up: 1, total: 1 },
      { tier: 2, symbol: 'b', name: 'B', pct: 0.0995, st: 'missed', up: 1, total: 3 },
      { tier: 2, symbol: 'c', name: 'C', pct: 0.1, st: 'limitDown' },
      { tier: 2, name: 'no code', pct: 0.1, st: 'sealed' },
      { tier: 2, symbol: 'd', name: 'D', st: 'sealed' },
    ]
    const levels = ladderLevels(rows, {
      boardField: 'tier',
      codeField: 'symbol',
      nameField: 'name',
      changeField: 'pct',
      statusField: 'st',
      statusMap: { missed: 'none', limitDown: 'down' },
      promotedField: 'up',
      candidatesField: 'total',
    })
    expect(levels.map((level) => level.board)).toEqual([3, 2])
    expect(levels[1]!.items.map((item) => [item.code, item.status])).toEqual([
      ['b', 'none'],
      ['c', 'down'],
    ])
    expect(levels[1]!.items[0]!.change).toBeCloseTo(9.95)
    expect(levels[1]!.promoted).toEqual([1, 3])
    const html = render(<LadderBoard levels={levels} />)
    expect(html).toContain('连板梯队')
    for (const name of ['A', 'B', 'C']) expect(html).toContain(`>${name}<`)
    expect(html).not.toContain('no code')
  })

  it('Timeline：类别按 kindMap，没有时刻或说明的行跳过；时间轴渲染出标记', () => {
    const events = timelineEvents(
      [
        { at: Date.UTC(2026, 8, 30, 2, 0), what: '火箭发射', k: 'a' },
        { at: Date.UTC(2026, 8, 30, 3, 0), what: '公告', k: 'n' },
        { what: '没有时刻' },
      ],
      { timeField: 'at', labelField: 'what', kindField: 'k', kindMap: { n: 'notice' } },
    )
    expect(events.map((event) => event.kind)).toEqual(['anomaly', 'notice'])
    const html = render(<TimelineStrip events={events} label="盘中异动" />)
    expect(html).toContain('盘中异动')
  })

  it('Attribution：负数也画，缺数的行跳过，费用项单独标', () => {
    const items = attributionItems(
      [{ n: 'A', v: 0.03 }, { n: 'B', v: -0.05 }, { n: 'C' }, { n: '手续费', v: -0.01, fee: true }],
      { labelField: 'n', valueField: 'v', feeField: 'fee' },
    )
    expect(items.map((item) => [item.label, item.kind])).toEqual([
      ['A', 'item'],
      ['B', 'item'],
      ['手续费', 'fee'],
    ])
    const html = render(<AttributionChart items={items} title="板块涨跌" format="percent" />)
    expect(html).toContain('板块涨跌')
    expect(html).toContain('−5.00%')
  })

  it('DateRange：值是 {start,end} 才算选了，别的当没选', () => {
    expect(asRange({ start: '2026-09-01', end: '2026-09-30' })).toEqual({ start: '2026-09-01', end: '2026-09-30' })
    expect(asRange('2026-09-01')).toBeNull()
    expect(asRange(null)).toBeNull()
    expect(render(<DateRangeField value={{ start: '2026-09-01', end: '2026-09-30' }} onValue={() => {}} />)).toContain(
      '2026',
    )
  })

  it('Calendar：重要程度钳到 1 到 3，数写成文字，没有的是空', () => {
    const events = calendarEvents(
      [
        { t: Date.UTC(2026, 8, 30, 1, 30), n: 'CPI', r: 'CN', imp: 3, actual: 0.4, forecast: '0.3%' },
        { t: Date.UTC(2026, 8, 30, 2), n: 'PMI', r: 'CN', imp: 9 },
        { n: '没时刻', r: 'CN' },
      ],
      {
        timeField: 't',
        nameField: 'n',
        regionField: 'r',
        importanceField: 'imp',
        actualField: 'actual',
        forecastField: 'forecast',
      },
    )
    expect(events.map((event) => [event.name, event.importance, event.actual, event.forecast])).toEqual([
      ['CPI', 3, '0.40', '0.3%'],
      ['PMI', 1, undefined, undefined],
    ])
    expect(render(<EventCalendarView events={events} />)).toContain('只看重要')
  })

  it('Series 的状态带：连着同一状态的行并成一段（行号左右各让半格），值不认识或缺的行断开，没写颜色的按次序挑', () => {
    const { segments, states } = seriesRegimes(
      [{ m: 'a' }, { m: 'a' }, { m: 'x' }, { m: 'b' }, {}, { m: 'b' }, { m: 'b' }],
      {
        field: 'm',
        states: [
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
          { value: 'c', label: 'C', color: 6 },
        ],
      },
    )
    expect(segments).toEqual([
      { from: -0.5, to: 1.5, state: 'a' },
      { from: 2.5, to: 3.5, state: 'b' },
      { from: 4.5, to: 6.5, state: 'b' },
    ])
    expect(states.map((state) => [state.id, state.name, state.color])).toEqual([
      ['a', 'A', 1],
      ['b', 'B', 2],
      ['c', 'C', 6],
    ])
    // 没写颜色的跳过别的状态写明的色，两态不同色（#2192 独立审查）。
    const mixed = seriesRegimes([], {
      field: 'm',
      states: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B', color: 1 },
        { value: 'c', label: 'C' },
      ],
    })
    expect(mixed.states.map((state) => state.color)).toEqual([2, 1, 4])
  })

  it('Rating：取第一行，缺任何一个数的盘不画', () => {
    const groups = ratingGroups({ s: 0.6, sell: 2, neutral: 3, buy: 9, s2: 0.1, sell2: 1 }, [
      { label: '综合', valueField: 's', sellField: 'sell', neutralField: 'neutral', buyField: 'buy' },
      { label: '均线', valueField: 's2', sellField: 'sell2', neutralField: 'nope', buyField: 'buy' },
    ])
    expect(groups.map((group) => group.label)).toEqual(['综合'])
    expect(ratingGroups(undefined, [])).toEqual([])
    const html = render(<RatingDial groups={groups} />)
    expect(html).toContain('强偏多')
    expect(html).not.toContain('买入')
  })

  it('Rating 的每项明细（#2665）：形状对不上的项跳过，数据不够的保留为 null', () => {
    const row = { items: [...ratingRow(technicalRating(line(150))).items, { key: 'x' }, { ...base, verdict: 2 }] }
    const items = ratingItems(row, 'items')
    expect(items).toHaveLength(26)
    expect(items.find((item) => item.key === 'sma200')).toMatchObject({ verdict: null, value: null, need: 200 })
    expect(ratingItems(row, undefined)).toEqual([])
    expect(ratingItems({ items: 'nope' }, 'items')).toEqual([])
  })

  it('Rating 的明细：组头写参与几项、几项数据不够与平均分；展开后按贡献排，数据不够的排最后、读数是「—」', () => {
    const items = ratingItems({ items: ratingRow(technicalRating(line(150))).items }, 'items')
    const collapsed = render(
      <RatingDial
        groups={[{ key: '0', label: '综合', value: 0.5, counts: { sell: 0, neutral: 3, buy: 9 } }]}
        items={items}
      />,
    )
    expect(collapsed).toContain('13 / 15 项参与')
    expect(collapsed).toContain('2 项数据不够')
    expect(collapsed).toContain('不是买卖建议')
    expect(collapsed).not.toContain('<table')
    const open = render(<RatingBreakdown items={items} open={new Set(['ma'] as const)} onOpenChange={() => {}} />)
    expect(open.match(/<table/g)).toHaveLength(1)
    const names = [...open.matchAll(/class="kc-an-rating-name"[^>]*>([^<]+)</g)].map((match) => match[1])
    expect(names.slice(0, 11).every((name) => name !== 'SMA (200)' && name !== 'EMA (200)')).toBe(true)
    expect(names.slice(-2).sort()).toEqual(['EMA (200)', 'SMA (200)'])
    expect(open).toContain('数据不够')
    expect(open).toContain('+0.038')
  })
})

describe('Series 的事件落点（#2423）', () => {
  const rows = [0, 1, 2, 3].map((i) => ({ time: 1_000 + i * 60, v: i }))
  const f = { xField: 'time', labelField: 'name', detailField: 'leader', toneField: 'dir' }
  it('毫秒时间落在不晚于它的最后一行；早于第一行或晚过最后一行一格以上的数进 outside', () => {
    const out = seriesEventPlaces(
      rows,
      'time',
      [
        { time: 1_000 + 60, name: 'A', leader: 'x', dir: 'up' },
        { time: 1_000 + 100, name: 'B', dir: 'down' },
        { time: 500, name: 'early' },
        { time: 1_000 + 3 * 60 + 61, name: 'late' },
        { time: 1_000 + 3 * 60 + 30, name: 'C', dir: 'odd' },
        { time: 1_000 + 60 },
      ],
      f,
    )
    expect(out.places.map((place) => [place.label, place.index, place.tone, place.detail])).toEqual([
      ['A', 1, 'up', 'x'],
      ['B', 1, 'down', undefined],
      ['C', 3, undefined, undefined],
    ])
    expect(out.outside).toBe(3)
  })

  it('日子文字按相等找行，找不到的算图外', () => {
    const days = [{ d: '2026-11-25' }, { d: '2026-11-26' }]
    const out = seriesEventPlaces(
      days,
      'd',
      [
        { d: '2026-11-26', name: 'A' },
        { d: '2026-11-20', name: 'B' },
      ],
      { ...f, xField: 'd' },
    )
    expect(out.places.map((place) => place.index)).toEqual([1])
    expect(out.outside).toBe(1)
  })
})

/** 收盘每根涨 1 的直线，高低各离收盘 1。 */
function line(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const close = 500 + i
    return {
      time: 1_700_000_000_000 + i * 86_400_000,
      open: close,
      high: close + 1,
      low: close - 1,
      close,
      volume: 1000,
    }
  })
}
const base = { key: 'y', name: 'Y', group: 'ma', rule: 'ma', value: 1, contribution: 0, need: 1 }
