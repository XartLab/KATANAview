'use client'

// CERE-340：Footprint Settings 四 tab 对话框（PRD footprint-panel.md §10 "设置对话框" / §11 设置项一览）。
// 对标 TapeDelta settings-01：左侧 tab 列（General / Detection / Display / Signals，图标 + 名），右侧按分组渲染字段，
// 底部 Reset（全部 schema 键回出厂默认）/ Save（只关窗）；Esc / 背景点击 / 右上 × 也关窗。
// 改动即时经 onChange 回调（宿主 merge 进 PanelInstance.config，effects 再 setOptions 推到引擎）——本组件不持有任何设置状态。
// 对话框壳（tab 列 / 焦点 / Esc / 背景点击 / Reset · Save 栏）自 CERE-341 起在 settings-tab-dialog.tsx，与 Chart Settings 共用；
// 字段控件复用 settings-drawer.tsx 的 FieldRow；tab / 分组 / 文案由 lib/orderflow-chart-settings.ts 的纯函数推导，
// FieldSpec 契约与 schema 顺序不动。Cluster Search 五槽（每槽 10 个键）用增删行子表单：加一行 = 启用下一个空槽，
// 删一行 = 该槽十键回默认（槽号不重排，与引擎 `#n` 标签一致）。

import { useMemo, useState } from 'react'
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
import { SettingsTabDialog } from './settings-tab-dialog'
import styles from './settings-tab-dialog.module.css'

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
  const { sections, clusterSearch } = useMemo(() => settingsTabSections(schema, tab), [schema, tab])

  function reset() {
    const patch: SettingsValues = {}
    for (const f of schema) patch[f.key] = f.default
    onChange(patch)
  }

  return (
    <SettingsTabDialog title={title} tabs={SETTINGS_TABS} tabMeta={SETTINGS_TAB_META} tab={tab} onTabChange={setTab} onReset={reset} onClose={onClose}>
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
    </SettingsTabDialog>
  )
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
