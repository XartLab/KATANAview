// SPDX-License-Identifier: AGPL-3.0-only
import { createLinkCore, type Link, type LinkCore } from './link.ts'
import type { ChannelServer } from './serve.ts'

// 内存里的传输：把前端一侧的链路（LinkCore）和服务一侧的 ChannelServer 直接接起来，帧用文本传、异步送达（微任务，保持先后），
// 跟真 WebSocket 一样要过一遍 JSON。一致性测试、前端数据源的单测都用它；真传输在服务包（PR2）与前端 service-link（PR3）。

export type MemoryTransport = {
  link: Link
  core: LinkCore
  /** 两个方向上发过的所有文本帧（测试看线上长什么样）。 */
  frames: { up: string[]; down: string[] }
  /** 服务要传输层关连接时的关闭码与原因；收到以后这条连接就断了。 */
  closes: { code: number; reason: string }[]
  /** 当前这条连接上的服务端；断着时是 null。 */
  server(): ChannelServer | null
  /** 建立（或重新建立）连接：造一个新的服务端，发 hello，链路变 up。 */
  connect(): void
  /** 断开：服务端结束所有通道，链路里所有通道以 disconnected 结束；已在路上的帧丢掉。 */
  drop(): void
  /** 直接往服务发一段原始文本（测试发非法帧）。 */
  sendRaw(text: string): void
  /** 等所有在路上的帧、没跑完的请求都静下来。 */
  flush(): Promise<void>
}

export type ServerIo = { send(text: string): void; protocolError(code: number, reason: string): void }

export function createMemoryTransport(makeServer: (io: ServerIo) => ChannelServer): MemoryTransport {
  const frames = { up: [] as string[], down: [] as string[] }
  const closes: { code: number; reason: string }[] = []
  let server: ChannelServer | null = null
  let generation = 0
  let inTransit = 0

  const deliver = (mine: number, action: () => void) => {
    inTransit += 1
    queueMicrotask(() => {
      inTransit -= 1
      if (mine === generation) action()
    })
  }

  const core = createLinkCore((text) => {
    if (!server) return
    frames.up.push(text)
    const target = server
    deliver(generation, () => target.receive(text))
  })

  const drop = () => {
    if (!server) return
    generation += 1
    const ended = server
    server = null
    ended.close()
    core.down()
  }

  return {
    link: core.link,
    core,
    frames,
    closes,
    server: () => server,
    connect() {
      drop()
      generation += 1
      const mine = generation
      const created = makeServer({
        send: (text) => {
          frames.down.push(text)
          deliver(mine, () => core.receive(text))
        },
        protocolError: (code, reason) => {
          closes.push({ code, reason })
          deliver(mine, drop)
        },
      })
      server = created
      created.start()
      core.up()
    },
    drop,
    sendRaw(text) {
      if (!server) return
      frames.up.push(text)
      const target = server
      deliver(generation, () => target.receive(text))
    },
    async flush() {
      // 沙盒数据源里有 setTimeout(0) 让出主线程的段落：每轮让一次宏任务，连续两轮都静着才算静。
      let calm = 0
      for (let round = 0; round < 200; round += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        if (inTransit === 0 && (server?.pending() ?? 0) === 0) calm += 1
        else calm = 0
        if (calm >= 2) return
      }
      throw new Error('内存传输一直静不下来')
    },
  }
}
