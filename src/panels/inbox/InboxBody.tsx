// SPDX-License-Identifier: AGPL-3.0-only
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { ScanSearch } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import '../../styles/inbox.css'
import { reportAdviceCount } from '../../analysis/trade-advice'
import { writeSession } from '../../connections/agent/agent-session'
import { agentClient, hasInbox } from '../../connections/agent/agents'
import { inboxClient, type InboxEntry } from '../../connections/agent/inbox'
import { downSubject, foldOutages, type InboxRow } from '../../connections/agent/inbox-outages'
import { aliceInboxSource } from '../../connections/agent/inbox-alice'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { downloadText } from '../kit/download'
import { reportHtml } from './report-html'
import { MarkCounter } from '../../ui/MarkCounter'
import { Segmented } from '../../ui/Segmented'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { alertChartTarget, entryTitle, jumpSession, linkName, outageText, sourceLabel } from './inbox-view'
import { copyText, downloadMarkdown } from '../kit/export-markdown'
import { ReportText } from './ReportText'
import { useInbox } from './use-inbox'

// 收件箱（#1915 第四刀，取代 #662 的「Agent 报告」）：KATANA 自己的收件箱。左边条目列表（未读点、标题、时间与来源，新的在前，可按来源筛选，往旧翻页），
// 右边选中那条的正文（Markdown）。条目存在本机服务里，已读状态记在我们这边；点开一条标已读。
// 来源可插拔（connections/inbox.ts 的 InboxSource）：本机服务的任务（仓库回补）在服务里直接放进来；价格告警由页面放；
// 连着 OpenAlice（或模拟 Agent）时，这一格开着就把它收件箱里的报告镜像进来（出处写 OpenAlice，只读它的）。
// 条目带有人看着的会话（interactive）时出「回到会话」：打开（或聚焦）对话面板、接着那个会话，经控制器的 panelAction（跟界面、Agent 同一个入口）。
// 像买卖指令的措辞（#2793，TSP H08）：报告正文里就地标出、写理由；列表那一行带个数小标，正文顶上一行写个数、点它依次定位。

const ALL = ''

export function InboxBody() {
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
  const rows = useMemo(() => foldOutages(inbox.entries), [inbox.entries])
  const shown = rows.find((row) => row.entry.id === chosen) ?? rows[0] ?? null
  const current = shown?.entry ?? null
  const chartTarget = current ? alertChartTarget(current) : null
  const advice = useMemo(
    () => new Map(inbox.entries.map((entry) => [entry.id, reportAdviceCount(entry.body)])),
    [inbox.entries],
  )

  if (inbox.page === null)
    return (
      <div className="kc-inbox" aria-busy={!inbox.failed}>
        {inbox.failed ? (
          <PanelState title={t`没有连上本机服务`}>
            <p>{t`收件箱在本机服务里，要用桌面版或运行 pnpm dev:all 启动的界面和服务`}</p>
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
      host.panelAction(shown.id, { type: 'set', key: 'session', value: writeSession(session, agent) })
  }
  const title = (row: InboxRow) =>
    row.kind === 'outages'
      ? row.outages.length > 1
        ? t`断线 ${row.outages.length} 次，都已恢复：${linkName(row.subject)}`
        : t`断线后已恢复：${linkName(row.subject)}`
      : downSubject(row.entry) !== null
        ? t`正在断线：${linkName(downSubject(row.entry)!)}`
        : entryTitle(row.entry) || t`（没有标题）`

  return (
    <div className="kc-inbox">
      {inbox.failed && inbox.updatedAt !== null && (
        <p className="kc-inbox-stale" role="alert">
          {t`读不到本机服务。列表停在 ${formatDateTime(inbox.updatedAt)}`}
        </p>
      )}
      <div className="kc-inbox-bar">
        {sources.length > 0 && (
          <Segmented
            size="sm"
            label={t`按来源筛选`}
            value={filter}
            options={filters}
            onValue={(source) => {
              setFilter(source)
              setChosen(null)
            }}
          />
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
        <div className="kc-inbox-main" data-reading={current?.id === chosen}>
          <ul className="kc-inbox-list" aria-label={t`收件箱`}>
            {rows.map((row) => {
              const { entry } = row
              return (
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
                      {title(row)}
                    </span>
                    <span className="kc-inbox-item-meta">
                      {formatDateTime(entry.ts)} · {sourceLabel(entry.source)}
                      <AdviceBadge count={advice.get(entry.id) ?? 0} />
                    </span>
                  </button>
                </li>
              )
            })}
            {inbox.hasMore && (
              <li className="kc-inbox-more">
                <Button size="sm" onClick={inbox.loadMore}>
                  {t`更多`}
                </Button>
              </li>
            )}
          </ul>
          {current && (
            <article className="kc-inbox-doc" aria-label={title(shown)}>
              <header className="kc-inbox-doc-head">
                <Button className="kc-inbox-back" size="sm" onClick={() => setChosen(null)}>
                  {t`返回列表`}
                </Button>
                <span className="kc-inbox-doc-meta">
                  {formatDateTime(current.ts)} · {sourceLabel(current.source)}
                </span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm">{t`导出`}</Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => void copyText(current.body)}>{t`复制 Markdown`}</DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => downloadMarkdown(current.body, `${entryTitle(current) || 'report'}.md`)}
                    >
                      {t`下载 .md`}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        downloadText(
                          reportHtml(current),
                          `${entryTitle(current) || 'report'}-${current.ts}.html`,
                          'text/html;charset=utf-8',
                        )
                      }
                    >
                      {t`下载 .html`}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                {chartTarget && (
                  <Button size="sm" onClick={() => host.showAlertOnChart(chartTarget.symbol, chartTarget.at)}>
                    {t`看图`}
                  </Button>
                )}
                {jumpSession(current, agent.connected) && (
                  <Button size="sm" onClick={() => jump(current)}>
                    {t`回到会话`}
                  </Button>
                )}
              </header>
              <MarkCounter
                key={current.id}
                scope=".kc-inbox-doc"
                className="kc-inbox-advice-note"
                summary={(count) => t`这份报告里有 ${count} 处像买卖指令的措辞`}
              />
              <ReportText
                text={shown.kind === 'outages' ? outageText(shown.outages) : current.body}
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

/** 列表那一行的个数小标（#2793）：0 处不画。 */
function AdviceBadge({ count }: { count: number }) {
  const { t } = useLingui()
  if (count === 0) return null
  return (
    <span className="kc-inbox-advice" role="img" aria-label={t`${count} 处像买卖指令的措辞`}>
      <ScanSearch aria-hidden="true" />
      {count}
    </span>
  )
}
