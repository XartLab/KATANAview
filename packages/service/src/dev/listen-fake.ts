// SPDX-License-Identifier: AGPL-3.0-only
import type { Server } from 'node:http'
import { listenHttp } from '../listen-http.ts'

/**
 * 假服务器监听本机端口，不主动关空闲连接。Node 默认空闲 5 秒就关；测试和假服务器在同一个进程，机器忙时一卡超过 5 秒，
 * 客户端正好拿这条连接发下一个请求，就是 ECONNRESET（2026-12-30 复现：默认值 4 次里坏 2 次，改成 0 之后 4 次都好）。
 */
export function listenFake(server: Server, port = 0): Promise<number> {
  server.keepAliveTimeout = 0
  return listenHttp(server, port)
}
