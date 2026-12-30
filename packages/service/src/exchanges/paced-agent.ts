// SPDX-License-Identifier: AGPL-3.0-only
// 建连限速：把限频器套在 WebSocket 用的 agent 外面。第一次连、断线后客户端库自己重连，都从这里过，不会漏掉哪一条。
import { Agent as HttpAgent, type ClientRequest } from 'node:http'
import { Agent as HttpsAgent } from 'node:https'
import type { Limiter } from './limiter.ts'

// Node 的 agent 从 addRequest 接请求（没写进类型）；晚一点交给它，请求就一直等着
type Accepts = { addRequest(request: ClientRequest, options: { secureEndpoint?: boolean; protocol?: string }): void }

/** inner 是出网代理的 agent；不给就直连。 */
export function pacedAgent(limiter: Limiter, inner?: HttpAgent): HttpAgent {
  const plain = inner ?? new HttpAgent()
  const secure = inner ?? new HttpsAgent()
  const agent = new HttpAgent() as HttpAgent & Accepts
  // ws 按协议挑默认端口，自己带着；这里只要别拦协议
  Object.defineProperty(agent, 'protocol', { value: undefined })
  agent.addRequest = (request, options) => {
    // 排队时就取消的，不占名额
    const gone = new AbortController()
    const quit = () => gone.abort()
    request.once('close', quit)
    const send = () => {
      request.off('close', quit)
      if (request.destroyed) return
      const secureEndpoint = request.protocol === 'https:'
      const target = (secureEndpoint ? secure : plain) as HttpAgent & Accepts
      // 代理的 agent 不写明就去翻调用栈猜是不是 https，隔了一步异步就猜错
      target.addRequest(request, Object.assign(options, { secureEndpoint }))
    }
    limiter.acquire(1, gone.signal).then(send, () => {})
  }
  return agent
}
