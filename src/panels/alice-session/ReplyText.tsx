// SPDX-License-Identifier: AGPL-3.0-only
import { Markdown } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useContext, useMemo } from 'react'
import { sourceTableDefinition } from '../../analysis/cite-wiring'
import { footnoteSource, type CitedSource } from '../../analysis/cite-source'
import { adviceMarker } from '../../analysis/trade-advice'
import { extractFootnotes } from '../../analysis/reply-tools'
import { knownDataset } from '../../connections/sources/sources'
import { useServiceSources } from '../../connections/sources/data-sources'
import { Cite } from '../../ui/Cite'
import { renderTextMarkPiece, useMarkdownLabels } from '../../ui/markdown-helpers'
import { PlaceToolContext } from './place-tool'

// Agent 回复里的一段话（#1069）：话里的 [^dataset:id] / [^external:标题] 脚注画成来源角标，认不出的不画并写明原因。
// 数据集认的是已连接的服务提供的（服务的清单到了或变了重画）；「打开原表」经「放到工作区」的同一个去处，在对话旁边开一个只含这张表的分析组件面板，
// 脚注不带参数与时点，按数据集的默认参数打开（角标的弹层里写明）。
// 像买卖指令的措辞（#2793）在原文上标出、悬停写理由；条数与定位在这一轮的底下（TurnAdviceNote）。

export function ReplyText({ text }: { text: string }) {
  const target = useContext(PlaceToolContext)
  const { i18n } = useLingui()
  // 理由按当前语言写：切了语言重算。
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- i18n.locale 不在函数里读，只用来在切了语言时重算
  const annotations = useMemo(() => ({ find: adviceMarker(i18n), render: renderTextMarkPiece }), [i18n, i18n.locale])
  const labels = useMarkdownLabels()
  const services = useServiceSources()
  // 服务的数据源清单变了，认得的数据集也变：跟着重算。
  const footnotes = useMemo(
    () =>
      extractFootnotes(text, (id) => {
        const known = knownDataset(id)
        return known ? footnoteSource(known.spec) : null
      }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- services 不在函数里读，只用来在服务的清单变了时重算
    [text, services],
  )
  const open = target
    ? (source: CitedSource) =>
        void target.place(JSON.stringify(sourceTableDefinition(source.name, source.id, source.params)))
    : undefined
  return (
    <>
      <Markdown
        className="kc-chat-text"
        text={footnotes.text}
        annotations={annotations}
        labels={labels}
        slots={footnotes.cites.map((sources, index) => (
          <Cite key={index} sources={sources} onOpen={open} />
        ))}
      />
      {footnotes.problems.map((problem) => (
        <p key={problem} className="kc-chat-status" role="status">
          {problem}
        </p>
      ))}
    </>
  )
}
