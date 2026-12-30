// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Account, BookLeaf } from '@katanaview/ledger'
import type { ConnectionSummary } from '../../connections/connect/connection-summary'
import type { MonitorView } from '../../connections/service/monitor'
import type { TodayTask, Handover } from '../../panels/kit/today-view'
import type { RiskViews } from '../../panels/ledger-tables/use-risk-views'
import { limitRows } from '../../panels/ledger-tables/loss-limits-model'
import type { Connection } from '../../connections/connect/connection'

export function todayTasks(
  { handover, instances, events }: Pick<MonitorView, 'instances' | 'events'> & { handover: Handover },
  connected: boolean,
  connections: ConnectionSummary['rows'],
  accounts: Account[],
  views: RiskViews['views'],
  leaves: readonly BookLeaf[],
  configured: readonly Connection[],
) {
  const items: TodayTask[] = []
  const action = t`检查连接`
  if (!connected)
    items.push({
      id: 'service',
      text: t`本机服务断线`,
      detail: t`账户和策略状态无法更新`,
      action,
      target: 'connections',
    })
  const faults = new Set<string>()
  for (const row of connections) {
    if (!row.auto || !['error', 'off', 'connecting'].includes(row.bucket)) continue
    const provider = configured.find((c) => c.id === row.id)?.provider
    faults.add(`account:${row.id}`)
    if (provider) faults.add(`source:${provider}`)
    const affected = leaves
      .filter((l) => l.held && provider && l.instrument.toLowerCase().endsWith(`.${provider.toLowerCase()}`))
      .map((l) => l.instrument)
    items.push({
      id: `connection:${row.id}`,
      text: `${row.name} · ${row.text}`,
      detail: [row.detail || t`行情或账户数据可能停更`, ...affected].join(' · '),
      action,
      target: 'connections',
      connection: row.id,
    })
  }
  const links = new Map<string, { at: number; recovered: boolean; detail: string }>()
  for (const event of events) {
    if (event.code !== 'link.down' && event.code !== 'link.up') continue
    const at = event.resolvedAt ?? event.at
    if ((links.get(event.subject)?.at ?? -Infinity) < at)
      links.set(event.subject, {
        at,
        recovered: event.code === 'link.up' || event.resolvedAt != null,
        detail: event.detail,
      })
  }
  const inbox = handover.groups.find((g) => g.id === 'inbox')
  const other = []
  for (const row of inbox?.rows ?? []) {
    // 旧版收件箱只有路由器写入的标题，按同一对象的最新一条合并。
    const match = /^连接(?:断线|(恢复))：(.+)$/.exec(row.text)
    if (!match) {
      other.push(row)
      continue
    }
    const subject = match[2]
    if (!links.has(subject)) links.set(subject, { at: 0, recovered: !!match[1], detail: '' })
  }
  const recovered: TodayTask[] = []
  for (const [subject, status] of links) {
    if (faults.has(subject)) continue
    const config = configured.find((c) => subject === `source:${c.provider}` || subject === `account:${c.id}`)
    const name = subject === 'engine' ? t`策略引擎` : (connections.find((c) => c.id === config?.id)?.name ?? subject)
    const row: TodayTask = {
      id: `link:${subject}`,
      text: status.recovered ? t`${name} · 已恢复` : t`${name} · 连接断开`,
      detail:
        subject === 'engine'
          ? instances.map((i) => i.id).join(' · ') || t`策略运行状态`
          : status.detail || t`行情与账户更新`,
      target: status.recovered ? 'inbox' : 'connections',
      connection: config?.id,
      action: status.recovered ? t`查看记录` : action,
      recovered: status.recovered,
    }
    if (status.recovered) recovered.push(row)
    else items.push(row)
  }
  for (const row of handover.groups.find((g) => g.id === 'checks')?.rows ?? []) {
    const symbols = leaves.filter((l) => l.account.id === row.id && l.held).map((l) => l.instrument)
    items.push({
      id: `check:${row.id}`,
      text: `${row.text} · ${row.detail}`,
      detail: symbols.join(' · ') || t`账户对账`,
      target: 'accounts',
      action: t`核对账户`,
    })
  }
  for (const a of accounts) {
    const mismatch = a.venue?.mismatch ?? []
    if (mismatch.length && !items.some((item) => item.id === `check:${a.id}`))
      items.push({
        id: `check:${a.id}`,
        text: t`${a.name} · 持仓对不上`,
        detail: mismatch.map((m) => t`${m.instrument} 本地 ${m.ours}，交易所 ${m.theirs}`).join(' · '),
        target: 'accounts',
        action: t`核对账户`,
      })
    if (
      a.venue?.link === 'disconnected' &&
      !faults.has(`account:${a.external?.ref}`) &&
      !links.has(`account:${a.external?.ref}`)
    )
      items.push({
        id: `account:${a.id}`,
        text: t`${a.name} · 账户断线`,
        detail:
          leaves
            .filter((l) => l.held && l.account.id === a.id)
            .map((l) => l.instrument)
            .join(' · ') || t`持仓无法更新`,
        action,
        target: 'connections',
        connection: a.external?.ref,
      })
    const view = views.get(a.id)
    if (!view) continue
    for (const r of limitRows(view, a))
      if (r.level === 'breached' || r.locked)
        items.push({
          id: `limit:${r.key}:${a.id}`,
          text: `${a.name} · ${r.name} · ${r.stateText}`,
          detail: `${r.current ?? '—'} / ${r.limitText}`,
          action: t`查看限额`,
          target: 'riskManager',
        })
  }
  const runs = handover.groups.find((g) => g.id === 'runs')
  for (const instance of instances) {
    const reason = runs?.rows.find((r) => r.id === instance.id)?.detail
    const paused = instance.budget?.riskPaused
    if (!paused && !reason && instance.sync?.state !== 'unsynced') continue
    items.push({
      id: `run:${instance.id}`,
      text: `${instance.id} · ${paused ? t`回撤超限，只许减仓` : (reason ?? t`持仓对不上`)}`,
      detail: [instance.account, ...instance.symbols].join(' · '),
      target: 'runCenter',
      action: t`检查策略`,
    })
  }
  for (const row of handover.groups.find((g) => g.id === 'pending')?.rows ?? [])
    items.push({ id: `pending:${row.id}`, text: row.text, detail: t`待确认`, action: t`去确认`, target: 'pending' })
  for (const row of other)
    items.push({
      id: `inbox:${row.id}`,
      text: row.text,
      detail: row.detail ?? '',
      target: 'inbox',
      action: t`查看详情`,
    })
  if (inbox?.more)
    items.push({
      id: 'more',
      text: t`另有 ${inbox.more} 条未读`,
      detail: t`收件箱`,
      target: 'inbox',
      action: t`查看全部`,
    })
  return [...items, ...recovered]
}
