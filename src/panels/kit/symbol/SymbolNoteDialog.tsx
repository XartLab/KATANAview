// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { Button } from '../../../ui/Button'
import { ConsoleDialog } from '../../../ui/ConsoleDialog'
import { inputClass } from '../../../ui/TextInput'
import { usePanelHost } from '../host'
import { MAX_NOTE_LENGTH } from './symbol-notes'
import type { PanelDialogProps } from '../types'

// 品种笔记（#703，规则见 symbol-notes.ts）：一个品种一段纯文字，存进个人偏好；自选的右键菜单与图表图例上的笔记按钮都开这一个框。
// params 里是品种 id（代码.场所）；没给时用面板自己的品种。存了就关；清空再存等于删掉。

const symbolOf = (params: unknown, fallback: string | null): string | null => {
  const symbol = (params as { symbol?: unknown } | undefined)?.symbol
  return typeof symbol === 'string' && symbol !== '' ? symbol : fallback
}

export function SymbolNoteDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  // 每次打开都从存着的那份重新开始（换 key 重建）。
  const [session, setSession] = useState(0)
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession(session + 1)
  }
  const symbol = symbolOf(params, ctx.instance.symbol)
  if (!open || symbol === null) return null
  return <NoteForm key={`${session}-${symbol}`} symbol={symbol} onClose={onClose} />
}

function NoteForm({ symbol, onClose }: { symbol: string; onClose: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const saved = useSelector(host.store, (state) => state.prefs.symbolNotes[symbol] ?? '')
  const [text, setText] = useState(saved)
  const [error, setError] = useState('')
  const save = () => {
    const result = host.setSymbolNote(symbol, text)
    if (result.ok) onClose()
    else setError(result.message)
  }
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`笔记 · ${symbol}`}
      description={t`只有你自己看得到的笔记，跟账户走，所有工作区共用。清空再存就删掉。`}
      width={460}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={text === saved} onClick={save}>
            {t`存`}
          </Button>
        </>
      }
    >
      <div className="k-dlg-body">
        <textarea
          aria-label={t`笔记内容`}
          className={inputClass({ multiline: true, className: 'kc-note-text' })}
          autoFocus
          maxLength={MAX_NOTE_LENGTH}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setError('')
          }}
        />
        <p className="kc-goto-message is-bad" role="alert">
          {error}
        </p>
      </div>
    </ConsoleDialog>
  )
}
