// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import { LEVEL_NAMES, log, type LogLevel } from '../../logging/log'
import type { PanelContext } from '../kit/types'
import { activeLevels, toggleLevel } from './logs-view'

// 工具条上的级别开关（#235）：按下是显示这一级，数字是这一级现有多少条。

const countOf = (level: LogLevel) => log.entries().filter((entry) => entry.level === level).length

export function LevelToggle({ ctx, level }: { ctx: PanelContext; level: LogLevel }) {
  const count = useSyncExternalStore(
    log.subscribe,
    () => countOf(level),
    () => countOf(level),
  )
  const on = activeLevels(ctx).includes(level)
  return (
    <button
      type="button"
      className={`kc-tool kc-tool-text kc-logs-level is-${level}${on ? ' is-on' : ''}`}
      aria-pressed={on}
      aria-label={`${LEVEL_NAMES[level]}：${count} 条`}
      title={`${on ? '隐藏' : '显示'}${LEVEL_NAMES[level]}`}
      onClick={() => toggleLevel(ctx, level)}
    >
      {LEVEL_NAMES[level]}
      <span className="kc-tool-count">{count}</span>
    </button>
  )
}
