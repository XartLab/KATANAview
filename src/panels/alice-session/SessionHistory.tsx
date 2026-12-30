// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { Check, Pencil, Search, Trash2, X } from 'lucide-react'
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { ChatDirectory, ChatSession, ChatSessionSummary } from '../../connections/agent/chat-backend'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { IconButton } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { LoadingSkeleton } from '../../ui/LoadingSkeleton'
import { useNow } from '../../ui/use-now'
import { clockOf, groupSessions, type SessionGroup } from './session-groups'
import { useSessionList } from './use-session-list'
import { pointerPick } from '../../ui/hover-props'

// 会话历史（#3022，TSP H06「会话历史」）：清单以后端为准（自带助手是本机服务），换浏览器、换设备、清了本地存储都列得出、打得开。
// 比 TSP 的会话抽屉（tick-stock-panel，MIT，d552e7f，frontend/src/custom/assistant/ui/AssistantDrawer.tsx 与 store.ts，只看思路）多的：
// 按北京时间的日期分组（今天、昨天、休市日标出）；搜标题与内容（内容命中带出那一段）；正在写的亮灯；就地改名；删除先确认、写明删的是服务里的；
// 键盘：搜索框里上下选、回车打开、Esc 清空或回到对话。空、载入、出错三态在同一个外框里，不跳。

const sameSession = (a: ChatSession | null, b: ChatSession) => a?.wsId === b.wsId && a.sessionId === b.sessionId
const keyOf = (session: ChatSession) => `${session.wsId}/${session.sessionId}`

export function SessionHistory({
  directory,
  current,
  onOpen,
  onRemoved,
  onBack,
}: {
  directory: ChatDirectory
  /** 这个面板正开着的会话。 */
  current: ChatSession | null
  onOpen: (session: ChatSession) => void
  /** 删掉了：是这个面板开着的那个，面板换成新对话。 */
  onRemoved: (session: ChatSession) => void
  /** Esc 在空搜索框里：回到对话。 */
  onBack: () => void
}) {
  const { t } = useLingui()
  const [query, setQuery] = useState('')
  const list = useSessionList(directory, query)
  const now = useNow(60_000)
  const groups = useMemo(() => groupSessions(list.rows ?? [], now), [list.rows, now])
  const flat = useMemo(() => groups.flatMap((group) => group.rows), [groups])
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const activeIndex = Math.max(
    0,
    flat.findIndex((row) => keyOf(row.session) === activeKey),
  )
  const active = flat[activeIndex] ?? null
  const [editing, setEditing] = useState<{ key: string; title: string; error: string | null } | null>(null)
  const [removing, setRemoving] = useState<ChatSessionSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const listId = useId()
  const optionId = (row: ChatSessionSummary) => `${listId}-${row.session.sessionId}`
  const listRef = useRef<HTMLDivElement>(null)

  const move = (to: number) => {
    const row = flat[Math.max(0, Math.min(flat.length - 1, to))]
    if (!row) return
    setActiveKey(keyOf(row.session))
    listRef.current?.querySelector(`[id="${CSS.escape(optionId(row))}"]`)?.scrollIntoView({ block: 'nearest' })
  }
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      move(activeIndex + (event.key === 'ArrowDown' ? 1 : -1))
    } else if (event.key === 'Home' && flat.length > 0 && !query) {
      event.preventDefault()
      move(0)
    } else if (event.key === 'End' && flat.length > 0 && !query) {
      event.preventDefault()
      move(flat.length - 1)
    } else if (event.key === 'Enter' && active) {
      event.preventDefault()
      onOpen(active.session)
    } else if (event.key === 'F2' && active) {
      event.preventDefault()
      setEditing({ key: keyOf(active.session), title: active.title, error: null })
    } else if (event.key === 'Escape') {
      event.preventDefault()
      if (query) setQuery('')
      else onBack()
    }
  }

  const rename = async (row: ChatSessionSummary) => {
    if (!editing) return
    try {
      await directory.rename(row.session, editing.title)
      setEditing(null)
      list.refresh()
    } catch (cause) {
      setEditing({ ...editing, error: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  const remove = async (row: ChatSessionSummary) => {
    setBusy(true)
    setActionError(null)
    try {
      await directory.remove(row.session)
      setRemoving(null)
      onRemoved(row.session)
      list.refresh()
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const dayLabel = (group: SessionGroup): string => {
    const month = Number(group.date.slice(5, 7))
    const day = Number(group.date.slice(8, 10))
    const year = group.date.slice(0, 4)
    const weekday = [t`周日`, t`周一`, t`周二`, t`周三`, t`周四`, t`周五`, t`周六`][group.weekday]!
    const date = group.sameYear ? t`${month}月${day}日` : t`${year}年${month}月${day}日`
    if (group.relation === 'today') return t`今天 · ${date} ${weekday}`
    if (group.relation === 'yesterday') return t`昨天 · ${date} ${weekday}`
    return `${date} ${weekday}`
  }

  const searching = query.trim() !== ''
  let body: ReactNode
  if (list.rows === null && list.error) {
    body = (
      <div className="kc-history-state" role="alert">
        <b>
          <Trans>会话列表取不到</Trans>
        </b>
        <p>{list.error}</p>
        <Button onClick={list.refresh}>{t`重试`}</Button>
      </div>
    )
  } else if (list.rows === null) {
    body = (
      <div className="kc-history-state" aria-busy="true">
        <LoadingSkeleton label={t`正在读会话列表`} lines={4} rows />
      </div>
    )
  } else if (flat.length === 0) {
    body = (
      <div className="kc-history-state">
        <b>{searching ? t`没有搜到「${query.trim()}」` : t`还没有会话`}</b>
        <p>
          {searching
            ? t`标题和对话内容里都没有这几个字。`
            : t`问一句，会话就记在本机服务里；换浏览器、换设备也能在这里打开。`}
        </p>
      </div>
    )
  } else {
    body = groups.map((group) => (
      <div role="group" key={group.date} aria-label={dayLabel(group)} className="kc-history-group">
        <div className="kc-history-day" aria-hidden="true">
          <span>{dayLabel(group)}</span>
          {!group.tradingDay && <span className="kc-history-closed">{t`休市`}</span>}
        </div>
        {group.rows.map((row) => {
          const key = keyOf(row.session)
          const renaming = editing?.key === key
          const working = row.phase === 'working' || row.phase === 'retrying' || row.phase === 'compacting'
          const waiting = row.phase === 'awaiting-input'
          const here = sameSession(current, row.session)
          const count = row.messages
          return (
            <div
              key={key}
              id={optionId(row)}
              role="option"
              aria-selected={active === row}
              aria-current={here ? 'true' : undefined}
              aria-label={row.title || t`（没有标题）`}
              className="kc-history-row"
              {...pointerPick(() => setActiveKey(key))}
              onClick={(event) => {
                if (renaming || (event.target as Element).closest('button, input')) return
                onOpen(row.session)
              }}
            >
              <span className="kc-history-led">
                {working ? (
                  <Led tone="accent" label={t`正在写回答`} />
                ) : waiting ? (
                  <Led tone="warn" label={t`等你回答`} />
                ) : row.phase === 'failed' ? (
                  <Led tone="danger" label={t`上一轮出错了`} />
                ) : (
                  <Led tone="off" hollow label={t`空闲`} />
                )}
              </span>
              <span className="kc-history-main">
                {renaming ? (
                  <input
                    className="kc-history-rename"
                    aria-label={t`新标题`}
                    autoFocus
                    maxLength={80}
                    value={editing.title}
                    placeholder={t`留空就用第一句话`}
                    onChange={(event) => setEditing({ ...editing, title: event.target.value, error: null })}
                    onKeyDown={(event) => {
                      event.stopPropagation()
                      if (event.nativeEvent.isComposing) return
                      if (event.key === 'Enter') void rename(row)
                      if (event.key === 'Escape') {
                        event.preventDefault()
                        setEditing(null)
                      }
                    }}
                  />
                ) : (
                  <b className="kc-history-title" title={row.title}>
                    {row.title || <i>{t`（没有标题）`}</i>}
                  </b>
                )}
                {renaming && editing.error ? (
                  <span className="kc-history-meta kc-history-error" role="alert">
                    {t`没改成：${editing.error}`}
                  </span>
                ) : row.match ? (
                  <span className="kc-history-match">
                    <Highlight text={row.match} needle={query.trim()} />
                  </span>
                ) : null}
                <span className="kc-history-meta">
                  <span className="kc-num">{clockOf(row.updatedAt)}</span>
                  <span>{t`${count} 条`}</span>
                  {working && <span className="kc-history-live">{t`正在写`}</span>}
                  {waiting && <span>{t`等你回答`}</span>}
                  {row.phase === 'failed' && <span className="kc-history-error">{t`上一轮出错了`}</span>}
                  {here && <span className="kc-history-here">{t`本面板`}</span>}
                </span>
              </span>
              <span className="kc-history-side">
                {renaming ? (
                  <>
                    <IconButton label={t`保存标题`} onClick={() => void rename(row)}>
                      <Check />
                    </IconButton>
                    <IconButton label={t`取消改名`} onClick={() => setEditing(null)}>
                      <X />
                    </IconButton>
                  </>
                ) : (
                  <>
                    <IconButton
                      label={t`改名：${row.title}`}
                      title={t`改名（F2）`}
                      onClick={() => setEditing({ key, title: row.title, error: null })}
                    >
                      <Pencil />
                    </IconButton>
                    <IconButton
                      label={t`删除：${row.title}`}
                      onClick={() => {
                        setActionError(null)
                        setRemoving(row)
                      }}
                    >
                      <Trash2 />
                    </IconButton>
                  </>
                )}
              </span>
            </div>
          )
        })}
      </div>
    ))
  }

  return (
    <div className="kc-history">
      <div className="kc-history-head">
        <label className="kc-history-search">
          <Search aria-hidden="true" />
          <input
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={active ? optionId(active) : undefined}
            aria-label={t`搜会话的标题和内容`}
            placeholder={t`搜标题和内容`}
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onSearchKey}
          />
          {query && (
            <button type="button" className="kc-history-clear" aria-label={t`清空搜索`} onClick={() => setQuery('')}>
              <X />
            </button>
          )}
        </label>
      </div>
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={t`历史会话`}
        aria-busy={list.loading && list.rows === null}
        className="kc-history-list"
      >
        {body}
      </div>
      {/* 第一次以后取不到：原因写在底下这一行（占说明的位置，清单不往下挪），旧清单留着。 */}
      {list.rows !== null && list.error ? (
        <p className="kc-history-foot kc-history-stale" role="alert" title={list.error}>
          {t`列表没刷新：${list.error}`}
        </p>
      ) : (
        <p className="kc-history-foot">
          <Trans>会话存在本机服务里，换浏览器、换设备也能打开。↑↓ 选，回车打开，F2 改名。</Trans>
        </p>
      )}
      <ConsoleDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setRemoving(null)
        }}
        plain
        title={t`删除这个会话？`}
        description={t`删掉本机服务里的这个会话`}
        width={420}
        footer={
          <>
            <Button onClick={() => setRemoving(null)} disabled={busy}>{t`取消`}</Button>
            <Button variant="danger" pending={busy} onClick={() => removing && void remove(removing)}>
              {t`删除`}
            </Button>
          </>
        }
      >
        <div className="kc-history-confirm">
          <p>
            <b>{removing?.title}</b>
          </p>
          <p>
            <Trans>删掉的是本机服务里的这个会话：所有浏览器和设备上都看不到了，不能恢复。正在写的回答会先停下。</Trans>
          </p>
          {removing && sameSession(current, removing.session) && (
            <p>
              <Trans>这个面板正开着它，删掉后换成新对话。</Trans>
            </p>
          )}
          {actionError && (
            <p className="kc-history-error" role="alert">
              {actionError}
            </p>
          )}
        </div>
      </ConsoleDialog>
    </div>
  )
}

/** 片段里命中的字加底色（不分大小写）。 */
function Highlight({ text, needle }: { text: string; needle: string }) {
  if (!needle) return <>{text}</>
  const at = text.toLowerCase().indexOf(needle.toLowerCase())
  if (at < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + needle.length)}</mark>
      {text.slice(at + needle.length)}
    </>
  )
}
