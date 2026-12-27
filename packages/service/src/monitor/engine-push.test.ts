// SPDX-License-Identifier: AGPL-3.0-only
// k-atana#3881：面板起的引擎，成交等提醒由面板推手机；接外部引擎时不推（那边看护进程在发）。
import { describe, expect, it } from 'vite-plus/test'
import { createRouter } from '../alerts/router.ts'
import { createEventLog } from './events.ts'

describe('引擎提醒推不推', () => {
  const run = async (managed: boolean) => {
    const sent: string[] = []
    const timers: (() => void)[] = []
    const router = createRouter({
      now: () => 1,
      after: (_ms, tick) => {
        timers.push(tick)
        return () => {}
      },
      destinations: () => [{ id: 'd1', name: '假渠道', preset: 'json', url: 'https://example.invalid', enabled: true }],
      silences: () => [],
      publish: () => {},
      isOpen: () => false,
      failed: () => {},
      pushes: (event) => managed && event.code === 'engine.fill',
      send: async (_destination, text) => {
        sent.push(text)
        return { ok: false, attempts: 1, reason: '假渠道故意失败' }
      },
    })
    const events = createEventLog(() => 1)
    events.subscribe((event) => router.handle(event))
    events.append({ tier: 'notice', code: 'engine.fill', subject: '成交 BTC', detail: 'd' })
    events.append({ tier: 'notice', code: 'engine.report', subject: '日报', detail: 'd' })
    for (const tick of timers.splice(0)) tick()
    await router.settled()
    return sent
  }

  it('面板起的推一条，日报不推', async () => {
    const sent = await run(true)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('成交 BTC')
  })
  it('外部引擎一条不推', async () => {
    expect(await run(false)).toEqual([])
  })
})
