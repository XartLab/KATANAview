// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { ActionResult } from '../../panels/kit/types'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { MAX_MY_TEMPLATE_NAME } from '../../workspace/templates/templates'

// 工作区标签右键「存为模板…」（#2279）：起个名字，把这个工作区的格子、面板、设置与联动组存成我的模板。
// 写法同筛选器的「另存为筛选方案」（ScreenNameDialog）：一个名字框，存不成就在框下写原因、不关窗。

export function SaveTemplateDialog({
  initialName,
  onSave,
  onClose,
}: {
  /** 名字框里先填的（工作区现在的名字）。 */
  initialName: string
  onSave: (name: string) => ActionResult
  onClose: () => void
}) {
  const { t } = useLingui()
  const [name, setName] = useState(initialName)
  const [error, setError] = useState('')
  const submit = () => {
    const result = onSave(name)
    if (!result.ok) {
      setError(result.message)
      return
    }
    onClose()
  }
  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`存为模板`}
      description={t`存下这个工作区的格子、面板、设置与联动组，以后在「新建 › 从模板新建 › 我的模板」里照它新建。画图不存。`}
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
          aria-label={t`模板名字`}
          autoFocus
          maxLength={MAX_MY_TEMPLATE_NAME}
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
