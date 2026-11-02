// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { Check, Copy, Download, Eraser, Flag, Pencil, Star, Trash2, Upload, X } from 'lucide-react'
import { useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { IconButton } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { TextInput } from '../../ui/TextInput'
import { downloadText } from '../kit/download'
import { usePanelHost } from '../kit/host'
import { parseWatchlistText, watchlistText } from '../kit/watchlist-text'
import type { ActionResult, PanelContext } from '../kit/types'
import {
  MAX_WATCHLISTS,
  MAX_WATCHLIST_NAME,
  resolveWatchlist,
  watchlistSymbols,
  type WatchlistAction,
} from '../kit/watchlists'
import { watchlistName } from '../kit/watchlist-name'

// 管理列表（照 OpenMarket 列表的 ⋯ 菜单：改名、复制、清空、删除；版式跟模板管理窗一样）：上面填名字新建，
// 下面一行一个列表，点一行在这个面板里显示它，行尾改名 / 复制 / 清空 / 删除。清空、删除先问一句；最后一个列表删不掉。
// 行尾的星收藏这个列表（#703，收藏的在切换列表时排在最前）；导出 / 导入 .txt（格式见 kit/watchlist-text.ts）：
// 导出一个列表存成「名字.txt」，导入的文件建成一个新列表（照 TradingView 的 Upload a watchlist），认不出的项列在下面，不静默丢。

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
  const fileInput = useRef<HTMLInputElement>(null)
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const { symbols, unknown } = parseWatchlistText(await file.text())
    const skipped = unknown.length ? `；认不出 ${unknown.length} 个：${unknown.join('、')}` : ''
    if (symbols.length === 0) {
      setMessage({ text: `「${file.name}」里没有认得出的品种${skipped}`, bad: true })
      return
    }
    const name = file.name.replace(/\.txt$/i, '').slice(0, MAX_WATCHLIST_NAME)
    const created = host.watchlistAction({ type: 'create', name })
    if (!created.ok || !created.id) {
      setMessage({ text: created.message ?? '没建成', bad: true })
      return
    }
    const added = host.watchlistAction({ type: 'add', list: created.id, symbols })
    show(created.id)
    setMessage({
      text: `已导入「${name}」：${symbols.length} 个品种${added.message ? `（${added.message}）` : ''}${skipped}`,
      bad: !added.ok || unknown.length > 0,
    })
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
      <div className="kc-tm-new kc-wl-new">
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
        <Button
          disabled={lists.length >= MAX_WATCHLISTS}
          title="从 .txt 导入成一个新列表（交易所:代码，逗号分隔）"
          onClick={() => fileInput.current?.click()}
        >
          <Upload aria-hidden="true" />
          导入
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept=".txt,text/plain"
          aria-label="导入自选列表文件"
          hidden
          onChange={(event) => void importFile(event)}
        />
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
                  aria-label={`新名字：${watchlistName(list)}`}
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
                    ? `删除「${watchlistName(list)}」和里面的 ${count} 个品种？不可撤销。`
                    : `清空「${watchlistName(list)}」的 ${count} 个品种？`}
                </span>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() =>
                    run(
                      { type: pending.kind, list: list.id },
                      pending.kind === 'delete'
                        ? `已删除「${watchlistName(list)}」`
                        : `已清空「${watchlistName(list)}」`,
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
                title={showing ? '这个面板正在显示' : `在这个面板里显示「${watchlistName(list)}」`}
                onClick={() => show(list.id)}
              >
                {showing ? <Led state="on" label="显示中" /> : <span className="kc-tm-dot" />}
                {list.flag && <Flag className={`kc-flag-icon is-flag-${list.flag}`} aria-hidden="true" />}
                <b>{watchlistName(list)}</b>
                {list.favorite && <Star className="kc-flag-icon kc-wl-fav" aria-label="已收藏" />}
                <small>{count} 个品种</small>
              </button>
              <span className="kc-tm-actions">
                <IconButton
                  label={`${list.favorite ? '取消收藏' : '收藏'}：${watchlistName(list)}`}
                  title={list.favorite ? '取消收藏' : '收藏（切换列表时排在最前）'}
                  aria-pressed={list.favorite === true}
                  onClick={() => run({ type: 'favorite', list: list.id, on: list.favorite !== true })}
                >
                  <Star className={list.favorite ? 'is-on' : undefined} />
                </IconButton>
                <IconButton
                  label={`导出：${watchlistName(list)}`}
                  title="导出成 .txt"
                  disabled={count === 0}
                  onClick={() =>
                    downloadText(
                      watchlistText(watchlistSymbols(list)),
                      `${watchlistName(list)}.txt`,
                      'text/plain;charset=utf-8',
                    )
                  }
                >
                  <Download />
                </IconButton>
                <IconButton
                  label={`改名：${watchlistName(list)}`}
                  title={list.flag ? '旗标列表的名字跟着颜色，不能改' : '改名'}
                  disabled={list.flag !== undefined}
                  onClick={() => {
                    setPending(null)
                    setEditing({ id: list.id, value: watchlistName(list) })
                  }}
                >
                  <Pencil />
                </IconButton>
                <IconButton
                  label={`复制：${watchlistName(list)}`}
                  title="复制一份"
                  disabled={lists.length >= MAX_WATCHLISTS}
                  onClick={() => run({ type: 'duplicate', list: list.id })}
                >
                  <Copy />
                </IconButton>
                <IconButton
                  label={`清空：${watchlistName(list)}`}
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
                  label={`删除：${watchlistName(list)}`}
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
