// SPDX-License-Identifier: AGPL-3.0-only
import { Sparkline } from '@katana-ui/react'

// 时段条：一天切成几段，每段一小格（段名、迷你走势、主读数、一个词、一行脚注），点一格展开它（由调用方画展开的内容）。
// 复盘总结的四段条（#2977）先用它；不带数据、不带文案，都由调用方给。KatanaUI 里没有这样的件（2026-12-22 查 @katana-ui/react 的 quotes、cn 出口），
// 先放应用适配层，应搬去 KatanaUI（跟 Sparkline 并排），搬之前在这里（AGENTS.md「组件库已搬出」）。
// 迷你走势用 KatanaUI 的 Sparkline：baseline 画法以段首为界，段首之上涨色、之下跌色（跟涨跌配色走）；null 是缺的分钟，线在那里断开，不连过去。
// 格子等宽（grid 四列）；窄格（容器宽不到 360px，见 period-strip 的容器查询）收起时间范围与脚注的前缀，读数换小一号。

export type PeriodCell = {
  id: string
  /** 段名（「开盘」）与时间范围（「09:30–10:00」）。 */
  label: string
  range: string
  /** 迷你走势：从旧到新，null 是缺；基准是段首。少于两个有效值不画线。 */
  values: readonly (number | null)[]
  baseline: number | null
  /** 主读数（调用方格式化好，如「+0.25%」）与涨跌色。 */
  value: string
  tone: 'up' | 'down' | 'flat'
  /** 一个词（形态，或「未到」「缺」）。 */
  word: string
  /** 脚注（「成交 30%」），没有是空串。 */
  foot: string
  /** 没有读数（未到、缺）：整格调暗，不能展开。 */
  muted: boolean
  /** 读屏名（整句）。 */
  description: string
}

export function RecapPeriodStrip({
  cells,
  selected,
  onSelect,
  label,
  compact = false,
}: {
  cells: readonly PeriodCell[]
  /** 展开着的那一格；null 是都没展开。 */
  selected: string | null
  onSelect: (id: string | null) => void
  label: string
  /** 紧凑：不画迷你走势与脚注，只写段名、读数、词（几条并排比时用）。 */
  compact?: boolean
}) {
  return (
    <div className={`kc-period-strip${compact ? ' is-compact' : ''}`} role="group" aria-label={label}>
      {cells.map((cell) => {
        const open = selected === cell.id
        return (
          <button
            key={cell.id}
            type="button"
            className={`kc-period-cell is-${cell.tone}${cell.muted ? ' is-muted' : ''}${open ? ' is-open' : ''}`}
            aria-expanded={cell.muted ? undefined : open}
            aria-label={cell.description}
            disabled={cell.muted}
            onClick={() => onSelect(open ? null : cell.id)}
          >
            <span className="kc-period-head">
              <span className="kc-period-name">{cell.label}</span>
              <span className="kc-period-range">{cell.range}</span>
            </span>
            {!compact && (
              <span className="kc-period-spark" aria-hidden="true">
                {cell.values.filter((value) => value !== null).length > 1 && cell.baseline !== null ? (
                  <Sparkline
                    values={cell.values}
                    baseline={cell.baseline}
                    variant="baseline"
                    showLast={false}
                    label={cell.description}
                    height={22}
                    width={72}
                  />
                ) : null}
              </span>
            )}
            <span className="kc-period-value">{cell.value}</span>
            <span className="kc-period-word">{cell.word}</span>
            {!compact && <span className="kc-period-foot">{cell.foot}</span>}
          </button>
        )
      })}
    </div>
  )
}
