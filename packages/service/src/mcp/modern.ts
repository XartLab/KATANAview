// SPDX-License-Identifier: AGPL-3.0-only
import type { IncomingMessage, ServerResponse } from 'node:http'
import { SubscriptionFilterSchema } from '@modelcontextprotocol/core'
import { toNodeHandler, toWebRequest } from '@modelcontextprotocol/node'
import { createMcpHandler, isJSONRPCRequest, type Server } from '@modelcontextprotocol/server'

export type ListenStream = {
  send(meta: { sessionId: string; handle: string }): Promise<boolean>
  close(): void
}

/** SDK 只按能力过滤，不知道一个令牌只能订阅自己的信箱。无效的请求仍由 SDK 报错。 */
function selectInbox(body: unknown, uri: string) {
  if (!isJSONRPCRequest(body) || body.method !== 'subscriptions/listen' || !body.params) return false
  const filter = SubscriptionFilterSchema.safeParse(body.params.notifications)
  if (!filter.success || !filter.data.resourceSubscriptions) return false
  const subscribed = filter.data.resourceSubscriptions.includes(uri)
  body.params.notifications = { ...filter.data, resourceSubscriptions: subscribed ? [uri] : [] }
  return subscribed
}

export async function serveModern(
  request: IncomingMessage,
  response: ServerResponse,
  body: unknown,
  buildServer: () => Server,
  uri: string,
  onListen: (stream: ListenStream) => void,
) {
  // 每个 listen 有自己的事件总线。SDK 校验请求头和版本、构造 ack、标注订阅 ID 并在关闭时发出最终结果。
  const handler = createMcpHandler(buildServer, { legacy: 'reject', keepAliveMs: 0 })
  if (!selectInbox(body, uri)) return toNodeHandler(handler)(request, response, body)

  const webRequest = await toWebRequest(request, body)
  const result = await handler.fetch(webRequest, { parsedBody: body })
  response.writeHead(result.status, Object.fromEntries(result.headers))
  if (!result.body || !result.headers.get('content-type')?.startsWith('text/event-stream')) {
    response.end(new Uint8Array(await result.arrayBuffer()))
    return
  }

  // publish() 只把事件放进 SDK 流。关掉额外的心跳帧，每次取出对应的帧，等 Node 写完才准许信箱落库。
  const reader = result.body.getReader()
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    void handler.close()
    if (!response.destroyed) void reader.read().then(({ value }) => response.end(value))
  }
  response.once('close', close)
  const ack = await reader.read()
  if (ack.done || response.destroyed) return close()
  response.write(ack.value)
  onListen({
    close,
    async send(meta) {
      if (closed || response.destroyed) return false
      handler.bus.publish({ kind: 'resource_updated', uri, params: { _meta: meta } })
      const frame = await reader.read()
      if (closed || frame.done || response.destroyed) return false
      return new Promise<boolean>((resolve, reject) => {
        response.write(frame.value, (error) => {
          if (error) reject(error)
          else resolve(!closed && !response.destroyed)
        })
      })
    },
  })
}
