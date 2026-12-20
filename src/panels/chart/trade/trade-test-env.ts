// SPDX-License-Identifier: AGPL-3.0-only
import { type Order, type Trade, type Ledger } from '@katanaview/ledger'
import type { ExecutionClient } from '../../../execution/client'
import { PERP, START, tradingEnv, type TradingEnv } from '../../../execution/test-env'

// 图上交易的测试环境（#253）：服务一侧是内存里的交易主机（真网关、真台账，回放来源是测试自己放的逐笔成交），
// 前端一侧是真的执行客户端和台账镜像（决策记录 0029，src/execution/test-env.ts）。命令是异步的：下完、喂完行情都要 settle() 再读台账。只给测试用。

export { PERP, START }
export const t = (ms: number) => START + ms

const opened: TradingEnv[] = []
/** 每个测试文件在 afterEach 里调它，关掉这个文件里开过的环境。 */
export const disposeEnvs = () => {
  for (const env of opened.splice(0)) env.dispose()
}

export async function tradeEnv() {
  const env = await tradingEnv()
  opened.push(env)
  const account = await env.openReplay()
  return { ledger: env.ledger, gateway: env.client, fake: env.fake, account, settle: env.settle, env }
}

export const ordersOf = (ledger: Ledger) => ledger.queryAll({ kind: 'orders' }) as Order[]
export const tradesOf = (ledger: Ledger) => ledger.queryAll({ kind: 'trades' }) as Trade[]
export const place = (gateway: ExecutionClient, account: string, request: Record<string, string>) =>
  gateway.place({ account, instrument: PERP, ...request } as Parameters<ExecutionClient['place']>[0])
