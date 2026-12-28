// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Blocks, Flag } from 'lucide-react'
import { useMemo } from 'react'
import { AshareTone } from '../kit/analysis-body/AshareTone'
import { AnalysisBody } from '../kit/analysis-body/AnalysisBody'
import type { PanelContext } from '../kit/types'
import { nodeOf, type BoardElement, type CardNode, type ConclusionNode } from '../kit/whiteboard-model'
import { isSuggestionId } from './whiteboard-scene'

// 白板节点（#2402）在画布上的样子：Excalidraw 的 embeddable 元素交给 renderEmbeddable，这里画卡片或结论，不出 iframe。
// 卡片节点用分析组件面板同一个主体（kit/analysis-body）按白板的联动组现算；节点里改输入控件不存档（只读上下文）。
// 结论节点写结论、依据（kref:，0043 的解析还没做，先列出来可复制）、谁提的与时刻。建议态（还没接受）整块半透明、写「建议」。

// 卡片节点里分析组件的设置：同分析组件面板的默认值（analysis/spec.tsx 的 interval 'H1'、count 200；面板之间不互相引入，这里写同样的数）。
const CARD_DEFAULTS = { interval: 'H1', count: 200, params: '', views: '', list: '', show: '', tradeDate: '' }

export function BoardNodeView({ element, ctx }: { element: BoardElement; ctx: PanelContext }) {
  const node = nodeOf(element)
  const suggested = isSuggestionId(element.id)
  if (!node) return null
  return (
    <div className="kc-board-node" data-node={node.kind} data-suggested={suggested ? 'true' : undefined}>
      {node.kind === 'card' ? <CardView node={node} ctx={ctx} /> : <ConclusionView node={node} suggested={suggested} />}
    </div>
  )
}

function CardView({ node, ctx }: { node: CardNode; ctx: PanelContext }) {
  const { t } = useLingui()
  // 只读上下文：品种跟白板的联动组；工具设置写不回去（节点里没有地方存），联动品种的改动照常交给白板。
  const cardCtx = useMemo<PanelContext>(
    () => ({
      ...ctx,
      settings: { ...CARD_DEFAULTS, sector: ctx.settings.sector ?? '', tool: '', definition: node.definition },
      dispatch: (action) => (action.type === 'symbol' ? ctx.dispatch(action) : { ok: true }),
    }),
    [ctx, node.definition],
  )
  return (
    <>
      <header className="kc-board-node-head">
        <Blocks size={12} aria-hidden="true" />
        <span className="kc-board-node-title">{node.title ?? t`分析卡片`}</span>
        <span className="kc-board-node-tag">{t`现算`}</span>
      </header>
      <div className="kc-board-node-body">
        <AshareTone settings={cardCtx.settings}>
          <AnalysisBody ctx={cardCtx} compact />
        </AshareTone>
      </div>
    </>
  )
}

function ConclusionView({ node, suggested }: { node: ConclusionNode; suggested: boolean }) {
  const { t } = useLingui()
  return (
    <>
      <header className="kc-board-node-head">
        <Flag size={12} aria-hidden="true" />
        <span className="kc-board-node-title">{suggested ? t`结论（建议）` : t`结论`}</span>
      </header>
      <p className="kc-board-node-text">{node.text}</p>
      {node.sources.length > 0 && (
        <ul className="kc-board-node-sources" aria-label={t`依据`}>
          {node.sources.map((source) => (
            <li key={source}>
              <code>{source}</code>
            </li>
          ))}
        </ul>
      )}
      <p className="kc-board-node-meta">{t`${node.by} 提出 · ${node.at.slice(0, 16).replace('T', ' ')}`}</p>
    </>
  )
}
