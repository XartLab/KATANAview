// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Component, Instance } from '../../connections/service/monitor'
import {
  ALL_INSTANCES,
  endOfDay,
  parseThreshold,
  pickedChannels,
  ruleName,
  silenceEnd,
  targetLabel,
  targetOptions,
} from './alert-forms-model'

const instance = (id: string, catalogId: string, symbols: string[]): Instance =>
  ({ id, catalogId, symbols }) as Instance
const component = (id: string, kind: Component['kind'], name: string): Component => ({ id, kind, name }) as Component

describe('targetOptions', () => {
  it('没有实例和组件时只有「所有实例」', () => {
    expect(targetOptions({ instances: [], components: [] })).toEqual([
      { target: ALL_INSTANCES, label: '所有实例', group: 'all' },
    ])
  })

  it('实例用策略加品种起名，同名的补实例名；组件按 id 前缀分组，认不得的不列', () => {
    const options = targetOptions({
      instances: [
        instance('Trend-td_btc', 'trend_donchian', ['BTC-USDT-SWAP.OKX']),
        instance('Trend-td_btc_2', 'trend_donchian', ['BTC-USDT-SWAP.OKX']),
        instance('Grid-g1', 'grid', []),
      ],
      components: [
        component('source:sim', 'connection', '模拟行情'),
        component('account:okx-demo', 'connection', 'okx-demo'),
        component('engine', 'engine', 'engine'),
        component('weird', 'connection', 'weird'),
        component('source:has space', 'connection', 'bad'),
      ],
    })
    expect(options.map((option) => [option.target, option.label, option.group])).toEqual([
      [ALL_INSTANCES, '所有实例', 'all'],
      ['engine', '引擎', 'engine'],
      ['instance:Trend-td_btc', 'trend_donchian · BTC-USDT-SWAP.OKX (td_btc)', 'instance'],
      ['instance:Trend-td_btc_2', 'trend_donchian · BTC-USDT-SWAP.OKX (td_btc_2)', 'instance'],
      ['instance:Grid-g1', 'grid', 'instance'],
      ['source:sim', '模拟行情', 'source'],
      ['account:okx-demo', '账户 okx-demo', 'account'],
    ])
  })

  it('找不到的 target 照原样写', () => {
    expect(targetLabel('instance:gone', targetOptions({ instances: [], components: [] }))).toBe('instance:gone')
  })
})

describe('ruleName', () => {
  it('写成人话', () => {
    expect(ruleName('instance:*', '所有实例', 'errors', 3)).toBe('所有实例 · 5 分钟内错误 ≥ 3 次')
    expect(ruleName('engine', '引擎', 'latencyP95', 800)).toBe('引擎 · 帧间隔 p95 ≥ 800 毫秒')
    expect(ruleName('okx', 'OKX', 'latencyP95', 800)).toBe('OKX · 延迟 p95 ≥ 800 毫秒')
  })
  it('不超过服务的 100 字', () => {
    expect(ruleName('okx', 'x'.repeat(120), 'errors', 3)).toHaveLength(100)
  })
})

describe('parseThreshold', () => {
  it.each([
    ['', '填一个数'],
    ['  ', '填一个数'],
    ['abc', '只能填数字'],
    ['0', '要大于 0'],
    ['-2', '要大于 0'],
    ['2.5', '错误次数要填整数'],
  ])('%j 不行', (text, reason) => {
    expect(parseThreshold(text, 'errors')).toEqual({ ok: false, reason })
  })
  it('合格的给数；延迟可以带小数', () => {
    expect(parseThreshold(' 3 ', 'errors')).toEqual({ ok: true, value: 3 })
    expect(parseThreshold('12.5', 'latencyP95')).toEqual({ ok: true, value: 12.5 })
  })
})

describe('pickedChannels', () => {
  const channels = [{ id: 'd00000001' }, { id: 'd00000002' }]
  it('只留还在的渠道；都删光了是空（= 所有开着的渠道）', () => {
    expect(pickedChannels(['d00000002', 'd0000000f'], channels)).toEqual(['d00000002'])
    expect(pickedChannels(['d0000000f'], channels)).toEqual([])
    expect(pickedChannels(undefined, channels)).toEqual([])
  })
})

describe('silenceEnd', () => {
  const from = Date.UTC(2026, 11, 20, 6, 30)
  it('固定时长', () => {
    expect(silenceEnd('15m', from, '', 'utc')).toEqual({ ok: true, to: from + 15 * 60_000 })
    expect(silenceEnd('4h', from, '', 'utc')).toEqual({ ok: true, to: from + 4 * 3_600_000 })
  })
  it('到今天结束按显示时区算', () => {
    expect(endOfDay(from, 'utc')).toBe(Date.UTC(2026, 11, 21))
    // 上海 14:30，当地零点是 UTC 16:00
    expect(silenceEnd('today', from, '', 'Asia/Shanghai')).toEqual({ ok: true, to: Date.UTC(2026, 11, 20, 16) })
    // 纽约 01:30，当地零点是 UTC 05:00 次日
    expect(endOfDay(from, 'America/New_York')).toBe(Date.UTC(2026, 11, 21, 5))
  })
  it('到今天结束跨月底、跨年和夏令时切换日', () => {
    expect(endOfDay(Date.UTC(2026, 11, 31, 10), 'utc')).toBe(Date.UTC(2027, 0, 1))
    // 上海 12-31 20:00，当地次日零点是 UTC 12-31 16:00
    expect(endOfDay(Date.UTC(2026, 11, 31, 12), 'Asia/Shanghai')).toBe(Date.UTC(2026, 11, 31, 16))
    // 纽约 2027-03-14 夏令时开始那天（02:00 跳到 03:00）：当地次日零点已是 EDT（UTC-4），即 UTC 04:00
    expect(endOfDay(Date.UTC(2027, 2, 14, 12), 'America/New_York')).toBe(Date.UTC(2027, 2, 15, 4))
  })
  it('自定义分钟数要校验', () => {
    expect(silenceEnd('custom', from, '45', 'utc')).toEqual({ ok: true, to: from + 45 * 60_000 })
    expect(silenceEnd('custom', from, '', 'utc')).toEqual({ ok: false, reason: '填一个数' })
    expect(silenceEnd('custom', from, '1.5', 'utc')).toEqual({ ok: false, reason: '分钟数要填整数' })
  })
})
