// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import '../../styles/alice-reports.css'
import { writeSession } from '../../connections/agent-session'
import { agentClient, hasInbox, type AgentId } from '../../connections/agents'
import type { AliceClient, AliceReport } from '../../connections/alice'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Markdown } from '../../ui/Markdown'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { replySession, reportTitle } from './report-view'
import { useAliceInbox, useReportFiles } from './use-alice-inbox'

// Agent 报告（#662）：左边报告列表（时间、所属工作区、第一行标题，新的在前），右边选中那份的正文（Markdown）。
// 只读：不删、不标已读。不用 iframe 嵌 OpenAlice 的网页。
// 报告带交互会话时出「回复」：打开（或聚焦）对话面板、接着那个会话，经控制器的 panelAction 改它的设置（跟界面、Agent 同一个入口）。

export function AliceReportsBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const agent = useSelector(host.store, (state) => state.prefs.agent)
  const client = agentClient(agent)
  if (!client || !agent.connected) {
    return (
      <PanelState
        title={t`未连接`}
        actions={
          <Button onClick={() => ctx.openDialog({ type: 'connections', page: 'agent' })}>
            {t({ message: '连接…', context: 'button' })}
          </Button>
        }
      >
        <p>{t`在「连接」里打开 OpenAlice，这里就显示它收件箱里的报告。`}</p>
      </PanelState>
    )
  }
  if (!hasInbox(client)) {
    return (
      <PanelState title={t`没有收件箱`}>
        <p>{t`自带助手还没有收件箱，这里只显示 OpenAlice 收件箱里的报告。`}</p>
      </PanelState>
    )
  }
  // 换了 Agent（或地址）从头拉：前一个的列表不算数。
  return <Reports key={`${agent.connected}:${agent.url}`} client={client} agent={agent.connected} />
}

function Reports({ client, agent }: { client: AliceClient; agent: AgentId }) {
  const { t } = useLingui()
  const host = usePanelHost()
  // 时间按显示时区写：时区变了要重画（子组件跟着这一层重画）。
  useDisplayZone()
  const inbox = useAliceInbox(client)
  const [chosen, setChosen] = useState<string | null>(null)
  const reports = inbox.reports ?? []
  const current = reports.find((report) => report.id === chosen) ?? reports[0] ?? null
  const files = useReportFiles(client, current?.id ?? null)

  const stale = inbox.error && (
    <p className="kc-rep-stale" role="alert">
      {inbox.updatedAt === null
        ? t`读不到收件箱：${inbox.error}`
        : t`读不到收件箱：${inbox.error}。列表停在 ${formatDateTime(inbox.updatedAt)}`}
    </p>
  )
  if (inbox.reports === null)
    return (
      <div className="kc-rep">
        {stale}
        {!inbox.error && <PanelState title={t`正在读收件箱`} />}
      </div>
    )
  if (reports.length === 0)
    return (
      <div className="kc-rep">
        {stale}
        <PanelState title={t`还没有报告`}>
          <p>{t`Agent 往收件箱写的报告会出现在这里。`}</p>
        </PanelState>
      </div>
    )

  const reply = (report: AliceReport) => {
    const session = replySession(report)
    if (!session) return
    const shown = host.showPanel('aliceSession')
    if (shown.ok && shown.id)
      host.panelAction(shown.id, { type: 'set', key: 'session', value: writeSession(session, agent) })
  }
  const title = (report: AliceReport) => reportTitle(report.body) || t`（没有标题）`
  const place = (report: AliceReport) => report.workspaceLabel ?? report.workspaceId

  return (
    <div className="kc-rep">
      {stale}
      <div className="kc-rep-main">
        <ul className="kc-rep-list" aria-label={t`报告`}>
          {reports.map((report) => (
            <li key={report.id}>
              <button
                type="button"
                className="kc-rep-item"
                aria-current={report.id === current?.id ? 'true' : undefined}
                onClick={() => setChosen(report.id)}
              >
                <span className="kc-rep-item-title">{title(report)}</span>
                <span className="kc-rep-item-meta">
                  {formatDateTime(report.ts)} · {place(report)}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {current && (
          <article className="kc-rep-doc" aria-label={title(current)}>
            <header className="kc-rep-doc-head">
              <span className="kc-rep-doc-meta">
                {formatDateTime(current.ts)} · {place(current)}
              </span>
              {replySession(current) && (
                <Button size="sm" onClick={() => reply(current)}>
                  {t`回复`}
                </Button>
              )}
            </header>
            <Markdown text={current.body} className="kc-rep-body" />
            {files && files.length > 0 && (
              <section className="kc-rep-files" aria-label={t`引用的文件`}>
                <h4>{t`引用的文件`}</h4>
                <ul>
                  {files.map((file) => (
                    <li key={file.path}>
                      <code>{file.path}</code>
                      {!file.available && <span className="kc-rep-missing">{t`工作区里已经没有了`}</span>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </article>
        )}
      </div>
    </div>
  )
}
