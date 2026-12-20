// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）
// src/window/drawings/DrawingStylePopovers.tsx 的 TemplatesMenu 里「Save drawing template」名字框改写，取自 28b5ede（2026-10-22）。
// 照抄：名字最长 64 个字，同名先问是否替换。改动：对话框用 ConsoleDialog，同名确认写在框里（再按一次「替换」才存）。

import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../../ui/Button'
import { ConsoleDialog } from '../../../ui/ConsoleDialog'
import { TextInput } from '../../../ui/TextInput'
import { MAX_TEMPLATE_NAME } from '../../kit/drawing/drawing-tools'

export function TemplateNameDialog({
  names,
  onSave,
  onClose,
}: {
  /** 这种工具已有的模板名。 */
  names: readonly string[]
  onSave: (name: string) => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const [name, setName] = useState('')
  const trimmed = name.trim()
  const exists = names.includes(trimmed)
  const [confirmed, setConfirmed] = useState('')
  const replacing = exists && confirmed === trimmed
  const submit = () => {
    if (trimmed === '') return
    if (exists && !replacing) return setConfirmed(trimmed)
    onSave(trimmed)
    onClose()
  }
  return (
    <ConsoleDialog
      open
      plain
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`保存绘图模板`}
      description={t`给这个绘图的样式起个名字，存成这种工具的模板。`}
      width={400}
    >
      <form
        className="k-dlg-body"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <TextInput
          aria-label={t`模板名字`}
          autoFocus
          maxLength={MAX_TEMPLATE_NAME}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <p className="kc-goto-message is-bad" role="alert">
          {replacing
            ? t`再点一次「替换」，覆盖同名的模板「${trimmed}」。`
            : exists
              ? t`已有叫「${trimmed}」的模板。`
              : ''}
        </p>
      </form>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>{t`取消`}</Button>
        <Button variant="primary" disabled={trimmed === ''} onClick={submit}>
          {exists ? t`替换` : t`保存`}
        </Button>
      </footer>
    </ConsoleDialog>
  )
}
