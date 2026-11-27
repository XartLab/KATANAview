// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { MessagesSquare } from 'lucide-react'
import { useRef, useState } from 'react'
import { agentClient } from '../../connections/agents'
import { withBrief, type ChatBackend, type ChatSession } from '../../connections/chat-backend'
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
import { OpenedCards } from './OpenedCards'
import { RequestCard } from './RequestCard'
import { readSession, writeSession } from '../../connections/agent-session'
import { useAliceSession } from './use-alice-session'
import { AGENT_NAMES } from './agent-name'

// OpenAlice 会话面板（#181）：跟连着的 Agent 对话。没连 Agent 时停在空态，不放假对话；
// 面板只记自己的会话（session 设置），新对话由第一句话开出来。Agent 说的只是建议，这里没有下单、改账户的按钮。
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

export function AliceSessionBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const agent = useSelector(host.store, (state) => state.prefs.agent)
  const client = agentClient(agent)
  const session = readSession(ctx.settings.session, agent.connected)
  /** 刚发出去的第一句：快照到之前先显示出来（照 OpenAlice 的 launch preview）。 */
  /** 这段对话里最近放过卡片的白板（「放到白板」没有呈现中的白板时放进它）。 */
  const lastBoard = useRef<string | null>(null)
  const [opening, setOpening] = useState<{ key: string; text: string } | null>(null)

  if (!client || !agent.connected) {
    return (
      <PanelState
        title={t`没有连 Agent`}
        actions={<Button onClick={() => ctx.openDialog({ type: 'connections', page: 'agent' })}>{t`连接…`}</Button>}
      >
        <p>{t`在「连接」里打开 OpenAlice，这里就能跟它对话。它说的只是建议，不能下单。`}</p>
      </PanelState>
    )
  }
  const name = textOf(AGENT_NAMES[agent.connected])
  const key = session ? String(ctx.settings.session) : ''
  const placeTool = {
    open: (definition: string) => host.present({ kind: 'analysis', definition }, { session: session?.sessionId }),
    place: (definition: string) => host.placePanel(ctx.instance.id, 'analysis', { definition }),
    pin: (definition: string, title?: string) => pinToBoard(host, definition, title, lastBoard, session?.sessionId),
    workspaceId: ctx.workspaceId,
  }
  const start = async (text: string) => {
    const [{ analysisGuide }, { scriptGuide }] = await Promise.all([
      import('../../analysis/agent-guide'),
      import('../../analysis/script/agent-guide'),
    ])
    const created = await client.start(withBrief(text, `${analysisGuide()}\n\n${scriptGuide()}`))
    const stored = writeSession(created, agent.connected!)
    setOpening({ key: stored, text })
    ctx.dispatch({ type: 'set', key: 'session', value: stored })
  }
  // 没会话与有会话走同一棵树、同一个位置（不加 key）：第一句话开出会话时输入框还是原来那个元素，焦点不丢（#1230）。
  return (
    <PlaceToolContext value={placeTool}>
      <LiveChat
        client={client}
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
  session,
  panelId,
  name,
  opening,
  onStart,
  onNew,
}: {
  client: ChatBackend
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
        panelId={panelId}
        placeholder={t`给 ${name} 写点什么`}
        welcome={
          <div className="kc-chat-welcome">
            <MessagesSquare aria-hidden="true" />
            <h3>{t`问 ${name} 点什么`}</h3>
            <p>{t`比如「自选里过去一天波动最大的是哪几个」。它说的只是建议，不能下单。`}</p>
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
    ? chatItems(snapshot.messages, snapshot.streamingMessage, { busy: live.busy, agent: snapshot.agent })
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
      panelId={panelId}
      waiting={!snapshot}
      placeholder={live.busy ? t`${name} 在回话…` : t`接着问 ${name}`}
      dock={
        <>
          {note && (
            <p className="kc-chat-status" role="status">
              {note}
            </p>
          )}
          {live.error && (
            <p className="kc-chat-error" role="alert">
              {live.error}
            </p>
          )}
          {session && <OpenedCards session={session.sessionId} />}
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

/**
 * 把卡片放上白板（人点的，走 append）：当前呈现中的白板，没有就这段对话最近用过的，再没有就新建一块；
 * 不是本来就呈现着的那块，放完把它呈现出来让人看到卡片落在哪。
 */
function pinToBoard(
  host: PanelHost,
  definition: string,
  title: string | undefined,
  last: { current: string | null },
  session: string | undefined,
): ActionResult {
  const docs = () => host.store.get().prefs.whiteboards
  const presented = host.presentedBoard()
  let id = presented ?? (last.current && docs().some((doc) => doc.id === last.current) ? last.current : null)
  if (!id) {
    const created = host.whiteboardAction({ type: 'create' })
    if (!created.ok || !created.id) return created.ok ? { ok: false, message: i18n._(msg`没能新建白板`) } : created
    id = created.id
  }
  const board = docs().find((doc) => doc.id === id)?.board
  const nodeId = crypto.randomUUID().replaceAll('-', '').slice(0, 21)
  const node = nodeElement({ kind: 'card', definition, ...(title ? { title } : {}) }, nodeId, nextSlot(board))
  const appended = host.whiteboardAction({ type: 'board', id, op: { op: 'append', elements: [node] } })
  if (!appended.ok) return appended
  last.current = id
  return presented === id ? appended : host.present({ kind: 'whiteboard', boardId: id }, { session })
}
