// SPDX-License-Identifier: AGPL-3.0-only
import type { ThreadMessageLike } from '@assistant-ui/react'
import type { Receipt } from '../../connections/billing'
import { datasetBasis, type BasisEntry, type ChatBlock, type ChatItem, type ChatTrace } from './chat-items'

// 对话条目交给 assistant-ui 画（#181 换成 assistant-ui，MIT）：会话的状态仍在我们这边（快照轮询），assistant-ui 只拿来画、管输入框与滚动，
// 用它的外部存储运行时（useExternalStoreRuntime）。条目照它的消息格式写：思考是 reasoning，工具调用是 tool-call（结果、失败挂上），
// 认不出的数据是 data-json；提示与认不出的记录是 system 消息，靠 custom.kind 分开。纯函数。

export type SystemKind = 'notice' | 'unknown'

/** 工具调用段的附带数据（ToolStep 读）。 */
export type ToolArtifact = Pick<Extract<ChatBlock, { kind: 'tool' }>, 'durationMs' | 'rows' | 'lookup'> & {
  summary: string | null
}

/** assistant 消息的 metadata.custom：这一轮的时间线原料、数据口径与计量回执（ChatTurn 读）。 */
export type AssistantCustom = { trace: ChatTrace; basis: BasisEntry[]; receipt?: Receipt }

export function toThreadMessage(item: ChatItem): ThreadMessageLike {
  if (item.kind === 'user') return { id: item.key, role: 'user', content: [{ type: 'text', text: item.text }] }
  if (item.kind === 'notice' || item.kind === 'unknown')
    return {
      id: item.key,
      role: 'system',
      content: [{ type: 'text', text: item.kind === 'notice' ? item.text : item.json }],
      metadata: {
        custom: {
          kind: item.kind satisfies SystemKind,
          ...(item.kind === 'notice' && item.link ? { link: item.link } : {}),
        },
      },
    }
  return {
    id: item.key,
    role: 'assistant',
    status: item.streaming ? { type: 'running' } : { type: 'complete', reason: 'stop' },
    metadata: {
      custom: {
        trace: item.trace,
        basis: datasetBasis(item.blocks),
        ...(item.receipt ? { receipt: item.receipt } : {}),
      } satisfies AssistantCustom,
    },
    content: item.blocks.map((block) => {
      if (block.kind === 'text') return { type: 'text', text: block.text }
      if (block.kind === 'thinking') return { type: 'reasoning', text: block.text }
      if (block.kind === 'data') return { type: 'data-json', data: block.json }
      return {
        type: 'tool-call',
        toolCallId: block.id,
        toolName: block.name,
        argsText: block.input,
        // 参数的一句话摘要、耗时、读到几行只给界面看，放在 artifact（assistant-ui 给界面用的附带数据）。
        artifact: {
          summary: block.summary,
          durationMs: block.durationMs,
          rows: block.rows,
          lookup: block.lookup,
        } satisfies ToolArtifact,
        ...(block.result === null ? {} : { result: block.result, isError: block.failed }),
      }
    }),
  }
}
