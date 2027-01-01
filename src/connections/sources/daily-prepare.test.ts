// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import {
  createDailyTracker,
  parseDailyReply,
  type DailyClient,
  type DailyItem,
  type DailyReply,
  type DailyState,
} from './daily-prepare'

// 自选的缺日 K 按需补齐（W19）的前端状态：问一遍、缺的自动补一次、失败等点重试、几处要同一只只问一次。

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function fakeClient(answer: (instrument: string, phase: 'check' | 'prepare') => DailyState) {
  const calls: { phase: string; refs: string[]; retry?: boolean }[] = []
  const reply = (phase: 'check' | 'prepare', items: readonly DailyItem[], retry?: boolean): DailyReply => {
    calls.push({ phase, refs: items.map((item) => item.instrument), ...(retry ? { retry } : {}) })
    return {
      warehouse: 'ready',
      results: items.map((item) => ({ instrument: item.instrument, state: answer(item.instrument, phase) })),
    }
  }
  const client: DailyClient = {
    check: async (items) => reply('check', items),
    prepare: async (items, retry) => reply('prepare', items, retry),
  }
  return { client, calls }
}

describe('补日 K 的前端状态', () => {
  it('缺的自动提交一次补齐，齐了的不补；补完是 ready', async () => {
    const { client, calls } = fakeClient((ref, phase) => (ref === 'A' && phase === 'check' ? 'missing' : 'ready'))
    const tracker = createDailyTracker(client)
    tracker.ensure([
      { instrument: 'A', source: 'ashare' },
      { instrument: 'B', source: 'ashare' },
    ])
    expect(tracker.get('A')?.state).toBe('checking')
    await settle()
    await settle()
    expect(calls).toEqual([
      { phase: 'check', refs: ['A', 'B'] },
      { phase: 'prepare', refs: ['A'] },
    ])
    expect(tracker.get('A')?.state).toBe('ready')
    expect(tracker.warehouse()).toBe('ready')
  })

  it('补失败不再自动补；点重试才再补；几处同时 ensure 同一只只问一次', async () => {
    const { client, calls } = fakeClient((_ref, phase) => (phase === 'check' ? 'missing' : 'failed'))
    const tracker = createDailyTracker(client, () => 1234)
    const item = { instrument: 'A', source: 'ashare' }
    tracker.ensure([item])
    tracker.ensure([item])
    await settle()
    await settle()
    expect(tracker.get('A')?.state).toBe('failed')
    tracker.ensure([item])
    await settle()
    expect(calls.map((call) => call.phase)).toEqual(['check', 'prepare'])
    tracker.retry(item)
    expect(tracker.get('A')?.state).toBe('preparing')
    expect(tracker.get('A')?.since).toBe(1234)
    await settle()
    expect(calls.map((call) => call.phase)).toEqual(['check', 'prepare', 'prepare'])
    // 自动补齐不带 retry，点重试带（服务据此连源回过空的段也重取）
    expect(calls.map((call) => call.retry ?? false)).toEqual([false, false, true])
  })

  it('一次最多 50 只：120 只分三批问', async () => {
    const { client, calls } = fakeClient(() => 'ready')
    const tracker = createDailyTracker(client)
    tracker.ensure(Array.from({ length: 120 }, (_, i) => ({ instrument: `S${i}`, source: null })))
    await settle()
    await settle()
    await settle()
    expect(calls.map((call) => call.refs.length)).toEqual([50, 50, 20])
  })

  it('服务没回应：记成 failed 并带原因，可点重试恢复（#2807）', async () => {
    let online = false
    const tracker = createDailyTracker({
      check: async () => null,
      prepare: async (items) =>
        online
          ? { warehouse: 'ready', results: items.map((item) => ({ instrument: item.instrument, state: 'ready' })) }
          : null,
    })
    const item = { instrument: 'A', source: 'ashare' }
    tracker.ensure([item])
    await settle()
    expect(tracker.get('A')).toEqual({ state: 'failed', reason: '本机服务没有回应' })
    expect(tracker.warehouse()).toBe('unknown')
    online = true
    tracker.retry(item)
    await settle()
    expect(tracker.get('A')?.state).toBe('ready')
    expect(tracker.warehouse()).toBe('ready')
  })

  it('服务无本地仓库（warehouse: none）：不卡在 checking（#2807）', async () => {
    const tracker = createDailyTracker({
      check: async () => ({ warehouse: 'none', results: [] }),
      prepare: async () => ({ warehouse: 'none', results: [] }),
    })
    tracker.ensure([{ instrument: 'A', source: 'ashare' }])
    await settle()
    expect(tracker.get('A')).toBeUndefined()
    expect(tracker.warehouse()).toBe('none')
  })

  it('批量重试按每批 50 只切分，不逐只发请求（#2807）', async () => {
    const { client, calls } = fakeClient(() => 'ready')
    const tracker = createDailyTracker(client)
    const items = Array.from({ length: 120 }, (_, i) => ({ instrument: `S${i}`, source: 'ashare' }))
    tracker.retry(items)
    await settle()
    await settle()
    await settle()
    expect(calls.map((call) => [call.phase, call.refs.length, call.retry])).toEqual([
      ['prepare', 50, true],
      ['prepare', 50, true],
      ['prepare', 20, true],
    ])
  })

  it('响应形状：不认的状态与坏行丢掉，仓库状态不认整个不认', () => {
    expect(
      parseDailyReply({
        warehouse: 'ready',
        results: [{ instrument: 'A', state: 'failed', reason: 'x', days: 3 }, { instrument: 'B', state: 'weird' }, 5],
      }),
    ).toEqual({ warehouse: 'ready', results: [{ instrument: 'A', state: 'failed', reason: 'x', days: 3 }] })
    expect(parseDailyReply({ warehouse: 'odd', results: [] })).toBeNull()
  })
})

describe('换了来源', () => {
  it('同一只换了数据源（连上了能补的源）重新问一遍', async () => {
    const { client, calls } = fakeClient((_ref, phase) => (phase === 'check' ? 'unsupported' : 'ready'))
    const tracker = createDailyTracker(client)
    tracker.ensure([{ instrument: 'A', source: null }])
    await settle()
    tracker.ensure([{ instrument: 'A', source: null }])
    tracker.ensure([{ instrument: 'A', source: 'ashare' }])
    await settle()
    expect(calls.map((call) => call.phase)).toEqual(['check', 'check'])
  })
})
