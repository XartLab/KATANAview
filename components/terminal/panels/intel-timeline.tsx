'use client'

// PanelType: 'intel'
// PANEL_META: { label: '情报时间线', icon: 'history_toggle_off', w: 4, h: 12, minW: 3, minH: 8 }
// command: 'INTEL'
// category: 系统
// Symbol-free — unified feed of AI events / anomalies / announcements / ratings.

import { useMemo } from 'react'
import { generateIntelEvents, INTEL_TYPE_ICON, INTEL_TYPE_LABEL, type IntelEvent } from '@/lib/quant-data'
import { PanelShell } from '../panel-shell'
import styles from './intel-timeline.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

const IMPACT_CLASS: Record<IntelEvent['impact'], string> = {
  positive: 'value-up',
  negative: 'value-down',
  neutral: '',
}

const IMPACT_LABEL: Record<IntelEvent['impact'], string> = {
  positive: '利多',
  negative: '利空',
  neutral: '中性',
}

export function IntelTimelinePanel({ onClose }: { onClose?: () => void }) {
  const events = useMemo(() => generateIntelEvents(), [])

  return (
    <PanelShell
      icon="history_toggle_off"
      title="情报时间线"
      hint={`${events.length} 条事件`}
      onClose={onClose}
      bodyClassName={styles.body}
    >
      <ol className={styles.timeline}>
        {events.map((e: IntelEvent) => (
          <li key={e.id} className={styles.item}>
            <div className={`${styles.iconWrap} ${IMPACT_CLASS[e.impact]}`}>
              <md-icon aria-hidden="true">{INTEL_TYPE_ICON[e.type]}</md-icon>
            </div>
            <div className={styles.content}>
              <div className={styles.metaRow}>
                <span className={`${styles.typeTag} md-typescale-label-small`}>{INTEL_TYPE_LABEL[e.type]}</span>
                {e.symbol && <span className={`${styles.symbol} md-typescale-label-small`}>{e.symbol}</span>}
                <span className={`${styles.time} md-typescale-label-small`}>{e.time}</span>
              </div>
              <p className="md-typescale-body-small">{e.title}</p>
              <span className={`${styles.impactTag} md-typescale-label-small ${IMPACT_CLASS[e.impact]}`}>
                {IMPACT_LABEL[e.impact]}
              </span>
            </div>
          </li>
        ))}
      </ol>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const INTEL_TIMELINE_SPEC: PanelSpec<'intel'> = {
  type: 'intel',
  component: IntelTimelinePanel,
  meta: {
    label: '情报时间线',
    icon: 'history_toggle_off',
    w: 4,
    h: 12,
    minW: 3,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['INTEL'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
