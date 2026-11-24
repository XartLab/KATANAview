// SPDX-License-Identifier: AGPL-3.0-only
import type { HeadlineSegment } from '../headline'

/** 一段一段画一句话：数用读数的字体与语义色（跟 HeadlineView 同一组类名）。稿件（#1802）的句子在看板格子与收件箱里共用。 */
export function SegmentsView({ segments }: { segments: readonly HeadlineSegment[] }) {
  return segments.map((segment, index) =>
    segment.value ? (
      <span
        key={index}
        className={`kc-an-headline-value${segment.tone ? ` is-${segment.tone}` : ''}${segment.unavailable ? ' is-unavailable' : ''}`}
      >
        {segment.text}
      </span>
    ) : (
      segment.text
    ),
  )
}
