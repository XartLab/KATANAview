// SPDX-License-Identifier: AGPL-3.0-only
import { sentenceReasons, type HeadlineSegment } from '../headline'
import { ReasonPhrase } from './ReasonGroup'
import { splitByMarks, type MarkdownMark as Mark } from '@katana-ui/react'
import { TextMark } from '../../ui/TextMark'

/**
 * 一段一段画一句话：数用读数的字体与语义色（跟 HeadlineView 同一组类名）。稿件（#1802）的句子在看板格子与收件箱里共用。
 * marks：按整句的纯文字（各段的字连起来）找出的标注，画在字上（数的那几段不标）。
 */
export function SegmentsView({
  segments,
  marks,
}: {
  segments: readonly HeadlineSegment[]
  marks?: (plain: string) => readonly Mark[]
}) {
  // 句子里有数取不到：数的位置是「—」，句末写一次原因（#2863，同 HeadlineView）。句子在别人的 <p> 里，所以原因是行内的。
  const reasons = sentenceReasons(segments)
  const found = marks ? marks(segments.map((segment) => segment.text).join('')) : []
  const offsets = [0]
  for (const segment of segments) offsets.push(offsets[offsets.length - 1] + segment.text.length)
  return (
    <>
      {segments.map((segment, index) => {
        const at = offsets[index]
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
      })}
      {reasons.length > 0 && (
        <span className="kc-an-headline-reason is-inline">
          {reasons.map((reason) => (
            <span key={reason}>
              <ReasonPhrase text={reason} />
            </span>
          ))}
        </span>
      )}
    </>
  )
}
