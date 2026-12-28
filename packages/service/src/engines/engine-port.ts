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

/** preferred 空着就是它；占着就让系统给一个空闲端口。系统也给不出时退回 preferred，让引擎自己报端口错。 */
export const freePort = async (preferred: number): Promise<number> =>
  (await listenOn(preferred)) ?? (await listenOn(0)) ?? preferred

/** 占着端口的是不是一台在跑的引擎：引擎桥是 WebSocket，握得上手就算。桥刚起来还没连上时靠它认。 */
export const answersWebSocket = (url: string): Promise<boolean> =>
  new Promise((resolve) => {
    // 依据：本机回环握手是毫秒级，给 2 秒是起步值。
    const socket = new WebSocket(url, { handshakeTimeout: 2000 })
    socket.once('open', () => {
      resolve(true)
      socket.terminate()
    })
    socket.on('error', () => resolve(false))
  })
