// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'

/** 一块内容还在等时写的那句话。带上「还在等」的记号，它下面的注脚跟它一起出现，不先画出来再被顶走（analysis.css 的 kc-an-pending）。 */
export function Waiting({ children }: { children: ReactNode }) {
  return (
    <>
      <span hidden className="kc-an-pending" />
      {children}
    </>
  )
}
