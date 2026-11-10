// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import { watchlistName } from '../kit/watchlist-name'
import { MAX_WATCHLIST_NAME, resolveWatchlist, watchlistSymbols } from '../kit/watchlists'
import type { PanelDialogProps } from '../kit/types'

// 列表名菜单里「新建列表…」「改名…」「清空…」和「导入…」的结果说明用的小窗（照 TradingView 列表名菜单，直接在菜单里做，不绕到管理窗）。
// params：{ mode: 'create' | 'rename' | 'clear' | 'notice', text? }。create / rename 填名字，clear 问一句，notice 只显示一段说明（导入有认不出的项时）。

type Mode = 'create' | 'rename' | 'clear' | 'notice'
const modeOf = (params: unknown): { mode: Mode; text: string; symbols: string[] } => {
  const value = params as { mode?: unknown; text?: unknown; symbols?: unknown } | undefined
  const mode = value?.mode === 'rename' || value?.mode === 'clear' || value?.mode === 'notice' ? value.mode : 'create'
  const symbols = Array.isArray(value?.symbols)
    ? value.symbols.filter((item): item is string => typeof item === 'string')
    : []
  return { mode, text: typeof value?.text === 'string' ? value.text : '', symbols }
}

export function ListPromptDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  // 每次打开都重新开始（换 key 重建），名字框里是当前列表名。
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession(session + 1)
  }
  if (!open) return null
  const { mode, text, symbols } = modeOf(params)
  return <PromptForm key={`${session}-${mode}`} ctx={ctx} mode={mode} text={text} symbols={symbols} onClose={onClose} />
}

function PromptForm({
  ctx,
  mode,
  text,
  symbols,
  onClose,
}: {
  ctx: PanelDialogProps['ctx']
  mode: Mode
  text: string
  /** 新建时直接放进新列表的品种（自选右键的「新建列表…」）；有就不切到新列表。 */
  symbols: readonly string[]
  onClose: () => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const current = resolveWatchlist(lists, ctx.settings.list)
  const currentName = watchlistName(current)
  const [draft, setDraft] = useState(mode === 'rename' ? currentName : '')
  const [error, setError] = useState('')
  const show = (id: string) => {
    ctx.dispatch({ type: 'set', key: 'list', value: id })
    ctx.dispatch({ type: 'set', key: 'hot', value: '' })
  }
  const submit = () => {
    if (mode === 'notice') return onClose()
    const result =
      mode === 'create'
        ? host.watchlistAction({ type: 'create', name: draft })
        : mode === 'rename'
          ? host.watchlistAction({ type: 'rename', list: current.id, name: draft })
          : host.watchlistAction({ type: 'clear', list: current.id })
    if (!result.ok) return setError(result.message ?? t`没做成`)
    if (mode === 'create' && result.id) {
      if (symbols.length) host.watchlistAction({ type: 'add', list: result.id, symbols: [...symbols] })
      else show(result.id)
    }
    onClose()
  }
  // 回车在松开时才提交：窗一关焦点回到列表名按钮，按下时就关的话，随后松开的回车落在按钮上，会把刚关的菜单又打开。
  const pressed = useRef(false)
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') pressed.current = true
  }
  const onKeyUp = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || !pressed.current) return
    pressed.current = false
    submit()
  }
  const count = watchlistSymbols(current).length
  const title =
    mode === 'create' ? t`新建列表` : mode === 'rename' ? t`改名` : mode === 'clear' ? t`清空列表` : t`导入结果`
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      description={
        mode === 'clear'
          ? t`清空「${currentName}」的 ${plural(count, { other: '# 个品种' })}？分组标题留着。`
          : mode === 'notice'
            ? text
            : mode === 'create'
              ? t`账户里的自选列表，所有工作区共用。`
              : t`改的是账户里的这个列表，所有工作区共用。`
      }
      width={420}
      footer={
        mode === 'notice' ? (
          <Button variant="primary" onClick={onClose}>
            {t`知道了`}
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>{t`取消`}</Button>
            <Button variant="primary" disabled={mode === 'clear' && count === 0} onClick={submit}>
              {mode === 'create' ? t`新建` : mode === 'rename' ? t`改名` : t`清空`}
            </Button>
          </>
        )
      }
    >
      {(mode === 'create' || mode === 'rename') && (
        <div className="k-dlg-body">
          <TextInput
            aria-label={mode === 'create' ? t`新列表的名字` : t`列表的新名字`}
            placeholder={mode === 'create' ? t`新列表的名字（不填叫「列表 N」）` : undefined}
            value={draft}
            maxLength={MAX_WATCHLIST_NAME}
            autoFocus
            onChange={(event) => {
              setDraft(event.target.value)
              setError('')
            }}
            onKeyDown={onKeyDown}
            onKeyUp={onKeyUp}
          />
          <p className="kc-goto-message is-bad" role="alert">
            {error}
          </p>
        </div>
      )}
    </ConsoleDialog>
  )
}
