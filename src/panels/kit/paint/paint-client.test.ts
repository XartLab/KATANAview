// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createPaintClient, type PaintPort } from './paint-client'
import type { FromPaint, ToPaint } from './paint-protocol'

function fakePort() {
  const sent: { message: ToPaint; transfer?: Transferable[] }[] = []
  let listener: ((event: MessageEvent<FromPaint>) => void) | null = null
  const port: PaintPort = {
    postMessage: (message, transfer) => {
      sent.push({ message, transfer })
    },
    addEventListener: (_type, callback) => {
      listener = callback
    },
  }
  return { port, sent, receive: (data: FromPaint) => listener!({ data } as MessageEvent<FromPaint>) }
}

const init = (canvas: OffscreenCanvas) => ({
  kind: 'dom',
  canvas,
  source: 'sim',
  symbol: 'X',
  size: { width: 1, height: 1, ratio: 1 },
  view: {},
})

describe('画图 Worker 的主线程客户端', () => {
  it('挂上时把画布放进转移列表，每块画布一个新 id', () => {
    const { port, sent } = fakePort()
    const client = createPaintClient(port)
    const a = {} as OffscreenCanvas
    client.mount(init(a), () => {})
    client.mount(init({} as OffscreenCanvas), () => {})
    expect(sent[0].transfer).toEqual([a])
    expect(sent.map(({ message }) => message.type === 'mount' && message.id)).toEqual([1, 2])
  })

  it('Worker 的回报按 id 分给对应的面板', () => {
    const { port, receive } = fakePort()
    const client = createPaintClient(port)
    const got: unknown[] = []
    client.mount(init({} as OffscreenCanvas), (status) => got.push(['a', status]))
    client.mount(init({} as OffscreenCanvas), (status) => got.push(['b', status]))
    receive({ type: 'status', id: 2, status: { ready: true } })
    expect(got).toEqual([['b', { ready: true }]])
  })

  it('卸下之后不再发消息，迟到的回报也不再收', () => {
    const { port, sent, receive } = fakePort()
    const client = createPaintClient(port)
    const got: unknown[] = []
    const handle = client.mount(init({} as OffscreenCanvas), (status) => got.push(status))
    handle.dispose()
    handle.view({ late: true })
    receive({ type: 'status', id: 1, status: { late: true } })
    expect(sent.map(({ message }) => message.type)).toEqual(['mount', 'unmount'])
    expect(got).toEqual([])
  })

  it('取延迟样本：发请求，等 Worker 回来', async () => {
    const { port, sent, receive } = fakePort()
    const client = createPaintClient(port)
    const pending = client.stats(true)
    expect(sent[0].message).toEqual({ type: 'stats', reset: true })
    receive({ type: 'stats', samples: { dom: [1, 2] } })
    expect(await pending).toEqual({ dom: [1, 2] })
  })
})
