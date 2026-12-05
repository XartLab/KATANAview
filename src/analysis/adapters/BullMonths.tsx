// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { BullMonth } from '../bull-model'

// 近一年牛股的月份条（#2724，复盘吧 Z102「按月份筛」）：存档的每个月一根等宽柱，柱高 = 那个月起涨、进了榜的只数（只用高度表达这一个量，
// 不再拿颜色深浅表达第二个量）；选中的月份用最亮的墨色，别的用中性墨色（不用强调色：橙红在红涨绿跌下像「涨」），只数是 0 的月份只画一条底线。点一根筛到那个月，再点一次（或点「全部」）取消。
// 悬停或键盘移到一根，柱条下方出一张小卡（放上方会被格子的上沿裁掉）：月份、只数、那个月最强的一只与它的区间涨幅。小卡不加动效：这是扫着看的条，出卡要跟手。
// 柱是按钮（aria-pressed），左右键在按钮之间走靠浏览器的 Tab；读屏念「2026-03，5 只，最强 模拟妖股 +519.2%」。
// 应搬去 KatanaUI（「带选中与悬停卡的分类柱条」），PR 正文列着。

const cardPosition = (index: number, count: number) => {
  const center = ((index + 0.5) / count) * 100
  if (center < 25) return { left: 0 }
  if (center > 75) return { right: 0 }
  return { left: `${center}%`, transform: 'translateX(-50%)' }
}

export function BullMonths({
  months,
  selected,
  onSelect,
  total,
  format,
}: {
  months: readonly BullMonth[]
  /** 'all' 或 YYYY-MM。 */
  selected: string
  onSelect: (month: string) => void
  total: number
  /** 区间涨幅（小数）→ 显示的字（「+519.2%」）。 */
  format: (value: number | null) => string
}) {
  const { t } = useLingui()
  const [hover, setHover] = useState<string | null>(null)
  const max = Math.max(1, ...months.map((item) => item.count))
  const shown = months.find((item) => item.month === hover)
  const describe = (item: BullMonth) =>
    item.best
      ? t`${item.month}：起涨入榜 ${item.count} 只，最强 ${item.best.name} ${format(item.best.changePercent)}`
      : t`${item.month}：没有起涨入榜的票`
  return (
    <div className="kc-an-bull-months">
      <button
        type="button"
        className="kc-an-bull-month-all"
        aria-pressed={selected === 'all'}
        onClick={() => onSelect('all')}
      >
        <span>{t`全部`}</span>
        <b>{total}</b>
      </button>
      <div
        className="kc-an-bull-month-bars"
        role="group"
        aria-label={t`按起涨月份筛`}
        onPointerLeave={() => setHover(null)}
      >
        {months.map((item, at) => {
          const month = Number(item.month.slice(5))
          // 柱下只写月；第一根与每年一月下面再写一行年份（两位），十几根柱、360 宽的格子也放得下。
          const year = at === 0 || month === 1 ? item.month.slice(2, 4) : ''
          return (
            <button
              key={item.month}
              type="button"
              className={`kc-an-bull-month${item.count === 0 ? ' is-empty' : ''}`}
              aria-pressed={selected === item.month}
              aria-label={describe(item)}
              disabled={item.count === 0 && selected !== item.month}
              onClick={() => onSelect(selected === item.month ? 'all' : item.month)}
              onPointerEnter={() => setHover(item.month)}
              onFocus={() => setHover(item.month)}
              onBlur={() => setHover(null)}
            >
              <span className="kc-an-bull-month-track" aria-hidden="true">
                <span className="kc-an-bull-month-bar" style={{ height: `${(item.count / max) * 100}%` }} />
              </span>
              <span className="kc-an-bull-month-count" aria-hidden="true">
                {item.count > 0 ? item.count : ''}
              </span>
              <span className="kc-an-bull-month-label" aria-hidden="true">
                {month}
              </span>
              <span className="kc-an-bull-month-year" aria-hidden="true">
                {year}
              </span>
            </button>
          )
        })}
        {shown && (
          <span
            className="kc-an-bull-month-card"
            role="status"
            // 卡的中线对着柱，两头靠边的几根不让卡伸出格子：左边的往右推、右边的往左推。
            style={cardPosition(months.indexOf(shown), months.length)}
          >
            <b>{shown.month}</b>
            {shown.best ? (
              <>
                <span>{t`起涨入榜 ${shown.count} 只`}</span>
                <span>
                  {t`最强`} {shown.best.name} <em>{format(shown.best.changePercent)}</em>
                </span>
              </>
            ) : (
              <span>{t`没有起涨入榜的票`}</span>
            )}
          </span>
        )}
      </div>
    </div>
  )
}
