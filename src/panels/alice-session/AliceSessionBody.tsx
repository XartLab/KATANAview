// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { MessagesSquare } from 'lucide-react'
import { useState } from 'react'
import { agentClient } from '../../connections/agent/agents'
import { withBrief, type ChatBackend, type ChatSession } from '../../connections/agent/chat-backend'
import { textOf, type Text } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { usePanelHost, type PanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { ActionResult, PanelContext } from '../kit/types'
import { nextSlot, nodeElement } from '../kit/whiteboard-model'
import { i18n } from '../../i18n/i18n'
import { chatItems, type ChatItem } from './chat-items'
import { ChatThread } from './ChatThread'
import { PlaceToolContext } from './place-tool'
import { RequestCard } from './RequestCard'
import { readSession, writeSession } from '../../connections/agent/agent-session'
import { useAliceSession } from './use-alice-session'
import { SessionHistory } from './SessionHistory'
import { AGENT_NAMES } from './agent-name'

// OpenAlice 会话面板（#181）：跟连着的 Agent 对话。没连 Agent 时停在空态，不放假对话；
// 面板记着自己开着的会话（session 设置），新对话由第一句话开出来；会话清单以后端为准，工具条「历史」切到清单（view 设置，#3022）。Agent 说的只是建议，这里没有下单、改账户的按钮。
// 第一句话后面附上分析工具的说明（由目录生成，按需加载，不进首屏）：Agent 据此在回复里交工具，人点「放到工作区」，
// 在这个面板旁边开一个分析组件面板（#182）；
// 同样附上指标脚本的说明：Agent 交脚本，人点「加到图上」，工作区里的图表加一个脚本图层（决策记录 0036）。

const PHASE_NOTES: Partial<Record<string, Text>> = {
  starting: msg`正在启动会话…`,
  compacting: msg`Agent 在整理上下文…`,
  retrying: msg`Agent 在重试…`,
  stopped: msg`会话的进程停了，再发一句会重新打开`,
  failed: msg`会话出错了`,
}

type ChatContext = Pick<PanelContext, 'instance' | 'workspaceId' | 'settings' | 'dispatch' | 'openDialog'> & {
  currentSession?: () => unknown
}

export function AliceSessionBody({ ctx }: { ctx: ChatContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const agent = useSelector(host.store, (state) => state.prefs.agent)
  const client = agentClient(agent)
  const storedSession = readSession(ctx.settings.session, agent.connected)
  const recipient = agent.connected === 'mcp' ? agent.mcp?.name : undefined
  const session = recipient && storedSession?.wsId !== recipient ? null : storedSession
  /** 刚发出去的第一句：快照到之前先显示出来（照 OpenAlice 的 launch preview）。 */
  const [opening, setOpening] = useState<{ key: string; text: string } | null>(null)

  if (!client || !agent.connected) {
    return (
      <PanelState
        title={t`没有连 Agent`}
        actions={<Button onClick={() => ctx.openDialog({ type: 'connections', page: 'agent' })}>{t`连接…`}</Button>}
      >
        <p>{t`在「连接 › Agent」里选择对话助手，或指定一个 MCP 收件人。`}</p>
      </PanelState>
    )
  }
  const name = recipient ? `MCP · ${recipient}` : textOf(AGENT_NAMES[agent.connected])
  const connected = agent.connected
  if (ctx.settings.view === 'history') {
    const back = () => ctx.dispatch({ type: 'set', key: 'view', value: '' })
    if (!client.directory)
      return (
        <PanelState
          tag={t`列不出`}
          title={t`${name} 不提供会话列表`}
          actions={<Button onClick={back}>{t`回到对话`}</Button>}
        >
          <p>{t`它的对话接口没有列会话的功能，这里只能接着本面板开着的会话。`}</p>
        </PanelState>
      )
    return (
      <SessionHistory
        directory={client.directory}
        current={session}
        onBack={back}
        onOpen={(picked) => {
          ctx.dispatch({ type: 'set', key: 'session', value: writeSession(picked, connected) })
          back()
        }}
        onRemoved={(removed) => {
          if (session?.wsId === removed.wsId && session.sessionId === removed.sessionId)
            ctx.dispatch({ type: 'set', key: 'session', value: '' })
        }}
      />
    )
  }
  const key = session ? String(ctx.settings.session) : ''
  const placeTool = {
    place: (definition: string) => host.placePanel(ctx.instance.id, 'analysis', { definition }),
    pin: (definition: string, title?: string) => pinToBoard(host, ctx, definition, title),
    workspaceId: ctx.workspaceId,
  }
  const start = async (text: string) => {
    // 信箱只投递用户看到的内容，不把内置模型的长提示附到第一封信里。
    let prompt = text
    if (client.kind !== 'mcp') {
      const [{ analysisGuide }, { scriptGuide }] = await Promise.all([
        import('../../analysis/agent-guide'),
        import('../../analysis/script/agent-guide'),
      ])
      prompt = withBrief(text, `${analysisGuide()}\n\n${scriptGuide()}`)
    }
    const created = await client.start(prompt)
    if (agentClient(host.store.get().prefs.agent) !== client) return
    // 请求期间可能从历史打开了别的对话，不能用发起请求时的旧 ctx 判断。
    if (ctx.currentSession) {
      if (ctx.currentSession() !== ctx.instance.config.settings.session) return
    } else {
      const panel = host.store
        .get()
        .workspace.workspaces.find((workspace) => workspace.id === ctx.workspaceId)
        ?.layout.panes.flatMap((pane) => pane.widgets)
        .find((widget) => widget.id === ctx.instance.id)
      if (!panel || panel.config.settings.session !== ctx.instance.config.settings.session) return
    }
    const stored = writeSession(created, connected)
    setOpening({ key: stored, text })
    ctx.dispatch({ type: 'set', key: 'session', value: stored })
  }
  // 只在切换后端或收件人时丢弃旧输入框；第一句话开出会话时不重建，焦点不丢（#1230）。
  return (
    <PlaceToolContext value={recipient ? null : placeTool}>
      <LiveChat
        key={client.id}
        client={client}
        recipient={recipient}
        session={session}
        panelId={ctx.instance.id}
        name={name}
        opening={opening?.key === key ? opening.text : null}
        onStart={start}
        onNew={() => ctx.dispatch({ type: 'set', key: 'session', value: '' })}
      />
    </PlaceToolContext>
  )
}

function LiveChat({
  client,
  recipient,
  session,
  panelId,
  name,
  opening,
  onStart,
  onNew,
}: {
  client: ChatBackend
  recipient: string | undefined
  session: ChatSession | null
  panelId: string
  name: string
  opening: string | null
  /** 没有会话时，第一句话由它开出会话。 */
  onStart: (text: string) => Promise<void>
  onNew: () => void
}) {
  const { t } = useLingui()
  const live = useAliceSession(client, session)
  if (!session) {
    return (
      <ChatThread
        items={[]}
        busy={false}
        conversation=""
        backendId={client.id}
        panelId={panelId}
        recipient={recipient}
        placeholder={t`给 ${name} 写点什么`}
        welcome={
          <div className="kc-chat-welcome">
            <MessagesSquare aria-hidden="true" />
            <h3>{t`问 ${name} 点什么`}</h3>
            <p>
              {recipient
                ? t`在面板里选「问 Agent」，补充问题后发送。`
                : t`比如「自选里过去一天波动最大的是哪几个」。它说的只是建议，不能下单。`}
            </p>
          </div>
        }
        onSend={onStart}
        onStop={async () => {}}
      />
    )
  }
  if (live.missing) {
    return (
      <PanelState
        tag={t`会话没了`}
        title={t`这个会话在 ${name} 里找不到了`}
        actions={<Button onClick={onNew}>{t`新对话`}</Button>}
      >
        <p>{t`可能是在 ${name} 里删掉了。开一个新对话接着聊。`}</p>
      </PanelState>
    )
  }
  const snapshot = live.snapshot
  const items: ChatItem[] = snapshot
    ? chatItems(snapshot.messages, snapshot.streamingMessage, {
        busy: live.busy,
        agent: snapshot.agent,
        mailbox: client.kind === 'mcp',
      })
    : opening
      ? [{ kind: 'user', key: 'opening', text: opening }]
      : []
  const phase = snapshot ? PHASE_NOTES[snapshot.phase] : undefined
  const note = snapshot ? phase && textOf(phase) : t`正在打开会话…`
  return (
    <ChatThread
      items={items}
      busy={live.busy}
      conversation={`${session.wsId}/${session.sessionId}`}
      opening={opening !== null}
      backendId={client.id}
      panelId={panelId}
      recipient={recipient}
      waiting={!snapshot}
      placeholder={live.busy ? t`${name} 在回话…` : t`接着问 ${name}`}
      dock={
        <>
          {note && (
            <p className="kc-chat-status" role="status">
              {note}
            </p>
          )}
          {snapshot?.elsewhere ? (
            <p className="kc-chat-status" role="status">
              {t`有 ${snapshot.elsewhere} 个工具调用正在另一个浏览器或设备上执行，这里不重复执行，等那边交回结果`}
            </p>
          ) : null}
          {live.error && (
            <p className="kc-chat-error" role="alert">
              {live.error}
            </p>
          )}
          {snapshot && snapshot.requests.length > 0 && (
            <RequestCard requests={snapshot.requests} onRespond={live.respond} />
          )}
        </>
      }
      onSend={live.send}
      onStop={live.stop}
    />
  )
}

/** 工作区里第一个研究白板；没有就在对话旁边开一个。白板上追加卡片节点（人点的，走 append）。 */
function pinToBoard(host: PanelHost, ctx: ChatContext, definition: string, title?: string): ActionResult {
  const boardOf = () =>
    host.store
      .get()
      .workspace.workspaces.find((workspace) => workspace.id === ctx.workspaceId)
      ?.layout.panes.flatMap((pane) => pane.widgets)
      .find((widget) => widget.kind === 'whiteboard')
  let board = boardOf()
  if (!board) {
    const opened = host.placePanel(ctx.instance.id, 'whiteboard')
    if (!opened.ok) return opened
    board = boardOf()
    if (!board) return { ok: false, message: i18n._(msg`没能打开研究白板`) }
  }
  const id = crypto.randomUUID().replaceAll('-', '').slice(0, 21)
  const node = nodeElement({ kind: 'card', definition, ...(title ? { title } : {}) }, id, nextSlot(board.board))
  return host.panelAction(board.id, { type: 'whiteboard', op: 'append', elements: [node] })
}
