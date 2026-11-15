// SPDX-License-Identifier: AGPL-3.0-only
// 连接器拿密钥的口子：密钥由连接管理器（manager.ts）从保险箱读出来放在内存里，连接器只在发请求、握手那一刻向它要，
// 不留在自己的状态里、不进日志与错误原文。没有（没配、没连上）就是 null：连接器报「没配置」，不画假数据。

import type { AlpacaFeed } from './endpoints.ts'

export type AlpacaCredentials = {
  key: string
  secret: string
  /** demo 是 Alpaca 的模拟账户（paper）：品种、日历走 paper-api；live 走 api。行情的地址两种都一样。 */
  env: 'demo' | 'live'
  feed: AlpacaFeed
}

export type CredentialSource = {
  current(): AlpacaCredentials | null
  /** 密钥换了、没了、有了：返回取消订阅函数。 */
  watch(listener: () => void): () => void
}

/** 固定一份密钥的来源（测试与体检用）。 */
export function fixedCredentials(value: AlpacaCredentials | null): CredentialSource {
  return { current: () => value, watch: () => () => {} }
}
