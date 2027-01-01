// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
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
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { parseWatchlistText, watchlistText } from '../kit/symbol/watchlist-text'
import type { ActionResult, PanelContext } from '../kit/types'
import {
  FLAG_COLORS,
  MAX_WATCHLISTS,
  MAX_WATCHLIST_NAME,
  resolveWatchlist,
  watchlistSymbols,
  type WatchlistAction,
} from '../kit/symbol/watchlists'
import { listColorName, watchlistName } from '../kit/symbol/watchlist-name'
import type { MenuEntry } from '../kit/types'

// 管理列表（照 OpenMarket 列表的 ⋯ 菜单：改名、复制、清空、删除；版式跟模板管理窗一样）：上面填名字新建，
// 下面一行一个列表，点一行在这个面板里显示它，行尾改名 / 复制 / 清空 / 删除。清空、删除先问一句；最后一个列表删不掉。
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
      width={520}
      height={520}
      className="kc-templates-dialog"
      footer={<Button onClick={onClose}>{t`完成`}</Button>}
    >
      <ListManager ctx={ctx} />
    </ConsoleDialog>
  )
}

function ListManager({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const current = resolveWatchlist(lists, ctx.settings.list)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null)
  const [pending, setPending] = useState<Pending>(null)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)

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
    const { symbols, unknown } = parseWatchlistText(await file.text())
    const unknownCount = unknown.length
    const unknownList = unknown.join(t`、`)
    const skipped = unknownCount ? t`；认不出 ${plural(unknownCount, { other: '# 个' })}：${unknownList}` : ''
    if (symbols.length === 0) {
      const fileName = file.name
      setMessage({ text: t`「${fileName}」里没有认得出的品种${skipped}`, bad: true })
      return
    }
    const name = file.name.replace(/\.txt$/i, '').slice(0, MAX_WATCHLIST_NAME)
    const created = host.watchlistAction({ type: 'create', name })
    if (!created.ok || !created.id) {
      setMessage({ text: created.message ?? t`没建成`, bad: true })
      return
    }
    const added = host.watchlistAction({ type: 'add', list: created.id, symbols })
    show(created.id)
    const symbolCount = symbols.length
    const addedNote = added.message ? t`（${added.message}）` : ''
    setMessage({
      text: t`已导入「${name}」：${plural(symbolCount, { other: '# 个品种' })}${addedNote}${skipped}`,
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

  return (
    <div className="kc-tm">
      <div className="kc-tm-new kc-wl-new">
        <TextInput
          aria-label={t`新列表的名字`}
          placeholder={t`新列表的名字（不填叫「列表 N」）`}
          value={draft}
          maxLength={MAX_WATCHLIST_NAME}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onDraftKey}
        />
        <Button variant="primary" disabled={lists.length >= MAX_WATCHLISTS} onClick={create}>
          {t`新建列表`}
        </Button>
        <Button
          disabled={lists.length >= MAX_WATCHLISTS}
          title={t({ message: '从 .txt 导入成一个新列表（交易所:代码，逗号分隔）', context: 'tooltip' })}
          onClick={() => fileInput.current?.click()}
        >
          <Upload aria-hidden="true" />
          {t`导入`}
        </Button>
        <Button
          title={t({ message: '导入 A 股自选：粘贴代码或券商导出的文件，先预览再加进当前列表', context: 'tooltip' })}
          onClick={() => ctx.openPanelDialog('import')}
        >
          <Upload aria-hidden="true" />
          {t`导入 A 股…`}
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
      <div className="k-label kc-tm-head">
        {t`列表`}
        <span>
          {lists.length} / {MAX_WATCHLISTS}
        </span>
      </div>
      <div className="kc-tm-list" role="list" aria-label={t({ message: '自选列表', context: '列表管理' })}>
        {lists.map((list) => {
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
          return (
            <div role="listitem" key={list.id} className={`kc-tm-row${showing ? ' is-current' : ''}`}>
              <Button
                variant="ghost"
                className="kc-tm-main"
                title={
                  showing
                    ? t({ message: '这个面板正在显示', context: 'tooltip' })
                    : t({ message: `在这个面板里显示「${listName}」`, context: 'tooltip' })
                }
                onClick={() => show(list.id)}
              >
                {showing ? <Led state="on" label={t`显示中`} /> : <span className="kc-tm-dot" />}
                {list.flag && <Flag className={`kc-flag-icon is-flag-${list.flag}`} aria-hidden="true" />}
                <b>{listName}</b>
                {list.color && <i className={`kc-list-dot is-flag-${list.color}`} aria-hidden="true" />}
                {list.favorite && <Star className="kc-flag-icon kc-wl-fav" aria-label={t`已收藏`} />}
                <small>{t`${plural(count, { other: '# 个品种' })}`}</small>
              </Button>
              <span className="kc-tm-actions">
                {!list.flag && (
                  <DropdownTool
                    className="kc-tm-color"
                    title={t`颜色：${listName}`}
                    hint={t({ message: '列表颜色：切换器里和别的列表的行上画这个颜色的小点', context: 'tooltip' })}
                    label={
                      list.color ? (
                        <i className={`kc-list-dot is-flag-${list.color}`} aria-hidden="true" />
                      ) : (
                        <i className="kc-list-dot is-none" aria-hidden="true" />
                      )
                    }
                    entries={[
                      {
                        type: 'item',
                        label: t`无颜色`,
                        icon: <i className="kc-list-dot is-none" aria-hidden="true" />,
                        checked: !list.color,
                        onSelect: () => run({ type: 'color', list: list.id, color: null }, t`已去掉颜色`),
                      },
                      { type: 'separator' },
                      ...FLAG_COLORS.map((color): MenuEntry => ({
                        type: 'item',
                        label: listColorName(color),
                        icon: <i className={`kc-list-dot is-flag-${color}`} aria-hidden="true" />,
                        checked: list.color === color,
                        onSelect: () => run({ type: 'color', list: list.id, color }, t`已设颜色`),
                      })),
                    ]}
                  />
                )}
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
                  disabled={lists.length >= MAX_WATCHLISTS}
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
                    lists.length === 1
                      ? t({ message: '最后一个列表不能删', context: 'tooltip' })
                      : t({ message: '删除', context: 'tooltip' })
                  }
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
