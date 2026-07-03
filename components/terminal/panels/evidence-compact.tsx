'use client'

// PanelType: 'evidence'
// PANEL_META 建议: evidence: { label: 'Run Evidence', icon: 'verified', w: 4, h: 8, minW: 3, minH: 5 }
// COMMAND_PANELS 建议: EVID: 'evidence'
// 分类: 系统
// symbol-free —— Run Evidence 紧凑面板：审计追踪（AUDIT tone），
// source_sequence 直接订阅 kd-feed 的 live seq，其余字段为固定 fixture 元数据占位，
// S1 换真源时这些字段改由 Evidence Pack API 提供，UI 结构不变。

import { useEffect, useState } from 'react'
import { getFeedStatus, subscribeFeedStatus } from '@/lib/kd-feed'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

export function EvidenceCompactPanel({
  runId,
  onClose,
}: {
  runId?: string
  onClose?: () => void
}) {
  const [seq, setSeq] = useState<number>(() => getFeedStatus().seq)

  useEffect(() => {
    return subscribeFeedStatus((s) => setSeq(s.seq))
  }, [])

  const rows: { label: string; value: string }[] = [
    { label: 'run_id', value: runId || 'demo-run-001' },
    { label: 'data_version', value: 'fixture-v0' },
    { label: 'source_sequence', value: String(seq) },
    { label: 'strategy_version', value: 'ma_cross@v0' },
    { label: 'quality', value: 'FIXTURE · VERIFIED' },
  ]

  return (
    <PanelShell
      icon="verified"
      title="Run Evidence"
      hint="AUDIT"
      onClose={onClose}
      bodyClassName="kd-evidence-body"
    >
      <div className="kd-evidence-list">
        {rows.map((r) => (
          <div key={r.label} className="kd-evidence-row">
            <span className="kd-evidence-label md-typescale-label-small">{r.label}</span>
            <span className="kd-evidence-value md-typescale-body-medium num">{r.value}</span>
          </div>
        ))}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const EVIDENCE_COMPACT_SPEC: PanelSpec<'evidence'> = {
  type: 'evidence',
  component: EvidenceCompactPanel,
  meta: {
    label: 'Run Evidence',
    icon: 'verified',
    w: 4,
    h: 8,
    minW: 3,
    minH: 5,
    lane: { tier: 'AUDIT', transport: 'local', mode: 'FIXTURE' },
  },
  commands: ['EVID'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
