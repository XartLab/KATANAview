// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import './today.css'

export function TodayEmpty({ reason, label, action }: { reason: string; label: string; action: () => void }) {
  return (
    <div className="kc-today-empty">
      <span>{reason}</span>
      <Button variant="ghost" size="sm" onClick={action}>
        {label}
      </Button>
    </div>
  )
}
