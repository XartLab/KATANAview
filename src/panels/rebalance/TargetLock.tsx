// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { Lock, LockOpen } from 'lucide-react'
import type { ActionResult } from '../kit/types'

// 锁住这一项的目标权重：拖别的行改权重时它不动，它自己也不能拖（输入框照样能敲）。点击不冒到表上（表是 ARIA grid，点一行会换图）。

export function TargetLock({
  locked,
  label,
  onToggle,
}: {
  locked: boolean
  label: string
  onToggle: (locked: boolean) => ActionResult
}) {
  const { t } = useLingui()
  return (
    <Button
      variant="icon"
      size="icon"
      className={`kc-rb-lock${locked ? ' is-locked' : ''}`}
      aria-label={label}
      aria-pressed={locked}
      title={
        locked
          ? t({ message: '已锁：拖其他行时这一行不动；点一下解锁', context: 'tooltip' })
          : t({ message: '锁住：拖其他行改权重时这一行不动', context: 'tooltip' })
      }
      onClick={(event) => {
        event.stopPropagation()
        onToggle(!locked)
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {locked ? <Lock aria-hidden="true" /> : <LockOpen aria-hidden="true" />}
    </Button>
  )
}
