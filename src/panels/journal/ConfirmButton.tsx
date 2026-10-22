// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type ReactNode } from 'react'
import { Button } from '../../ui/Button'

// 删除这类不能撤回的动作：第一下按钮变成「确认删除？」，再点才做；移开焦点就恢复。台账里的记录是用户敲进去的，误点一下不能就没了。

export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  children,
}: {
  label: string
  confirmLabel: string
  onConfirm: () => void
  children?: ReactNode
}) {
  const [asking, setAsking] = useState(false)
  return (
    <Button
      size="sm"
      variant={asking ? 'danger' : undefined}
      aria-label={asking ? confirmLabel : label}
      title={asking ? confirmLabel : label}
      onClick={() => {
        if (asking) {
          setAsking(false)
          onConfirm()
        } else setAsking(true)
      }}
      onBlur={() => setAsking(false)}
    >
      {asking ? confirmLabel : (children ?? label)}
    </Button>
  )
}
