// SPDX-License-Identifier: AGPL-3.0-only
import { splitByMarks, type TextMark as Mark } from '../../ui/text-marks'
import { TextMark } from '../../ui/TextMark'
import type { HeadlineSegment } from '../headline'

/**
 * 一段一段画一句话：数用读数的字体与语义色（跟 HeadlineView 同一组类名）。稿件（#1802）的句子在看板格子与收件箱里共用。
 * marks（#2793）：按整句的纯文字（各段的字连起来）找出的标注，画在字上（数的那几段不标）。
 */
export function SegmentsView({
  segments,
  marks,
}: {
  segments: readonly HeadlineSegment[]
  marks?: (plain: string) => readonly Mark[]
}) {
  const found = marks ? marks(segments.map((segment) => segment.text).join('')) : []
  let offset = 0
  return segments.map((segment, index) => {
    const at = offset
    offset += segment.text.length
    if (segment.value)
      return (
        <span
          key={index}
          className={`kc-an-headline-value${segment.tone ? ` is-${segment.tone}` : ''}${segment.unavailable ? ' is-unavailable' : ''}`}
        >
          {segment.text}
        </span>
      )
    if (found.length === 0) return segment.text
    return (
      <span key={index}>
        {splitByMarks(segment.text, found, at).map((piece, k) =>
          piece.mark ? (
            <TextMark key={k} label={piece.mark.label} head={piece.mark.head}>
              {piece.text}
            </TextMark>
          ) : (
            piece.text
          ),
        )}
      </span>
    )
  })
}
