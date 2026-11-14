// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Pencil, X } from 'lucide-react'
import { useCloseControls } from './close-context'
import type { BookRow } from '../ledger-tables/position-book'

// 行尾的保护与平仓按钮（照 TradingView 仓位页行尾的 ✎ 与关闭钮 ✕）。✎ 打开保护仓位框（#1732 F3，只有叶行有）；
// ✕ 悬停写「平仓」，点它走确认（设置 › 交易 › 一键交易打开后直接平）。
// 点不了时仍是按钮（aria-disabled），悬停说为什么，不拦点击冒泡到整行（点按钮不应换图）。

export function CloseButton({ row }: { row: BookRow }) {
  const { t } = useLingui()
  const controls = useCloseControls()
  if (!controls || row.legs.length === 0) return null
  const state = controls.availability(row, 'close')
  const protect = row.kind === 'leaf' ? controls.protectState(row) : null
  const label =
    row.kind === 'group'
      ? t({ message: `${plural(row.legs.length, { other: '平掉这一组的 # 条仓位' })}`, context: 'tooltip' })
      : t({ message: '平仓', context: 'tooltip' })
  return (
    <span className="kc-pb-actions">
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
      <button
        type="button"
        className={`kc-pb-close${state.ok ? '' : ' is-off'}`}
        aria-label={t`${label}：${row.main}`}
        aria-disabled={!state.ok}
        title={state.ok ? label : state.why}
        onClick={(event) => {
          event.stopPropagation()
          if (state.ok) controls.start(row, 'close')
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <X aria-hidden="true" />
      </button>
    </span>
  )
}
