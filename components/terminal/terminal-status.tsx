'use client'

export const TERMINAL_STATUS_VALUES = [
  'LIVE',
  'FIXTURE',
  'STALE',
  'ERROR',
  'LOCKED',
  'PARTIAL',
  'DISCONNECTED',
  'OFFLINE',
  'UNAVAILABLE',
  'UNSUPPORTED',
] as const

export type TerminalStatusValue = (typeof TERMINAL_STATUS_VALUES)[number]

type TerminalStatusProps = {
  status: TerminalStatusValue | string
  detail?: string
  label?: string
  ariaLabel?: string
  title?: string
  className?: string
}

const STATUS_CLASS: Record<TerminalStatusValue, string> = {
  LIVE: 'live',
  FIXTURE: 'fixture',
  STALE: 'stale',
  ERROR: 'error',
  LOCKED: 'locked',
  PARTIAL: 'partial',
  DISCONNECTED: 'disconnected',
  OFFLINE: 'offline',
  UNAVAILABLE: 'unavailable',
  UNSUPPORTED: 'unsupported',
}

function normalizeStatus(status: string): TerminalStatusValue | null {
  const normalized = status.trim().toUpperCase() as TerminalStatusValue
  return normalized in STATUS_CLASS ? normalized : null
}

/**
 * Terminal-owned status presentation. DataStatus/provenance remain caller-owned;
 * this component only keeps their visible label, tone, and accessible name consistent.
 */
export function TerminalStatus({ status, detail, label, ariaLabel, title, className }: TerminalStatusProps) {
  const normalized = normalizeStatus(status)
  const statusClass = normalized ? STATUS_CLASS[normalized] : 'unknown'
  const visibleLabel = label ?? normalized ?? status
  const accessibleLabel = ariaLabel ?? (detail ? `${visibleLabel} · ${detail}` : visibleLabel)

  return (
    <span
      className={`terminal-status terminal-status--${statusClass}${className ? ` ${className}` : ''}`}
      data-status={normalized ?? status}
      role="status"
      aria-label={accessibleLabel}
      title={title}
    >
      <span className="terminal-status-marker" aria-hidden="true" />
      <span className="terminal-status-label">{visibleLabel}</span>
      {detail && <span className="terminal-status-detail">{detail}</span>}
    </span>
  )
}
