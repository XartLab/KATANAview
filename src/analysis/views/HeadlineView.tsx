// SPDX-License-Identifier: AGPL-3.0-only
import type { HeadlineSegment } from '../headline'

/** 结论句：一句话放在工具最上面，比正文大一档；算出来的数用读数的字体，按正负或指定的语义色上色。 */
export function HeadlineView({ segments }: { segments: readonly HeadlineSegment[] }) {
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
    </p>
  )
}
