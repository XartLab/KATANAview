// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import '../../styles/inbox.css'
import { writeSession } from '../../connections/agent-session'
import { agentClient, hasInbox } from '../../connections/agents'
import { inboxClient, type InboxEntry } from '../../connections/inbox'
import { aliceInboxSource } from '../../connections/inbox-alice'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { entryTitle, jumpSession, sourceLabel } from './inbox-view'
import { copyText, downloadMarkdown } from '../kit/export-markdown'
import { ReportText } from './ReportText'
import { useInbox } from './use-inbox'
import { sourceTableDefinition } from '../../analysis/cite-wiring'
import { datasetName } from '../../connections/dataset-names'
import { knownDataset } from '../../connections/sources'
import { ReportLibrary } from '../kit/report/ReportLibrary'
import type { PanelContext } from '../kit/types'

// 收件箱（#1915 第四刀，取代 #662 的「Agent 报告」）：KATANA 自己的收件箱。左边条目列表（未读点、标题、时间与来源，新的在前，可按来源筛选，往旧翻页），
// 右边选中那条的正文（Markdown）。条目存在本机服务里，已读状态记在我们这边；点开一条标已读。
// 来源可插拔（connections/inbox.ts 的 InboxSource）：本机服务的任务（仓库回补）在服务里直接放进来；价格告警由页面放；
// 连着 OpenAlice（或模拟 Agent）时，这一格开着就把它收件箱里的报告镜像进来（出处写 OpenAlice，只读它的）。
// 条目带有人看着的会话（interactive）时出「回到会话」：打开（或聚焦）对话面板、接着那个会话，经控制器的 panelAction（跟界面、Agent 同一个入口）。

const ALL = ''

/**
 * 顶上切「收件箱 / 报告库」（#2770）：报告库是稿件库里的个股分析、复盘总结、早报，跨品种筛和搜（kit/report/ReportLibrary.tsx）。
 * 报告库存在这个浏览器里（IndexedDB），本机服务没连上时照样能看。
 */
export function InboxBody({ ctx }: { ctx: PanelContext }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const [view, setView] = useState<'inbox' | 'library'>('inbox')
  const openTable = (dataset: string, params: Readonly<Record<string, unknown>>) =>
    host.placePanel(ctx.instance.id, 'analysis', {
      definition: JSON.stringify(
        sourceTableDefinition(datasetName(i18n, dataset, knownDataset(dataset)?.spec.name), dataset, params),
      ),
    })
  return (
    <div className="kc-inbox-shell">
      <div className="kc-inbox-views">
        <Segmented
          size="sm"
          label={t`收件箱或报告库`}
          value={view}
          options={[
            ['inbox', t`收件箱`],
            ['library', t`报告库`],
          ]}
          onValue={(value) => setView(value === 'library' ? 'library' : 'inbox')}
        />
      </div>
      {view === 'library' ? <ReportLibrary openDialog={ctx.openDialog} openTable={openTable} /> : <Messages />}
    </div>
  )
}

function Messages() {
  const { t } = useLingui()
  const host = usePanelHost()
  const agent = useSelector(host.store, (state) => state.prefs.agent)
  const client = agentClient(agent)
  const aliceClient = client && hasInbox(client) ? client : null
  useEffect(() => (aliceClient ? aliceInboxSource(aliceClient).start(inboxClient.publish) : undefined), [aliceClient])

  // 时间按显示时区写：时区变了要重画。
  useDisplayZone()
  const [filter, setFilter] = useState(ALL)
  const [chosen, setChosen] = useState<string | null>(null)
  const inbox = useInbox(filter === ALL ? null : filter)
  const current = inbox.entries.find((entry) => entry.id === chosen) ?? inbox.entries[0] ?? null

  if (inbox.page === null)
    return (
      <div className="kc-inbox">
        {inbox.failed ? (
          <PanelState title={t`没有连上本机服务`}>
            <p>{t`收件箱存在本机服务里：用桌面版，或用 pnpm dev:all 起的界面与服务。`}</p>
          </PanelState>
        ) : (
          <PanelState title={t`正在读收件箱`} />
        )}
      </div>
    )

  const sources = inbox.page.sources
  const filters: (readonly [string, string])[] = [
    [ALL, t`全部`],
    ...sources.map((row) => [row.source, `${sourceLabel(row.source)}${row.unread ? ` ${row.unread}` : ''}`] as const),
  ]

  const open = (entry: InboxEntry) => {
    setChosen(entry.id)
    if (entry.readAt === null) void inboxClient.markRead(entry.id).then(inbox.refresh)
  }
  const jump = (entry: InboxEntry) => {
    const session = jumpSession(entry, agent.connected)
    if (!session || !agent.connected) return
    const shown = host.showPanel('aliceSession')
    if (shown.ok && shown.id)
      host.panelAction(shown.id, { type: 'set', key: 'session', value: writeSession(session, agent.connected) })
  }
  const title = (entry: InboxEntry) => entryTitle(entry) || t`（没有标题）`

  return (
    <div className="kc-inbox">
      {inbox.failed && inbox.updatedAt !== null && (
        <p className="kc-inbox-stale" role="alert">
          {t`读不到本机服务。列表停在 ${formatDateTime(inbox.updatedAt)}`}
        </p>
      )}
      <div className="kc-inbox-bar">
        {sources.length > 0 && (
          <Segmented size="sm" label={t`按来源筛选`} value={filter} options={filters} onValue={setFilter} />
        )}
        <span className="kc-inbox-unread">{t`未读 ${inbox.page.unreadCount}`}</span>
        <Button
          size="sm"
          disabled={inbox.page.unreadCount === 0}
          onClick={() => void inboxClient.markAllRead().then(inbox.refresh)}
        >
          {t`全部标为已读`}
        </Button>
      </div>
      {inbox.entries.length === 0 ? (
        // 一行空态（#2355）：不放样本；来源（任务、告警、Agent 报告）在面板目录的说明里。
        <PanelState title={t`还没有新消息`} />
      ) : (
        <div className="kc-inbox-main">
          <ul className="kc-inbox-list" aria-label={t`收件箱`}>
            {inbox.entries.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className="kc-inbox-item"
                  aria-current={entry.id === current?.id ? 'true' : undefined}
                  data-unread={entry.readAt === null ? 'true' : undefined}
                  onClick={() => open(entry)}
                >
                  <span className="kc-inbox-item-title">
                    {entry.readAt === null && <span className="kc-inbox-dot" role="img" aria-label={t`未读`} />}
                    {title(entry)}
                  </span>
                  <span className="kc-inbox-item-meta">
                    {formatDateTime(entry.ts)} · {sourceLabel(entry.source)}
                  </span>
                </button>
              </li>
            ))}
            {inbox.hasMore && (
              <li className="kc-inbox-more">
                <Button size="sm" onClick={inbox.loadMore}>
                  {t`更多`}
                </Button>
              </li>
            )}
          </ul>
          {current && (
            <article className="kc-inbox-doc" aria-label={title(current)}>
              <header className="kc-inbox-doc-head">
                <span className="kc-inbox-doc-meta">
                  {formatDateTime(current.ts)} · {sourceLabel(current.source)}
                </span>
                <Button size="sm" onClick={() => void copyText(current.body)}>
                  {t`复制 Markdown`}
                </Button>
                <Button
                  size="sm"
                  onClick={() => downloadMarkdown(current.body, `${entryTitle(current) || 'report'}.md`)}
                >
                  {t`下载 .md`}
                </Button>
                {jumpSession(current, agent.connected) && (
                  <Button size="sm" onClick={() => jump(current)}>
                    {t`回到会话`}
                  </Button>
                )}
              </header>
              <ReportText
                text={current.body}
                className="kc-inbox-body"
                origin={`inbox:${current.id}`}
                agent={sourceLabel(current.source)}
              />
              {current.files.length > 0 && (
                <section className="kc-inbox-files" aria-label={t`引用的文件`}>
                  <h4>{t`引用的文件`}</h4>
                  <ul>
                    {current.files.map((file) => (
                      <li key={file}>
                        <code>{file}</code>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </article>
          )}
        </div>
      )}
    </div>
  )
}
