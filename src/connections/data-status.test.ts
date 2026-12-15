// SPDX-License-Identifier: AGPL-3.0-only
// 数据集操作的客户端（#2860）：NDJSON 流按行拆（一行可能被切在两个包里），认不出的行跳过不编；流半路断了按没连上报；
// 开始前就被拒的（409 no_derived）当 error 事件回。限频计数随状态一起读，字段不全的不认。
import { describe, expect, it } from 'vite-plus/test'
import { createDataStatusClient, parseDataStatus, type OpEvent } from './data-status'

const endpoint = async () => ({ url: 'http://127.0.0.1:1', token: 't' })
const rate = { at: 1, queuedOps: 0, runningOps: 1, waitingRequests: 0, usedLastMinute: 3, rpm: 60, coolingUntil: 0 }

function streamOf(parts: string[], close = true): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part))
      if (close) controller.close()
      else controller.error(new Error('reset'))
    },
  })
  return new Response(body, { status: 200, headers: { 'content-type': 'application/x-ndjson' } })
}

describe('数据集操作的流', () => {
  it('按行拆：切在两个包里的一行照样认，认不出的行跳过', async () => {
    const lines = [
      JSON.stringify({ type: 'started', rate }),
      JSON.stringify({ type: 'progress', done: 1, total: 2, rows: 28, days: 20, rate }),
      JSON.stringify({ type: 'mystery' }),
      JSON.stringify({
        type: 'done',
        result: { kind: 'clear', rows: 9, from: 0, to: 86_400_000 },
        dataset: null,
        rate,
      }),
    ].join('\n')
    const cut = 30
    const client = createDataStatusClient(endpoint, async () => streamOf([lines.slice(0, cut), lines.slice(cut)]))
    const seen: OpEvent[] = []
    const end = await client.run({ op: 'clear', schema: 'ohlcv-1d', instrument: 'X' }, (event) => seen.push(event))
    expect(seen.map((event) => event.type)).toEqual(['started', 'progress', 'done'])
    expect(end).toMatchObject({ type: 'done', result: { kind: 'clear', rows: 9 }, dataset: null })
    expect(seen[1]).toMatchObject({ rate: { usedLastMinute: 3 } })
  })

  it('流半路断了（没收到 done）：回 offline', async () => {
    const client = createDataStatusClient(endpoint, async () =>
      streamOf([`${JSON.stringify({ type: 'started', rate })}\n`], false),
    )
    const seen: OpEvent[] = []
    const end = await client.run({ op: 'sync', schema: 'ohlcv-1d', instrument: 'X' }, (event) => seen.push(event))
    expect(end).toEqual({ type: 'error', error: 'offline' })
    expect(seen.at(-1)).toEqual({ type: 'error', error: 'offline' })
  })

  it('没找到服务、请求抛错：也发 offline 事件（不然界面一直停在进行中）', async () => {
    for (const client of [
      createDataStatusClient(
        async () => null,
        async () => new Response(),
      ),
      createDataStatusClient(endpoint, async () => {
        throw new TypeError('fetch failed')
      }),
    ]) {
      const seen: OpEvent[] = []
      const end = await client.run({ op: 'sync', schema: 'ohlcv-1d', instrument: 'X' }, (event) => seen.push(event))
      expect(end).toEqual({ type: 'error', error: 'offline' })
      expect(seen).toEqual([{ type: 'error', error: 'offline' }])
    }
  })

  it('开始前就被拒：原因码当 error 事件', async () => {
    const client = createDataStatusClient(
      endpoint,
      async () => new Response(JSON.stringify({ error: 'no_derived' }), { status: 409 }),
    )
    const end = await client.run({ op: 'recompute', schema: 'ohlcv-1d', instrument: 'X' }, () => {})
    expect(end).toEqual({ type: 'error', error: 'no_derived' })
  })
})

describe('限频计数', () => {
  it('按来源读进来；字段不全的不认（那一格写「—」）', () => {
    const status = parseDataStatus({
      warehouse: 'ready',
      at: 1,
      datasets: [],
      rates: { sim: rate, broken: { at: 1, queuedOps: 'x' } },
    })
    expect(status?.rates).toEqual({ sim: rate })
  })
})
