// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { JournalStats } from '@katanaview/ledger'
import { formatAmount, formatDuration, formatPnlMoney, formatRatio, pnlClass } from '../ledger-tables/journal-view'

// 高级统计（照 ATAS X Advanced Statistics，#232 实测）：三组——绩效指标（日均盈亏、最好 / 最差一笔、盈利天数、佣金合计、夏普）、
// 交易模式（日均笔数、平均持仓时长、恢复系数、最多连赢 / 连亏）、账户信息（活跃周期、最后交易日）。
// 悬停每一项看它的口径（完整定义在用户文档《交易日志》）。

type Item = { label: string; value: ReactNode; hint: string }

function Group({ title, items }: { title: string; items: readonly Item[] }) {
  return (
    <div className="kc-jr-adv-group">
      <h5>{title}</h5>
      <dl>
        {items.map((item) => (
          <div key={item.label} title={item.hint}>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function AdvancedStats({ stats, annualDays }: { stats: JournalStats; annualDays: number }) {
  const { t } = useLingui()
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 列表的分隔符（顿号式的逗号），不是文案
  const fees = stats.fees.length ? stats.fees.map((f) => `${formatAmount(f.amount)} ${f.currency}`).join('，') : '0'
  return (
    <section className="kc-jr-panel" aria-label={t`高级统计`}>
      <header>
        <h4>{t`高级统计`}</h4>
      </header>
      <div className="kc-jr-adv">
        <Group
          title={t`绩效指标`}
          items={[
            {
              label: t`日均盈亏`,
              value: (
                <span className={pnlClass(stats.avgDailyPnl)}>{formatPnlMoney(stats.avgDailyPnl, stats.currency)}</span>
              ),
              hint: t({ message: '净盈亏 ÷ 交易日数（有平仓的天）', context: 'tooltip' }),
            },
            {
              label: t`最好一笔`,
              value: <span className={pnlClass(stats.best)}>{formatPnlMoney(stats.best, stats.currency)}</span>,
              hint: t({ message: '单笔净盈亏最大', context: 'tooltip' }),
            },
            {
              label: t`最差一笔`,
              value: <span className={pnlClass(stats.worst)}>{formatPnlMoney(stats.worst, stats.currency)}</span>,
              hint: t({ message: '单笔净盈亏最小', context: 'tooltip' }),
            },
            {
              label: t`盈利天数`,
              value: stats.activeDays ? `${stats.winningDays} / ${stats.activeDays}` : '—',
              hint: t({ message: '当天净盈亏大于 0 的天数 / 交易日数', context: 'tooltip' }),
            },
            {
              label: t`佣金合计`,
              value: fees,
              hint: t({ message: '有盈亏的那些笔分摊到的手续费，不同币种分开写、不换算', context: 'tooltip' }),
            },
            {
              label: t`夏普比率`,
              value: formatRatio(stats.sharpe),
              hint: t({
                message: `日盈亏的平均 ÷ 样本标准差 × √${annualDays}，无风险利率 0；没有本金，用日盈亏金额代替日收益率；少于 2 个交易日算不出`,
                context: 'tooltip',
              }),
            },
          ]}
        />
        <Group
          title={t`交易模式`}
          items={[
            {
              label: t`日均笔数`,
              value: stats.avgTradesPerDay === null ? '—' : stats.avgTradesPerDay.toFixed(1),
              hint: t({ message: '笔数 ÷ 交易日数', context: 'tooltip' }),
            },
            {
              label: t`平均持仓时长`,
              value: formatDuration(stats.avgHoldMs),
              hint: t({ message: '平仓时间减开仓时间的平均；均价法的笔没有真实的开仓时间，不算', context: 'tooltip' }),
            },
            {
              label: t`恢复系数`,
              value: formatRatio(stats.recoveryFactor),
              hint: t({ message: '净盈亏 ÷ 最大回撤；没有回撤时算不出', context: 'tooltip' }),
            },
            {
              label: t`最多连赢`,
              value: String(stats.maxConsecWins),
              hint: t({ message: '按平仓时间，连续盈利的笔数最大值', context: 'tooltip' }),
            },
            {
              label: t`最多连亏`,
              value: String(stats.maxConsecLosses),
              hint: t({ message: '按平仓时间，连续亏损的笔数最大值', context: 'tooltip' }),
            },
          ]}
        />
        <Group
          title={t`账户信息`}
          items={[
            {
              label: t`活跃周期（天）`,
              value: stats.activityPeriodDays ? String(stats.activityPeriodDays) : '—',
              hint: t({ message: '第一个到最后一个交易日之间的日历天数，含两头', context: 'tooltip' }),
            },
            {
              label: t`交易日数`,
              value: stats.activeDays ? String(stats.activeDays) : '—',
              hint: t({ message: '有平仓的天数', context: 'tooltip' }),
            },
            {
              label: t`最后交易日`,
              value: stats.lastTradeDay ?? '—',
              hint: t({ message: '最后一笔平仓的本地日期', context: 'tooltip' }),
            },
          ]}
        />
      </div>
    </section>
  )
}
