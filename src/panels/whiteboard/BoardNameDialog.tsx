// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import { MAX_WHITEBOARD_NAME } from '../kit/whiteboard-docs'
import { activeBoard } from './board-menus'

// 白板的新建、重命名、删除（#2404）。params 是 { mode: 'create' | 'rename' | 'remove' }；跟筛选方案的名字对话框同一个做法。

type Mode = 'create' | 'rename' | 'remove'
const modeOf = (params: unknown): Mode => {
  const mode = (params as { mode?: unknown } | undefined)?.mode
  return mode === 'rename' || mode === 'remove' ? mode : 'create'
}

export function BoardNameDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  const host = usePanelHost()
  const docs = useSelector(host.store, (state) => state.prefs.whiteboards)
  const mode = modeOf(params)
  const active = activeBoard(docs, ctx)
  if (!open || (mode !== 'create' && !active)) return null
  return <Form key={`${mode}-${active?.id ?? ''}`} ctx={ctx} mode={mode} current={active} onClose={onClose} />
}

function Form({
  ctx,
  mode,
  current,
  onClose,
}: {
  ctx: PanelDialogProps['ctx']
  mode: Mode
  current: { id: string; name: string } | undefined
  onClose: () => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [name, setName] = useState(mode === 'rename' ? (current?.name ?? '') : '')
  const [error, setError] = useState('')
  const submit = () => {
    const result =
      mode === 'rename' && current
        ? host.whiteboardAction({ type: 'rename', id: current.id, name })
        : mode === 'remove' && current
          ? host.whiteboardAction({ type: 'remove', id: current.id })
          : host.whiteboardAction({ type: 'create', name })
    if (!result.ok) {
      setError(result.message)
      return
    }
    if (mode === 'create' && result.id) ctx.dispatch({ type: 'set', key: 'boardId', value: result.id })
    if (mode === 'remove') ctx.dispatch({ type: 'set', key: 'boardId', value: '' })
    onClose()
  }
  const removing = mode === 'remove'
  const label = current?.name ?? ''
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={removing ? t`删除白板` : mode === 'rename' ? t`重命名白板` : t`新建白板`}
      description={
        removing
          ? t`删掉「${label}」和上面的全部内容，开着它的面板、呈现会变成空白。删了回不来。`
          : t`白板是独立的文档，跟账户走：研究白板面板、对话里呈现出来的白板看的是同一份。`
      }
      width={420}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={mode === 'rename' && name.trim() === ''} onClick={submit}>
            {removing ? t`删除` : t`存`}
          </Button>
        </>
      }
    >
      <form
        className="k-dlg-body"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        {!removing && (
          <TextInput
            aria-label={t`白板名字`}
            autoFocus
            maxLength={MAX_WHITEBOARD_NAME}
            value={name}
            placeholder={mode === 'create' ? t`不写就叫「白板 N」` : undefined}
            onChange={(event) => {
              setName(event.target.value)
              setError('')
            }}
          />
        )}
        <p className="kc-goto-message is-bad" role="alert">
          {error}
        </p>
      </form>
    </ConsoleDialog>
  )
}
