// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createClosePipelineClient, parsePipelineState } from './close-pipeline'

const endpoint = async () => ({ url: 'http://127.0.0.1:1', token: 't' })

describe('盘后管道的客户端（形状自己校验）', () => {
  it('认得的留下，不认的阶段、说明丢掉，不编', () => {
    const state = parsePipelineState({
      source: 'sim',
      running: null,
      lastSuccess: { date: '2026-12-15', endedAt: 5, status: 'partial' },
      waiting: { date: '2026-12-16', reason: 'data', detail: '2026-12-15' },
      runs: [
        {
          id: 'a',
          date: '2026-12-15',
          via: 'catchUp',
          source: 'sim',
          status: 'partial',
          startedAt: 1,
          endedAt: 5,
          tookMs: 4,
          stages: [
            {
              id: 'fetch',
              state: 'partial',
              done: 3,
              total: 3,
              startedAt: 1,
              endedAt: 2,
              tookMs: 1,
              counts: { members: 3, bad: 'x' },
              notes: [
                { code: 'load_failed', level: 'warn', count: 1, samples: ['000002.XSHE', 7] },
                { code: 'made_up', level: 'warn' },
              ],
            },
            { id: 'rules', state: 'done' },
          ],
        },
        { id: 'b' },
      ],
    })
    expect(state).toMatchObject({
      source: 'sim',
      lastSuccess: { date: '2026-12-15', status: 'partial' },
      waiting: { date: '2026-12-16', reason: 'data', detail: '2026-12-15' },
    })
    expect(state!.runs).toHaveLength(1)
    const [fetch] = state!.runs[0]!.stages
    expect(state!.runs[0]!.stages).toHaveLength(1)
    expect(fetch!.counts).toEqual({ members: 3 })
    expect(fetch!.notes).toEqual([{ code: 'load_failed', level: 'warn', count: 1, samples: ['000002.XSHE'] }])
    expect(parsePipelineState({ nope: true })).toBeNull()
    // 在等存档补齐：带已到几天、要几天；补齐后重算的那次认得
    const refill = parsePipelineState({
      runs: [{ id: 'r', date: '2026-12-15', via: 'refill', status: 'done', startedAt: 1, history: 260, stages: [] }],
      waiting: { date: '2026-12-16', reason: 'history', have: 30, need: 61 },
    })
    expect(refill!.waiting).toEqual({ date: '2026-12-16', reason: 'history', have: 30, need: 61 })
    expect(refill!.runs[0]).toMatchObject({ via: 'refill', history: 260 })
  })

  it('「现在跑」：成功回运行，409 回原因码，连不上是 offline', async () => {
    const reply = (status: number, body: unknown) => async () =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    const ok = createClosePipelineClient(
      endpoint,
      reply(200, {
        run: { id: 'm', date: '2026-12-15', via: 'manual', status: 'running', startedAt: 1, endedAt: null, stages: [] },
      }),
    )
    expect(await ok.start()).toMatchObject({ ok: true, run: { id: 'm', via: 'manual' } })
    expect(await createClosePipelineClient(endpoint, reply(409, { error: 'busy' })).start()).toEqual({
      ok: false,
      error: 'busy',
    })
    expect(await createClosePipelineClient(async () => null).start()).toEqual({ ok: false, error: 'offline' })
  })
})
