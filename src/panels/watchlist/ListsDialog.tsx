// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { Check, Copy, Eraser, Pencil, Trash2, X } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { IconButton } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { ActionResult, PanelContext } from '../kit/types'
import {
  MAX_WATCHLISTS,
  MAX_WATCHLIST_NAME,
  resolveWatchlist,
  watchlistSymbols,
  type WatchlistAction,
} from '../kit/watchlists'

// 管理列表（照 OpenMarket 列表的 ⋯ 菜单：改名、复制、清空、删除；版式跟模板管理窗一样）：上面填名字新建，
// 下面一行一个列表，点一行在这个面板里显示它，行尾改名 / 复制 / 清空 / 删除。清空、删除先问一句；最后一个列表删不掉。
// 导出跟导入一起放第二版。

type Pending = { id: string; kind: 'clear' | 'delete' } | null

export function ListsDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title="自选列表"
      description="账户里的自选列表，所有工作区共用：点一行在这个面板里显示；行尾可改名、复制、清空、删除。"
      width={520}
      height={520}
      className="kc-templates-dialog"
      footer={<Button onClick={onClose}>完成</Button>}
    >
      <ListManager ctx={ctx} />
    </ConsoleDialog>
  )
}

function ListManager({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const current = resolveWatchlist(lists, ctx.settings.list)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null)
  const [pending, setPending] = useState<Pending>(null)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)

  const run = (action: WatchlistAction, done?: string): ActionResult => {
    const result = host.watchlistAction(action)
    setMessage({ text: result.message ?? done ?? '完成', bad: !result.ok })
    setPending(null)
    return result
  }
  const show = (id: string) => {
    ctx.dispatch({ type: 'set', key: 'list', value: id })
    ctx.dispatch({ type: 'set', key: 'hot', value: '' })
  }
  const create = () => {
    const result = run({ type: 'create', name: draft })
    if (result.ok && result.id) {
      show(result.id)
      setDraft('')
    }
  }
  const rename = () => {
    if (!editing) return
    if (run({ type: 'rename', list: editing.id, name: editing.value }, '已改名').ok) setEditing(null)
  }
  const onDraftKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') create()
  }
  const onEditKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') rename()
    if (event.key === 'Escape') {
      event.stopPropagation()
      setEditing(null)
    }
  }

  return (
    <div className="kc-tm">
      <div className="kc-tm-new">
        <TextInput
          aria-label="新列表的名字"
          placeholder="新列表的名字（不填叫「列表 N」）"
          value={draft}
          maxLength={MAX_WATCHLIST_NAME}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onDraftKey}
        />
        <Button variant="primary" disabled={lists.length >= MAX_WATCHLISTS} onClick={create}>
          新建列表
        </Button>
      </div>
      <div className="k-label kc-tm-head">
        列表
        <span>
          {lists.length} / {MAX_WATCHLISTS}
        </span>
      </div>
      <div className="kc-tm-list" role="list" aria-label="自选列表">
        {lists.map((list) => {
          const showing = list.id === current.id
          const count = watchlistSymbols(list).length
          if (editing?.id === list.id)
            return (
              <div role="listitem" key={list.id} className="kc-tm-row is-editing">
                <TextInput
                  aria-label={`新名字：${list.name}`}
                  value={editing.value}
                  maxLength={MAX_WATCHLIST_NAME}
                  autoFocus
                  onChange={(event) => setEditing({ id: list.id, value: event.target.value })}
                  onKeyDown={onEditKey}
                />
                <IconButton label="确认改名" onClick={rename}>
                  <Check />
                </IconButton>
                <IconButton label="取消改名" onClick={() => setEditing(null)}>
                  <X />
                </IconButton>
              </div>
            )
          if (pending?.id === list.id)
            return (
              <div role="listitem" key={list.id} className="kc-tm-row is-confirm is-danger">
                <span className="kc-tm-ask">
                  {pending.kind === 'delete'
                    ? `删除「${list.name}」和里面的 ${count} 个品种？不可撤销。`
                    : `清空「${list.name}」的 ${count} 个品种？`}
                </span>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() =>
                    run(
                      { type: pending.kind, list: list.id },
                      pending.kind === 'delete' ? `已删除「${list.name}」` : `已清空「${list.name}」`,
                    )
                  }
                >
                  {pending.kind === 'delete' ? '删除' : '清空'}
                </Button>
                <Button size="sm" onClick={() => setPending(null)}>
                  取消
                </Button>
              </div>
            )
          return (
            <div role="listitem" key={list.id} className={`kc-tm-row${showing ? ' is-current' : ''}`}>
              <button
                type="button"
                className="kc-tm-main"
                title={showing ? '这个面板正在显示' : `在这个面板里显示「${list.name}」`}
                onClick={() => show(list.id)}
              >
                {showing ? <Led state="on" label="显示中" /> : <span className="kc-tm-dot" />}
                <b>{list.name}</b>
                <small>{count} 个品种</small>
              </button>
              <span className="kc-tm-actions">
                <IconButton
                  label={`改名：${list.name}`}
                  title="改名"
                  onClick={() => {
                    setPending(null)
                    setEditing({ id: list.id, value: list.name })
                  }}
                >
                  <Pencil />
                </IconButton>
                <IconButton
                  label={`复制：${list.name}`}
                  title="复制一份"
                  disabled={lists.length >= MAX_WATCHLISTS}
                  onClick={() => run({ type: 'duplicate', list: list.id })}
                >
                  <Copy />
                </IconButton>
                <IconButton
                  label={`清空：${list.name}`}
                  title="清空"
                  disabled={count === 0}
                  onClick={() => {
                    setEditing(null)
                    setPending({ id: list.id, kind: 'clear' })
                  }}
                >
                  <Eraser />
                </IconButton>
                <IconButton
                  label={`删除：${list.name}`}
                  title={lists.length === 1 ? '最后一个列表不能删' : '删除'}
                  disabled={lists.length === 1}
                  onClick={() => {
                    setEditing(null)
                    setPending({ id: list.id, kind: 'delete' })
                  }}
                >
                  <Trash2 />
                </IconButton>
              </span>
            </div>
          )
        })}
      </div>
      <div className="kc-tm-foot">
        {message && (
          <span role="status" className={message.bad ? 'is-bad' : ''}>
            {message.text}
          </span>
        )}
      </div>
    </div>
  )
}
