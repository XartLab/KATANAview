// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { Tooltip } from './Tooltip'

// 原文上的一处标注（#2793）：下划虚线用语义色 warning（不用涨跌红绿，A 股的红绿留给价格），悬停出理由。
// 一处标注被 Markdown 的粗体、链接切成几截时，只有第一截（head）带 data-label、能被 MarkCounter 数到和定位到。
// 通用件，应搬到 KatanaUI（跟 MarkCounter 一起）。

export function TextMark({ label, head = true, children }: { label: string; head?: boolean; children: ReactNode }) {
  return (
    <Tooltip label={label} side="top">
      <mark
        className="k-mark"
        data-label={head ? label : undefined}
        data-mark-head={head ? '' : undefined}
        tabIndex={head ? -1 : undefined}
      >
        {children}
      </mark>
    </Tooltip>
  )
}
