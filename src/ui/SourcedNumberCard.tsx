// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'

// 带出处的数字卡：表格里一个数的悬停卡，名字、值，下面几行「名：值」，再几句补充。只管样子，开关与定位在调用方的弹层里。

export function SourcedNumberCard({
  name,
  value,
  rows,
  notes = [],
  footer,
}: {
  name: string
  value: string
  rows: readonly (readonly [string, string])[]
  notes?: readonly string[]
  /** 卡底一行小字（键盘怎么用）。 */
  footer?: ReactNode
}) {
  return (
    <div className="kc-numcard">
      <div className="kc-numcard-head">
        <span className="kc-numcard-name">{name}</span>
        <span className="kc-numcard-value">{value}</span>
      </div>
      <dl className="kc-numcard-rows">
        {rows.map(([label, text]) => (
          <div key={label} className="kc-numcard-row">
            <dt>{label}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      {notes.length > 0 && (
        <ul className="kc-numcard-notes">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {footer && <div className="kc-numcard-foot">{footer}</div>}
    </div>
  )
}
