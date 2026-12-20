// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/ledger'
import { openSourceIds } from '../../connections/connect/connection'
import { liveSourceFor } from '../../connections/sources/sources'
import type { AttentionSignal } from '../../panels/kit/types'
import { SERVICE_KEY, type Announce } from '../monitors/connection-sounds'
import type { ConsoleController } from '../store'
import { signalTargets } from './tab-attention'

// 看不见的页签有事时点灯（#2291，KatanaUI#107「注意力」）：盯着工作台已有的三个事件源，命中哪些面板（各面板 spec.attention 说），
// 就经 panelAction 给它们记一笔（看得见的面板 store 不记，切过去清掉）。不另起事件源：
// - 告警：个人偏好里告警触发记录新长出来的条目（跟 AlertToasts 同一个看法，别的标签页判出来、存储同步过来的也算）；打开页面时已有的不算。
// - 断线：连接提示音那条去抖后的结果（connection-sounds.ts 的 onAnnounce）：已连接变成断开记上，恢复了撤掉。本机服务断了，行情都经它，
//   所有看品种的面板都算；它恢复了一起撤掉。
// - 成交：执行网关的台账镜像同步好以后新进来的成交（0029：服务拥有的委托与成交经 ledger.watch 进镜像）。第一次同步进来的历史不算；
//   重连补进来的是断线期间真发生的成交，算。导入、手记的成交不是镜像来的，不算。

export type TabAttentionDeps = {
  /** 品种现在由哪个数据源供（数据源 id）；默认照 liveSourceFor。 */
  sourceOf?: (symbol: string, connections: readonly string[]) => string | null
}

export type TabAttention = {
  /** 接在 followConnectionSounds 的 onAnnounce 上。 */
  connections: (items: readonly Announce[]) => void
  stop: () => void
}

type Host = Pick<ConsoleController, 'store' | 'panelAction' | 'ledger' | 'execution'>

const defaultSourceOf = (symbol: string, connections: readonly string[]) =>
  liveSourceFor(symbol, connections)?.id ?? null

export function followTabAttention(controller: Host, deps: TabAttentionDeps = {}): TabAttention {
  const sourceOf = deps.sourceOf ?? defaultSourceOf
  const send = (signal: AttentionSignal, on = true) => {
    for (const id of signalTargets(controller.store.state.workspace, signal))
      controller.panelAction(id, { type: 'attention', topic: signal.topic, on })
  }

  // 告警：比上一次看到的记录多出来的条目。
  let log = controller.store.state.prefs.alerts.log
  let seen = new Set(log.map((entry) => entry.id))
  const onPrefs = () => {
    const next = controller.store.state.prefs.alerts.log
    if (next === log) return
    log = next
    const fresh = next.filter((entry) => !seen.has(entry.id))
    seen = new Set(next.map((entry) => entry.id))
    for (const entry of fresh) send({ topic: 'alert', symbol: entry.symbol })
  }
  const prefs = controller.store.subscribe(onPrefs)

  // 成交：镜像同步好以后才数；没同步（还没连上、服务换了一份库）时从头再数。
  const { ledger, execution } = controller
  let fills: Set<string> | null = null
  let watched = { version: -1, synced: false }
  const onLedger = () => {
    const now = { version: ledger.store.state.version, synced: execution.store.state.ledgerSynced }
    if (now.version === watched.version && now.synced === watched.synced) return
    watched = now
    if (!now.synced) {
      fills = null
      return
    }
    const mirrored = (ledger.queryAll({ kind: 'trades' }) as Trade[]).filter((trade) =>
      ledger.isMirroredTrade(trade.id),
    )
    if (fills === null) {
      fills = new Set(mirrored.map((trade) => trade.id))
      return
    }
    for (const trade of mirrored) {
      if (fills.has(trade.id)) continue
      fills.add(trade.id)
      if (trade.kind === 'fill') send({ topic: 'fill', account: trade.accountId, instrument: trade.instrument })
    }
  }
  const ledgerSub = ledger.store.subscribe(onLedger)
  const executionSub = execution.store.subscribe(onLedger)
  onLedger()

  return {
    connections(items) {
      const { workspace, prefs: current } = controller.store.state
      const open = openSourceIds(current.connections)
      const symbols = new Set(
        workspace.workspaces.flatMap((item) =>
          item.layout.panes.flatMap((pane) => pane.widgets.flatMap((widget) => (widget.symbol ? [widget.symbol] : []))),
        ),
      )
      for (const { key, phase } of items)
        for (const symbol of symbols)
          if (key === SERVICE_KEY || sourceOf(symbol, open) === key) send({ topic: 'feed', symbol }, phase === 'down')
    },
    stop() {
      prefs.unsubscribe()
      ledgerSub.unsubscribe()
      executionSub.unsubscribe()
    },
  }
}
