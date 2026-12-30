// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../i18n/i18n'
import { renderProblem } from '../i18n/problem'
import { ashareTools } from './ashare-tools'
import { cnBoardQuadrant } from './board-quadrant-tool'
import {
  boundDatasets,
  boundKeys,
  callInputKeys,
  checkDefinition,
  needsSymbol,
  type AnalysisDefinition,
} from './definition'
const shown = (problem: Parameters<typeof renderProblem>[0]) => renderProblem(problem, i18n)

const NAMES = ['Column', 'Text', 'Readout']
const ok = {
  title: '测试',
  components: [
    { id: 'root', component: 'Column', children: ['a', 'b'] },
    { id: 'a', component: 'Text', text: '标题' },
    {
      id: 'b',
      component: 'Readout',
      label: '最新价',
      value: { '@call': 'quote', args: { symbol: { '@path': '/symbol' }, field: 'last' } },
    },
  ],
  dataModel: { interval: 'H1' },
}

const problems = (value: unknown) => {
  const result = checkDefinition(value, NAMES)
  return result.ok ? [] : result.problems.map(shown)
}

describe('分析组件定义的校验', () => {
  it('合规的定义通过', () => {
    expect(checkDefinition(ok, NAMES)).toEqual({ ok: true, definition: ok })
  })

  it('目录外的组件不进渲染', () => {
    expect(
      problems({ ...ok, components: [...ok.components.slice(0, 2), { id: 'b', component: 'Image', url: 'x' }] }),
    ).toEqual(['组件 b 的类型不在目录里：Image'])
  })

  it('没有根、引用了不存在的子组件、id 重复', () => {
    expect(problems({ title: 't', components: [{ id: 'x', component: 'Text', text: '' }] })).toEqual([
      '没有根组件（id 为 root 的那个）',
    ])
    expect(problems({ ...ok, components: [ok.components[0], ok.components[1]] })).toEqual([
      '组件 root 引用了不存在的子组件：b',
    ])
    expect(problems({ ...ok, components: [...ok.components, { id: 'a', component: 'Text', text: '' }] })).toEqual([
      '组件 id 重复：a',
    ])
  })

  it('有网址的拒绝（包括协议相对的和数据模型里的），50//50 这种不算', () => {
    const withUrl = (text: string) => ({
      ...ok,
      components: [ok.components[0], { id: 'a', component: 'Text', text }, ok.components[2]],
    })
    expect(problems(withUrl('看 https://example.com'))).toEqual([
      '定义里有网址：分析组件不取外部地址，数据只走平台函数',
    ])
    expect(problems(withUrl('![x](//evil.example/?q=1)'))).toHaveLength(1)
    expect(problems({ ...ok, dataModel: { note: 'http://a' } })).toHaveLength(1)
    expect(problems(withUrl('多空 50//50'))).toEqual([])
  })

  it('分组列表、分段条的行与进度条的数要来自平台函数；筛选药丸要绑到数据模型的路径（#443）', () => {
    const check = (component: Record<string, unknown>) => {
      const result = checkDefinition({ title: 't', components: [{ id: 'root', ...component }] })
      return result.ok ? result : { ok: false as const, problems: result.problems.map(shown) }
    }
    expect(check({ component: 'GroupedList', groupBy: 'tier', rows: [] })).toEqual({
      ok: false,
      problems: ['组件 root 的 rows 要来自平台函数（{ "@call": … }），不能写死或绑到数据模型'],
    })
    expect(check({ component: 'Gauge', label: 'x', value: 0.5 }).ok).toBe(false)
    expect(
      check({ component: 'SegmentBar', rows: { '@call': 'query', args: { dataset: 'cn.sentiment' } }, segments: [] })
        .ok,
    ).toBe(true)
    expect(check({ component: 'FilterPills', label: 'x', value: ['a'] })).toEqual({
      ok: false,
      problems: ['组件 root 的 value 要绑到数据模型的路径（{ "@path": "/…" }），别的组件按它筛'],
    })
    expect(check({ component: 'FilterPills', label: 'x', value: { '@path': '/status' } }).ok).toBe(true)
  })

  it('情绪温度的档位与今昨两张表只许来自平台函数，写死或绑数据模型都拒绝（#3115）', () => {
    const score = { '@call': 'query', args: { dataset: 'cn.sentiment' } }
    const sentiment = (extra: Record<string, unknown>) => {
      const result = checkDefinition({
        title: 't',
        components: [{ id: 'root', component: 'Sentiment', score, ...extra }],
      })
      return result.ok ? [] : result.problems.map(shown)
    }
    expect(sentiment({})).toEqual([])
    expect(sentiment({ level: score, rows: score, digest: score })).toEqual([])
    for (const prop of ['rows', 'level', 'digest']) {
      const problem = `组件 root 的 ${prop} 要来自平台函数（{ "@call": … }），不能写死或绑到数据模型`
      expect(sentiment({ [prop]: prop === 'level' ? 'strong' : [{ date: '2026-09-30', limitUp: 99 }] })).toEqual([
        problem,
      ])
      expect(sentiment({ [prop]: { '@path': '/fake' } })).toEqual([problem])
    }
  })

  it('Histogram 的汇总只认 up、neutral、down 各一项：写成 warn 或同色写两项的报错，告诉怎么改（#2192 独立审查）', () => {
    const histogram = (summary: unknown) => {
      const result = checkDefinition({
        title: 't',
        components: [
          {
            id: 'root',
            component: 'Histogram',
            rows: { '@call': 'query', args: { dataset: 'cn.breadth' } },
            buckets: [{ label: '涨停', field: 'limitUp', tone: 'up' }],
            summary,
          },
        ],
      })
      return result.ok ? [] : result.problems.map(shown)
    }
    expect(
      histogram([
        { label: '跌', tone: 'down' },
        { label: '平', tone: 'neutral' },
        { label: '涨', tone: 'up' },
      ]),
    ).toEqual([])
    expect(histogram([])).toEqual([])
    expect(histogram(undefined)).toEqual([])
    expect(
      histogram([
        { label: '涨', tone: 'up' },
        { label: '炸板', tone: 'warn' },
      ]),
    ).toEqual([
      '/components/0/summary/1/tone：汇总只按 up（涨）、neutral（平）、down（跌）三种颜色加家数，没有 warn；改成这三种之一，或删掉这一项',
    ])
    expect(
      histogram([
        { label: '涨', tone: 'up' },
        { label: '涨停', tone: 'up' },
      ]),
    ).toEqual([
      '/components/0/summary/1/tone：汇总里已经有一项是 up，同一种颜色只写一项（家数按颜色加，写两项会只剩后一项）；删掉重复的这项，或改成还没用的颜色',
    ])
  })

  it('只给 values 的 Histogram 不画汇总、不读 summary：写了 warn 或重复的颜色也不报（#2192 独立审查）', () => {
    const result = checkDefinition({
      title: 't',
      components: [
        {
          id: 'root',
          component: 'Histogram',
          values: { '@call': 'returns', args: { symbol: 'X' } },
          summary: [
            { label: '涨', tone: 'up' },
            { label: '涨停', tone: 'up' },
            { label: '炸板', tone: 'warn' },
          ],
        },
      ],
    })
    expect(result.ok ? [] : result.problems.map(shown)).toEqual([])
  })

  it('缺标题、不是对象、没有组件', () => {
    expect(problems(null)).toEqual(['定义要是一个对象，有 title、components、dataModel 三项'])
    expect(problems({ components: ok.components })).toEqual(['缺标题（title）'])
    expect(problems({ title: 't', components: [] })).toEqual(['没有组件（components）'])
    expect(problems({ ...ok, dataModel: [] })).toEqual(['dataModel 要是一个对象'])
  })
})

describe('旧写法的绑定（#2470）', () => {
  const legacy = {
    ...ok,
    components: [
      ok.components[0],
      ok.components[1],
      { ...ok.components[2], value: { call: 'quote', args: { symbol: { path: '/symbol' }, field: 'last' } } },
    ],
  }

  it('不带 @ 的 path、call 被挡住，说清要写成 @path、@call，指到出错的位置', () => {
    expect(problems(legacy)).toEqual([
      '/components/2/value：函数调用要写成 { "@call": "名字", "args": … }，不是 { "call": … }：A2UI 1.0 的绑定键都带 @，不带 @ 的当成普通对象，不会调用函数',
      '/components/2/value/args/symbol：数据路径要写成 { "@path": "/…" }，不是 { "path": … }：A2UI 1.0 的绑定键都带 @，不带 @ 的当成普通对象，不会绑到数据',
    ])
  })

  it('不翻译：旧写法不会被当成新写法放行，也不会改写传进来的定义', () => {
    expect(checkDefinition(legacy, NAMES).ok).toBe(false)
    expect(legacy.components[2].value).toEqual({
      call: 'quote',
      args: { symbol: { path: '/symbol' }, field: 'last' },
    })
  })

  it('只有一个 path 键的对象才算绑定：别的键一起写的、path 不是文字的不误报', () => {
    const plain = {
      ...ok,
      components: [ok.components[0], ok.components[1], { ...ok.components[2], extra: { path: 1 } }],
    }
    expect(problems(plain)).toEqual([])
    const withMore = {
      ...ok,
      components: [...ok.components, { id: 'c', component: 'Text', text: { path: 'x', a: 1 } }],
    }
    expect(problems(withMore)).toEqual([])
  })

  it('旧写法太多只列前 10 处，其余给个数', () => {
    const many = {
      title: 't',
      components: [{ id: 'root', component: 'Text', text: Array.from({ length: 13 }, () => ({ path: '/x' })) }],
    }
    const got = problems(many)
    expect(got).toHaveLength(11)
    expect(got[10]).toBe('还有 3 处同样的旧写法（path、call 都要改成 @path、@call），先改完这些再交')
  })
})

describe('定义绑到哪些顶层数据', () => {
  it('从 { "@path" } 绑定里收集', () => {
    expect([...boundKeys(ok)]).toEqual(['symbol'])
    expect([
      ...boundKeys({
        title: 't',
        components: [
          { id: 'root', component: 'Text', text: { '@path': '/a/b' } },
          { id: 'x', component: 'Text', text: { '@path': 'rel' } },
        ],
      }),
    ]).toEqual(['a'])
  })
})

describe('定义里的 transform', () => {
  const tool = (steps: unknown[]) => ({
    title: 't',
    components: [
      {
        id: 'root',
        component: 'Table',
        rows: {
          '@call': 'transform',
          args: { input: { '@call': 'stats', args: { symbols: ['A.SIM'], interval: 'H1', count: 20 } }, steps },
        },
      },
    ],
  })
  it('合规的步骤放行', () => {
    expect(checkDefinition(tool([{ calculate: 'datum.last * 2', as: 'y' }])).ok).toBe(true)
  })
  it('白名单外的步骤与表达式函数被拒，原因带路径', () => {
    const lookup = checkDefinition(tool([{ lookup: 'k' }]))
    expect(lookup.ok).toBe(false)
    expect(!lookup.ok && shown(lookup.problems[0])).toContain('/components/0/rows/args/steps/0')
    const fn = checkDefinition(tool([{ calculate: 'data("x")', as: 'y' }]))
    expect(!fn.ok && shown(fn.problems[0])).toContain('data')
  })
})

describe('定义里的 Plot 与输入控件', () => {
  const spec = { data: { name: 'rows' }, mark: 'point', encoding: { x: { field: 'a', type: 'quantitative' } } }
  const plot = (over: Record<string, unknown> = {}) => ({
    title: 't',
    components: [
      {
        id: 'root',
        component: 'Plot',
        spec,
        data: { rows: { '@call': 'stats', args: { symbols: ['A.SIM'], interval: 'H1', count: 20 } } },
        ...over,
      },
    ],
  })
  const problems = (definition: unknown) => {
    const check = checkDefinition(definition)
    return check.ok ? [] : check.problems.map(shown)
  }

  it('合规的 Plot 放行', () => {
    expect(checkDefinition(plot()).ok).toBe(true)
  })

  it('规格里写死数据（data.values）被拒，路径写到哪一处', () => {
    const found = problems(plot({ spec: { ...spec, data: { values: [{ a: 1 }] } } }))
    expect(found.join('\n')).toContain('/components/0/spec/data/values')
  })

  it('data.url、datasets、image 标记、href 都被拒', () => {
    expect(problems(plot({ spec: { ...spec, data: { name: 'rows', url: 'x.csv' } } })).length).toBeGreaterThan(0)
    expect(problems(plot({ spec: { ...spec, datasets: {} } })).join()).toContain('datasets')
    expect(problems(plot({ spec: { ...spec, mark: 'image' } })).join()).toContain('image')
    expect(problems(plot({ spec: { ...spec, encoding: { href: { field: 'u' } } } })).join()).toContain('href')
  })

  it('Plot 的 data 要来自平台函数，规格用到的名字都要有对应', () => {
    expect(problems(plot({ data: { rows: [{ a: 1 }] } })).join()).toContain('data/rows')
    expect(problems(plot({ data: { other: { '@call': 'stats', args: {} } } })).join()).toContain('"rows"')
    expect(problems(plot({ data: undefined })).join()).toContain('/components/0/data')
  })

  it('params 只认 { "@path": "/params" }', () => {
    expect(checkDefinition(plot({ params: { '@path': '/params' } })).ok).toBe(true)
    expect(problems(plot({ params: { '@path': '/symbol' } })).join()).toContain('/params')
  })

  const input = (over: Record<string, unknown>, dataModel: unknown = { params: { k: 1 } }) => ({
    title: 't',
    dataModel,
    components: [{ id: 'root', component: 'NumberInput', label: 'k', value: { '@path': '/params/k' }, ...over }],
  })
  it('输入控件的值要绑在 /params/<名字> 上，且 dataModel.params 里有默认值', () => {
    expect(checkDefinition(input({})).ok).toBe(true)
    expect(problems(input({ value: { '@path': '/symbol' } })).join()).toContain('/params/名字')
    expect(problems(input({}, {})).join()).toContain('dataModel.params.k')
  })

  it('Select 的默认值要是某个选项', () => {
    const select = (value: string) => ({
      title: 't',
      dataModel: { params: { p: value } },
      components: [
        {
          id: 'root',
          component: 'Select',
          label: 'p',
          value: { '@path': '/params/p' },
          options: [
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ],
        },
      ],
    })
    expect(checkDefinition(select('a')).ok).toBe(true)
    expect(problems(select('z')).join()).toContain('options')
  })
})

describe('喂给取数的顶层数据', () => {
  it('只算平台函数参数里的路径，组件属性上的不算', () => {
    const definition = {
      title: 't',
      components: [
        { id: 'a', component: 'Table', rows: { '@call': 'quote', args: { symbols: { '@path': '/watchlist' } } } },
        { id: 'b', component: 'Text', text: { '@path': '/tradeDate' } },
      ],
    } as unknown as AnalysisDefinition
    expect([...callInputKeys(definition)]).toEqual(['watchlist'])
  })
})

describe('要不要先选品种', () => {
  it('只拿品种标出当前那一行的表不要；拿品种取数的要', () => {
    const table = (extra: object) =>
      ({ title: 't', components: [{ id: 'root', component: 'Table', ...extra }] }) as unknown as AnalysisDefinition
    expect(needsSymbol(table({ current: { '@path': '/symbol' } }))).toBe(false)
    expect(needsSymbol(table({ rows: { '@call': 'quote', args: { symbol: { '@path': '/symbol' } } } }))).toBe(true)
  })
})

describe('要哪些数据集', () => {
  it('板块强弱图只要板块涨幅：点中板块才看的成分没有数据源提供，不挡住整张图', () => {
    expect([...boundDatasets(cnBoardQuadrant())]).toEqual(['cn.boardRankRotation'])
    expect([...boundDatasets(ashareTools.find((tool) => tool.id === 'cn-board-rank')!.definition)]).not.toContain(
      'cn.themeMembers',
    )
  })
})
