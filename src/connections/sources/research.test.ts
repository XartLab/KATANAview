// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createResearchClient, type BacktestRequest, type OptimizeRow } from './research'

const segment = {
  profit: 1,
  returnRate: 0.1,
  maxDrawdown: 0,
  maxDrawdownRate: 0,
  sharpe: null,
  profitFactor: null,
  winRate: 1,
  trades: 1,
}
const good = (index: number) => ({ type: 'row', index, ms: 1, whole: segment, inSample: segment, outSample: segment })
const request = {
  source: 's',
  slots: 0,
  inputs: [1],
  bars: [{ time: 1, open: 2, high: 3, low: 1, close: 2, volume: 5 }],
  strategy: {},
  tickSize: '1',
  qtyStep: '0',
  benchmark: { source: 'x', symbol: 'y', interval: null },
} as unknown as BacktestRequest
const stats = { split: 1, perYear: { inSample: 365, whole: 365 }, riskFreePercent: 2, daily: true }

/** 把内容按给定的几段发出去，模拟网络把一行切成两半。 */
async function run(chunks: string[]) {
  const sent: unknown[] = []
  const client = createResearchClient(
    async () => ({ url: 'http://service', token: 't' }) as never,
    async (_url, init) => {
      sent.push(JSON.parse(init!.body as string))
      const encoder = new TextEncoder()
      return new Response(
        new ReadableStream({
          start(controller) {
            chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)))
            controller.close()
          },
        }),
      )
    },
  )
  const rows: OptimizeRow[] = []
  const reply = await client.optimize(request, [[1], [2]], stats, { row: (row) => rows.push(row) })
  return { reply, rows, sent: sent[0] }
}

describe('参数优化的客户端', () => {
  it('一行被切成两段也拼得回来；失败的组单独一行；请求里换成 combos，不带基准', async () => {
    const text = [
      { type: 'start', total: 2, threads: 2, limit: 4 },
      good(1),
      { type: 'row', index: 0, error: '超时' },
      { type: 'done' },
    ]
      .map((line) => `${JSON.stringify(line)}\n`)
      .join('')
    const { reply, rows, sent } = await run([text.slice(0, 60), text.slice(60, 200), text.slice(200)])
    expect(reply.ok).toBe(true)
    expect(rows).toEqual([
      { index: 1, ms: 1, whole: segment, inSample: segment, outSample: segment },
      { index: 0, error: '超时' },
    ])
    expect(sent).toMatchObject({ combos: [[1], [2]], stats, bars: [[1, 2, 3, 1, 2, 5]] })
    expect(sent).not.toHaveProperty('benchmark')
    expect(sent).not.toHaveProperty('inputs')
  })

  it('没收到结尾就断了、行的形状不对，都不算跑完', async () => {
    expect(await run([`${JSON.stringify(good(0))}\n`])).toMatchObject({ reply: { ok: false, reason: 'network' } })
    expect(await run([`${JSON.stringify({ type: 'row', index: 0 })}\n`])).toMatchObject({
      reply: { ok: false, reason: 'failed' },
      rows: [],
    })
  })
})
