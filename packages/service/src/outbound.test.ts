// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createWriter, type Sink } from './outbound.ts'

/** 假的 ws：send 的内容记下来，写没写完由用例控制（bufferedAmount 与回调）。 */
function fakeSink() {
  const sent: string[] = []
  const callbacks: (() => void)[] = []
  const sink = {
    bufferedAmount: 0,
    send(text: string, callback: (error?: Error) => void) {
      sent.push(text)
      callbacks.push(() => callback())
    },
  } satisfies Sink
  return { sink, sent, finish: () => callbacks.splice(0).forEach((callback) => callback()) }
}

const options = { sendWindow: 100, congestedBytes: 1000, hardLimitBytes: 5000, pollMs: 1 }

describe('出站队列', () => {
  it('连接级的帧（没有通道）优先；通道之间一条一帧轮流发，一条通道的一大串不把别的挡在后面', async () => {
    const { sink, sent, finish } = fakeSink()
    sink.bufferedAmount = 1_000_000 // 先堵着，让帧都排进队里
    const writer = createWriter(sink, options)
    for (const text of ['a1', 'a2', 'a3']) writer.push(text, 'A')
    writer.push('b1', 'B')
    writer.push('pong')
    writer.push('b2', 'B')
    sink.bufferedAmount = 0
    await new Promise((resolve) => setTimeout(resolve, 10))
    finish()
    expect(sent).toEqual(['pong', 'a1', 'b1', 'a2', 'b2', 'a3'])
    writer.close()
  })

  it('bufferedAmount 超过发送窗口就暂停，降下来再发；每条通道内部保持先后', async () => {
    const { sink, sent } = fakeSink()
    const writer = createWriter(sink, options)
    sink.bufferedAmount = 500
    writer.push('1', 'A')
    writer.push('2', 'A')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(sent).toEqual([])
    sink.bufferedAmount = 0
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(sent).toEqual(['1', '2'])
    writer.close()
  })

  it('堵了（排队加 ws 里的超过 congestedBytes）：congested 为真；降到一半以下 onRelief 调一次', async () => {
    const { sink, finish } = fakeSink()
    sink.bufferedAmount = 10_000
    const writer = createWriter(sink, { ...options, hardLimitBytes: 1_000_000 })
    let relieved = 0
    writer.onRelief(() => (relieved += 1))
    expect(writer.congested()).toBe(true) // ws 里已经堵着
    writer.push('x'.repeat(1200), 'A')
    expect(writer.congested()).toBe(true)
    expect(writer.queued()).toBe(1200)
    sink.bufferedAmount = 0
    await new Promise((resolve) => setTimeout(resolve, 10))
    finish()
    expect(writer.queued()).toBe(0)
    expect(writer.congested()).toBe(false)
    expect(relieved).toBe(1)
    writer.close()
  })

  it('总量超过硬上限：onOverflow 调一次，其后不再排', () => {
    const { sink } = fakeSink()
    sink.bufferedAmount = 10_000
    const writer = createWriter(sink, options)
    let overflowed = 0
    writer.onOverflow(() => (overflowed += 1))
    writer.push('x'.repeat(100), 'A')
    expect(overflowed).toBe(1)
    writer.push('x'.repeat(100), 'A')
    expect(overflowed).toBe(1)
    writer.close()
  })

  it('settled：排的和在途的都写完才算；close 以后立刻算', async () => {
    const { sink, finish } = fakeSink()
    const writer = createWriter(sink, options)
    let done = false
    writer.push('a', 'A')
    void writer.settled().then(() => (done = true))
    await Promise.resolve()
    expect(done).toBe(false)
    finish()
    await Promise.resolve()
    await Promise.resolve()
    expect(done).toBe(true)
    writer.push('b', 'A')
    const pending = writer.settled()
    writer.close()
    await pending
  })
})
