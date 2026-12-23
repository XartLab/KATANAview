// SPDX-License-Identifier: AGPL-3.0-only
// 改自 XartLab/KatanaUI v0.8.0 的 packages/react/gallery/usage/ 下的
// SequenceNavUsage、FreshnessBadgeUsage、SymbolNoteUsage（MIT，见 LICENSE-katanaui，2026-12-23 读取）。
import { useEffect, useRef, useState } from 'react'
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
  const host = useRef<HTMLSpanElement>(null)
  // 白板的平移和缩放都通过 transform 实现。Chromium 计算顶层浮窗的锚点时会丢掉这两层变换。
  // 把图标的屏幕坐标交给画布外的 CSS 锚点，弹窗仍由 SymbolNote 自己定位、翻边和关闭。
  useEffect(() => {
    const container = host.current!
    const world = container.closest('.tc-world')
    const item = container.closest('.tc-item')
    if (!world || !item || !CSS.supports('position-area', 'block-end')) return
    const anchor = document.createElement('span')
    anchor.className = 'wave-note-anchor'
    document.body.prepend(anchor)
    const place = () => {
      const icon = container.querySelector('button')
      if (!icon) return
      const { left, top, width, height } = icon.getBoundingClientRect()
      Object.assign(anchor.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' })
    }
    const camera = new MutationObserver(place)
    const toggle = (event: Event) => {
      camera.disconnect()
      if ((event as ToggleEvent).newState !== 'open') return
      place()
      for (const target of [world, item]) camera.observe(target, { attributeFilter: ['style'] })
    }
    container.addEventListener('beforetoggle', toggle, true)
    return () => {
      camera.disconnect()
      container.removeEventListener('beforetoggle', toggle, true)
      anchor.remove()
    }
  }, [symbol])
  return (
    <span ref={host} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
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
