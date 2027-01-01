// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { signedBars } from '@katana-ui/react/blocks'
import { snappy } from '@katana-ui/react/motion'
import { motion } from 'motion/react'
import { useLingui } from '@lingui/react/macro'
import { openJournal } from '../kit/today-view'
import type { PanelContext } from '../kit/types'
import { TodayEmpty } from '../ledger-tables/TodayEmpty'
import { sourceName, useToday } from '../ledger-tables/use-today'
import { todayAmount } from '../ledger-tables/today-model'
import { RollingText } from '../../ui/RollingText'

export function TodayAttribution({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const { groups, selected, labels, dim, host, issue, style } = useToday(ctx)
  const change = (dimension: string, key = '') =>
    ctx.dispatch({ type: 'set', key: 'todayFocus', value: `${dimension}|${key}` })
  const closes = () => openJournal(host, 'trips')
  return (
    <div className="kc-today kc-today-bars" style={style}>
      <div className="kc-today-actions">
        {(
          [
            ['strategy', t`策略`],
            ['instrument', t`品种`],
            ['venue', t`交易所`],
          ] as const
        ).map(([id, label]) => (
          <Button variant="ghost" size="sm" key={id} aria-pressed={id === dim} onClick={() => change(id)}>
            {label}
          </Button>
        ))}
        {selected && <Button variant="ghost" size="sm" onClick={() => change(dim)}>{t`取消筛选`}</Button>}
        <Button variant="ghost" size="sm" onClick={closes}>{t`查看平仓单`}</Button>
      </div>
      {issue || !groups.length ? (
        <TodayEmpty
          reason={issue ?? t`今天还没有平仓记录，无法按平仓单归因`}
          label={t`查看成交`}
          action={() => openJournal(host, 'executions')}
        />
      ) : (
        groups.map((g) => {
          const title = `${sourceName(g.source)} · ${g.currency}${g.estimated ? t` · 估算` : ''}`
          if (g.net === null)
            return (
              <TodayEmpty
                key={g.id}
                reason={t`${title} 缺开仓成本或费用币种不一致，无法算净额`}
                label={t`核对日志`}
                action={closes}
              />
            )
          // AttributionBars 会按绝对值重排亏损。这里保留日志净额降序，让同一行跟随新名次。
          const scale = g.bars.reduce((max, b) => Math.max(max, Math.abs(b.value)), 0)
          return (
            <section key={g.id}>
              <small>
                {title} · {t`按平仓单归属`}
              </small>
              {signedBars(g.bars.map((b) => b.value)).map(({ index, value }) => {
                const { key } = g.bars[index]
                const label = labels.get(key) ?? key
                const text = todayAmount(value)
                const width = scale ? (Math.abs(value) / scale) * 50 : 0
                return (
                  <motion.button
                    key={key}
                    type="button"
                    className="kc-today-bar"
                    data-sign={Math.sign(value)}
                    layout="position"
                    transition={snappy}
                    aria-pressed={selected === key}
                    onClick={() => change(dim, key === selected ? '' : key)}
                  >
                    <span title={label}>{label}</span>
                    <span className="kc-today-track">
                      <span style={{ width: `${width}%`, left: `${value < 0 ? 50 - width : 50}%` }} />
                    </span>
                    <span className="kc-today-pnl">
                      <RollingText text={text} value={value} animate />
                    </span>
                  </motion.button>
                )
              })}
            </section>
          )
        })
      )}
    </div>
  )
}
