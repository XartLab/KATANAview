// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { renderProblem } from '../i18n/problem'
import { withBrief } from '../connections/agent/chat-backend'
import { createSimAlice } from '../connections/agent/alice-sim'
import { activateLocale, i18n } from '../i18n/i18n'
import type { CitedSource } from './cite-source'
import {
  agentParams,
  extractFootnotes,
  MAX_FOOTNOTE_CITES,
  SLOT_CLOSE,
  SLOT_OPEN,
  splitReply,
  usedFunctions,
} from './reply-tools'
import { BUILT_IN_TOOLS } from './tools'
const shown = (problem: Parameters<typeof renderProblem>[0]) => renderProblem(problem, i18n)

// 脚本声明的校验结果是界面文案（Lingui）。
beforeAll(() => activateLocale('zh-CN'))

const tool = JSON.stringify(BUILT_IN_TOOLS[0].definition, null, 2)

describe('回复里的分析工具', () => {
  it('按 a2ui 代码块切开：前后的字照旧，代码块校验过的成工具', () => {
    const segments = splitReply(`看这个：\n\n\`\`\`a2ui\n${tool}\n\`\`\`\n\n放进去就能用。`)
    expect(segments.map((segment) => segment.kind)).toEqual(['text', 'tool', 'text'])
    const found = segments[1]
    expect(found.kind === 'tool' && found.check.ok && found.check.definition.title).toBe('收益与波动')
  })

  it('katana-script 代码块成脚本：校验过的带声明，不合规的说原因；没收口的是正在写脚本', () => {
    const script = JSON.stringify({
      title: 'EMA',
      outputs: [{ title: 'EMA', kind: 'line', color: '#00ff00' }],
      source:
        'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { out(0, close) }',
    })
    const [text, found] = splitReply(`画一条线：\n\`\`\`katana-script\n${script}\n\`\`\``)
    expect(text.kind).toBe('text')
    expect(found.kind === 'script' && found.check.ok && found.check.definition.overlay).toBe(true)
    const [bad] = splitReply('```katana-script\n{"title":"x"}\n```')
    expect(bad.kind === 'script' && !bad.check.ok && bad.check.problems.length).toBeGreaterThan(0)
    expect(splitReply('```katana-script\n{"title"')).toEqual([{ kind: 'writing', of: 'script' }])
  })

  it('别的代码块不算；没有代码块就是一段字', () => {
    expect(splitReply('```json\n{"title":"x"}\n```')).toEqual([{ kind: 'text', text: '```json\n{"title":"x"}\n```' }])
    expect(splitReply('只是一句话')).toEqual([{ kind: 'text', text: '只是一句话' }])
  })

  it('代码块还没收口（Agent 正在写）：不露半截 JSON', () => {
    expect(splitReply('先说一句\n```a2ui\n{"title": "半')).toEqual([
      { kind: 'text', text: '先说一句\n' },
      { kind: 'writing', of: 'tool' },
    ])
  })

  it('不合规的说原因：坏 JSON、目录外的组件、网址', () => {
    const problems = (body: string) => {
      const [segment] = splitReply(`\`\`\`a2ui\n${body}\n\`\`\``)
      return segment.kind === 'tool' && !segment.check.ok ? segment.check.problems.map(shown) : []
    }
    expect(problems('{"title": ')[0]).toMatch(/^不是合法的 JSON/)
    expect(problems('{"title":"x","components":[{"id":"root","component":"Iframe"}]}')).toEqual([
      '组件 root 的类型不在目录里：Iframe',
    ])
    expect(
      problems('{"title":"x","components":[{"id":"root","component":"Text","text":"https://example.com"}]}'),
    ).toEqual(['定义里有网址：分析组件不取外部地址，数据只走平台函数'])
    // 显示的数写死、或绑到 Agent 写的数据模型：都不算平台函数给的。
    expect(
      problems('{"title":"x","components":[{"id":"root","component":"Readout","label":"价","value":123}]}'),
    ).toEqual(['组件 root 的 value 要来自平台函数（{ "@call": … }），不能写死或绑到数据模型'])
    expect(
      problems(
        '{"title":"x","dataModel":{"px":[1,2]},"components":[{"id":"root","component":"Sparkline","values":{"@path":"/px"}}]}',
      ),
    ).toEqual(['组件 root 的 values 要来自平台函数（{ "@call": … }），不能写死或绑到数据模型'])
  })

  it('列出 Agent 写进函数参数的字面量与用到的函数', () => {
    const definition = {
      title: 't',
      components: [
        {
          id: 'root',
          component: 'Readout',
          label: 'x',
          value: { '@call': 'quote', args: { symbol: 'BTCUSDT.BINANCE', field: 'last' } },
        },
        {
          id: 'b',
          component: 'Sparkline',
          values: { '@call': 'closes', args: { symbol: { '@path': '/symbol' }, interval: 'H4', count: 100 } },
        },
      ],
    }
    expect(agentParams(definition)).toEqual([
      { call: 'quote', arg: 'symbol', value: 'BTCUSDT.BINANCE' },
      { call: 'quote', arg: 'field', value: 'last' },
      { call: 'closes', arg: 'interval', value: 'H4' },
      { call: 'closes', arg: 'count', value: '100' },
    ])
    expect(usedFunctions(definition)).toEqual(['quote', 'closes'])
  })

  it('模拟 Agent：用户的话里有「工具」才交一份合规的工具；附带的说明里的字不算', async () => {
    const queue: (() => void)[] = []
    const sim = createSimAlice((_ms, run) => {
      queue.push(run)
      return () => {}
    })
    const reply = async (prompt: string) => {
      const session = await sim.start(prompt)
      while (queue.length) queue.shift()!()
      const done = (await sim.read(session))!
      const last = done.messages[done.messages.length - 1]
      return last.role === 'assistant' && last.content[0].type === 'text' ? last.content[0].text : ''
    }
    const made = splitReply(await reply('做一个看涨跌的工具'))
    const card = made.find((segment) => segment.kind === 'tool')
    expect(card?.kind === 'tool' && card.check.ok && card.check.definition.title).toBe('涨跌与成交额')
    // 问「散点」交一个带 Plot 与 transform 的工具，过得了校验（#1026）。
    const plotted = splitReply(await reply('画一个自选的散点'))
    const plot = plotted.find((segment) => segment.kind === 'tool')
    expect(plot?.kind === 'tool' && plot.check.ok && plot.check.definition.title).toBe('自选涨跌与波动散点')
    expect(plot?.kind === 'tool' && plot.check.ok && usedFunctions(plot.check.definition).sort()).toEqual([
      'stats',
      'transform',
    ])
    expect(splitReply(await reply(withBrief('看看工作区', '说明里有工具两个字'))).map((s) => s.kind)).toEqual(['text'])
  })
})

describe('回复里的来源脚注（#1069）', () => {
  const movers: CitedSource = {
    kind: 'dataset',
    id: 'cn.limitUp',
    name: '涨停池',
    provider: '东方财富',
    official: false,
    params: {},
  }
  const lookup = (id: string) => (id === movers.id ? movers : null)
  const slot = (index: number) => `${SLOT_OPEN}${index}${SLOT_CLOSE}`

  it('[^dataset:id] 换成占位符，来源是认得的数据集', () => {
    const out = extractFootnotes('涨停 58 家[^dataset:cn.limitUp]，较昨日增加。', lookup)
    expect(out.text).toBe(`涨停 58 家${slot(0)}，较昨日增加。`)
    expect(out.cites).toEqual([[movers]])
    expect(out.problems).toEqual([])
  })

  it('[^external:标题] 成外部来源：只有标题，没有网址', () => {
    const out = extractFootnotes('有传闻[^external:某财经早报]。', lookup)
    expect(out.text).toBe(`有传闻${slot(0)}。`)
    expect(out.cites).toEqual([[{ kind: 'external', id: '某财经早报', name: '某财经早报', params: {} }]])
  })

  it('紧挨着的几个脚注合成一枚角标（+N），隔开的是两枚', () => {
    const together = extractFootnotes('数[^dataset:cn.limitUp] [^external:早报]。', lookup)
    expect(together.cites.map((group) => group.map((source) => source.kind))).toEqual([['dataset', 'external']])
    expect(together.text).toBe(`数${slot(0)}。`)
    const apart = extractFootnotes('甲[^dataset:cn.limitUp]，乙[^external:早报]。', lookup)
    expect(apart.cites).toHaveLength(2)
  })

  it('未知的数据集 id 不画，报原因；写法不对的也不画', () => {
    const unknown = extractFootnotes('数[^dataset:cn.nope]。', lookup)
    expect(unknown.text).toBe('数。')
    expect(unknown.cites).toEqual([])
    expect(unknown.problems).toEqual(['脚注 [^dataset:cn.nope] 没有画：不是已连接的服务提供的数据集'])
    expect(extractFootnotes('数[^dataset:Not An Id]。', lookup).cites).toEqual([])
    expect(extractFootnotes('数[^other:x]。', lookup).text).toBe('数[^other:x]。')
  })

  it('外部来源的标题带网址不画，报原因；空标题、太长的也不画', () => {
    for (const title of ['https://example.com/a', 'http://x.io', '//evil.com/x', '看 //example.com 这篇']) {
      const out = extractFootnotes(`数[^external:${title}]。`, lookup)
      expect(out.cites).toEqual([])
      expect(out.problems[0]).toContain('标题里有网址')
    }
    expect(extractFootnotes('数[^external:]。', lookup).problems[0]).toContain('要写标题')
    expect(extractFootnotes(`数[^external:${'长'.repeat(81)}]。`, lookup).problems[0]).toContain('标题太长')
  })

  it('代码块和行内代码里的脚注不算', () => {
    const text = '写法是 `[^dataset:cn.limitUp]`。\n\n```\n[^dataset:cn.limitUp]\n```\n'
    const out = extractFootnotes(text, lookup)
    expect(out.text).toBe(text)
    expect(out.cites).toEqual([])
  })

  it('输入里自带的占位符先去掉：模型写不出指向角标的位置', () => {
    const out = extractFootnotes(`伪造${slot(0)}一下`, lookup)
    expect(out.text).toBe('伪造0一下')
    expect(out.cites).toEqual([])
  })

  it('角标太多：只画前若干枚，其余报原因', () => {
    const text = Array.from({ length: MAX_FOOTNOTE_CITES + 2 }, () => '数[^dataset:cn.limitUp]').join('，')
    const out = extractFootnotes(text, lookup)
    expect(out.cites).toHaveLength(MAX_FOOTNOTE_CITES)
    expect(out.problems.some((problem) => problem.includes('脚注太多'))).toBe(true)
  })

  it('模拟 Agent 问「排行」交一个带 cite 的工具，过得了校验', async () => {
    const queue: (() => void)[] = []
    const sim = createSimAlice((_ms, run) => {
      queue.push(run)
      return () => {}
    })
    const session = await sim.start('给我看涨跌排行')
    while (queue.length) queue.shift()!()
    const done = (await sim.read(session))!
    const last = done.messages[done.messages.length - 1]
    const text = last.role === 'assistant' && last.content[0].type === 'text' ? last.content[0].text : ''
    const tool = splitReply(text).find((segment) => segment.kind === 'tool')
    expect(
      tool?.kind === 'tool' && tool.check.ok && tool.check.definition.components.filter((c) => c.cite),
    ).toHaveLength(2)
  })

  it('模拟 Agent 回答里有一条会写脚注的回复', async () => {
    const queue: (() => void)[] = []
    const sim = createSimAlice((_ms, run) => {
      queue.push(run)
      return () => {}
    })
    const session = await sim.start('这些数的来源是什么')
    while (queue.length) queue.shift()!()
    const done = (await sim.read(session))!
    const last = done.messages[done.messages.length - 1]
    const text = last.role === 'assistant' && last.content[0].type === 'text' ? last.content[0].text : ''
    const out = extractFootnotes(text, (id) => (id === 'sim.movers' ? { ...movers, id } : null))
    expect(out.cites.length).toBeGreaterThanOrEqual(2)
    expect(out.problems).toHaveLength(1)
  })
})
