// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import type { HeadlineSegment } from '../headline'

/** 结论句：一句话放在工具最上面，比正文大一档；算出来的数用读数的字体，按正负或指定的语义色上色。cite：句末的来源角标。 */
export function HeadlineView({ segments, cite }: { segments: readonly HeadlineSegment[]; cite?: ReactNode }) {
  return (
    <p className="kc-an-headline">
      {segments.map((segment, i) =>
        segment.value ? (
          <span
            key={i}
            className={`kc-an-headline-value${segment.tone ? ` is-${segment.tone}` : ''}${segment.unavailable ? ' is-unavailable' : ''}`}
          >
            {segment.text}
          </span>
        ) : (
          segment.text
        ),
      )}
      {cite}
    </p>
  )
}
