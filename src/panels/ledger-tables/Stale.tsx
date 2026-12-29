// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { stoppedText } from './position-risk'

/** 行情或服务断开后留着的最后一个数：变淡，悬停写停在几点；还在走就照原样画。 */
export function Stale({ at, children }: { at: number | null; children: ReactNode }) {
  if (at === null) return children
  return (
    <span className="kc-stopped" title={stoppedText(at) ?? undefined}>
      {children}
    </span>
  )
}
