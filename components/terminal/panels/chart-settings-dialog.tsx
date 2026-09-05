'use client'

// CERE-341：Chart Settings 七 tab 对话框（TapeDelta Chart Settings dialog 复刻，RENDERING-SPEC §2 主题默认）：
// Candles（16 套预设 + body / wick / border 分调 + ATAS 按 delta 着色 + 预览）/ Background（Dark · Light、14 套预设含渐变、
// 网格开关、水印）/ Text（三档字号 + Quick Size）/ Crosshair / Time Axis（时区）/ Price Axis（现价线、Session levels）/ Positions。
// 图表外观是整图设置：状态在 lib/chart-appearance-settings.ts 的订阅式 store（localStorage `chart_appearance_settings`），
// 所有 OFC 面板共用，本组件只是它的视图——改动即时 updateChartAppearance（预设展开 / Quick Size / Custom 判定在 lib），
// Reset = resetChartAppearance（回 RENDERING-SPEC §2 默认），Save 只关窗。壳（tab 列 / 焦点 / Esc / 背景点击）复用 settings-tab-dialog.tsx。
// 字段：boolean / select 走 settings-drawer.tsx 的 FieldRow；number 带 min / max / step；color = 色块 + hex 文本（可选字段允许清空 = 跟随）。

import { useMemo, useState, useSyncExternalStore, type ChangeEvent } from 'react'
import { isHexColor } from '@katana/ofc'
import {
  CHART_SETTINGS_TAB_META,
  CHART_SETTINGS_TABS,
  chartAppearanceSections,
  defaultChartAppearance,
  getChartAppearance,
  QUICK_SIZE_OPTIONS,
  quickSizeOf,
  resetChartAppearance,
  subscribeChartAppearance,
  updateChartAppearance,
  type ChartAppearanceFieldSpec,
  type ChartAppearancePatch,
  type ChartAppearanceSettings,
  type ChartAppearanceValue,
  type ChartSettingsTab,
  type QuickSize,
} from '@/lib/chart-appearance-settings'
import { FieldRow } from '../settings-drawer'
import { SettingsTabDialog } from './settings-tab-dialog'
import shell from './settings-tab-dialog.module.css'
import styles from './chart-settings-dialog.module.css'

const SSR_APPEARANCE = defaultChartAppearance()
const getServerSnapshot = () => SSR_APPEARANCE

/** 当前图表外观（所有面板共用；SSR 首帧 = 默认） */
export function useChartAppearance(): ChartAppearanceSettings {
  return useSyncExternalStore(subscribeChartAppearance, getChartAppearance, getServerSnapshot)
}

export function ChartSettingsDialog({
  onClose,
  initialTab = 'candles',
  watermarkText = 'SYMBOL · TF',
}: {
  onClose: () => void
  initialTab?: ChartSettingsTab
  /** 预览里的水印文案（宿主给 `SYMBOL · TF`） */
  watermarkText?: string
}) {
  const settings = useChartAppearance()
  const [tab, setTab] = useState<ChartSettingsTab>(initialTab)
  const sections = useMemo(() => chartAppearanceSections(tab), [tab])
  const values = settings as unknown as Record<string, ChartAppearanceValue>

  function change(patch: ChartAppearancePatch) {
    updateChartAppearance(patch)
  }

  return (
    <SettingsTabDialog
      title="Chart Settings"
      tabs={CHART_SETTINGS_TABS}
      tabMeta={CHART_SETTINGS_TAB_META}
      tab={tab}
      onTabChange={setTab}
      onReset={() => resetChartAppearance()}
      onClose={onClose}
      resetTitle="七个 tab 全部恢复主题默认（RENDERING-SPEC §2，立即生效）"
      closeLabel="关闭图表外观设置"
      tablistLabel="图表外观分类"
    >
      {tab === 'candles' && <CandlePreview s={settings} />}
      {tab === 'background' && <BackgroundPreview s={settings} watermarkText={watermarkText} />}
      {sections.map((section) => (
        <section key={section.group} className={shell.group} aria-label={section.group}>
          <h3 className={`${shell.groupTitle} md-typescale-label-medium`}>{section.group}</h3>
          <div className={shell.fields}>
            {section.fields.map((field) => (
              <Field key={field.key} field={field} settings={settings} values={values} onChange={change} />
            ))}
          </div>
        </section>
      ))}
      {tab === 'positions' && (
        <p className={`${styles.hint} md-typescale-body-small`} role="note">
          持仓 / 挂单线要等引擎接入 Positions 数据源才会画到图上；这里的选项已随 `chart_appearance_settings` 持久化，接入后直接生效。
        </p>
      )}
    </SettingsTabDialog>
  )
}

function Field({
  field,
  settings,
  values,
  onChange,
}: {
  field: ChartAppearanceFieldSpec
  settings: ChartAppearanceSettings
  values: Record<string, ChartAppearanceValue>
  onChange: (patch: ChartAppearancePatch) => void
}) {
  if (field.key === 'quickSize') {
    // Quick Size：当前三档字号匹配某档时选中它，否则显示"自定义"（选它不做事）
    const current = quickSizeOf(settings)
    const options = current ? [...QUICK_SIZE_OPTIONS] : [{ value: '', label: '— 自定义 —' }, ...QUICK_SIZE_OPTIONS]
    return (
      <FieldRow
        field={{ key: field.key, label: field.label, kind: 'select', default: 'm', options }}
        value={current ?? ''}
        onChange={(next) => {
          if (next !== '') onChange({ quickSize: next as QuickSize })
        }}
      />
    )
  }
  const key = field.key
  const value = values[key] ?? field.default
  if (field.kind === 'color') {
    return <ColorField label={field.label} value={String(value)} optional={field.optional} onChange={(next) => onChange({ [key]: next })} />
  }
  if (field.kind === 'number') {
    return (
      <label className="settings-field">
        <span className="md-typescale-body-small">{field.label}</span>
        <input
          type="number"
          min={field.min}
          max={field.max}
          step={field.step ?? 1}
          value={String(value)}
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            const n = Number(e.currentTarget.value)
            if (Number.isFinite(n)) onChange({ [key]: n })
          }}
        />
      </label>
    )
  }
  return (
    <FieldRow
      field={{ key, label: field.label, kind: field.kind, default: field.default, options: field.options ? [...field.options] : undefined }}
      value={value}
      onChange={(next) => onChange({ [key]: next })}
    />
  )
}

/** 颜色字段：原生色块 + hex 文本（#RRGGBB 才提交；optional 时可清空 = 跟随 body 色） */
function ColorField({ label, value, optional, onChange }: { label: string; value: string; optional?: boolean; onChange: (hex: string) => void }) {
  // 文本框的中间态（如 "#12"）只在 value 未变时保留：value 一变（提交 / 外部改动 / Reset）即显示新值，不用 effect 同步
  const [pending, setPending] = useState<{ base: string; text: string } | null>(null)
  const draft = pending && pending.base === value ? pending.text : value
  const setDraft = (text: string) => setPending({ base: value, text })
  const swatch = (value || '#000000').toLowerCase()
  return (
    <label className="settings-field">
      <span className="md-typescale-body-small">{label}</span>
      <span className={styles.colorField}>
        <input
          type="color"
          aria-label={`${label} 色块`}
          value={swatch}
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            const v = e.currentTarget.value.toUpperCase()
            if (isHexColor(v)) onChange(v)
          }}
        />
        <input
          type="text"
          aria-label={`${label} hex`}
          value={draft}
          placeholder={optional ? '跟随 body' : '#RRGGBB'}
          pattern="#[0-9a-fA-F]{6}"
          maxLength={7}
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            const v = e.currentTarget.value
            setDraft(v)
            if (isHexColor(v)) onChange(v.toUpperCase())
            else if (v === '' && optional) onChange('')
          }}
          onBlur={() => setPending(null)}
        />
        {optional && value === '' && <span className={styles.colorFollow}>跟随</span>}
        {optional && value !== '' && (
          <button type="button" className={styles.colorClear} aria-label={`清除 ${label}`} title="清除（跟随 body 色）" onClick={() => onChange('')}>
            <md-icon aria-hidden="true">close</md-icon>
          </button>
        )}
      </span>
    </label>
  )
}

/** Candles 预览：三根蜡烛（涨 / 跌 / 涨），body 填充 / wick 描边 / border 描边各取分调色（空 = 跟随 body） */
function CandlePreview({ s }: { s: ChartAppearanceSettings }) {
  const candles: Array<{ x: number; up: boolean; top: number; bodyTop: number; bodyH: number; bottom: number }> = [
    { x: 40, up: true, top: 12, bodyTop: 28, bodyH: 36, bottom: 80 },
    { x: 100, up: false, top: 8, bodyTop: 20, bodyH: 44, bottom: 84 },
    { x: 160, up: true, top: 18, bodyTop: 34, bodyH: 28, bottom: 76 },
  ]
  return (
    <div className={styles.preview} style={{ background: s.backgroundColor }} aria-label="蜡烛预览" role="img">
      <svg className={styles.previewSvg} viewBox="0 0 200 96" preserveAspectRatio="xMidYMid meet">
        {candles.map((c) => {
          const body = c.up ? s.candleUp : s.candleDown
          const wick = (c.up ? s.wickUp : s.wickDown) || body
          const border = (c.up ? s.borderUp : s.borderDown) || body
          return (
            <g key={c.x} data-side={c.up ? 'up' : 'down'}>
              <line data-role="wick" x1={c.x} y1={c.top} x2={c.x} y2={c.bottom} stroke={wick} strokeWidth={1.5} />
              <rect data-role="body" x={c.x - 9} y={c.bodyTop} width={18} height={c.bodyH} fill={body} fillOpacity={0.55} stroke={border} strokeWidth={1.5} />
            </g>
          )
        })}
      </svg>
    </div>
  )
}

/** Background 预览：底色 / 渐变 + 横竖网格线 + 轴文字色 + 水印 */
function BackgroundPreview({ s, watermarkText }: { s: ChartAppearanceSettings; watermarkText: string }) {
  const bg = s.backgroundGradient ? `linear-gradient(${s.backgroundColor}, ${s.backgroundGradientTo})` : s.backgroundColor
  const gridH = s.gridHVisible ? `repeating-linear-gradient(to bottom, transparent 0 23px, ${s.gridColor} 23px 24px)` : ''
  const gridV = s.gridVVisible ? `repeating-linear-gradient(to right, transparent 0 39px, ${s.gridColor} 39px 40px)` : ''
  const layers = [gridH, gridV].filter(Boolean).join(', ')
  return (
    <div className={styles.preview} style={{ background: bg }} aria-label="背景预览" role="img" data-gradient={s.backgroundGradient ? 'on' : 'off'}>
      {layers && <div style={{ position: 'absolute', inset: 0, backgroundImage: layers, opacity: 0.6 }} data-role="grid" />}
      {s.watermarkEnabled && (
        <div className={styles.previewWatermark} style={{ color: s.textColor, opacity: s.watermarkOpacity / 100 }} data-role="watermark">
          {watermarkText}
        </div>
      )}
      <span className={styles.previewText} style={{ color: s.textColor }} data-role="axis-text">
        12:00 · 100.00
      </span>
    </div>
  )
}
