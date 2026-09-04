'use client'

import { type FormEvent, useEffect, useState } from 'react'
import { dataClearConfirmation } from '@/lib/data-management'
import type { DataAction, DataPreferences, DataSchemaField, DataSchemaTable } from '@/lib/data-management-client'
import { ConfirmDialog, Metric } from './data-management-primitives'

type LoadState = 'loading' | 'available' | 'partial' | 'unavailable'
type ActionType = DataAction['type']

const SCHEMA_TABLES: Array<[DataSchemaTable, string]> = [
  ['instruments', '个股维表'],
  ['daily', '日 K'],
  ['adj_factor', '除权因子'],
  ['enriched', 'Enriched'],
  ['minute', '分钟 K'],
  ['index_daily', '指数日 K'],
  ['etf_daily', 'ETF 日 K'],
]

function preferenceBoolean(preferences: DataPreferences | null, key: string, fallback = false) {
  return typeof preferences?.[key] === 'boolean' ? preferences[key] as boolean : fallback
}

function preferenceNumber(preferences: DataPreferences | null, key: string, fallback: number) {
  return typeof preferences?.[key] === 'number' ? preferences[key] as number : fallback
}

export function AdvancedOperations({
  preferences,
  pending,
  loadState,
  onExecute,
  onSchema,
}: {
  preferences: DataPreferences | null
  pending: ActionType | null
  loadState: LoadState
  onExecute: (action: DataAction, message: string) => Promise<boolean>
  onSchema: (table: DataSchemaTable) => Promise<DataSchemaField[]>
}) {
  const unavailable = loadState === 'unavailable'
  const [minuteEnabled, setMinuteEnabled] = useState(false)
  const [minuteDays, setMinuteDays] = useState(5)
  const [segmentDays, setSegmentDays] = useState(5)
  const [minuteSyncDays, setMinuteSyncDays] = useState(1)
  const [minuteExtend, setMinuteExtend] = useState(false)
  const [indexDays, setIndexDays] = useState(30)
  const [enrichedBatch, setEnrichedBatch] = useState(1000)
  const [indexBatch, setIndexBatch] = useState(100)
  const [regimeEnabled, setRegimeEnabled] = useState(false)
  const [regimeBatch, setRegimeBatch] = useState(60)
  const [regimeWarmup, setRegimeWarmup] = useState(45)
  const [schemaTable, setSchemaTable] = useState<DataSchemaTable>('instruments')
  const [schema, setSchema] = useState<DataSchemaField[]>([])
  const [schemaLoading, setSchemaLoading] = useState(false)
  const [clearMinuteOpen, setClearMinuteOpen] = useState(false)
  const [clearPhrase, setClearPhrase] = useState('')

  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setMinuteEnabled(preferenceBoolean(preferences, 'minute_sync_enabled'))
      setMinuteDays(preferenceNumber(preferences, 'minute_sync_days', 5))
      setSegmentDays(preferenceNumber(preferences, 'minute_sync_segment_days', 5))
      setEnrichedBatch(preferenceNumber(preferences, 'enriched_batch_size', 1000))
      setIndexBatch(preferenceNumber(preferences, 'index_daily_batch_size', 100))
      setRegimeEnabled(preferenceBoolean(preferences, 'pipeline_regime_enabled'))
      setRegimeBatch(preferenceNumber(preferences, 'regime_batch_days', 60))
      setRegimeWarmup(preferenceNumber(preferences, 'regime_warmup_days', 45))
    })
    return () => {
      active = false
    }
  }, [preferences])

  async function loadSchema() {
    setSchemaLoading(true)
    try {
      setSchema(await onSchema(schemaTable))
    } finally {
      setSchemaLoading(false)
    }
  }

  return (
    <div className="dm-advanced-operations">
      <div className="dm-advanced-grid">
        <div className="dm-advanced-row"><div className="dm-field-copy"><strong>实时状态刷新</strong><span>重新读取实时行情服务状态。</span></div><button className="dm-button dm-button--quiet" type="button" disabled={pending === 'refreshIntraday' || unavailable} onClick={() => void onExecute({ type: 'refreshIntraday' }, '实时状态刷新已提交')}>刷新实时状态</button></div>
        <form className="dm-advanced-row" onSubmit={(event: FormEvent) => { event.preventDefault(); void onExecute({ type: 'setMinuteSync', enabled: minuteEnabled, days: minuteDays, segmentDays }, '分钟线偏好已保存') }}><div className="dm-field-copy"><strong>分钟线同步</strong><span>控制分钟线同步开关、天数和分段天数。</span></div><div className="dm-advanced-controls"><label className="dm-check"><input type="checkbox" checked={minuteEnabled} onChange={(event) => setMinuteEnabled(event.currentTarget.checked)} /><span>启用</span></label><label className="dm-dialog-inline-field"><span>天数</span><input type="number" min="1" max="30" value={minuteDays} onChange={(event) => setMinuteDays(event.currentTarget.valueAsNumber)} /></label><label className="dm-dialog-inline-field"><span>分段</span><input type="number" min="5" max="30" value={segmentDays} onChange={(event) => setSegmentDays(event.currentTarget.valueAsNumber)} /></label><button className="dm-button dm-button--quiet" type="submit" disabled={pending === 'setMinuteSync' || unavailable}>保存</button></div></form>
        <div className="dm-advanced-row"><div className="dm-field-copy"><strong>分钟线同步 / 清除</strong><span>仅对分钟线数据执行，不影响日线和扩展数据。</span></div><div className="dm-advanced-controls"><label className="dm-dialog-inline-field"><span>天数</span><input type="number" min="1" max="365" value={minuteSyncDays} onChange={(event) => setMinuteSyncDays(event.currentTarget.valueAsNumber)} /></label><label className="dm-check"><input type="checkbox" checked={minuteExtend} onChange={(event) => setMinuteExtend(event.currentTarget.checked)} /><span>扩展</span></label><button className="dm-button dm-button--quiet" type="button" disabled={pending === 'syncMinute' || unavailable} onClick={() => void onExecute({ type: 'syncMinute', days: minuteSyncDays, extend: minuteExtend }, '分钟线同步已提交')}>开始同步</button><button className="dm-button dm-button--danger" type="button" onClick={() => setClearMinuteOpen(true)} disabled={unavailable}>清除分钟线</button></div></div>
        <div className="dm-advanced-row"><div className="dm-field-copy"><strong>指数数据</strong><span>同步指数维表或指定范围的指数日 K。</span></div><div className="dm-advanced-controls"><button className="dm-button dm-button--quiet" type="button" disabled={pending === 'syncIndexInstruments' || unavailable} onClick={() => void onExecute({ type: 'syncIndexInstruments' }, '指数维表同步已提交')}>同步维表</button><label className="dm-dialog-inline-field"><span>天数</span><input type="number" min="1" max="3650" value={indexDays} onChange={(event) => setIndexDays(event.currentTarget.valueAsNumber)} /></label><button className="dm-button dm-button--quiet" type="button" disabled={pending === 'syncIndexDaily' || unavailable} onClick={() => void onExecute({ type: 'syncIndexDaily', days: indexDays }, '指数日 K 同步已提交')}>同步日 K</button></div></div>
        <div className="dm-advanced-row"><div className="dm-field-copy"><strong>批处理参数</strong><span>调整 Enriched 与指数日 K 的批量大小。</span></div><div className="dm-advanced-controls"><label className="dm-dialog-inline-field"><span>Enriched</span><input type="number" min="1" max="10000" value={enrichedBatch} onChange={(event) => setEnrichedBatch(event.currentTarget.valueAsNumber)} /></label><button className="dm-button dm-button--quiet" type="button" disabled={pending === 'setEnrichedBatchSize' || unavailable} onClick={() => void onExecute({ type: 'setEnrichedBatchSize', size: enrichedBatch }, 'Enriched 批处理大小已保存')}>保存</button><label className="dm-dialog-inline-field"><span>指数</span><input type="number" min="1" max="10000" value={indexBatch} onChange={(event) => setIndexBatch(event.currentTarget.valueAsNumber)} /></label><button className="dm-button dm-button--quiet" type="button" disabled={pending === 'setIndexDailyBatchSize' || unavailable} onClick={() => void onExecute({ type: 'setIndexDailyBatchSize', size: indexBatch }, '指数批处理大小已保存')}>保存</button></div></div>
        <form className="dm-advanced-row" onSubmit={(event: FormEvent) => { event.preventDefault(); void onExecute({ type: 'setPipelineRegime', enabled: regimeEnabled }, '市场环境计算偏好已保存') }}><div className="dm-field-copy"><strong>市场环境计算</strong><span>控制本地市场环境计算及其批处理参数。</span></div><div className="dm-advanced-controls"><label className="dm-check"><input type="checkbox" checked={regimeEnabled} onChange={(event) => setRegimeEnabled(event.currentTarget.checked)} /><span>启用</span></label><label className="dm-dialog-inline-field"><span>批处理</span><input type="number" min="25" max="500" value={regimeBatch} onChange={(event) => setRegimeBatch(event.currentTarget.valueAsNumber)} /></label><label className="dm-dialog-inline-field"><span>预热</span><input type="number" min="35" max="90" value={regimeWarmup} onChange={(event) => setRegimeWarmup(event.currentTarget.valueAsNumber)} /></label><button className="dm-button dm-button--quiet" type="submit" disabled={pending === 'setPipelineRegime' || unavailable}>保存</button><button className="dm-button dm-button--quiet" type="button" disabled={pending === 'setRegimeBatch' || unavailable} onClick={() => void onExecute({ type: 'setRegimeBatch', batchDays: regimeBatch, warmupDays: regimeWarmup }, '市场环境批处理参数已保存')}>保存批处理</button></div></form>
      </div>
      <div className="dm-schema-tools"><label className="dm-dialog-inline-field"><span>字段说明</span><select value={schemaTable} onChange={(event) => setSchemaTable(event.currentTarget.value as DataSchemaTable)}>{SCHEMA_TABLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><button className="dm-button dm-button--quiet" type="button" disabled={schemaLoading} onClick={() => void loadSchema()}>查看字段说明</button>{schema.length ? <dl className="dm-schema-list">{schema.map((field) => <Metric key={field.name} label={field.name} value={`${field.type} · ${field.desc}`} />)}</dl> : null}</div>
      {clearMinuteOpen ? <ConfirmDialog title="确认清除分钟线？" description="此操作只删除本地分钟线数据，日线、扩展数据和页面设置不会改变。" confirmLabel="确认清除" confirmDanger confirmDisabled={clearPhrase !== dataClearConfirmation} pending={pending === 'clearMinute'} onCancel={() => { setClearMinuteOpen(false); setClearPhrase('') }} onConfirm={() => void onExecute({ type: 'clearMinute', confirmation: clearPhrase }, '分钟线数据已清除').then((ok) => { if (ok) { setClearMinuteOpen(false); setClearPhrase('') } })}><label className="dm-dialog-field"><span>输入确认短语 <code>{dataClearConfirmation}</code></span><input data-autofocus value={clearPhrase} onChange={(event) => setClearPhrase(event.currentTarget.value)} /></label></ConfirmDialog> : null}
    </div>
  )
}
