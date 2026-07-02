'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { CommandRegistry, type Suggestion } from '@/lib/commands/command-registry'
import { SYMBOLS } from '@/lib/kd-feed/fixtures'

const SYMBOL_LIST = Object.values(SYMBOLS).map((m) => ({
  code: m.symbol,
  name: m.name,
}))

/**
 * GO Bar — 彭博式命令行。
 * 支持裸 symbol（AAPL / BTC-PERP）+ 功能命令（DES/GP/TAPE/OB…）+ 自动补全。
 * Enter 执行；上下键在补全项间移动；CJK 输入法合成期间不触发提交。
 */
export function GoBar({ onExecute }: { onExecute: (line: string) => void }) {
  const [value, setValue] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const suggestions = useMemo<Suggestion[]>(() => {
    if (!value.trim()) return []
    return CommandRegistry.suggest(value, SYMBOL_LIST)
  }, [value])

  useEffect(() => {
    setActive(0)
  }, [value])

  // 全局快捷键：/ 或 Ctrl/Cmd+K 聚焦
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const isSlash = e.key === '/'
      const isCmdK = e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)
      if ((isSlash || isCmdK) && document.activeElement !== inputRef.current) {
        e.preventDefault()
        inputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function commit(line: string) {
    const text = line.trim()
    if (!text) return
    onExecute(text)
    setValue('')
    setOpen(false)
    setActive(0)
  }

  function applySuggestion(s: Suggestion) {
    // 命令补全：用主关键字替换最后一个 token，保留前缀（如 "AAPL O" → "AAPL OB"）
    const tokens = value.trim().split(/\s+/)
    tokens[tokens.length - 1] = s.code
    commit(tokens.join(' '))
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    // CJK 输入法合成期间不提交
    const native = e.nativeEvent as unknown as { isComposing?: boolean }
    const composing = native.isComposing || e.keyCode === 229
    if (e.key === 'Enter') {
      if (composing) return
      if (open && suggestions[active]) applySuggestion(suggestions[active])
      else commit(value)
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive((a) => Math.min(a + 1, suggestions.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Escape') {
      setValue('')
      setOpen(false)
      inputRef.current?.blur()
    }
  }

  return (
    <div className="go-bar" role="search">
      <md-icon aria-hidden="true" class="go-bar-icon">
        terminal
      </md-icon>
      <input
        ref={inputRef}
        className="go-bar-input mono"
        value={value}
        placeholder="代码或命令：AAPL · BTC-PERP · OB · TAPE · GP · &lt;代码&gt; GO  —  按 / 聚焦"
        aria-label="命令行"
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setValue(e.target.value)
          setOpen(true)
        }}
        onFocus={() => value && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKeyDown}
      />
      <kbd className="go-bar-hint">GO</kbd>

      {open && suggestions.length > 0 && (
        <ul className="go-bar-menu" role="listbox">
          {suggestions.map((s, i) => (
            <li
              key={`${s.kind}-${s.code}`}
              role="option"
              aria-selected={i === active}
              className={`go-bar-item ${i === active ? 'is-active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                applySuggestion(s)
              }}
            >
              <md-icon aria-hidden="true" class="go-bar-item-icon">
                {s.icon}
              </md-icon>
              <span className="go-bar-item-code mono">{s.code}</span>
              <span className="go-bar-item-label">{s.title}</span>
              <span className="go-bar-item-kind">
                {s.kind === 'symbol' ? '标的' : '命令'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
