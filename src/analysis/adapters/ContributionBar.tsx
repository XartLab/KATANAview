// SPDX-License-Identifier: AGPL-3.0-only
import type { FocusEvent, PointerEvent } from 'react'

// 分段贡献条（#2856，龙头分的 6 段拆解）：一根横条按满分分成几段，每段长 = 这一项贡献的分 ÷ 满分，颜色由调用方按项给（用 token）。
// 缺的项（value 为 null）不画段、不占长度：条的总长就是总分，缺什么由调用方在旁边与悬停卡里写。
// 通用的件，应搬到 KatanaUI（PR 正文「应搬到 KatanaUI 的件」）；这一轮来不及发版，先放在应用里。悬停卡由调用方画（onActive 报当前段）。

export type ContributionPart = {
  key: string
  /** 读屏念的名字。 */
  label: string
  /** 这一项贡献的分；缺是 null。 */
  value: number | null
  /** 段的颜色（CSS 值，用 token：var(--series-1)）。 */
  color: string
}

export function ContributionBar({
  parts,
  max,
  label,
  active,
  onActive,
}: {
  parts: readonly ContributionPart[]
  /** 满分（整根条的长度对应的分）。 */
  max: number
  /** 整根条的读屏名（如「龙头分 72，按 5/6 项算」）。 */
  label: string
  /** 正在看的那一段（高亮，其余变淡）；null 是都不变淡。 */
  active?: string | null
  /** 指针进出某一段、键盘焦点进出整根条（key 为 null 时整根条）。 */
  onActive?: (key: string | null, target: HTMLElement | null) => void
}) {
  const enter = (key: string | null) => (event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) =>
    onActive?.(key, event.currentTarget)
  return (
    <span
      className="kc-cb"
      role="img"
      aria-label={label}
      tabIndex={onActive ? 0 : undefined}
      onFocus={onActive ? enter(null) : undefined}
      onBlur={onActive ? () => onActive(null, null) : undefined}
      onPointerLeave={onActive ? () => onActive(null, null) : undefined}
    >
      {parts.map((part) =>
        part.value === null || part.value <= 0 ? null : (
          <span
            key={part.key}
            className={`kc-cb-seg${active && active !== part.key ? ' is-dim' : ''}`}
            data-key={part.key}
            style={{ width: `${Math.min(100, (part.value / max) * 100)}%`, background: part.color }}
            onPointerEnter={onActive ? enter(part.key) : undefined}
          />
        ),
      )}
    </span>
  )
}
