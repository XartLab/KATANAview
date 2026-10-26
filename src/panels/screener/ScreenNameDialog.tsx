// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import { MAX_SCREEN_NAME } from '../kit/screens'
import type { PanelDialogProps } from '../kit/types'
import { currentState } from './screener-state'
import { activeScreen } from './screener-menus'

// 给方案起名字：另存为（把面板现在的条件、列、排序存成一份新的）或重命名（现在用的那份）。params 是 { mode: 'create' | 'rename' }。

const modeOf = (params: unknown): 'create' | 'rename' =>
  (params as { mode?: unknown } | undefined)?.mode === 'rename' ? 'rename' : 'create'

export function ScreenNameDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  const host = usePanelHost()
  const screens = useSelector(host.store, (state) => state.prefs.screens)
  const mode = modeOf(params)
  const active = activeScreen(screens, ctx)
  if (!open || (mode === 'rename' && !active)) return null
  return (
    <NameForm
      key={`${mode}-${active?.id ?? ''}`}
      ctx={ctx}
      mode={mode}
      initial={active?.name ?? ''}
      onClose={onClose}
    />
  )
}

function NameForm({
  ctx,
  mode,
  initial,
  onClose,
}: {
  ctx: PanelDialogProps['ctx']
  mode: 'create' | 'rename'
  initial: string
  onClose: () => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [name, setName] = useState(mode === 'rename' ? initial : '')
  const [error, setError] = useState('')
  const submit = () => {
    const id = ctx.settings.screen
    const result =
      mode === 'rename' && typeof id === 'string'
        ? host.screenAction({ type: 'rename', id, name })
        : host.screenAction({ type: 'create', name, state: currentState(ctx) })
    if (!result.ok) {
      setError(result.message)
      return
    }
    if (result.id) ctx.dispatch({ type: 'set', key: 'screen', value: result.id })
    onClose()
  }
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={mode === 'rename' ? t`重命名筛选方案` : t`另存为筛选方案`}
      description={t`方案记下筛选条件、显示的列和排序，跟账户走，所有工作区的筛选器都能选。`}
      width={420}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" disabled={name.trim() === ''} onClick={submit}>
            {t`存`}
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
        <TextInput
          aria-label={t`方案名字`}
          autoFocus
          maxLength={MAX_SCREEN_NAME}
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            setError('')
          }}
        />
        <p className="kc-goto-message is-bad" role="alert">
          {error}
        </p>
      </form>
    </ConsoleDialog>
  )
}
