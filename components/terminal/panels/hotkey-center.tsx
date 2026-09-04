'use client'

// 热键中心（Hotkey Center）面板 —— issue #20。
// 对齐 docs/atas-reference/hotkeys-riskgate.md 交互枚举 3："打开 Settings → Hot Keys →
// 呈现分类 tab，每个 tab 内是动作名称 + 当前绑定键位 + 修改按钮的列表"。
// v1：只读展示 + 搜索 + 冲突高亮（结构完整，键位修改走 HotkeyRegistry.rebind，UI 提供
// 一个最小的"输入新键位"交互，不做完整的"按下新键位捕获"弹窗——那属于视觉细节，
// 文档"文档没有的"一节已标注为需人工确认，此处先把可编程的注册表功能打通）。

import { useMemo, useState, type ChangeEvent } from 'react'
import { HotkeyRegistry, type HotkeyBinding, type HotkeyCategory, type HotkeyConflict } from '@/lib/hotkey-registry'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

const CATEGORY_LABELS: Record<HotkeyCategory, string> = {
  global: '全局 Global',
  trading: '交易 Trading',
  charting: '图表 Charting',
  smartDom: 'Smart DOM',
  screenshot: '截图 Screenshot',
}

const CATEGORY_ORDER: HotkeyCategory[] = ['global', 'trading', 'charting', 'smartDom', 'screenshot']

function keyLabel(key: string | null): string {
  if (key == null) return '<未绑定>'
  if (key === ' ') return 'Space'
  return key
}

export function HotkeyCenterPanel({
  registry,
  onRebind,
  onClose,
}: {
  registry: HotkeyRegistry
  onRebind?: (id: string, newKey: string | null) => void
  onClose?: () => void
}) {
  const [query, setQuery] = useState('')
  const [activeTab, setActiveTab] = useState<HotkeyCategory | 'all'>('all')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [conflictNotice, setConflictNotice] = useState<string | null>(null)

  const conflicts = useMemo(() => registry.findConflicts(), [registry])
  const conflictedIds = useMemo(() => new Set(conflicts.flatMap((c: HotkeyConflict) => c.ids)), [conflicts])

  const bindings = useMemo(() => {
    let list = registry.all()
    if (activeTab !== 'all') list = list.filter((b) => b.category === activeTab)
    const q = query.trim().toUpperCase()
    if (q) {
      list = list.filter(
        (b) => b.label.toUpperCase().includes(q) || (b.key ?? '').toUpperCase().includes(q) || b.id.toUpperCase().includes(q),
      )
    }
    return [...list].sort((a, b) => a.label.localeCompare(b.label, 'zh'))
  }, [registry, activeTab, query])

  function startEdit(b: HotkeyBinding) {
    setEditingId(b.id)
    setEditValue(b.key ?? '')
    setConflictNotice(null)
  }

  function commitEdit(id: string) {
    const newKey = editValue.trim() === '' ? null : editValue.trim()
    const result = registry.rebind(id, newKey)
    if (!result.ok) {
      const occupant = registry.get(result.conflictWith)
      setConflictNotice(`键位冲突：已被「${occupant?.label ?? result.conflictWith}」占用，未保存`)
      return
    }
    onRebind?.(id, newKey)
    setEditingId(null)
    setConflictNotice(null)
  }

  return (
    <PanelShell
      icon="keyboard"
      title="热键中心 Hotkey Center"
      hint={`${registry.all().length} 项 · ${conflicts.length} 冲突`}
      onClose={onClose}
      bodyClassName="hotkey-center-body"
    >
      <div className="hotkey-center-toolbar no-drag">
        <input
          type="text"
          className="hotkey-search"
          placeholder="搜索热键（名称/键位）"
          value={query}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)}
          aria-label="搜索热键"
        />
      </div>

      <div className="hotkey-tabs no-drag" role="tablist" aria-label="热键分类">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'all'}
          className={`hotkey-tab${activeTab === 'all' ? ' is-active' : ''}`}
          onClick={() => setActiveTab('all')}
        >
          全部
        </button>
        {CATEGORY_ORDER.map((cat) => (
          <button
            key={cat}
            type="button"
            role="tab"
            aria-selected={activeTab === cat}
            className={`hotkey-tab${activeTab === cat ? ' is-active' : ''}`}
            onClick={() => setActiveTab(cat)}
          >
            {CATEGORY_LABELS[cat]}
          </button>
        ))}
      </div>

      {conflicts.length > 0 && (
        <div className="hotkey-conflict-banner no-drag" role="alert">
          <md-icon aria-hidden="true">warning</md-icon>
          <span>
            检测到 {conflicts.length} 处键位冲突：
            {conflicts.map((c: HotkeyConflict) => `「${keyLabel(c.key)}」×${c.ids.length}`).join('、')}
          </span>
        </div>
      )}

      {conflictNotice && (
        <div className="hotkey-conflict-notice no-drag" role="alert">
          <md-icon aria-hidden="true">error</md-icon>
          <span>{conflictNotice}</span>
        </div>
      )}

      <div className="hotkey-list no-drag" role="list">
        {bindings.map((b: HotkeyBinding) => (
          <div key={b.id} className={`hotkey-row${conflictedIds.has(b.id) ? ' is-conflicted' : ''}`} role="listitem">
            <span className="hotkey-row-category md-typescale-label-small">{CATEGORY_LABELS[b.category]}</span>
            <span className="hotkey-row-label md-typescale-body-medium">{b.label}</span>
            {editingId === b.id ? (
              <div className="hotkey-edit-inline">
                <input
                  type="text"
                  className="hotkey-edit-input"
                  value={editValue}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setEditValue(e.target.value)}
                  aria-label={`修改「${b.label}」的键位`}
                  autoFocus
                />
                <button type="button" className="hotkey-edit-save" onClick={() => commitEdit(b.id)}>
                  保存
                </button>
                <button type="button" className="hotkey-edit-cancel" onClick={() => setEditingId(null)}>
                  取消
                </button>
              </div>
            ) : (
              <>
                <kbd className={`hotkey-row-key${b.key == null ? ' is-unbound' : ''}`}>{keyLabel(b.key)}</kbd>
                {onRebind && (
                  <button type="button" className="hotkey-row-edit-btn" onClick={() => startEdit(b)} aria-label={`修改「${b.label}」`}>
                    <md-icon aria-hidden="true">edit</md-icon>
                  </button>
                )}
              </>
            )}
          </div>
        ))}
        {bindings.length === 0 && (
          <div className="hotkey-empty md-typescale-body-medium">未找到匹配的热键</div>
        )}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance。
// 面板本身不持有 HotkeyRegistry 状态——registry 作为 prop 由上层（terminal.tsx）传入，
// 与其余面板消费全局 quote/context 的方式一致，不自建第二份数据源。
export const HOTKEY_CENTER_SPEC: PanelSpec<'hotkeys'> = {
  type: 'hotkeys',
  component: HotkeyCenterPanel,
  meta: {
    label: '热键中心 Hotkey Center',
    icon: 'keyboard',
    w: 5,
    h: 14,
    minW: 4,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' },
  },
  commands: ['HKEYS', 'HOTKEYS'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
