'use client'

import { useState } from 'react'
import { INITIAL_ALERTS, type Alert } from '@/lib/terminal-data'
import { PanelShell } from '../panel-shell'

export function AlertsPanel({ onClose }: { onClose?: () => void }) {
  const [alerts, setAlerts] = useState<Alert[]>(INITIAL_ALERTS)

  const toggle = (id: string) =>
    setAlerts((prev) =>
      prev.map((a) =>
        a.id === id
          ? { ...a, status: a.status === 'active' ? 'triggered' : 'active' }
          : a,
      ),
    )

  const activeCount = alerts.filter((a) => a.status === 'active').length

  return (
    <PanelShell
      icon="notifications_active"
      title="告警 ALRT"
      hint={`${activeCount} 条生效`}
      onClose={onClose}
      bodyClassName="alerts-body"
    >
      <div className="alerts-scroll">
        {alerts.map((a) => (
          <div key={a.id} className="alert-item">
            <div className="alert-main">
              <span className="alert-symbol md-typescale-label-large">{a.symbol}</span>
              <span className="alert-cond md-typescale-body-small">{a.condition}</span>
              <span className="alert-channel md-typescale-label-small">{a.channel}</span>
            </div>
            <button
              type="button"
              className={`alert-status no-drag status-${a.status}`}
              onClick={() => toggle(a.id)}
            >
              {a.status === 'active' ? '监控中' : '已触发'}
            </button>
          </div>
        ))}
      </div>
    </PanelShell>
  )
}
