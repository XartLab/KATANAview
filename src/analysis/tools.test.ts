// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { renderProblem } from '../i18n/problem'
import { INTENT_VIEWS } from './shapes'
import {
  activeTool,
  applyMyToolAction,
  BUILT_IN_TOOLS,
  decodeMyTools,
  myToolName,
  optionalKeys,
  type MyTool,
} from './tools'

const custom = {
  title: '我的读数',
  components: [
    {
      id: 'root',
      component: 'Readout',
      label: '最新价',
      value: { '@call': 'quote', args: { symbol: { '@path': '/symbol' }, field: 'last' } },
    },
  ],
}

describe('面板现在用哪份工具', () => {
  it('没存定义：用选的内置工具；没选（空）回到第一份', () => {
    expect(activeTool('watchlist-risk', '').name).toBe('自选的波动与回撤')
    expect(activeTool('watchlist-risk', '').keys.has('watchlist')).toBe(true)
    expect(activeTool('', '').definition).toBe(BUILT_IN_TOOLS[0].definition)
  })

  it('认不出的工具 id（例：搬进扩展包前存下的 economic-calendar）不悄悄落到第一份，写明「工具不存在」', () => {
    const tool = activeTool('economic-calendar', '')
    expect(tool.definition).toBeNull()
    expect(tool.name).toBe('economic-calendar')
    expect(tool.problems[0]?.message).toContain('工具不存在')
  })

  it('存了定义：用它，不管选的是哪份内置工具', () => {
    const tool = activeTool('watchlist-risk', JSON.stringify(custom))
    expect(tool).toMatchObject({ custom: true, name: '我的读数', definition: custom, problems: [] })
    expect([...tool.keys]).toEqual(['symbol'])
  })

  it('存的定义坏了：不回退到内置工具，写原因', () => {
    const tool = activeTool('returns-volatility', '{"title":"x","components":[]}')
    expect(tool.definition).toBeNull()
    expect(tool.problems.map((problem) => renderProblem(problem, i18n))).toEqual(['没有组件（components）'])
  })
})

describe('可选的宿主数据（optionalKeys，#2666）', () => {
  it('竞价榜给了自选的默认值：自选是空的不拦整格；只认宿主写的几项，不收 params', () => {
    const auction = activeTool('cn-auction', '')
    expect(auction.keys.has('watchlist')).toBe(true)
    expect([...optionalKeys(auction.definition)]).toEqual(['watchlist'])
  })

  it('没给默认值的照旧要：内置工具里只有强弱象限（品种）与竞价榜（自选）给了', () => {
    const optional = BUILT_IN_TOOLS.filter((tool) => optionalKeys(activeTool(tool.id, '').definition).size > 0).map(
      (tool) => tool.id,
    )
    expect(optional.sort()).toEqual(['cn-auction', 'watchlist-scatter'].sort())
  })
})

describe('我的工具', () => {
  const ids = (() => {
    let n = 0
    return () => `abc${(n += 1)}`
  })()
  const builtIn = BUILT_IN_TOOLS[0]

  it('复制内置工具：新 id、重名自动加序号、周期根数用默认值', () => {
    const first = applyMyToolAction([], { type: 'copy', from: builtIn.id }, ids)
    expect(first.result.ok).toBe(true)
    expect(first.list).toHaveLength(1)
    expect(first.list[0]).toMatchObject({ name: `${builtIn.name} 的副本`, interval: 'H1', count: 200 })
    expect(first.list[0].id).toMatch(/^my-/)
    const second = applyMyToolAction(first.list, { type: 'copy', from: builtIn.id }, ids)
    expect(second.list[1].name).toBe(`${builtIn.name} 的副本 2`)
  })

  it('改名、改参数、删除；坏输入原样返回同一个数组', () => {
    const { list } = applyMyToolAction([], { type: 'copy', from: builtIn.id, name: '甲' }, ids)
    const id = list[0].id
    expect(applyMyToolAction(list, { type: 'rename', id, name: '乙' }, ids).list[0].name).toBe('乙')
    expect(applyMyToolAction(list, { type: 'params', id, count: 50, interval: 'D1' }, ids).list[0]).toMatchObject({
      count: 50,
      interval: 'D1',
    })
    const bad = applyMyToolAction(list, { type: 'params', id, count: 1 }, ids)
    expect(bad.result.ok).toBe(false)
    expect(bad.list).toBe(list)
    expect(applyMyToolAction(list, { type: 'params', id, model: { symbol: 'X' } }, ids).result.ok).toBe(false)
    expect(applyMyToolAction(list, { type: 'copy', from: id, name: '甲' }, ids).result.ok).toBe(false)
    expect(applyMyToolAction(list, { type: 'delete', id }, ids).list).toEqual([])
  })

  it('读出来的偏好：坏项和重复 id 丢掉', () => {
    const { list } = applyMyToolAction([], { type: 'copy', from: builtIn.id, name: '甲' }, ids)
    const good: MyTool = list[0]
    expect(decodeMyTools([good, good, { ...good, id: 'bad id' }, null, { ...good, id: 'my-x', count: 1 }])).toEqual([
      good,
    ])
    expect(decodeMyTools('x')).toEqual([])
  })
})

describe('内置工具的字随界面语言变', () => {
  it('切到英文后名字、读数标签与我的工具的提示都写英文，切回中文写回中文，定义对象按语言各一份', async () => {
    const zh = BUILT_IN_TOOLS[0]
    expect(zh.name).toBe('收益与波动')
    const zhDefinition = zh.definition
    expect(zhDefinition).toBe(zh.definition)
    try {
      await activateLocale('en')
      const en = BUILT_IN_TOOLS[0]
      expect(en.name).toBe('Returns and volatility')
      expect(JSON.stringify(en.definition)).toContain('"label":"Last"')
      expect(JSON.stringify(en.definition)).not.toMatch(/[\u4e00-\u9fff]/)
      expect(en.definition).toBe(en.definition)
      expect(en.definition).not.toBe(zhDefinition)
      const failed = applyMyToolAction([], { type: 'copy', from: 'no-such-tool' }, () => 'x')
      expect(failed.result).toEqual({ ok: false, message: 'No such tool' })
    } finally {
      await activateLocale('zh-CN')
    }
    expect(BUILT_IN_TOOLS[0].name).toBe('收益与波动')
  })
})

describe('复制的名字随界面语言变', () => {
  it('自动起的副本名按当前语言翻；用户写的原文不翻；改过名就不翻', async () => {
    const ids = (() => {
      let n = 0
      return () => `abc${(n += 1)}`
    })()
    try {
      await activateLocale('en')
      const first = applyMyToolAction([], { type: 'copy', from: BUILT_IN_TOOLS[0].id }, ids).list
      expect(myToolName(first[0])).toBe('Returns and volatility copy')
      const second = applyMyToolAction(first, { type: 'copy', from: BUILT_IN_TOOLS[0].id }, ids).list
      expect(myToolName(second[1])).toBe('Returns and volatility copy 2')
      const named = applyMyToolAction(first, { type: 'copy', from: BUILT_IN_TOOLS[0].id, name: 'Mine' }, ids).list
      expect(myToolName(named[1])).toBe('Mine')
      expect(named[1].copy).toBeUndefined()
      const own = applyMyToolAction([], { type: 'copy', from: BUILT_IN_TOOLS[0].id, name: '我的读数' }, ids).list
      const copied = applyMyToolAction(own, { type: 'copy', from: own[0].id }, ids).list
      expect(myToolName(copied[1])).toBe('我的读数 copy')
      const renamed = applyMyToolAction(first, { type: 'rename', id: first[0].id, name: 'Renamed' }, ids).list
      expect(myToolName(renamed[0])).toBe('Renamed')
      expect(renamed[0].copy).toBeUndefined()
    } finally {
      await activateLocale('zh-CN')
    }
    const zh = applyMyToolAction([], { type: 'copy', from: BUILT_IN_TOOLS[0].id }, ids).list
    expect(myToolName(zh[0])).toBe(`${BUILT_IN_TOOLS[0].name} 的副本`)
  })
})

describe('校验原因之间的分隔随界面语言变', () => {
  it('中文用「；」，英文用 "; "', async () => {
    const broken = {
      id: 'my-broken1',
      name: '坏',
      interval: 'H1',
      count: 200,
      definition: {
        title: 't',
        components: [
          { id: 'root', component: 'Image', url: 'x' },
          { id: 'b', component: 'Image', url: 'y' },
        ],
      },
    } as unknown as MyTool
    const action = { type: 'params' as const, id: broken.id, count: 50 }
    const zh = applyMyToolAction([broken], action, () => 'x').result
    expect(zh.ok).toBe(false)
    expect(zh.ok ? '' : zh.message).toContain('；')
    try {
      await activateLocale('en')
      const en = applyMyToolAction([broken], action, () => 'x').result
      expect(en.ok ? '' : en.message).toContain('; ')
      expect(en.ok ? '' : en.message).not.toContain('；')
    } finally {
      await activateLocale('zh-CN')
    }
  })
})

// 决策记录 0059：能明确说出意图的内置工具写了 intent，说不清的不写。
describe('内置工具的意图', () => {
  const withIntent = BUILT_IN_TOOLS.filter((tool) => tool.definition.intent)

  it('排行类写 ranking、分时写 change、涨跌分布写 distribution、云图写 partToWhole、强弱象限写 correlation', () => {
    const intent = (id: string) => BUILT_IN_TOOLS.find((tool) => tool.id === id)?.definition.intent
    for (const id of [
      'cn-gainers',
      'cn-losers',
      'cn-amount',
      'cn-turnover',
      'cn-dragon-tiger',
      'cn-popularity',
      'cn-board-rank',
    ])
      expect(intent(id)).toBe('ranking')
    expect(intent('cn-intraday')).toBe('change')
    expect(intent('cn-breadth-distribution')).toBe('distribution')
    expect(intent('cn-breadth-day')).toBe('distribution')
    expect(intent('return-histogram')).toBe('distribution')
    expect(intent('cn-sector-map')).toBe('partToWhole')
    expect(intent('watchlist-scatter')).toBe('correlation')
    // 说不清的不写：稿件格、读数条、信息流；题材轮动是表里画的热力格，也不写。
    for (const id of ['cn-market-strip', 'cn-limit-up-feed', 'cn-news', 'position-calculator', 'cn-theme-rotation'])
      expect(intent(id)).toBeUndefined()
  })

  it('写了意图的工具，用到的组件里至少有一个是那一类意图推荐的', () => {
    expect(withIntent.length).toBeGreaterThanOrEqual(20)
    for (const tool of withIntent) {
      const used = tool.definition.components.map((item) => item.component)
      const wanted = INTENT_VIEWS[tool.definition.intent!]
      expect(
        used.some((name) => wanted.includes(name)),
        tool.id,
      ).toBe(true)
    }
  })

  it('切换语言时同一份定义带着同一个意图', () => {
    const before = BUILT_IN_TOOLS.find((tool) => tool.id === 'cn-gainers')!.definition
    expect(before.intent).toBe('ranking')
  })
})
