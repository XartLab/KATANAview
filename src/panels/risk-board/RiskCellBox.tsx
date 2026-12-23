// SPDX-License-Identifier: AGPL-3.0-only
import { Meter } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { Lcd } from '../../ui/Lcd'
import { ENFORCE_TEXT, ENFORCE_TIP } from '../ledger-tables/loss-limits-model'
import { LEVEL_TEXT, type RiskCell } from './risk-board-model'

// 预警与越限同 execution/risk/evaluate.ts 的 levelOf（2026-12-23 读）。超额时按实际使用度扩大量程。
export function RiskCellBox({ cell }: { cell: RiskCell }) {
  const { i18n, t } = useLingui()
  const percent = cell.usage === null ? null : cell.usage * 100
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
          <Meter
            className="kc-rb-meter"
            label={t`${cell.name}使用度（${cell.code}）`}
            value={percent}
            valueText={`${i18n._(LEVEL_TEXT[cell.level])} ${Math.round(percent)}%`}
            warnAt={80}
            hardAt={100}
            limitLabels={{ warn: t`预警 80%`, hard: t`限额 100%` }}
            tone="ok"
          />
          <div className="kc-rb-foot">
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
