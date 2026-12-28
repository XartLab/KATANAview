// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState, type ReactNode } from 'react'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/TextInput'

// 填秘密的文本框（渠道地址、签名密钥、邮件授权码）：默认打点，旁边一个「显示」切换。从 Channels.tsx 挪出来给邮件表单共用（#3089）。

export function SecretInput({
  value,
  onValue,
  placeholder,
  lead,
  label,
  disabled,
}: {
  value: string
  onValue: (value: string) => void
  placeholder?: string
  lead?: ReactNode
  /** 文本框的可读名字（外面没有包 <label> 时给）。 */
  label?: string
  disabled?: boolean
}) {
  const { t } = useLingui()
  const [shown, setShown] = useState(false)
  return (
    <span className="kc-mon-secret">
      {lead}
      <TextInput
        type={shown ? 'text' : 'password'}
        autoComplete="off"
        aria-label={label}
        disabled={disabled}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onValue(event.target.value)}
      />
      <Button size="sm" type="button" onClick={() => setShown(!shown)}>
        {shown ? t`隐藏` : t`显示`}
      </Button>
    </span>
  )
}
