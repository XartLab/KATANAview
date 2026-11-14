// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { LedgerAction, Playbook } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { inputClass } from '../../ui/TextInput'
import { TextInput } from '../../ui/TextInput'
import type { LedgerOutcome } from '../../ledger/outcome'

// 新建 / 编辑剧本的对话框（照 ATAS X Playbooks 的新建窗，#232 实测：说明、Name、Emoji、Description、Cancel / Create）。
// 做在页面里，不另开窗口；保存走 ledgerAction（playbook.create / playbook.update），台账不收的（重名、名字空）把原因写在窗里。

export function PlaybookDialog({
  playbook,
  onClose,
  act,
}: {
  /** 编辑哪一个；null 是新建。 */
  playbook: Playbook | null
  onClose: () => void
  act: (action: LedgerAction) => LedgerOutcome
}) {
  const { t } = useLingui()
  const [icon, setIcon] = useState(playbook?.icon ?? '')
  const [name, setName] = useState(playbook?.name ?? '')
  const [description, setDescription] = useState(playbook?.description ?? '')
  const [error, setError] = useState<string | null>(null)
  const save = () => {
    const result = playbook
      ? act({ type: 'playbook.update', id: playbook.id, patch: { name, icon, description } })
      : act({ type: 'playbook.create', name, icon, description })
    if (result.ok) onClose()
    else setError(result.message)
  }
  return (
    <ConsoleDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={playbook ? t`编辑剧本` : t`新建剧本`}
      description={t`给交易剧本起名字、选一个图标、写几句说明。`}
      width={440}
      footer={
        <>
          <span className="k-spacer" />
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant="primary" onClick={save}>
            {playbook ? t`保存` : t`创建`}
          </Button>
        </>
      }
    >
      <form
        className="k-dlg-body kc-jr-form"
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <p className="kc-jr-form-note">
          {t`剧本是你自己的一套交易打法（突破、回踩……）。把成交归到剧本里，就能分别看每套打法的成绩。`}
        </p>
        <label>
          <span>{t`图标`}</span>
          <TextInput
            aria-label={t`图标`}
            className="kc-jr-icon-input"
            placeholder="🚀"
            maxLength={16}
            value={icon}
            onChange={(event) => setIcon(event.target.value)}
          />
        </label>
        <label>
          <span>{t`名称`}</span>
          <TextInput
            aria-label={t`名称`}
            autoFocus
            maxLength={64}
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setError(null)
            }}
          />
        </label>
        <label>
          <span>{t`说明`}</span>
          <textarea
            aria-label={t`说明`}
            className={inputClass({ multiline: true, className: 'kc-jr-textarea' })}
            maxLength={500}
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        {error && (
          <p className="kc-jr-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </ConsoleDialog>
  )
}
