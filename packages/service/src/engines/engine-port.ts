// SPDX-License-Identifier: AGPL-3.0-only
// 本机模拟撮合的桥端口：默认那个被别的程序占着就换一个空闲的（#3324）。只看本机回环。
import { createServer, type AddressInfo } from 'node:net'
import { WebSocket } from 'ws'

const listenOn = (port: number) =>
  new Promise<number | null>((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(null))
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
      const bound = (server.address() as AddressInfo).port
      server.close(() => resolve(bound))
    })
  })

// 引擎可能只监听 IPv6 回环（KATANA_ENGINE_URL=ws://[::1]:端口）：127.0.0.1 上试着空，不等于没人占。
// 只认 EADDRINUSE：没有 IPv6 的机器上别的错码不算占着。
const takenOnIpv6 = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = createServer()
    server.once('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'EADDRINUSE'))
    server.listen({ port, host: '::1', exclusive: true }, () => {
      server.close(() => resolve(false))
    })
  })

/** preferred 空着就是它；占着就让系统给一个空闲端口。系统也给不出时退回 preferred，让引擎自己报端口错。 */
export const freePort = async (preferred: number): Promise<number> => {
  if ((await listenOn(preferred)) !== null && !(await takenOnIpv6(preferred))) return preferred
  return (await listenOn(0)) ?? preferred
}

/** 占着端口的是不是一台在跑的引擎：引擎桥是 WebSocket，握得上手就算。桥刚起来还没连上时靠它认。 */
export const answersWebSocket = (url: string): Promise<boolean> =>
  new Promise((resolve) => {
    // 2000 毫秒是试定值，待定：本机引擎握手耗时还没量过（测量票 #3349）。
    const socket = new WebSocket(url, { handshakeTimeout: 2000 })
    socket.once('open', () => {
      resolve(true)
      socket.terminate()
    })
    socket.on('error', () => resolve(false))
  })
