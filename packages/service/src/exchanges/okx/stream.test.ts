// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startFakeOkx, type FakeOkx } from '../../dev/fake-okx.ts'
import { until } from '../../dev/okx-rig.ts'
import { createOkxStream, type OkxStream } from './stream.ts'

// 公共行情流是两条连接：K 线走 business，盘口、逐笔、行情快照走公有（okx-api 按通道分流）。link 说的是「行情连着没有」，
// 两条都连着才算 up（#1754）。

let fake: FakeOkx | null = null
let stream: OkxStream | null = null
afterEach(async () => {
  stream?.close()
  stream = null
  await fake?.close()
  fake = null
})

async function open() {
  const okx = (fake = await startFakeOkx())
  const opened = (stream = createOkxStream({ wsUrl: okx.wsUrl, reconnectMs: 20, log: () => {} }))
  // 每次状态变化时记下假 OKX 那边连着几条，断言「报 up 的那一刻两条都在」。
  const links: string[] = []
  opened.onLink((state) => links.push(`${state}:${okx.sockets()}`))
  opened.subscribe({ channel: 'tickers', instId: 'BTC-USDT' }, () => {})
  opened.subscribe({ channel: 'candle1m', instId: 'BTC-USDT' }, () => {})
  // 第一次连：哪条先连上就先报 up（另一条还没开始连，okx-api 在连上之前不发事件），所以这里只等两条都在、状态是 up。
  await until(() => okx.sockets() === 2 && links.at(-1)?.startsWith('up') === true, '两条连接都连上')
  // 假 OKX 按订阅记每条连接的主题；订阅帧还没到就断，dropSockets('candle1m') 一条都不命中（实测 12 次里 4 次）。
  await until(
    () =>
      ['tickers', 'candle1m'].every((channel) =>
        okx.subscriptions.some((item) => item.op === 'subscribe' && item.channel === channel),
      ),
    '两个订阅都到了假 OKX',
  )
  return { okx, stream: opened, links }
}

describe('公共行情流的连接状态', () => {
  it('两条都断、其中一条第一次重连被拒：先回来的那条不算 up，两条都回来才 up', async () => {
    const { okx, links } = await open()
    const mark = links.length
    okx.refuseConnections(1)
    okx.dropSockets()
    await until(() => links.slice(mark).some((item) => item.startsWith('down')), '掉线')
    await until(() => links.slice(mark).some((item) => item.startsWith('up')), '回到 up')
    expect(links.slice(mark).find((item) => item.startsWith('up'))).toBe('up:2')
  })

  it('只断 K 线那条：down，重连上回到 up', async () => {
    const { okx, links } = await open()
    const mark = links.length
    okx.dropSockets('candle1m')
    await until(() => links.slice(mark).some((item) => item.startsWith('down')), '掉线')
    await until(() => links.at(-1) === 'up:2', '回到 up')
  })
})
