// SPDX-License-Identifier: AGPL-3.0-only
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it, vi } from 'vite-plus/test'
import { listenHttp } from './listen-http.ts'

// 真正绑定回环地址，只替换系统报告的端口，避免依赖本机的动态端口范围和占用情况。
function fixture() {
  const server = createServer((_, res) => res.end('ok'))
  const closed = vi.fn()
  server.on('close', closed)
  const address = vi.spyOn(server, 'address')
  const assign = (port: number): AddressInfo => ({ address: '127.0.0.1', family: 'IPv4', port })
  return { server, closed, address, assign }
}

it('先释放 Fetch 禁用的动态监听，只把最终绑定的端口交给调用方', async () => {
  const { server, closed, address, assign } = fixture()
  address.mockReturnValueOnce(assign(5060)).mockReturnValueOnce(assign(6566))
  try {
    const port = await listenHttp(server)
    expect(closed.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(server.address()).toMatchObject({ port })
    expect(await (await fetch(`http://127.0.0.1:${port}`)).text()).toBe('ok')
  } finally {
    server.close()
  }
})

it('动态分配一直不可用时明确报错，不留下监听或监听事件', async () => {
  const { server, address, assign } = fixture()
  const initial = server.listenerCount('listening')
  address.mockReturnValue(assign(10080))
  try {
    await expect(listenHttp(server)).rejects.toThrow(/Fetch/)
    expect(server.listening).toBe(false)
    expect(server.listenerCount('listening')).toBe(initial)
    expect(server.listenerCount('error')).toBe(0)
  } finally {
    if (server.listening) server.close()
  }
})

it('显式指定的端口已占用，直接返回原来的绑定错误', async () => {
  const { server } = fixture()
  const second = createServer()
  const initial = second.listenerCount('listening')
  try {
    const port = await listenHttp(server)
    await expect(listenHttp(second, port)).rejects.toMatchObject({ code: 'EADDRINUSE' })
    expect(second.listening).toBe(false)
    expect(second.listenerCount('listening')).toBe(initial)
  } finally {
    server.close()
  }
})
