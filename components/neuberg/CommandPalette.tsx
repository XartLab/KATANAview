'use client'

import { useId, useMemo, type KeyboardEvent, type ReactNode } from 'react'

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

function joinClasses(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ')
}

/** A controlled command menu with keyboard navigation and listbox semantics. */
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
  const enabledIndexes = useMemo(
    () => (disabled ? [] : items.reduce<number[]>((indexes, item, index) => {
      if (!item.disabled) indexes.push(index)
      return indexes
    }, [])),
    [disabled, items],
  )
  const activeItem = items[activeIndex]
  const activeItemId = activeItem && !disabled && !activeItem.disabled
    ? `${listboxId}-${activeItem.id}`
    : undefined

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
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveActive(-1)
      return
    }
    if (event.key === 'Enter') {
      if (!disabled && activeItem && !activeItem.disabled) {
        event.preventDefault()
        onSelect(activeItem, activeIndex)
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      onEscape?.()
    }
  }

  return (
    <div className={joinClasses('neuberg-command-palette', className)}>
      <label className="neuberg-sr-only" htmlFor={inputId}>{ariaLabel}</label>
      <input
        id={inputId}
        className="neuberg-command-palette__input"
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
        aria-activedescendant={activeItemId}
        disabled={disabled}
      />
      <div
        id={listboxId}
        className="neuberg-command-palette__list"
        role="listbox"
        aria-label={`${ariaLabel}结果`}
      >
        {items.length === 0 ? (
          <div className="neuberg-command-palette__empty" role="status">{emptyMessage}</div>
        ) : items.map((item, index) => {
          const itemDisabled = disabled || item.disabled === true
          const isActive = index === activeIndex && !itemDisabled
          return (
            <button
              key={item.id}
              id={`${listboxId}-${item.id}`}
              className={joinClasses(
                'neuberg-command-palette__item',
                isActive && 'neuberg-command-palette__item--active',
                itemDisabled && 'neuberg-command-palette__item--disabled',
              )}
              type="button"
              role="option"
              aria-selected={isActive}
              aria-disabled={itemDisabled}
              disabled={itemDisabled}
              onMouseEnter={() => !itemDisabled && onActiveIndexChange(index)}
              onClick={() => !itemDisabled && onSelect(item, index)}
            >
              {item.icon != null && <span className="neuberg-command-palette__icon" aria-hidden="true">{item.icon}</span>}
              <span className="neuberg-command-palette__copy">
                <span className="neuberg-command-palette__label">{item.label}</span>
                {item.description != null && <span className="neuberg-command-palette__description">{item.description}</span>}
              </span>
              {item.shortcut != null && <span className="neuberg-command-palette__shortcut">{item.shortcut}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}
