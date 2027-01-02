// SPDX-License-Identifier: AGPL-3.0-only
import { Markdown } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { footnoteSource } from '../../analysis/cite-source'
import { extractFootnotes } from '../../analysis/reply-tools'
import { adviceMarker } from '../../analysis/trade-advice'
import { useServiceSources } from '../../connections/sources/data-sources'
import { knownDataset } from '../../connections/sources/sources'
import { Cite } from '../../ui/Cite'
import { renderTextMarkPiece, useMarkdownLabels } from '../../ui/markdown-helpers'
import { BriefBlock } from './BriefBlock'

// 报告正文（#1915 第五刀）：无人值守的运行写的报告引数据带 [^dataset:id] / [^external:标题] 脚注（#1069），画成来源角标，认不出的不画并写明原因。
// 做法同对话里的 ReplyText（panels/alice-session/，面板之间不互相引入，所以这里照它写一份）：数据集认的是已连接的服务提供的，服务的清单到了或变了重画。
// 不带「打开原表」（收件箱里没有放到工作区的去处）。像买卖指令的措辞（#2793）在原文上标出、悬停写理由（同 ReplyText）。

const BRIEF_BLOCK = /```katana-brief\n([\s\S]*?)```/g

/** 报告里的 katana-brief 代码块拆出来画成稿件块，其余照 Markdown 画。 */
export function ReportText({
  text,
  className,
  origin,
  agent,
}: {
  text: string
  className?: string
  /** 这份报告的来源标识（稿件库按它认「同一份只收一次」）与写稿的是谁。 */
  origin: string
  agent: string
}) {
  const pieces: ({ markdown: string } | { brief: string })[] = []
  let last = 0
  for (const match of text.matchAll(BRIEF_BLOCK)) {
    pieces.push({ markdown: text.slice(last, match.index) }, { brief: match[1]! })
    last = match.index + match[0].length
  }
  pieces.push({ markdown: text.slice(last) })
  return (
    <>
      {pieces.map((piece, index) =>
        'brief' in piece ? (
          <BriefBlock key={index} code={piece.brief} origin={`${origin}:${index}`} agent={agent} />
        ) : piece.markdown.trim() ? (
          <PlainReport key={index} text={piece.markdown} {...(className ? { className } : {})} />
        ) : null,
      )}
    </>
  )
}

function PlainReport({ text, className }: { text: string; className?: string }) {
  const services = useServiceSources()
  const { i18n } = useLingui()
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- i18n.locale 不在函数里读，只用来在切了语言时重算理由
  const annotations = useMemo(() => ({ find: adviceMarker(i18n), render: renderTextMarkPiece }), [i18n, i18n.locale])
  const labels = useMarkdownLabels()
  const footnotes = useMemo(
    () =>
      extractFootnotes(text, (id) => {
        const known = knownDataset(id)
        return known ? footnoteSource(known.spec) : null
      }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- services 不在函数里读，只用来在服务的清单变了时重算
    [text, services],
  )
  return (
    <>
      <Markdown
        {...(className ? { className } : {})}
        text={footnotes.text}
        annotations={annotations}
        labels={labels}
        slots={footnotes.cites.map((sources, index) => (
          <Cite key={index} sources={sources} />
        ))}
      />
      {footnotes.problems.map((problem) => (
        <p key={problem} className="kc-inbox-stale" role="status">
          {problem}
        </p>
      ))}
    </>
  )
}
