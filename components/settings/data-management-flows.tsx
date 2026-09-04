'use client'

import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type {
  DataAction,
  DataExtensions,
  EndpointRegistry,
  ExtensionDefinition,
  PipelineJob,
} from '@/lib/data-management-client'
import { ConfirmDialog, Metric, StatusBadge } from './data-management-primitives'

type ExtensionItem = DataExtensions['items'][number]
type ActionType = DataAction['type']
type InputChangeEvent = { currentTarget: HTMLInputElement }
type SelectChangeEvent = { currentTarget: HTMLSelectElement }


type DialogFrameProps = {
  title: string
  description?: string
  children: ReactNode
  actions?: ReactNode
  onClose: () => void
}

function DialogFrame({ title, description, children, actions, onClose }: DialogFrameProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const initial = dialog?.querySelector<HTMLElement>('[data-autofocus]') ?? dialog?.querySelector<HTMLElement>('button, input, select, textarea')
    initial?.focus()
    return () => previous?.focus()
  }, [])

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key !== 'Tab') return
    const focusable: HTMLElement[] = dialogRef.current ? Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href]')) : []
    if (!focusable.length) return
    const first: HTMLElement = focusable[0]!
    const last: HTMLElement = focusable[focusable.length - 1]!
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div className="dm-dialog-layer" role="presentation">
      <div ref={dialogRef} className="dm-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} onKeyDown={handleKeyDown}>
        <span className="dm-eyebrow">数据管理</span>
        <h2 id={titleId}>{title}</h2>
        {description ? <p id={descriptionId}>{description}</p> : null}
        <div className="dm-dialog-content">{children}</div>
        {actions ? <div className="dm-dialog-actions">{actions}</div> : null}
      </div>
    </div>
  )
}

export function PullTypesDialog({
  index,
  etf,
  pending,
  onCancel,
  onSave,
}: {
  index: boolean
  etf: boolean
  pending: boolean
  onCancel: () => void
  onSave: (index: boolean, etf: boolean) => void
}) {
  const [nextIndex, setNextIndex] = useState(index)
  const [nextEtf, setNextEtf] = useState(etf)
  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setNextIndex(index)
      setNextEtf(etf)
    })
    return () => {
      active = false
    }
  }, [index, etf])

  return (
    <ConfirmDialog
      title="盘后管道 · 拉取内容"
      description="选择后续盘后管道自动拉取的数据类型。已存储的历史数据不会被改变。"
      confirmLabel="保存范围"
      pending={pending}
      onCancel={onCancel}
      onConfirm={() => onSave(nextIndex, nextEtf)}
    >
      <div className="dm-dialog-options">
        <label className="dm-check"><input type="checkbox" checked readOnly disabled /><span>A 股基础数据（始终开启）</span></label>
        <label className="dm-check"><input data-autofocus type="checkbox" checked={nextIndex} onChange={(event: InputChangeEvent) => setNextIndex(event.currentTarget.checked)} /><span>指数</span></label>
        <label className="dm-check"><input type="checkbox" checked={nextEtf} onChange={(event: InputChangeEvent) => setNextEtf(event.currentTarget.checked)} /><span>ETF</span></label>
      </div>
    </ConfirmDialog>
  )
}

export function RepairDialog({
  latest,
  pending,
  onCancel,
  onSave,
}: {
  latest: string
  pending: boolean
  onCancel: () => void
  onSave: (startDate: string) => void
}) {
  const [startDate, setStartDate] = useState(() => {
    const date = new Date()
    date.setDate(date.getDate() - 30)
    return date.toISOString().slice(0, 10)
  })

  return (
    <ConfirmDialog
      title="日 K · 修正 / 补数据"
      description={`当数据出现缺口时，从这里重拉选定区间到今天的全部数据并重算。本地最新数据：${latest || '未报告'}。`}
      confirmLabel="开始修正"
      pending={pending}
      onCancel={onCancel}
      onConfirm={() => onSave(startDate)}
      confirmDisabled={!startDate}
    >
      <label className="dm-dialog-field">
        <span>起始日期</span>
        <input data-autofocus type="date" value={startDate} max={new Date().toISOString().slice(0, 10)} onChange={(event: InputChangeEvent) => setStartDate(event.currentTarget.value)} required />
      </label>
      <p className="dm-dialog-hint">将覆盖选定区间的 A 股日 K、除权因子、指数并重算指标；不会重复写入。</p>
    </ConfirmDialog>
  )
}

export function EndpointDialog({
  registry,
  selectedUrl,
  pending,
  onCancel,
  onTest,
  onSwitch,
}: {
  registry: EndpointRegistry
  selectedUrl: string
  pending: boolean
  onCancel: () => void
  onTest: (url: string) => void
  onSwitch: (url: string) => void
}) {
  const [url, setUrl] = useState(selectedUrl || registry.endpoints[0]?.url || '')
  const selected = registry.endpoints.find((endpoint) => endpoint.url === url)
  return (
    <DialogFrame
      title="端点测速"
      description="仅可测试或切换登记表中的 HTTPS 端点；不接受任意 URL。"
      onClose={onCancel}
      actions={
        <>
          <button className="dm-button dm-button--quiet" type="button" onClick={() => onTest(url)} disabled={pending || !selected}>测试当前</button>
          <button className="dm-button dm-button--primary" type="button" onClick={() => onSwitch(url)} disabled={pending || !selected}>切换当前</button>
          <button className="dm-button dm-button--quiet" type="button" onClick={onCancel}>关闭</button>
        </>
      }
    >
      <label className="dm-dialog-field">
        <span>登记 HTTPS 端点</span>
        <select data-autofocus value={url} onChange={(event: SelectChangeEvent) => setUrl(event.currentTarget.value)}>
          {registry.endpoints.map((endpoint) => <option key={endpoint.url} value={endpoint.url}>{endpoint.label ?? endpoint.url} · {endpoint.region ?? '未标注'}</option>)}
        </select>
      </label>
      <dl className="dm-dialog-metrics">
        <Metric label="登记表版本" value={String(registry.version ?? '—')} />
        <Metric label="来源" value={registry.source ?? 'remote'} />
        <Metric label="健康路径" value={registry.healthPath} />
        <Metric label="测速轮次" value={registry.testRounds} />
      </dl>
      <p className="dm-dialog-hint">{selected?.description ?? '选择登记端点进行测速或切换。'}</p>
    </DialogFrame>
  )
}

function fieldsFromText(text: string) {
  return text.split(',').map((name) => name.trim()).filter(Boolean).map((name) => ({ name, dtype: 'string' as const, label: name }))
}

export function ExtensionManagementDialog({
  extensions,
  pending,
  onCancel,
  onExecute,
}: {
  extensions: ExtensionItem[]
  pending: ActionType | null
  onCancel: () => void
  onExecute: (action: DataAction, message: string) => Promise<boolean>
}) {
  const [selectedId, setSelectedId] = useState(extensions[0]?.id ?? '')
  const selected = extensions.find((extension) => extension.id === selectedId)
  const [id, setId] = useState(selected?.id ?? '')
  const [label, setLabel] = useState(selected?.label ?? '')
  const [mode, setMode] = useState<'snapshot' | 'timeseries'>(selected?.mode ?? 'snapshot')
  const [fields, setFields] = useState(selected?.fields.map((field) => field.name).join(', ') ?? '')
  const [deleteConfirmation, setDeleteConfirmation] = useState('')

  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setId(selected?.id ?? '')
      setLabel(selected?.label ?? '')
      setMode(selected?.mode ?? 'snapshot')
      setFields(selected?.fields.map((field) => field.name).join(', ') ?? '')
      setDeleteConfirmation('')
    })
    return () => {
      active = false
    }
  }, [selected])

  const definition: ExtensionDefinition = { id, label, mode, fields: fieldsFromText(fields) }
  const isCreate = !selected
  return (
    <DialogFrame
      title="扩展数据管理"
      description="管理已登记的安全扩展定义。此界面不接收 URL、文件、Headers 或任意请求体。"
      onClose={onCancel}
      actions={<button className="dm-button dm-button--quiet" type="button" onClick={onCancel}>关闭</button>}
    >
      {extensions.length ? (
        <label className="dm-dialog-field"><span>已登记扩展</span><select value={selectedId} onChange={(event: SelectChangeEvent) => setSelectedId(event.currentTarget.value)}><option value="">新建安全扩展</option>{extensions.map((extension) => <option key={extension.id} value={extension.id}>{extension.label} · {extension.id}</option>)}</select></label>
      ) : null}
      <div className="dm-dialog-grid">
        <label className="dm-dialog-field"><span>标识符</span><input data-autofocus value={id} onChange={(event: InputChangeEvent) => setId(event.currentTarget.value)} disabled={!isCreate} /></label>
        <label className="dm-dialog-field"><span>显示名称</span><input value={label} onChange={(event: InputChangeEvent) => setLabel(event.currentTarget.value)} /></label>
        <label className="dm-dialog-field"><span>类型</span><select value={mode} onChange={(event: SelectChangeEvent) => setMode(event.currentTarget.value as 'snapshot' | 'timeseries')}><option value="snapshot">快照型</option><option value="timeseries">时序型</option></select></label>
      </div>
      <label className="dm-dialog-field"><span>字段名（逗号分隔）</span><input value={fields} onChange={(event: InputChangeEvent) => setFields(event.currentTarget.value)} placeholder="symbol, label, score" /></label>
      <div className="dm-dialog-actions dm-dialog-actions--inside">
        <button className="dm-button dm-button--primary" type="button" disabled={!id || !label || !definition.fields.length || pending === 'createExtension' || pending === 'updateExtension'} onClick={() => void onExecute(isCreate ? { type: 'createExtension', definition } : { type: 'updateExtension', id, update: { label, fields: definition.fields } }, isCreate ? '扩展已创建' : '扩展已更新')}> {isCreate ? '创建定义' : '保存更新'} </button>
        {selected ? <>
          <button className="dm-button dm-button--quiet" type="button" disabled={pending !== null} onClick={() => void onExecute({ type: 'testExtensionPull', id }, '扩展拉取测试已提交')}>测试拉取</button>
          <button className="dm-button dm-button--quiet" type="button" disabled={pending !== null} onClick={() => void onExecute({ type: 'runExtension', id }, '扩展手动拉取已提交')}>手动拉取</button>
          <button className="dm-button dm-button--quiet" type="button" disabled={pending !== null} onClick={() => void onExecute({ type: 'fixExtensionSymbol', id }, '扩展标识修正已提交')}>修复标识</button>
        </> : null}
      </div>
      {selected ? <div className="dm-dialog-delete"><label className="dm-dialog-field"><span>删除确认：输入 {selected.id}</span><input value={deleteConfirmation} onChange={(event: InputChangeEvent) => setDeleteConfirmation(event.currentTarget.value)} /></label><button className="dm-button dm-button--danger" type="button" disabled={deleteConfirmation !== selected.id || pending !== null} onClick={() => void onExecute({ type: 'deleteExtension', id: selected.id, confirmation: deleteConfirmation }, '扩展已删除')}>删除扩展</button></div> : null}
    </DialogFrame>
  )
}

export function JobDetailsDialog({ job, loading, onClose }: { job: PipelineJob | null; loading: boolean; onClose: () => void }) {
  return (
    <DialogFrame title="同步任务详情" description={loading ? '正在读取任务进度…' : undefined} onClose={onClose} actions={<button className="dm-button dm-button--quiet" type="button" onClick={onClose}>关闭</button>}>
      {job ? <dl className="dm-dialog-metrics"><Metric label="任务 ID" value={job.id} /><Metric label="状态" value={<StatusBadge value={job.status} />} /><Metric label="阶段" value={job.stage ?? '—'} /><Metric label="进度" value={job.progress === undefined ? '—' : `${job.progress}%`} /><Metric label="开始时间" value={job.started_at ?? '—'} /><Metric label="结束时间" value={job.finished_at ?? '—'} /></dl> : <div className="dm-empty"><strong>{loading ? 'LOADING · 正在读取' : 'EMPTY · 无任务详情'}</strong></div>}
      {job?.result ? <pre className="dm-dialog-result">{JSON.stringify(job.result, null, 2)}</pre> : null}
    </DialogFrame>
  )
}
