'use client'

import {
  type ChangeEventHandler,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'

function objectValue(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

export function Card({
  id,
  title,
  eyebrow,
  hidden,
  onHide,
  children,
  actions,
}: {
  id: string
  title: string
  eyebrow?: string
  hidden: boolean
  onHide: (id: string) => void
  children: ReactNode
  actions?: ReactNode
}) {
  const titleId = useId()
  if (hidden) return null

  return (
    <section className="dm-card" aria-labelledby={titleId} data-card={id}>
      <header className="dm-card-header">
        <div className="dm-card-title-group">
          {eyebrow ? <span className="dm-eyebrow">{eyebrow}</span> : null}
          <h2 id={titleId}>{title}</h2>
        </div>
        <div className="dm-card-actions">
          {actions}
          <button className="dm-icon-button" type="button" onClick={() => onHide(id)} aria-label={`隐藏${title}卡片`} title="隐藏卡片">
            隐藏
          </button>
        </div>
      </header>
      <div className="dm-card-body">{children}</div>
    </section>
  )
}

export function DataTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="dm-table-wrap" tabIndex={0} role="region" aria-label={label}>
      <table className="dm-table">{children}</table>
    </div>
  )
}

export function DataSelect({
  label,
  value,
  disabled = false,
  onChange,
  children,
}: {
  label: string
  value: string
  disabled?: boolean
  onChange: ChangeEventHandler<HTMLSelectElement>
  children: ReactNode
}) {
  return (
    <select aria-label={label} value={value} disabled={disabled} onChange={onChange}>
      {children}
    </select>
  )
}

export function StatusBadge({ value, label }: { value: string; label?: string }) {
  const normalized = value.toLowerCase()
  const tone = /success|complete|ready|healthy|available|enabled|live|ok|完成|可用|正常/.test(normalized)
    ? 'good'
    : /partial|pending|running|queued|stale|degraded|部分|进行|等待|降级/.test(normalized)
      ? 'warning'
      : /error|failed|offline|unavailable|disabled|disconnected|失败|离线|不可用|错误/.test(normalized)
        ? 'bad'
        : 'neutral'
  return <span className={`dm-status dm-status--${tone}`}>{label ?? value}</span>
}

export function Metric({ label, value, strong = false }: { label: string; value: ReactNode; strong?: boolean }) {
  return (
    <div className="dm-metric">
      <dt>{label}</dt>
      <dd className={strong ? 'dm-metric-value--strong' : undefined}>{value}</dd>
    </div>
  )
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  pending,
  onCancel,
  onConfirm,
  children,
  confirmDanger = false,
  confirmDisabled = false,
}: {
  title: string
  description: string
  confirmLabel: string
  pending: boolean
  onCancel: () => void
  onConfirm: () => void
  children?: ReactNode
  confirmDanger?: boolean
  confirmDisabled?: boolean
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const initialFocus =
      dialog?.querySelector<HTMLElement>('[data-autofocus]') ??
      dialog?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)')
    initialFocus?.focus()
    return () => previous?.focus()
  }, [])

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !pending) {
      event.preventDefault()
      onCancel()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    )
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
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
      <div
        ref={dialogRef}
        className="dm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        aria-busy={pending || undefined}
        onKeyDown={handleKeyDown}
      >
        <span className="dm-eyebrow">需要确认</span>
        <h2 id={titleId}>{title}</h2>
        <p id={descriptionId}>{description}</p>
        {children}
        <div className="dm-dialog-actions">
          <button className="dm-button dm-button--quiet" type="button" onClick={onCancel} disabled={pending} data-autofocus>
            取消
          </button>
          <button className={`dm-button ${confirmDanger ? 'dm-button--danger' : 'dm-button--primary'}`} type="button" onClick={onConfirm} disabled={pending || confirmDisabled}>
            {pending ? '正在提交…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function ScheduleEditor({
  label,
  hint,
  schedule,
  value,
  pending,
  onSave,
}: {
  label: string
  hint: string
  schedule: 'pipeline' | 'instruments'
  value: unknown
  pending: boolean
  onSave: (schedule: 'pipeline' | 'instruments', hour: number, minute: number) => Promise<void>
}) {
  const source = objectValue(value) ?? {}
  const textValue = typeof value === 'string' && /^\d{1,2}:\d{2}$/.test(value) ? value : ''
  const textParts = textValue ? textValue.split(':') : []
  const initialHour = Number(source.hour ?? textParts[0] ?? (schedule === 'instruments' ? 8 : 16))
  const initialMinute = Number(source.minute ?? textParts[1] ?? 0)
  const [hour, setHour] = useState(Number.isInteger(initialHour) ? initialHour : 0)
  const [minute, setMinute] = useState(Number.isInteger(initialMinute) ? initialMinute : 0)

  useEffect(() => {
    queueMicrotask(() => {
      setHour(Number.isInteger(initialHour) ? initialHour : 0)
      setMinute(Number.isInteger(initialMinute) ? initialMinute : 0)
    })
  }, [initialHour, initialMinute])

  return (
    <form
      className="dm-schedule-row"
      onSubmit={(event) => {
        event.preventDefault()
        void onSave(schedule, hour, minute)
      }}
    >
      <div className="dm-field-copy">
        <strong>{label}</strong>
        <span>{hint}</span>
      </div>
      <div className="dm-time-fields" aria-label={`${label}时间`}>
        <label>
          <span>时</span>
          <input type="number" min="0" max="23" value={hour} onChange={(event) => setHour(event.currentTarget.valueAsNumber)} required />
        </label>
        <span aria-hidden="true">:</span>
        <label>
          <span>分</span>
          <input type="number" min="0" max="59" value={minute} onChange={(event) => setMinute(event.currentTarget.valueAsNumber)} required />
        </label>
        <button className="dm-button dm-button--quiet" type="submit" disabled={pending || !Number.isInteger(hour) || !Number.isInteger(minute)}>
          保存
        </button>
      </div>
    </form>
  )
}
