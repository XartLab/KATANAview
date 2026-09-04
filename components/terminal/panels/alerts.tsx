'use client'

import { useState } from 'react'
import { INITIAL_ALERTS, type Alert } from '@/lib/terminal-data'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

export function AlertsPanel({ onClose }: { onClose?: () => void }) {
  const [alerts, setAlerts] = useState<Alert[]>(INITIAL_ALERTS)

  const toggle = (id: string) =>
    setAlerts((prev: Alert[]) =>
      prev.map((a: Alert) =>
        a.id === id
          ? { ...a, status: a.status === 'active' ? 'triggered' : 'active' }
          : a,
      ),
    )

  const activeCount = alerts.filter((a: Alert) => a.status === 'active').length

  return (
    <PanelShell
      icon="notifications_active"
      title="告警 ALRT"
      hint={`${activeCount} 条生效`}
      onClose={onClose}
      bodyClassName="alerts-body"
    >
      <div className="alerts-scroll">
        {alerts.map((a: Alert) => (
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

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const ALERTS_SPEC: PanelSpec<'alerts'> = {
  type: 'alerts',
  component: AlertsPanel,
  meta: {
    label: '告警',
    icon: 'notifications_active',
    w: 6,
    h: 7,
    minW: 3,
    minH: 4,
    lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' },
  },
  commands: ['ALRT'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
