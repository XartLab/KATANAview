// SPDX-License-Identifier: AGPL-3.0-only
import { request as httpRequest, type Agent, type IncomingHttpHeaders } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { Readable } from 'node:stream'

// 经指定 agent 发请求的 fetch（#1609）。Node 自带的 fetch 是 undici，不认 http.Agent，也不读 HTTPS_PROXY，
// 所以币安的 REST 要出代理就得自己走 node:http(s)。只实现币安 REST 与「测试」按钮用到的那一小部分：GET / HEAD、请求头、signal，
// 回一个真的 Response（状态、响应头、json()、body.cancel()）。不跟随重定向（交易所的接口没有；碰上了就把 3xx 原样交给调用方）；
// 不压缩（不发 accept-encoding，服务端回原文）；请求体不支持（没有 POST 的调用方）。

const NO_BODY = new Set([101, 204, 205, 304])

function headersOf(raw: IncomingHttpHeaders): Headers {
  const headers = new Headers()
  for (const [name, value] of Object.entries(raw))
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) headers.append(name, item)
  return headers
}

export function createAgentFetch(agent: Agent): typeof fetch {
  return (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      const method = init?.method ?? 'GET'
      if (method !== 'GET' && method !== 'HEAD') return reject(new TypeError(`unsupported method ${method}`))
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return reject(new TypeError('unsupported protocol'))
      const signal = init?.signal ?? undefined
      if (signal?.aborted) return reject(signal.reason)
      const headers: Record<string, string> = {}
      new Headers(init?.headers).forEach((value, name) => {
        headers[name] = value
      })
      const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, { method, headers, agent })
      const abort = () => request.destroy(signal?.reason instanceof Error ? signal.reason : new Error('aborted'))
      signal?.addEventListener('abort', abort, { once: true })
      request.once('error', (error) => {
        signal?.removeEventListener('abort', abort)
        reject(signal?.aborted ? signal.reason : error)
      })
      request.once('response', (incoming) => {
        const status = incoming.statusCode ?? 0
        const body = NO_BODY.has(status) || method === 'HEAD' ? null : (Readable.toWeb(incoming) as ReadableStream)
        if (body === null) incoming.resume()
        incoming.once('close', () => signal?.removeEventListener('abort', abort))
        resolve(
          new Response(body, {
            status,
            statusText: incoming.statusMessage ?? '',
            headers: headersOf(incoming.headers),
          }),
        )
      })
      request.end()
    })
}
