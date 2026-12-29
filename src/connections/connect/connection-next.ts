// SPDX-License-Identifier: AGPL-3.0-only
import { hasAccount, isProcessConnection, needsSecretsFor, type Connection } from './connection'
import { CHANNELS, type Channel, type ChannelId, type ConnectionChannels, type Led } from './connection-state'

// 连接表的一行怎么读（#1455）：哪几条通道跟它有关、有没有要说的问题、下一步点什么。纯函数，不碰 React。
// 参照 ATAS X 的 Connections 窗（help.atas.net 72000612212，2026-12-30 读）：一行一个状态，没有的列就空着，不写「不可用」。

/** 这一行有没有这条通道：公开行情、只读行情、本机进程没有账户和下单，不画它们的灯。 */
export const hasChannel = (connection: Connection, id: ChannelId): boolean =>
  id === 'market' || (hasAccount(connection.provider) && needsSecretsFor(connection))

/** 存好以后能不能说「已连上」：本机进程（策略引擎）只是交给服务去起，要等服务说它在跑；别的存好时已经验过。 */
export const isUp = (connection: Connection, link: string | undefined): boolean =>
  !isProcessConnection(connection) || link === 'running'

/** 下一步：改设置（缺密钥、密钥错、起不来）、重试（网络、断线）；没有能点的是 null。 */
export type NextStep = 'settings' | 'retry' | null

export type RowProblem = { text: string; channels: ChannelId[]; tone: Led; next: NextStep }

const RANK: Record<Led, number> = { off: 0, ok: 1, on: 2, warn: 3, danger: 4 }

function nextOf(connection: Connection, id: ChannelId, { status }: Channel): NextStep {
  switch (status.kind) {
    case 'unconfigured':
      return 'settings'
    case 'error':
      // 账户、下单出错多半是密钥或权限；进程起不来先看设置，行内另给「重新启动」。
      return id !== 'market' || isProcessConnection(connection) ? 'settings' : 'retry'
    case 'reconnecting':
      return 'retry'
    default:
      return null
  }
}

/** 这一行要说的问题：同一句话只说一次；没有的通道、好着的通道不出现。 */
export function rowProblems(connection: Connection, channels: ConnectionChannels): RowProblem[] {
  const out = new Map<string, RowProblem>()
  for (const id of CHANNELS) {
    const channel = channels[id]
    const { status, detail, led } = channel
    if (!hasChannel(connection, id) || detail === '' || (status.kind === 'unavailable' && status.na)) continue
    const before = out.get(detail)
    out.set(detail, {
      text: detail,
      channels: [...(before?.channels ?? []), id],
      tone: before && RANK[before.tone] >= RANK[led] ? before.tone : led,
      next: before?.next ?? nextOf(connection, id, channel),
    })
  }
  return [...out.values()]
}

/** 本机少装了东西的原文（「uta not found: install uta or set KATANA_UTA」这类）不直接给人看：换成人话，原文留给详情。 */
export const missingComponent = (text: string): boolean => /not found:.*install|ENOENT/i.test(text)
