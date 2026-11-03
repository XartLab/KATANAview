// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSyncExternalStore } from 'react'
import { LEVEL_NAMES, log, type LogLevel } from '../../logging/log'
import type { PanelContext } from '../kit/types'
import { activeLevels, toggleLevel } from './logs-view'

// 工具条上的级别开关（#235）：按下是显示这一级，数字是这一级现有多少条。

const countOf = (level: LogLevel) => log.entries().filter((entry) => entry.level === level).length

export function LevelToggle({ ctx, level }: { ctx: PanelContext; level: LogLevel }) {
  const { t } = useLingui()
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
      aria-label={t`${LEVEL_NAMES[level]}：${plural(count, { other: '# 条' })}`}
      title={
        on
          ? t({ message: `隐藏${LEVEL_NAMES[level]}`, context: 'tooltip' })
          : t({ message: `显示${LEVEL_NAMES[level]}`, context: 'tooltip' })
      }
      onClick={() => toggleLevel(ctx, level)}
    >
      {LEVEL_NAMES[level]}
      <span className="kc-tool-count">{count}</span>
    </button>
  )
}
