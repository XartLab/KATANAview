// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'

// 估算块（#387 第三版对齐稿，组件卡 LCDReadout 的凹陷读数窗）：点阵小标签 EST、右上一行「估算，不是成交价」，
// 下面一行一项：名义价值、手续费，永续再加所需保证金、可用保证金、预估强平价。算不出的项写「—」，不猜。

export type EstimateRow = { label: string; value: string | null; unit?: string }

export function TicketEstimate({ rows }: { rows: readonly EstimateRow[] }) {
  const { t } = useLingui()
  return (
    <section className="kc-ot-est" aria-label={t`估算`}>
      <header className="kc-ot-est-head">
        <span className="kc-ot-est-tag">EST</span>
        <span>{t`估算，不是成交价`}</span>
      </header>
      <dl>
        {rows.map((row) => (
          <div key={row.label} className="kc-ot-est-row">
            <dt>{row.label}</dt>
            <dd>
              <span className="kc-ot-est-value">{row.value ?? '—'}</span>
              {row.unit && row.value !== null && <span className="kc-ot-est-unit">{row.unit}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
