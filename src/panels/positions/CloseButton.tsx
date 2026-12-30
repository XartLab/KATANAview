// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Bell, Pencil, X } from 'lucide-react'
import { useCloseControls } from './close-context'
import type { BookRow } from '../ledger-tables/position-book'
import '../../styles/lot-reminders.css'

// 行尾的保护与平仓按钮（照 TradingView 仓位页行尾的 ✎ 与关闭钮 ✕）。✎ 打开保护仓位框（#1732 F3，只有叶行有）；
// ✕ 悬停写「平仓」，点它：名义价值超过确认门槛才弹确认，门槛空着直接平。
// 点不了时仍是按钮（aria-disabled），悬停说为什么，不拦点击冒泡到整行（点按钮不应换图）。

export function CloseButton({ row }: { row: BookRow }) {
  const { t } = useLingui()
  const controls = useCloseControls()
  if (!controls || row.legs.length === 0) return null
  const { start } = controls
  const state = controls.availability(row, 'close')
  const protect = row.kind === 'leaf' ? controls.protectState(row) : null
  const lots = row.kind === 'leaf' ? (controls.lotState?.(row) ?? null) : null
  const label =
    row.kind === 'group'
      ? t({ message: `${plural(row.legs.length, { other: '平掉这一组的 # 条仓位' })}`, context: 'tooltip' })
      : t({ message: '平仓', context: 'tooltip' })
  return (
    <span className="kc-pb-actions">
      {lots && (
        <button
          type="button"
          className={`kc-pb-close kc-pb-lots${lots.ok ? '' : ' is-off'}${lots.count > 0 ? ' is-set' : ''}`}
          aria-label={
            lots.count > 0
              ? t`持仓提醒（${plural(lots.count, { other: '# 条生效' })}）：${row.main}`
              : t`设持仓提醒：${row.main}`
          }
          aria-disabled={!lots.ok}
          title={
            lots.ok
              ? lots.count > 0
                ? t({ message: `${plural(lots.count, { other: '按买入批次设了 # 条提醒' })}`, context: 'tooltip' })
                : t({ message: '按买入批次设止盈、止损、到期提醒', context: 'tooltip' })
              : lots.why
          }
          onClick={(event) => {
            event.stopPropagation()
            if (lots.ok) controls.lots?.(row)
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Bell aria-hidden="true" />
          {lots.count > 0 && <span className="kc-pb-lots-count">{lots.count}</span>}
        </button>
      )}
      {protect && (
        <button
          type="button"
          className={`kc-pb-close${protect.ok ? '' : ' is-off'}`}
          aria-label={t`保护仓位：${row.main}`}
          aria-disabled={!protect.ok}
          title={protect.ok ? t({ message: '保护仓位（止盈、止损）', context: 'tooltip' }) : protect.why}
          onClick={(event) => {
            event.stopPropagation()
            if (protect.ok) controls.protect(row)
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Pencil aria-hidden="true" />
        </button>
      )}
      {start && (
        <button
          type="button"
          className={`kc-pb-close${state.ok ? '' : ' is-off'}`}
          aria-label={t`${label}：${row.main}`}
          aria-disabled={!state.ok}
          title={state.ok ? label : state.why}
          onClick={(event) => {
            event.stopPropagation()
            if (state.ok) start(row, 'close')
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <X aria-hidden="true" />
        </button>
      )}
    </span>
  )
}
