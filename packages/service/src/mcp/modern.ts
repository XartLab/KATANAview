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
  keepAliveMs: number | undefined,
  onListen: (stream: ListenStream) => void,
) {
  // 每个 listen 有自己的事件总线。SDK 校验请求头和版本、构造 ack、标注订阅 ID 并在关闭时发出最终结果。
  const handler = createMcpHandler(buildServer, {
    legacy: 'reject',
    ...(keepAliveMs === undefined ? {} : { keepAliveMs }),
  })
  if (!selectInbox(body, uri)) return toNodeHandler(handler)(request, response, body)

  const webRequest = await toWebRequest(request, body)
  const result = await handler.fetch(webRequest, { parsedBody: body })
  response.writeHead(result.status, Object.fromEntries(result.headers))
  if (!result.body || !result.headers.get('content-type')?.startsWith('text/event-stream')) {
    response.end(new Uint8Array(await result.arrayBuffer()))
    return
  }

  // publish() 只把事件放进 SDK 流。这里一直读到流结束，把心跳与通知照次序写出去；
  // 带着某条通知地址的那一帧写完了，才准许信箱落库。心跳不能关：Node 的 fetch 5 分钟收不到数据就断流。
  const reader = result.body.getReader()
  const waiting = new Map<string, (error?: Error | null) => void>()
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    void handler.close()
  }
  response.once('close', close)
  const ack = await reader.read()
  if (ack.done || response.destroyed) return close()
  response.write(ack.value)
  const pump = async () => {
    const decoder = new TextDecoder()
    for (let frame = await reader.read(); !frame.done; frame = await reader.read()) {
      if (response.destroyed) continue
      const text = decoder.decode(frame.value)
      const error = await new Promise<Error | null | undefined>((resolve) => response.write(frame.value, resolve))
      for (const [handle, written] of waiting) if (text.includes(handle)) written(error)
    }
  }
  void pump()
    .catch(() => {})
    .finally(() => {
      closed = true
      for (const written of waiting.values()) written()
      if (!response.destroyed) response.end()
    })
  onListen({
    close,
    send(meta) {
      if (closed || response.destroyed) return Promise.resolve(false)
      const handle = JSON.stringify(meta.handle)
      return new Promise<boolean>((resolve, reject) => {
        waiting.set(handle, (error) => {
          waiting.delete(handle)
          if (error) reject(error)
          else resolve(!closed && !response.destroyed)
        })
        handler.bus.publish({ kind: 'resource_updated', uri, params: { _meta: meta } })
      })
    },
  })
}
