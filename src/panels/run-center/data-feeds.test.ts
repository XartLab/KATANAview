// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { attentionItems } from './attention-model'

beforeAll(() => activateLocale('zh-CN'))

type Strategy = EngineSnapshot['strategies'][number]
const feed = (lastReceivedMs: number | null, ok = false) => ({
  waitingFor: 'bar:SOL-USDT-SWAP.OKX-1-DAY-LAST-EXTERNAL',
  everySecs: 86_400,
  lastReceivedMs,
  ok,
})
const texts = (patch: Partial<Strategy>, state = 'running') =>
  attentionItems(
    {
      engine: { halted: null },
      instances: [{ id: 'a', state }],
      strategies: [{ strategyId: 'a', errors: [], ...patch }],
      interventions: null,
      positions: [],
      orders: [],
      fills: [],
    } as unknown as EngineSnapshot,
    {},
    [],
  ).map((item) => item.text)

describe('行情没到', () => {
  it('旧引擎不带字段：明说没报告，不当成正常', () => expect(texts({})).toEqual(['引擎没有报告行情状态，请更新引擎']))

  it('旧引擎停掉的实例不提', () => expect(texts({}, 'stopped')).toEqual([]))

  it('行情够就什么也不写', () => expect(texts({ dataFeeds: [feed(1, true)], canOpen: true })).toEqual([]))

  it('从没收到', () =>
    expect(texts({ dataFeeds: [feed(null)], canOpen: false })).toEqual([
      'a 还没收到行情（K 线 SOL-USDT-SWAP.OKX-1-DAY-LAST-EXTERNAL），不会开新仓；止损和减仓照常',
    ]))

  it('断了：带最后一次的时刻，不是今天的带日期', () => {
    const text = (at: number) => texts({ dataFeeds: [feed(at)], canOpen: false })[0]
    expect(text(Date.now())).toMatch(/行情断了.*最后一次 \d{2}:\d{2}/)
    expect(text(Date.UTC(2025, 11, 25))).toMatch(/最后一次 2025-12-25 /)
  })

  it('引擎没说不能开仓就不替它说', () => expect(texts({ dataFeeds: [feed(null)] })[0]).not.toContain('不会开新仓'))

  it('别的原因不能开仓：照引擎的话写', () =>
    expect(texts({ canOpen: false, blockedReason: '日亏线' })).toEqual(['a 现在不会开新仓：日亏线；止损和减仓照常']))

  it('停掉的实例不提', () => expect(texts({ canOpen: false }, 'stopped')).toEqual([]))
})
