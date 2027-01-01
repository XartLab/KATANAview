// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { History, SquarePen } from 'lucide-react'
import { PanelToolButton } from '../kit/toolbar/PanelToolbar'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const AliceSessionBody = lazyBody(() => import('./AliceSessionBody'), 'AliceSessionBody')

// OpenAlice › 会话（#181）：跟连着的 Agent（OpenAlice，开发与测试里还有模拟 Agent）对话。功能照 OpenAlice 自己的网页对话，
// 排版与小细节学 Claude 网站的对话界面（用户 2026-10-10 同意）。面板记着自己开着的会话；会话清单以后端为准，工具条的「历史」列出来（#3022）。没有可调的设置。

type Dispatch = (action: { type: 'set'; key: string; value: string }) => unknown

const newChat = (dispatch: Dispatch) => {
  dispatch({ type: 'set', key: 'session', value: '' })
  dispatch({ type: 'set', key: 'view', value: '' })
}
const toggleHistory = (view: unknown, dispatch: Dispatch) =>
  dispatch({ type: 'set', key: 'view', value: view === 'history' ? '' : 'history' })

export const aliceSessionSpec: PanelSpec = {
  kind: 'aliceSession',
  tabs: [],
  fields: [
    // 这个面板的会话（JSON，见 connections/agent-session.ts）；工具条的「新对话」清掉它。设置页里不列。
    { key: 'session', label: msg`会话`, tab: 'session', type: 'text', default: '', maxLength: 400 },
    // 面板在看什么：空是对话，history 是会话历史（#3022）；工具条的「历史」切换。设置页里不列。
    { key: 'view', label: msg`视图`, tab: 'session', type: 'text', default: '', maxLength: 16 },
  ],
  tools: [
    {
      id: 'history',
      label: msg`历史`,
      side: 'left',
      keep: true,
      render: (ctx) => (
        <PanelToolButton
          label={t`历史`}
          title={t({ message: '会话历史：本机服务里的全部会话，换设备也在', context: 'tooltip' })}
          pressed={ctx.settings.view === 'history'}
          onClick={() => toggleHistory(ctx.settings.view, ctx.dispatch)}
        >
          <History />
        </PanelToolButton>
      ),
      menu: (ctx) => ({
        type: 'item',
        label: t`历史`,
        onSelect: () => toggleHistory(ctx.settings.view, ctx.dispatch),
      }),
    },
    {
      id: 'new',
      label: msg`新对话`,
      side: 'left',
      keep: true,
      render: (ctx) => (
        <PanelToolButton
          label={t`新对话`}
          title={t({ message: '新对话：这个面板换一个新的会话（旧的还在，「历史」里能再打开）', context: 'tooltip' })}
          disabled={!ctx.settings.session && ctx.settings.view !== 'history'}
          onClick={() => newChat(ctx.dispatch)}
        >
          <SquarePen />
        </PanelToolButton>
      ),
      menu: (ctx) => ({
        type: 'item',
        label: t`新对话`,
        disabled: !ctx.settings.session && ctx.settings.view !== 'history',
        onSelect: () => newChat(ctx.dispatch),
      }),
    },
  ],
  Body: AliceSessionBody,
  status: () => 'disconnected',
}
