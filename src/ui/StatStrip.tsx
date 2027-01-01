// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import type { ReactNode } from 'react'

// 一排统计格（#2787 数据体检的画像先用）：每格一个小标签、一个数，格与格之间是细线，不加框（不变量清单「版式」：块与块靠细线和留白分开）。
// 数是等宽数字（tabular-nums），字号是标题档（大字档只给报头）。tone 只给数上色，走状态语义色（danger / warn / info），neutral 是正文色、muted 是灰；
// 颜色之外由调用方在标签或 hint 里写字，不只靠颜色。给了 onSelect 的格是按钮（例：点画像里的「坏行」跳到那一组）。
// 通用件，本该在 KatanaUI；这一轮先放应用里，PR 里列在「应搬到 KatanaUI 的件」。样式在 ui.css 的 .k-stat-strip。

export type StatTone = 'neutral' | 'danger' | 'warn' | 'info' | 'muted'

export type StatItem = {
  id: string
  label: string
  value: ReactNode
  /** 数下面一行小字（单位、说明）。 */
  hint?: ReactNode
  tone?: StatTone
  /** 给了就是按钮，读屏名是 label 加 value 的文字（调用方给 ariaLabel 时用它）。 */
  onSelect?: () => void
  ariaLabel?: string
  /** 宽格（例：两个日期的覆盖区间）：窄的时候独占一行。宽格要排在最前面（窄版式按「它之后第几格」断行）。 */
  wide?: boolean
}

export function StatStrip({ items, label }: { items: readonly StatItem[]; label: string }) {
  return (
    <div className="k-stat-strip">
      <ul className="k-stat-list" aria-label={label}>
        {items.map((item) => {
          const body = (
            <>
              <span className="k-stat-label">{item.label}</span>
              <span className="k-stat-value" data-tone={item.tone ?? 'neutral'}>
                {item.value}
              </span>
              {item.hint !== undefined && <span className="k-stat-hint">{item.hint}</span>}
            </>
          )
          return (
            <li key={item.id} className="k-stat" data-stat={item.id} data-wide={item.wide || undefined}>
              {item.onSelect ? (
                <Button variant="ghost" className="k-stat-button" onClick={item.onSelect} aria-label={item.ariaLabel}>
                  {body}
                </Button>
              ) : (
                body
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
