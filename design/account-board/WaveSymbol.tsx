// SPDX-License-Identifier: AGPL-3.0-only
// 改自 XartLab/KatanaUI v0.8.0 的 packages/react/gallery/usage/ 下的
// SequenceNavUsage、FreshnessBadgeUsage、SymbolNoteUsage（MIT，见 LICENSE-katanaui，2026-12-23 读取）。
import { useState } from 'react'
import { createStore, useSelector } from '@tanstack/react-store'
import { FreshnessBadge, SequenceNav, useNow } from '@katana-ui/react'
import { SymbolNote } from '@katana-ui/react/quotes'

// 两块画板各有一个 React 根，选择和笔记只在当前白板页面内共享。
const symbols = ['AAPL', 'MSFT', 'NVDA', 'TSLA']
const position = createStore(2)
const notes = createStore<Record<string, string>>({ MSFT: '盘后查看财报。' })
const status = { live: '刚刷新', delayed: '已延迟', stalled: '已停更' }

function FreshnessExample() {
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now())
  const now = useNow()
  const ageS = Math.max(0, Math.floor((now - refreshedAt) / 1000))
  // 5 秒、60 秒沿用 FreshnessBadgeUsage 的演示分界。
  const state = ageS < 5 ? 'live' : ageS < 60 ? 'delayed' : 'stalled'
  return (
    <FreshnessBadge
      state={state}
      status={status[state]}
      reading={`${ageS} 秒前`}
      details={[
        { label: '来源', value: '白板计时' },
        { label: '刷新方式', value: '手动' },
      ]}
      onReload={() => setRefreshedAt(Date.now())}
      reloadHint="点击刷新"
    />
  )
}

function NoteExample() {
  const symbol = symbols[useSelector(position) - 1]!
  const note = useSelector(notes, (values) => values[symbol] ?? '')
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <b>{symbol}</b>
      <SymbolNote
        key={symbol}
        title={symbol}
        value={note}
        onValueChange={(value) => notes.setState((values) => ({ ...values, [symbol]: value }))}
        labels={{ note: '品种笔记', add: '添加笔记', edit: '编辑', save: '保存', cancel: '取消' }}
      />
    </span>
  )
}

function SequenceExample() {
  const current = useSelector(position)
  return (
    <div style={{ width: 280 }}>
      <SequenceNav
        name="自选"
        position={current}
        total={symbols.length}
        onChange={(at) => position.setState(() => at)}
        labels={{
          nav: '切换自选品种',
          previous: '上一个品种',
          next: '下一个品种',
          count: (at, total) => (at === null ? `– / ${total}` : `${symbols[at - 1]} · ${at} / ${total}`),
        }}
      />
    </div>
  )
}

export function WaveSymbol({ id }: { id: string }) {
  if (id === 'wave-sequence') return <SequenceExample />
  if (id === 'wave-freshness') return <FreshnessExample />
  if (id === 'wave-note') return <NoteExample />
  return null
}
