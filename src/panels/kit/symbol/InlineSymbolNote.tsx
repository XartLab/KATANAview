// SPDX-License-Identifier: AGPL-3.0-only
import { SymbolNote } from '@katana-ui/react/quotes'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { usePanelHost } from '../host'
import { MAX_NOTE_LENGTH } from './symbol-notes'

// 自选与详情共用同一份偏好。合并行的代表市场会随行情变化，只预览，和右键菜单一样不允许直接写。
export function InlineSymbolNote({
  symbol,
  value,
  label,
  readOnly,
}: {
  symbol: string
  value: string | undefined
  label: string
  readOnly?: boolean
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const [failure, setFailure] = useState<{ text: string; message: string } | null>(null)
  const save = (text: string) => {
    const result = host.setSymbolNote(symbol, text)
    setFailure(result.ok ? null : { text, message: result.message })
  }
  return (
    <SymbolNote
      title={failure ? <span role="alert">{failure.message}</span> : symbol}
      value={failure?.text ?? value ?? ''}
      onValueChange={readOnly ? undefined : save}
      maxLength={MAX_NOTE_LENGTH}
      labels={{
        note: label,
        add: t`写笔记`,
        edit: t`编辑`,
        save: t`保存`,
        cancel: t`取消`,
        placeholder: t`清空再存就删掉。`,
      }}
    />
  )
}
