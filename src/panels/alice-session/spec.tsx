// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { SquarePen } from 'lucide-react'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const AliceSessionBody = lazyBody(() => import('./AliceSessionBody'), 'AliceSessionBody')

// OpenAlice › 会话（#181）：跟连着的 Agent（OpenAlice，开发与测试里还有模拟 Agent）对话。功能照 OpenAlice 自己的网页对话，
// 排版与小细节学 Claude 网站的对话界面（用户 2026-10-10 同意）。面板只记自己的会话；没有可调的设置。

const newChat = (dispatch: (action: { type: 'set'; key: string; value: string }) => unknown) =>
  dispatch({ type: 'set', key: 'session', value: '' })

export const aliceSessionSpec: PanelSpec = {
  kind: 'aliceSession',
  tabs: [],
  fields: [
    // 这个面板的会话（JSON，见 connections/agent-session.ts）；工具条的「新对话」清掉它。设置页里不列。
    { key: 'session', label: msg`会话`, tab: 'session', type: 'text', default: '', maxLength: 400 },
  ],
  tools: [
    {
      id: 'new',
      label: msg`新对话`,
      side: 'left',
      keep: true,
      render: (ctx) => (
        <ToolButton
          label={t`新对话`}
          title={t({ message: '新对话：这个面板换一个新的会话（旧的还在 OpenAlice 里）', context: 'tooltip' })}
          disabled={!ctx.settings.session}
          onClick={() => newChat(ctx.dispatch)}
        >
          <SquarePen />
        </ToolButton>
      ),
      menu: (ctx) => ({
        type: 'item',
        label: t`新对话`,
        disabled: !ctx.settings.session,
        onSelect: () => newChat(ctx.dispatch),
      }),
    },
  ],
  Body: AliceSessionBody,
  status: () => 'disconnected',
}
