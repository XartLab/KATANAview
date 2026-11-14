// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo } from 'react'
import { footnoteSource } from '../../analysis/cite-source'
import { extractFootnotes } from '../../analysis/reply-tools'
import { useServiceSources } from '../../connections/data-sources'
import { knownDataset } from '../../connections/sources'
import { Cite } from '../../ui/Cite'
import { Markdown } from '../../ui/Markdown'

// 报告正文（#1915 第五刀）：无人值守的运行写的报告引数据带 [^dataset:id] / [^external:标题] 脚注（#1069），画成来源角标，认不出的不画并写明原因。
// 做法同对话里的 ReplyText（panels/alice-session/，面板之间不互相引入，所以这里照它写一份）：数据集认的是已连接的服务提供的，服务的清单到了或变了重画。
// 不带「打开原表」（收件箱里没有放到工作区的去处）。

export function ReportText({ text, className }: { text: string; className?: string }) {
  const services = useServiceSources()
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
