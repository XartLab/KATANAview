// SPDX-License-Identifier: AGPL-3.0-only
import { sentenceReasons, type HeadlineSegment } from '../headline'
import { ReasonPhrase } from './ReasonGroup'

/** 一段一段画一句话：数用读数的字体与语义色（跟 HeadlineView 同一组类名）。稿件（#1802）的句子在看板格子与收件箱里共用。 */
export function SegmentsView({ segments }: { segments: readonly HeadlineSegment[] }) {
  // 句子里有数取不到：数的位置是「—」，句末写一次原因（#2863，同 HeadlineView）。句子在别人的 <p> 里，所以原因是行内的。
  const reasons = sentenceReasons(segments)
  return (
    <>
      {segments.map((segment, index) =>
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
      )}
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
