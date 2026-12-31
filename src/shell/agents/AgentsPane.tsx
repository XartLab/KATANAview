// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import type { AgentPref } from '../../connections/agent/agents'
import type { ConsoleController } from '../../workspace/store'
import { AgentInvite } from './AgentInvite'
import { AgentRow } from './AgentRow'
import { ChatAgents } from './ChatAgents'
import { McpTokens } from '../settings/McpTokens'

// 「Agent」一块：先是给 Agent 的那一句话和等待状态，下面是连上来的 Agent（权限逐个设），最后是对话面板用的 OpenAlice。
// known 是窗口打开时就已经登记的 Agent：之后多出来的才算「刚连上」。

export function AgentsPane({
  controller,
  agent,
  onAgent,
  known,
  open,
}: {
  controller: ConsoleController
  agent: AgentPref
  onAgent: (next: AgentPref) => void
  known: ReadonlySet<string>
  open: boolean
}) {
  const agents = useSelector(controller.store, (state) => state.prefs.agentPermissions.agents)
  const rows = Object.entries(agents).sort(([, a], [, b]) => a.createdAt - b.createdAt)
  const { t } = useLingui()
  const fresh = rows.filter(([key]) => !known.has(key)).at(-1)?.[1].name ?? null
  return (
    <>
      <AgentInvite fresh={fresh} />
      <section className="kc-conn-section" aria-label={t`已连上的 Agent`}>
        <h3 className="k-label">{t`已连上的 Agent`}</h3>
        {rows.length === 0 ? (
          <p className="k-help">
            {t({
              message: '没有 Agent 连上，连上后会出现在这里，默认只能读界面状态，订单和台账补录永远要你确认',
              context: 'tooltip',
            })}
          </p>
        ) : (
          <ul className="kc-agent-rows">
            {rows.map(([id, grant]) => (
              <AgentRow key={id} id={id} grant={grant} controller={controller} />
            ))}
          </ul>
        )}
      </section>
      <McpTokens open={open} agent={agent} onAgent={onAgent} />
      <section className="kc-conn-section" aria-label={t`对话面板的 Agent`}>
        <h3 className="k-label">{t`对话面板的 Agent`}</h3>
        <ChatAgents agent={agent} open={open} onChange={onAgent} />
      </section>
    </>
  )
}
