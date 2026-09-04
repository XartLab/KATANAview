'use client'

import { useId, useMemo, type KeyboardEvent, type ReactNode } from 'react'
import styles from './neuberg.module.css'

function joinClasses(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ')
}

export type CommandPaletteItem = {
  id: string
  label: ReactNode
  description?: ReactNode
  icon?: ReactNode
  shortcut?: ReactNode
  keywords?: readonly string[]
  disabled?: boolean
}

export type CommandPaletteProps = {
  query: string
  onQueryChange: (query: string) => void
  items: readonly CommandPaletteItem[]
  activeIndex: number
  onActiveIndexChange: (index: number) => void
  onSelect: (item: CommandPaletteItem, index: number) => void
  onEscape?: () => void
  placeholder?: string
  ariaLabel?: string
  emptyMessage?: ReactNode
  disabled?: boolean
  className?: string
}

/** Controlled command menu with predictable keyboard and accessible listbox semantics. */
export function CommandPalette({
  query,
  onQueryChange,
  items,
  activeIndex,
  onActiveIndexChange,
  onSelect,
  onEscape,
  placeholder = '搜索命令',
  ariaLabel = '命令面板',
  emptyMessage = '没有匹配的命令',
  disabled = false,
  className,
}: CommandPaletteProps) {
  const inputId = useId()
  const listboxId = `${inputId}-listbox`
  const activeItem = items[activeIndex]
  const enabledIndexes = useMemo(
    () => (disabled ? [] : items.reduce<number[]>((indexes, item, index) => (item.disabled ? indexes : [...indexes, index]), [])),
    [disabled, items],
  )

  function moveActive(direction: 1 | -1) {
    if (enabledIndexes.length === 0) return
    const currentPosition = enabledIndexes.indexOf(activeIndex)
    const nextPosition = currentPosition < 0
      ? direction === 1 ? 0 : enabledIndexes.length - 1
      : (currentPosition + direction + enabledIndexes.length) % enabledIndexes.length
    onActiveIndexChange(enabledIndexes[nextPosition])
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveActive(1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveActive(-1)
    } else if (event.key === 'Enter') {
      if (activeItem && !activeItem.disabled && !disabled) {
        event.preventDefault()
        onSelect(activeItem, activeIndex)
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onEscape?.()
    }
  }

  return (
    <div className={joinClasses(styles.palette, className)}>
      <label className={styles.srOnly} htmlFor={inputId}>{ariaLabel}</label>
      <input
        id={inputId}
        className={styles.paletteInput}
        type="search"
        role="combobox"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-controls={listboxId}
        aria-expanded="true"
        aria-autocomplete="list"
        aria-activedescendant={activeItem && !activeItem.disabled ? `${listboxId}-${activeItem.id}` : undefined}
        disabled={disabled}
      />
      <div id={listboxId} className={styles.paletteList} role="listbox" aria-label={`${ariaLabel}结果`}>
        {items.length === 0 ? (
          <div className={styles.paletteEmpty} role="status">{emptyMessage}</div>
        ) : items.map((item, index) => {
          const itemDisabled = disabled || item.disabled === true
          const isActive = index === activeIndex && !itemDisabled
          return (
            <button
              key={item.id}
              id={`${listboxId}-${item.id}`}
              className={joinClasses(styles.paletteItem, isActive && styles.paletteItemActive, itemDisabled && styles.paletteItemDisabled)}
              type="button"
              role="option"
              aria-selected={isActive}
              aria-disabled={itemDisabled}
              disabled={itemDisabled}
              onMouseEnter={() => !itemDisabled && onActiveIndexChange(index)}
              onClick={() => !itemDisabled && onSelect(item, index)}
            >
              {item.icon && <span className={styles.paletteIcon} aria-hidden="true">{item.icon}</span>}
              <span className={styles.paletteCopy}>
                <span className={styles.paletteLabel}>{item.label}</span>
                {item.description && <span className={styles.paletteDescription}>{item.description}</span>}
              </span>
              {item.shortcut && <span className={styles.paletteShortcut}>{item.shortcut}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export type PanelToolbarProps = {
  title?: ReactNode
  leading?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  ariaLabel?: string
  className?: string
}

export function PanelToolbar({ title, leading, actions, children, ariaLabel = '面板工具栏', className }: PanelToolbarProps) {
  return (
    <div className={joinClasses(styles.toolbar, className)} role="toolbar" aria-label={ariaLabel}>
      {leading && <div className={styles.toolbarLeading}>{leading}</div>}
      {title && <div className={styles.toolbarTitle}>{title}</div>}
      {children && <div className={styles.toolbarContent}>{children}</div>}
      {actions && <div className={styles.toolbarActions}>{actions}</div>}
    </div>
  )
}

export type PanelTabProps = {
  selected?: boolean
  disabled?: boolean
  onSelect?: () => void
  children: ReactNode
  id?: string
  panelId?: string
  className?: string
}

export function PanelTab({ selected = false, disabled = false, onSelect, children, id, panelId, className }: PanelTabProps) {
  return (
    <button
      id={id}
      className={joinClasses(styles.tab, selected && styles.tabSelected, className)}
      type="button"
      role="tab"
      aria-selected={selected}
      aria-controls={panelId}
      tabIndex={selected ? 0 : -1}
      disabled={disabled}
      onClick={onSelect}
    >
      {children}
    </button>
  )
}

export type StatusIndicatorTone = 'positive' | 'negative' | 'warning' | 'info' | 'neutral'

export type StatusIndicatorProps = {
  label: ReactNode
  detail?: ReactNode
  tone?: StatusIndicatorTone
  status?: string
  pulse?: boolean
  className?: string
}

export function StatusIndicator({ label, detail, tone = 'neutral', status, pulse = false, className }: StatusIndicatorProps) {
  return (
    <span className={joinClasses(styles.status, styles[`status${tone[0].toUpperCase()}${tone.slice(1)}`], className)} role="status" data-status={status}>
      <span className={joinClasses(styles.statusDot, pulse && styles.statusPulse)} aria-hidden="true" />
      <span className={styles.statusLabel}>{label}</span>
      {detail && <span className={styles.statusDetail}>{detail}</span>}
    </span>
  )
}

export type SymbolSearchInputProps = {
  value: string
  onChange: (value: string) => void
  onSubmit?: (value: string) => void
  onClear?: () => void
  placeholder?: string
  ariaLabel?: string
  disabled?: boolean
  loading?: boolean
  className?: string
}

export function SymbolSearchInput({
  value,
  onChange,
  onSubmit,
  onClear,
  placeholder = '输入品种代码',
  ariaLabel = '搜索品种代码',
  disabled = false,
  loading = false,
  className,
}: SymbolSearchInputProps) {
  return (
    <div className={joinClasses(styles.symbolSearch, className)}>
      <span className={styles.symbolSearchIcon} aria-hidden="true">⌕</span>
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSubmit?.(value)
          if (event.key === 'Escape') onClear?.()
        }}
        placeholder={placeholder}
        aria-label={ariaLabel}
        disabled={disabled || loading}
      />
      {loading && <span className={styles.symbolSearchState} role="status">加载中</span>}
      {!loading && value && onClear && (
        <button type="button" className={styles.clearButton} onClick={onClear} aria-label="清除品种代码">×</button>
      )}
    </div>
  )
}

export type MetricCardTrend = 'up' | 'down' | 'neutral'

export type MetricCardProps = {
  label: ReactNode
  value: ReactNode
  delta?: ReactNode
  trend?: MetricCardTrend
  icon?: ReactNode
  description?: ReactNode
  className?: string
}

export function MetricCard({ label, value, delta, trend = 'neutral', icon, description, className }: MetricCardProps) {
  return (
    <article className={joinClasses(styles.metricCard, styles[`metric${trend[0].toUpperCase()}${trend.slice(1)}`], className)}>
      <div className={styles.metricHeader}>
        <span className={styles.metricLabel}>{label}</span>
        {icon && <span className={styles.metricIcon} aria-hidden="true">{icon}</span>}
      </div>
      <div className={styles.metricValue}>{value}</div>
      {(delta || description) && (
        <div className={styles.metricFooter}>
          {delta && <span className={styles.metricDelta}>{delta}</span>}
          {description && <span className={styles.metricDescription}>{description}</span>}
        </div>
      )}
    </article>
  )
}

export type FeedbackStateProps = {
  title?: ReactNode
  description?: ReactNode
  icon?: ReactNode
  action?: ReactNode
  className?: string
}

export function EmptyState({ title = '暂无数据', description, icon = '—', action, className }: FeedbackStateProps) {
  return <FeedbackState className={className} icon={icon} title={title} description={description} action={action} />
}

export function LoadingState({ title = '加载中', description, icon = '…', action, className }: FeedbackStateProps) {
  return <FeedbackState className={className} icon={icon} title={title} description={description} action={action} role="status" />
}

export function ErrorState({ title = '加载失败', description, icon = '!', action, className }: FeedbackStateProps) {
  return <FeedbackState className={className} icon={icon} title={title} description={description} action={action} role="alert" tone="error" />
}

function FeedbackState({ title, description, icon, action, className, role = 'region', tone = 'neutral' }: FeedbackStateProps & { role?: 'region' | 'status' | 'alert'; tone?: 'neutral' | 'error' }) {
  return (
    <section className={joinClasses(styles.feedback, tone === 'error' && styles.feedbackError, className)} role={role} aria-live={role === 'region' ? undefined : 'polite'}>
      <div className={styles.feedbackIcon} aria-hidden="true">{icon}</div>
      <h3 className={styles.feedbackTitle}>{title}</h3>
      {description && <p className={styles.feedbackDescription}>{description}</p>}
      {action && <div className={styles.feedbackAction}>{action}</div>}
    </section>
  )
}
