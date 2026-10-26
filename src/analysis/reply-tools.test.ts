// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { withBrief } from '../connections/alice'
import { createSimAlice } from '../connections/alice-sim'
import { activateLocale } from '../i18n/i18n'
import { agentParams, splitReply, usedFunctions } from './reply-tools'
import { BUILT_IN_TOOLS } from './tools'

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
      return segment.kind === 'tool' && !segment.check.ok ? segment.check.problems : []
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
    ).toEqual(['组件 root 的 value 要来自平台函数（{ "call": … }），不能写死或绑到数据模型'])
    expect(
      problems(
        '{"title":"x","dataModel":{"px":[1,2]},"components":[{"id":"root","component":"Sparkline","values":{"path":"/px"}}]}',
      ),
    ).toEqual(['组件 root 的 values 要来自平台函数（{ "call": … }），不能写死或绑到数据模型'])
  })

  it('列出 Agent 写进函数参数的字面量与用到的函数', () => {
    const definition = {
      title: 't',
      components: [
        {
          id: 'root',
          component: 'Readout',
          label: 'x',
          value: { call: 'quote', args: { symbol: 'BTCUSDT@binance', field: 'last' } },
        },
        {
          id: 'b',
          component: 'Sparkline',
          values: { call: 'closes', args: { symbol: { path: '/symbol' }, interval: 'H4', count: 100 } },
        },
      ],
    }
    expect(agentParams(definition)).toEqual([
      { call: 'quote', arg: 'symbol', value: 'BTCUSDT@binance' },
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
