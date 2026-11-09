// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import type { AnalysisDefinition } from './definition'
import { callBindings, describeValue } from './raw-bindings'
import { createRawLog } from './raw-log'

// 原数的记录与「读数从哪来」（#660）。

describe('原数记录', () => {
  it('开一条、写值、关掉：快照跟着变，通知订阅者；没变时是同一个数组', () => {
    const log = createRawLog()
    const listener = vi.fn()
    log.subscribe(listener)
    const handle = log.record('closes', { symbol: 'A', count: 2 })
    expect(log.entries()).toEqual([{ id: 1, call: 'closes', args: { symbol: 'A', count: 2 }, value: undefined }])
    const before = log.entries()
    expect(log.entries()).toBe(before)
    handle.set([1, 2])
    expect(log.entries()[0].value).toEqual([1, 2])
    handle.close()
    expect(log.entries()).toEqual([])
    expect(listener).toHaveBeenCalledTimes(3)
    // 关掉之后再写不生效。
    handle.set([3])
    expect(log.entries()).toEqual([])
  })

  it('同一个函数、同样参数的只留最新开的那条；按开的先后排', () => {
    const log = createRawLog()
    const first = log.record('quote', { symbol: 'A' })
    log.record('quote', { symbol: 'B' })
    const again = log.record('quote', { symbol: 'A' })
    first.set(1)
    again.set(2)
    expect(log.entries().map((entry) => [entry.args.symbol, entry.value])).toEqual([
      ['B', undefined],
      ['A', 2],
    ])
    again.close()
    // 新的那条关了，旧的还开着就露出来。
    expect(log.entries().map((entry) => [entry.args.symbol, entry.value])).toEqual([
      ['A', 1],
      ['B', undefined],
    ])
  })

  it('退订后不再通知', () => {
    const log = createRawLog()
    const listener = vi.fn()
    const stop = log.subscribe(listener)
    stop()
    log.record('quote', {})
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('读数从哪来', () => {
  it('函数调用递归展开，数据路径照原样，字面量写 JSON，太长截断', () => {
    expect(
      describeValue({
        '@call': 'volatility',
        args: { values: { '@call': 'closes', args: { symbol: { '@path': '/symbol' }, count: 30 } } },
      }),
    ).toBe('volatility(values: closes(symbol: /symbol, count: 30))')
    expect(describeValue({ '@call': 'now' })).toBe('now()')
    const long = describeValue('x'.repeat(200))
    expect(long).toHaveLength(80)
    expect(long.endsWith('…')).toBe(true)
  })

  it('只列绑了函数的属性，跳过 id、component、children、action 与字面量', () => {
    const definition = {
      name: 't',
      components: [
        { id: 'root', component: 'Column', children: ['a', 'b'] },
        {
          id: 'a',
          component: 'Stat',
          label: '波动率',
          value: { '@call': 'volatility', args: { values: { '@path': '/x' } } },
        },
        { id: 'b', component: 'Text', text: '写死的' },
      ],
    } as unknown as AnalysisDefinition
    expect(callBindings(definition)).toEqual([
      { component: 'a', label: '波动率', prop: 'value', expression: 'volatility(values: /x)' },
    ])
  })
})
