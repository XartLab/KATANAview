// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'

// 带出处的数字卡（#2851）：表格里一个数的悬停卡，写它叫什么、是多少，下面几行「名：值」（报告期、公告日、单位、口径……），再几句补充（为什么空、提醒）。
// 只管样子，不管开关与定位：放在调用方的弹层里（自选的财务格用 Popover 锚在格上）。通用件，应搬去 KatanaUI（PR #2851 的「应搬到 KatanaUI 的件」）。
// 版式照「来源卡」（ui/Cite.tsx 的 CitePanel）：名字用数据字、值用等宽数字右对齐，行与行之间不加框，只靠留白分开（不变量：块与块之间靠细线和留白）。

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
