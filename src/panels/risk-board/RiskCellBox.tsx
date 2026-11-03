// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Lcd } from '../../ui/Lcd'
import { ENFORCE_TEXT, ENFORCE_TIP } from '../ledger-tables/loss-limits-model'
import { LEVEL_TEXT, type RiskCell } from './risk-board-model'

// 一格：点阵标签（限额名 + 账户短码）· LCD 当前值 + 小字限额 · 点阵纹理条（预警线 80% 琥珀 1px，硬限在右端红 2px）· 档位文字。
// 三档：正常 / 接近 / 越限；颜色之外还有文字。越限整格边框红，接近边框琥珀（设计卡 RiskBoard）。

export function RiskCellBox({ cell }: { cell: RiskCell }) {
  const { i18n, t } = useLingui()
  const percent = cell.usage === null ? null : Math.round(cell.usage * 100)
  return (
    <li className={`kc-rb-cell is-${cell.level}`} data-testid={`cell-${cell.kind}-${cell.code}`}>
      <div className="kc-rb-label">
        <span className="kc-rb-name">{cell.name}</span>
        <span className="kc-rb-acc" title={cell.accountName}>
          {cell.code}
        </span>
        {!cell.enforced && (
          <span className="kc-rb-soft" title={i18n._(ENFORCE_TIP)}>
            {i18n._(ENFORCE_TEXT)}
          </span>
        )}
      </div>
      {percent === null ? (
        <>
          <span className="kc-rb-limit">{t`限额 ${cell.limitText}`}</span>
          <p className="kc-rb-note">{cell.note ?? t`暂时算不出`}</p>
        </>
      ) : (
        <>
          <div className="kc-rb-read">
            <Lcd label={cell.estimate ? t`当前 · 估算` : t`当前`} value={cell.current} />
            <span className="kc-rb-limit">{t`限额 ${cell.limitText}`}</span>
          </div>
          <span
            className="kc-rb-meter"
            role="meter"
            aria-label={t`${cell.name}使用度（${cell.code}）`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(percent, 100)}
            aria-valuetext={`${percent}%`}
          >
            <span className="kc-rb-fill" style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
            <span className="kc-rb-warn" aria-hidden="true" />
            <span className="kc-rb-hard" aria-hidden="true" />
          </span>
          <div className="kc-rb-foot">
            <span className={`kc-rb-level is-${cell.level}`}>
              {i18n._(LEVEL_TEXT[cell.level])} {percent}%
            </span>
            <span className="kc-rb-action">
              {cell.actionText}
              {cell.locking && t` · 已锁`}
            </span>
          </div>
        </>
      )}
    </li>
  )
}
