// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { connectionName, hasPublicMarket, isPublicMarket, type Connection } from './connection'
import type { ConnectionChannels } from './connection-state'
import type { ServiceStatusView, Tone } from './connection-view'

// 顶栏状态药丸怎么汇总连接（#1651，规格 #1648 实现决定 2）：纯函数，不碰 React。
// 药丸只数「启动时自动连接」的连接，取最差的状态（出错 > 连接中 > 已连接）；本机服务出问题时药丸先说服务，连接的汇总照样列在弹层里。
// 起因：币安一直出错、药丸还是绿的、弹层写「行情通道已连接」（设计审查 F3，2026-11-07）。

export type ConnectionBucket = 'error' | 'connecting' | 'connected' | 'marketOnly' | 'off'

export type ConnectionSummaryRow = {
  id: string
  name: string
  bucket: ConnectionBucket
  tone: Tone
  /** 一个短语：已连接 / 出错 / 未连接…… */
  text: string
  /** 出错或重连的原因；没有是空串。 */
  detail: string
}

export type ConnectionSummary = {
  tone: Tone
  label: string
  hint: string
  /** 所有连接（不只自动连接的）；auto 标出药丸数了的那些。 */
  rows: (ConnectionSummaryRow & { auto: boolean })[]
  counts: Record<ConnectionBucket, number>
}

const RANK: Record<Tone, number> = { ok: 0, off: 1, on: 2, warn: 3, danger: 4 }
const worse = (a: Tone, b: Tone): Tone => (RANK[b] > RANK[a] ? b : a)

const TONE_OF: Record<ConnectionBucket, Tone> = {
  error: 'danger',
  connecting: 'on',
  connected: 'ok',
  marketOnly: 'warn',
  off: 'off',
}

/**
 * 一个连接归哪一档：没连着是 off；连着时看行情通道，要密钥的连接再看账户通道（账户「不可用」是被别的连接占着或本来就没有，不算它的错）。
 * 交易所的公开行情无需密钥。只有服务明确查无密钥才算仅行情，密钥损坏、订阅失败仍报错。
 */
export function bucketOf(connection: Connection, channels: ConnectionChannels): ConnectionBucket {
  if (!connection.on) return 'off'
  const account = channels.account.status
  const marketOnly = hasPublicMarket(connection.provider) && account.kind === 'unconfigured' && account.noCredentials
  const list = [channels.market, channels.account].filter(
    (channel, index) => index === 0 || (!marketOnly && channel.status.kind !== 'unavailable'),
  )
  let result: ConnectionBucket = marketOnly ? 'marketOnly' : 'connected'
  for (const { status } of list) {
    switch (status.kind) {
      case 'error':
      case 'unconfigured':
        return 'error'
      case 'unavailable':
        // 行情通道不可用（服务没有这个数据源、源现在给不了）：连着却没有数据，算出错。
        return 'error'
      case 'verifying':
      case 'reconnecting':
        result = 'connecting'
        break
      case 'connected':
        if (status.stale) result = 'connecting'
        break
      case 'idle':
      case 'manual':
        return 'off'
    }
  }
  return result
}

export function summarizeConnections(
  connections: readonly Connection[],
  channels: ReadonlyMap<string, ConnectionChannels>,
  service: ServiceStatusView,
): ConnectionSummary {
  const counts: Record<ConnectionBucket, number> = { error: 0, connecting: 0, connected: 0, marketOnly: 0, off: 0 }
  // 一家的公开行情和真账户都只写提供方的名字；这里没有分组标题，重名时给行情那条注明
  const names = connections.map(connectionName)
  const nameOf = (connection: Connection) => {
    const name = connectionName(connection)
    const shared = names.filter((item) => item === name).length > 1
    return shared && isPublicMarket(connection) ? t`${name} 行情` : name
  }
  const rows = connections.flatMap((connection) => {
    const state = channels.get(connection.id)
    if (!state) return []
    const bucket = bucketOf(connection, state)
    // 未配置的灯是灰色，不能只找红灯，否则会把账户缺密钥写成行情「已连接」。
    const pick =
      [state.market, state.account].find((channel) => channel.led === 'danger') ??
      (bucket === 'marketOnly' || (bucket === 'error' && state.market.status.kind === 'connected')
        ? state.account
        : state.market)
    if (connection.autoConnect) counts[bucket]++
    return [
      {
        id: connection.id,
        name: nameOf(connection),
        bucket,
        tone: TONE_OF[bucket],
        text: bucket === 'marketOnly' ? t`仅行情 · 账户未配置` : pick.text,
        detail: pick.detail,
        auto: connection.autoConnect,
      },
    ]
  })
  const total = counts.error + counts.connecting + counts.connected + counts.marketOnly + counts.off
  // 服务没问题（灯是绿的）时药丸讲连接；服务有问题时先讲服务。
  const serviceBad = service.tone !== 'ok'
  if (total === 0 || serviceBad)
    return {
      tone: service.tone,
      label: service.label,
      hint: service.hint,
      rows,
      counts,
    }
  const count = t`${plural(total, { other: '# 个连接' })}`
  let tone: Tone = 'ok'
  let tail: string
  if (counts.error > 0) {
    tone = 'danger'
    tail = t`${plural(counts.error, { other: '# 个出错' })}`
  } else if (counts.connecting > 0) {
    tone = 'on'
    tail = t`${plural(counts.connecting, { other: '# 个连接中' })}`
  } else if (counts.marketOnly > 0 && counts.off === 0) {
    tone = 'warn'
    tail = t`${plural(counts.marketOnly, { other: '# 个仅行情' })}`
  } else if (counts.connected === total) tail = t`全部已连接`
  else if (counts.off === total) {
    tone = 'off'
    tail = t`全部未连接`
  } else {
    tone = 'off'
    tail = t`${plural(counts.off, { other: '# 个未连接' })}`
  }
  const label = `${count} · ${tail}`
  return { tone: worse(tone, service.tone), label, hint: label, rows, counts }
}
