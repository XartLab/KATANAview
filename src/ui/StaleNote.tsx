// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { renderProblem, type Problem } from '../i18n/problem'
import { formatHourMinute } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'

// 「停在 14:32 · 原因」（决策记录 0037 的「增强，不替换」第二条）：一格里的数据取不到、渲染出错时，这一格留着最后一次好的画面，
// 顶上用这一行写清停在什么时候和为什么。时刻按全局显示时区（time/format.ts）。面板的错误边界、分析组件的表格与读数共用这一个。

export function StaleNote({
  at,
  reason: cause,
  className,
  children,
}: {
  /** 最后一次好画面的时刻（毫秒时间戳）。 */
  at: number
  /** 停住的原因：面板的错误给文字，分析组件的取数原因是描述符（显示时按当前语言翻）。 */
  reason: string | Problem
  className?: string
  /** 紧跟在文字后面的动作（例：「重新加载」）。 */
  children?: ReactNode
}) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const time = formatHourMinute(at, zone)
  const reason = typeof cause === 'string' ? cause : renderProblem(cause, i18n)
  return (
    <div className={`kc-stale-note${className ? ` ${className}` : ''}`} role="status">
      <span className="kc-stale-note-text">{t`停在 ${time} · ${reason}`}</span>
      {children}
    </div>
  )
}
