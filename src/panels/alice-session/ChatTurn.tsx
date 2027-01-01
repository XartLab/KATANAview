// SPDX-License-Identifier: AGPL-3.0-only
import {
  MessagePrimitive,
  useAuiState,
  type DataMessagePartProps,
  type ReasoningMessagePartProps,
  type TextMessagePartProps,
} from '@assistant-ui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { splitReply } from '../../analysis/reply-tools'
import type { AssistantCustom } from './chat-messages'
import { ReplyText } from './ReplyText'
import { BriefCard } from './BriefCard'
import { DataBasis } from './DataBasis'
import { RangeBriefCard } from './RangeBriefCard'
import { moduleOfSource, RANGE_MODULE } from '../../analysis/brief/doc'
import { FIN_MODULE } from '../../analysis/fin-brief/doc'
import { FinBriefCard } from './FinBriefCard'
import { ScriptCard } from './ScriptCard'
import { ToolCard } from './ToolCard'
import { ToolStep } from './ToolStep'
import { TurnAdviceNote } from './TurnAdviceNote'
import { TurnTrace } from './TurnTrace'

// Agent 的一轮（#181）：思考、工具调用收成可以点开的一行，话按 Markdown 画（不画图片、不渲染 HTML）。
// 正在写时末尾一个闪动的光标。学 Claude 网站：Agent 的话不放进气泡，平铺在对话里；过程收起来，结论在前面看得见。
// 各段由 assistant-ui 的 MessagePrimitive.Parts 按类型分给下面几个组件画。话里的 ```a2ui 代码块是 Agent 交的分析工具，画成工具卡（#182）；
// ```katana-script 是指标脚本，画成脚本卡（决策记录 0036）；```katana-brief 是 A 股看板的稿，落进看板、这里画结果小卡（#1802）；module 是 financials 的是 AI 财务分析稿（#3009）。

export function ChatTurn({ mailbox = false }: { mailbox?: boolean }) {
  const { t } = useLingui()
  const streaming = useAuiState((state) => state.message.status?.type === 'running')
  const custom = useAuiState((state) => state.message.metadata.custom as Partial<AssistantCustom>)
  const { trace, basis } = custom
  const answered = useAuiState((state) =>
    state.message.content.some((part) => part.type === 'text' && part.text !== ''),
  )
  return (
    <MessagePrimitive.Root className="kc-chat-turn" aria-busy={streaming}>
      <MessagePrimitive.Parts
        components={{
          Text: mailbox ? ReplyText : Text,
          Reasoning,
          tools: { Fallback: ToolStep },
          data: { Fallback: Data },
        }}
      />
      {streaming && <span className="kc-chat-caret" aria-hidden="true" />}
      {!mailbox && trace && <TurnTrace trace={trace} />}
      {answered && !streaming && !trace?.running && <TurnAdviceNote />}
      {/* 固定的合规提示（TSP H07）：回答写完才出，是界面写的，不靠模型自己写；Agent 的话只作带来源的建议（产品底线）。 */}
      {answered && !streaming && !trace?.running && (
        <>
          <p className="kc-chat-disclaimer">{t`AI 生成，仅供参考，不构成投资建议`}</p>
          {/* 数据口径（TSP H07，#2773）：按这一轮的调用记录写，没调用数据集工具就没有这一行。 */}
          {basis && <DataBasis entries={basis} />}
        </>
      )}
    </MessagePrimitive.Root>
  )
}

function Text({ text }: TextMessagePartProps) {
  return splitReply(text).map((segment, index) =>
    segment.kind === 'text' ? (
      <ReplyText key={index} text={segment.text} />
    ) : segment.kind === 'tool' ? (
      <ToolCard key={index} source={segment.source} check={segment.check} />
    ) : segment.kind === 'script' ? (
      <ScriptCard key={index} source={segment.source} check={segment.check} />
    ) : segment.kind === 'brief' ? (
      moduleOfSource(segment.source) === RANGE_MODULE ? (
        <RangeBriefCard key={index} source={segment.source} index={segment.index} />
      ) : moduleOfSource(segment.source) === FIN_MODULE ? (
        <FinBriefCard key={index} source={segment.source} index={segment.index} />
      ) : (
        <BriefCard key={index} source={segment.source} index={segment.index} />
      )
    ) : (
      <p key={index} className="kc-chat-status" role="status">
        {segment.of === 'script' ? (
          <Trans>正在写指标脚本…</Trans>
        ) : segment.of === 'brief' ? (
          <Trans>正在写稿…</Trans>
        ) : (
          <Trans>正在写分析工具…</Trans>
        )}
      </p>
    ),
  )
}

function Reasoning({ text }: ReasoningMessagePartProps) {
  return (
    <details className="kc-chat-step is-thinking">
      <summary>
        <span>
          <Trans>思考</Trans>
        </span>
      </summary>
      <p className="kc-chat-thinking">{text}</p>
    </details>
  )
}

function Data({ data }: DataMessagePartProps<string>) {
  return (
    <details className="kc-chat-step">
      <summary>
        <span>
          <Trans>数据</Trans>
        </span>
      </summary>
      <pre>{data}</pre>
    </details>
  )
}
