'use client'

// CERE-340：Footprint Settings 四 tab 对话框（PRD footprint-panel.md §10 "设置对话框" / §11 设置项一览）。
// 对标 TapeDelta settings-01：左侧 tab 列（General / Detection / Display / Signals，图标 + 名），右侧按分组渲染字段，
// 底部 Reset（全部 schema 键回出厂默认）/ Save（只关窗）；Esc / 背景点击 / 右上 × 也关窗。
// 改动即时经 onChange 回调（宿主 merge 进 PanelInstance.config，effects 再 setOptions 推到引擎）——本组件不持有任何设置状态。
// 字段控件复用 settings-drawer.tsx 的 FieldRow；tab / 分组 / 文案由 lib/orderflow-chart-settings.ts 的纯函数推导，
// FieldSpec 契约与 schema 顺序不动。Cluster Search 五槽（每槽 10 个键）用增删行子表单：加一行 = 启用下一个空槽，
// 删一行 = 该槽十键回默认（槽号不重排，与引擎 `#n` 标签一致）。
// 样式只用 --md-sys-color-* 主题变量（orderflow-settings-dialog.module.css），不新增 npm 依赖。

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type { FieldSpec } from '@/lib/panel-spec'
import {
  CLUSTER_SEARCH_SLOTS,
  clusterSearchSlotDefaults,
  clusterSearchSlotOf,
  csKey,
  SETTINGS_TAB_META,
  SETTINGS_TABS,
  settingsFieldLabel,
  settingsTabSections,
  type ClusterSearchSlot,
  type SettingsTab,
  type SettingsValue,
} from '@/lib/orderflow-chart-settings'
import { FieldRow } from '../settings-drawer'
import styles from './orderflow-settings-dialog.module.css'

export type SettingsValues = Record<string, SettingsValue>

export function OrderflowSettingsDialog({
  schema,
  values,
  onChange,
  onClose,
  title = 'Footprint Settings',
  initialTab = 'general',
}: {
  schema: readonly FieldSpec[]
  /** 当前生效值（宿主已 readOrderflowChartSettings 归一）；缺键落回 FieldSpec.default */
  values: SettingsValues
  /** 即时回调：只带改动的键（宿主 merge 进 config） */
  onChange: (patch: SettingsValues) => void
  onClose: () => void
  title?: string
  initialTab?: SettingsTab
}) {
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const dialogRef = useRef<HTMLDivElement>(null)
  const baseId = useId()
  // 回调经 ref 读最新闭包：挂载期 effect 只跑一次，宿主传内联箭头也不会反复重挂 / 抢焦点
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  // 打开：焦点进对话框（当前 tab 按钮）；Esc 在 document 捕获期拦截（引擎 / 其它面板的键盘快捷键在开窗期间不响应）；
  // 关闭：焦点还给触发它的齿轮按钮
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      onCloseRef.current()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      previous?.focus()
    }
  }, [])

  const { sections, clusterSearch } = useMemo(() => settingsTabSections(schema, tab), [schema, tab])

  function reset() {
    const patch: SettingsValues = {}
    for (const f of schema) patch[f.key] = f.default
    onChange(patch)
  }

  function onTabKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const i = SETTINGS_TABS.indexOf(tab)
    const next = SETTINGS_TABS[(i + (e.key === 'ArrowDown' ? 1 : SETTINGS_TABS.length - 1)) % SETTINGS_TABS.length]
    setTab(next)
    // useId 的 id 含 ":" / "«"，走 getElementById 而不是选择器（jsdom 也没有 CSS.escape）
    document.getElementById(`${baseId}-tab-${next}`)?.focus()
  }

  const dialog = (
    <div
      className={`${styles.backdrop} no-drag`}
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCloseRef.current()
      }}
    >
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={`${baseId}-title`}>
        <header className={styles.header}>
          <span id={`${baseId}-title`} className={`${styles.title} md-typescale-title-small`}>
            {title}
          </span>
          <span className={`${styles.kicker} md-typescale-label-small`}>改动即时生效 · Save 只是关窗</span>
          <button type="button" className={styles.close} aria-label="关闭设置" onClick={onClose}>
            <md-icon aria-hidden="true">close</md-icon>
          </button>
        </header>
        <div className={styles.body}>
          <nav className={styles.tabs} role="tablist" aria-orientation="vertical" aria-label="设置分类">
            {SETTINGS_TABS.map((t) => {
              const meta = SETTINGS_TAB_META[t]
              const active = t === tab
              return (
                <button
                  key={t}
                  id={`${baseId}-tab-${t}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`${baseId}-panel-${t}`}
                  tabIndex={active ? 0 : -1}
                  title={meta.hint}
                  className={`${styles.tab}${active ? ` ${styles.tabActive}` : ''}`}
                  onClick={() => setTab(t)}
                  onKeyDown={onTabKeyDown}
                >
                  <md-icon aria-hidden="true">{meta.icon}</md-icon>
                  <span>{meta.label}</span>
                </button>
              )
            })}
          </nav>
          <div id={`${baseId}-panel-${tab}`} className={styles.content} role="tabpanel" aria-labelledby={`${baseId}-tab-${tab}`}>
            {sections.map((section) => (
              <section key={section.group} className={styles.group} aria-label={section.group}>
                <h3 className={`${styles.groupTitle} md-typescale-label-medium`}>{section.group}</h3>
                <div className={styles.fields}>
                  {section.fields.map((field) => (
                    <FieldRow
                      key={field.key}
                      field={{ ...field, label: settingsFieldLabel(field) }}
                      value={values[field.key] ?? field.default}
                      onChange={(next) => onChange({ [field.key]: next })}
                    />
                  ))}
                </div>
              </section>
            ))}
            {clusterSearch.length > 0 && <ClusterSearchEditor fields={clusterSearch} values={values} onChange={onChange} />}
          </div>
        </div>
        <footer className={styles.footer}>
          <button type="button" className={styles.btnQuiet} title="所有 tab 的设置项恢复出厂默认（立即生效）" onClick={reset}>
            Reset
          </button>
          <button type="button" className={styles.btnPrimary} title="关闭对话框（改动已即时生效）" onClick={onClose}>
            Save
          </button>
        </footer>
      </div>
    </div>
  )
  return createPortal(dialog, document.body)
}

/**
 * Cluster Search 规则列表（ATAS）：五槽 × 10 键的扁平 schema 在这里折成"行"。
 * 行 = 启用的槽；"添加规则" 启用第一个空槽；"删除" 把该槽十键回默认（停用）。槽内字段仍走 FieldRow。
 */
function ClusterSearchEditor({
  fields,
  values,
  onChange,
}: {
  fields: readonly FieldSpec[]
  values: SettingsValues
  onChange: (patch: SettingsValues) => void
}) {
  const bySlot = useMemo(() => {
    const m = new Map<ClusterSearchSlot, FieldSpec[]>()
    for (const f of fields) {
      const slot = clusterSearchSlotOf(f.key)
      if (slot === null) continue
      const list = m.get(slot)
      if (list) list.push(f)
      else m.set(slot, [f])
    }
    return m
  }, [fields])
  const enabledSlots = CLUSTER_SEARCH_SLOTS.filter((slot) => Boolean(values[csKey(slot, 'Enabled')] ?? false))
  const freeSlot = CLUSTER_SEARCH_SLOTS.find((slot) => !enabledSlots.includes(slot))

  return (
    <section className={styles.group} aria-label="Cluster Search">
      <div className={styles.groupHead}>
        <h3 className={`${styles.groupTitle} md-typescale-label-medium`}>Cluster Search</h3>
        <span className={`${styles.groupHint} md-typescale-label-small`}>
          ATAS 规则：任一条件 &gt; 0 才生效；命中档按规则色高亮，tooltip SIGNALS 列 `CS #n`（最多 {CLUSTER_SEARCH_SLOTS.length} 条）
        </span>
        <button
          type="button"
          className={styles.btnQuiet}
          aria-label="添加 Cluster Search 规则"
          disabled={freeSlot === undefined}
          onClick={() => {
            if (freeSlot !== undefined) onChange({ [csKey(freeSlot, 'Enabled')]: true })
          }}
        >
          <md-icon aria-hidden="true">add</md-icon>
          添加规则
        </button>
      </div>
      {enabledSlots.length === 0 && <p className={`${styles.empty} md-typescale-body-small`}>还没有规则。点「添加规则」新建一条。</p>}
      {enabledSlots.map((slot) => (
        <fieldset key={slot} className={styles.rule} aria-label={`Cluster Search #${slot}`}>
          <legend className={`${styles.ruleTitle} md-typescale-label-medium`}>规则 #{slot}</legend>
          <button
            type="button"
            className={styles.ruleRemove}
            aria-label={`删除 Cluster Search 规则 #${slot}`}
            title="删除（该槽恢复默认并停用）"
            onClick={() => onChange(clusterSearchSlotDefaults(slot))}
          >
            <md-icon aria-hidden="true">delete</md-icon>
          </button>
          <div className={styles.fields}>
            {(bySlot.get(slot) ?? [])
              .filter((f) => f.key !== csKey(slot, 'Enabled'))
              .map((field) => (
                <FieldRow
                  key={field.key}
                  field={{ ...field, label: settingsFieldLabel(field) }}
                  value={values[field.key] ?? field.default}
                  onChange={(next) => onChange({ [field.key]: next })}
                />
              ))}
          </div>
        </fieldset>
      ))}
    </section>
  )
}
