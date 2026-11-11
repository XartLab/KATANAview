// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Check, Copy, Download, Eraser, Flame, ListChecks, Pencil, Star, Trash2, Upload, X } from 'lucide-react'
import { useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { IconButton } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { TextInput } from '../../ui/TextInput'
import { downloadText } from '../kit/download'
import { usePanelHost } from '../kit/host'
import { watchlistText } from '../kit/watchlist-text'
import { importWatchlistFile } from './import-file'
import { WatchlistListMarker } from './WatchlistListMarker'
import type { ActionResult, PanelContext } from '../kit/types'
import {
  MAX_WATCHLISTS,
  MAX_WATCHLIST_NAME,
  resolveWatchlist,
  watchlistSymbols,
  userLists,
  type WatchlistAction,
} from '../kit/watchlists'
import { watchlistName } from '../kit/watchlist-name'

// 打开列表窗（版式照 TradingView 的 Open list…，tradingview.com/chart，2026-11-11 实操，截图 .scratchpad/tv/25-openlist.png：
// 840×638，标题、搜索框、左边「我的自选 / 热门榜」两页、右边列头「品种」和一行一个列表；分组标题照 OpenTrader 的 OpenListDialog，
// 旗标列表 / 已创建的列表 / 其他：原版未登录只有「已创建的列表」一组，另两组与行上的收藏星、标记、悬停出的改名复制删除照 OpenTrader，eee20f8，2026-11-11 读）。
// 点一行在这个面板里显示它并关窗；行尾改名 / 复制 / 清空 / 删除。清空、删除先问一句；最后一个列表删不掉。
// 下面一条是我们多出来的：填名字新建、导入 .txt。
// 行尾的星收藏这个列表（#703，收藏的在切换列表时排在最前）；导出 / 导入 .txt（格式见 kit/watchlist-text.ts）：
// 导出一个列表存成「名字.txt」，导入的文件建成一个新列表（照 TradingView 的 Upload a watchlist），认不出的项列在下面，不静默丢。

type Pending = { id: string; kind: 'clear' | 'delete' } | null

export function ListsDialog({ ctx, open, onClose }: { ctx: PanelContext; open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t({ message: '自选列表', context: '列表管理' })}
      description={t`账户里的自选列表，所有工作区共用：点一行在这个面板里显示；行尾可改名、复制、清空、删除。`}
      width={840}
      height={638}
      className="kc-templates-dialog kc-lm-dialog"
      footer={<Button onClick={onClose}>{t`完成`}</Button>}
    >
      <ListManager ctx={ctx} onClose={onClose} />
    </ConsoleDialog>
  )
}

function ListManager({ ctx, onClose }: { ctx: PanelContext; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const current = resolveWatchlist(lists, ctx.settings.list)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null)
  const [pending, setPending] = useState<Pending>(null)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const [query, setQuery] = useState('')

  const run = (action: WatchlistAction, done?: string): ActionResult => {
    const result = host.watchlistAction(action)
    setMessage({ text: result.message ?? done ?? t`完成`, bad: !result.ok })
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
    const outcome = await importWatchlistFile(host, file)
    if (outcome.id !== null) show(outcome.id)
    setMessage({ text: outcome.text, bad: outcome.bad })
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
    if (run({ type: 'rename', list: editing.id, name: editing.value }, t`已改名`).ok) setEditing(null)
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

  const needle = query.trim().toLowerCase()
  const shown = lists.filter((list) => needle === '' || watchlistName(list).toLowerCase().includes(needle))
  const groups: [title: string, items: typeof lists][] = [
    [t`旗标列表`, shown.filter((list) => list.flag !== undefined)],
    [t`已创建的列表`, shown.filter((list) => list.flag === undefined && !list.deleted)],
    // 「已删除的品种」：从别的列表去掉的品种汇在这（照 TradingView 窗里的 Other 一段；原版未登录看不到，行为照 OpenTrader）
    [t`其他`, shown.filter((list) => list.deleted)],
  ]
  const mine = userLists(lists).length
  const renderRow = (list: (typeof lists)[number]) => {
    const showing = list.id === current.id
    const count = watchlistSymbols(list).length
    const listName = watchlistName(list)
    if (editing?.id === list.id)
      return (
        <div role="listitem" key={list.id} className="kc-tm-row is-editing">
          <TextInput
            aria-label={t`新名字：${listName}`}
            value={editing.value}
            maxLength={MAX_WATCHLIST_NAME}
            autoFocus
            onChange={(event) => setEditing({ id: list.id, value: event.target.value })}
            onKeyDown={onEditKey}
          />
          <IconButton label={t`确认改名`} onClick={rename}>
            <Check />
          </IconButton>
          <IconButton label={t`取消改名`} onClick={() => setEditing(null)}>
            <X />
          </IconButton>
        </div>
      )
    if (pending?.id === list.id)
      return (
        <div role="listitem" key={list.id} className="kc-tm-row is-confirm is-danger">
          <span className="kc-tm-ask">
            {pending.kind === 'delete'
              ? t`删除「${listName}」和里面的 ${plural(count, { other: '# 个品种' })}？不可撤销。`
              : t`清空「${listName}」的 ${plural(count, { other: '# 个品种' })}？`}
          </span>
          <Button
            size="sm"
            variant="danger"
            onClick={() =>
              run(
                { type: pending.kind, list: list.id },
                pending.kind === 'delete' ? t`已删除「${listName}」` : t`已清空「${listName}」`,
              )
            }
          >
            {pending.kind === 'delete' ? t`删除` : t`清空`}
          </Button>
          <Button size="sm" onClick={() => setPending(null)}>
            {t`取消`}
          </Button>
        </div>
      )
    if (list.deleted)
      return (
        <div role="listitem" key={list.id} className={`kc-tm-row${showing ? ' is-current' : ''}`}>
          <button
            type="button"
            className="kc-tm-main"
            onClick={() => {
              show(list.id)
              onClose()
            }}
          >
            {showing ? <Led state="on" label={t`显示中`} /> : <span className="kc-tm-dot" />}
            <span className="kc-lm-marker">
              <Trash2 aria-hidden="true" />
            </span>
            <b>{listName}</b>
            <small className="kc-lm-count">{count}</small>
          </button>
          <span className="kc-tm-actions">
            <IconButton
              label={t`清空：${listName}`}
              title={t({ message: '清空（去掉就没了）', context: 'tooltip' })}
              disabled={count === 0}
              onClick={() => {
                setEditing(null)
                setPending({ id: list.id, kind: 'clear' })
              }}
            >
              <Eraser />
            </IconButton>
          </span>
        </div>
      )
    return (
      <div role="listitem" key={list.id} className={`kc-tm-row${showing ? ' is-current' : ''}`}>
        <button
          type="button"
          className="kc-tm-main"
          title={
            showing
              ? t({ message: '这个面板正在显示', context: 'tooltip' })
              : t({ message: `在这个面板里显示「${listName}」`, context: 'tooltip' })
          }
          onClick={() => {
            show(list.id)
            onClose()
          }}
        >
          {showing ? <Led state="on" label={t`显示中`} /> : <span className="kc-tm-dot" />}
          <span className="kc-lm-marker">
            <WatchlistListMarker list={{ name: listName, flag: list.flag }} />
          </span>
          <b>{listName}</b>
          {list.favorite && <Star className="kc-flag-icon kc-wl-fav" aria-label={t`已收藏`} />}
          <small className="kc-lm-count">{count}</small>
        </button>
        <span className="kc-tm-actions">
          <IconButton
            label={list.favorite ? t`取消收藏：${listName}` : t`收藏：${listName}`}
            title={
              list.favorite
                ? t({ message: '取消收藏', context: 'tooltip' })
                : t({ message: '收藏（切换列表时排在最前）', context: 'tooltip' })
            }
            aria-pressed={list.favorite === true}
            onClick={() => run({ type: 'favorite', list: list.id, on: list.favorite !== true })}
          >
            <Star className={list.favorite ? 'is-on' : undefined} />
          </IconButton>
          <IconButton
            label={t`导出：${listName}`}
            title={t({ message: '导出成 .txt', context: 'tooltip' })}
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
            label={t`改名：${listName}`}
            title={
              list.flag
                ? t({ message: '旗标列表的名字跟着颜色，不能改', context: 'tooltip' })
                : t({ message: '改名', context: 'tooltip' })
            }
            disabled={list.flag !== undefined}
            onClick={() => {
              setPending(null)
              setEditing({ id: list.id, value: watchlistName(list) })
            }}
          >
            <Pencil />
          </IconButton>
          <IconButton
            label={t`复制：${listName}`}
            title={t({ message: '复制一份', context: 'tooltip' })}
            disabled={mine >= MAX_WATCHLISTS}
            onClick={() => run({ type: 'duplicate', list: list.id })}
          >
            <Copy />
          </IconButton>
          <IconButton
            label={t`清空：${listName}`}
            title={t({ message: '清空', context: 'tooltip' })}
            disabled={count === 0}
            onClick={() => {
              setEditing(null)
              setPending({ id: list.id, kind: 'clear' })
            }}
          >
            <Eraser />
          </IconButton>
          <IconButton
            label={t`删除：${listName}`}
            title={
              mine === 1
                ? t({ message: '最后一个列表不能删', context: 'tooltip' })
                : t({ message: '删除', context: 'tooltip' })
            }
            disabled={mine === 1}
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
  }

  return (
    <div className="kc-tm kc-lm">
      <TextInput
        className="kc-lm-search"
        aria-label={t`搜索列表`}
        placeholder={t`搜索列表`}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="kc-lm-body">
        <nav className="kc-lm-side" aria-label={t`列表分类`}>
          <button type="button" className="kc-lm-tab is-on" aria-current="page">
            <ListChecks aria-hidden="true" />
            {t`我的自选`}
          </button>
          <button
            type="button"
            className="kc-lm-tab"
            onClick={() => {
              onClose()
              ctx.openPanelDialog('hot')
            }}
          >
            <Flame aria-hidden="true" />
            {t`热门榜`}
          </button>
        </nav>
        <div className="kc-lm-main">
          <div className="kc-lm-colhead">
            <span>{t`列表`}</span>
            <span>{t`品种`}</span>
          </div>
          <div
            className="kc-tm-list kc-lm-list"
            role="list"
            aria-label={t({ message: '自选列表', context: '列表管理' })}
          >
            {shown.length === 0 && <div className="kc-tm-empty">{t`没有匹配的列表`}</div>}
            {groups.map(([title, items]) =>
              items.length === 0 ? null : (
                <div key={title} role="presentation" className="kc-lm-group">
                  <div className="kc-lm-section">{title}</div>
                  {items.map(renderRow)}
                </div>
              ),
            )}
          </div>
          <div className="kc-tm-new kc-wl-new">
            <TextInput
              aria-label={t`新列表的名字`}
              placeholder={t`新列表的名字（不填叫「列表 N」）`}
              value={draft}
              maxLength={MAX_WATCHLIST_NAME}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onDraftKey}
            />
            <Button variant="primary" disabled={mine >= MAX_WATCHLISTS} onClick={create}>
              {t`新建列表`}
            </Button>
            <Button
              disabled={mine >= MAX_WATCHLISTS}
              title={t({ message: '从 .txt 导入成一个新列表（交易所:代码，逗号分隔）', context: 'tooltip' })}
              onClick={() => fileInput.current?.click()}
            >
              <Upload aria-hidden="true" />
              {t`导入`}
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept=".txt,text/plain"
              aria-label={t`导入自选列表文件`}
              hidden
              onChange={(event) => void importFile(event)}
            />
          </div>
          <div className="kc-tm-foot">
            <span className="kc-lm-total">
              {mine} / {MAX_WATCHLISTS}
            </span>
            {message && (
              <span role="status" className={message.bad ? 'is-bad' : ''}>
                {message.text}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
