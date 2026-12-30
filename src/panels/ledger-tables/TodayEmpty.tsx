// SPDX-License-Identifier: AGPL-3.0-only
import './today.css'

export function TodayEmpty({ reason, label, action }: { reason: string; label: string; action: () => void }) {
  return (
    <div className="kc-today-empty">
      <span>{reason}</span>
      <button type="button" onClick={action}>
        {label}
      </button>
    </div>
  )
}
