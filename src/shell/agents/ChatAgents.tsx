// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Bot } from 'lucide-react'
import { useEffect, useState } from 'react'
import { agentClient, SIM_AGENT_AVAILABLE, type AgentId, type AgentPref } from '../../connections/agent/agents'
import type { ChatBackend } from '../../connections/agent/chat-backend'
import type { Tone } from '../../connections/connect/connection-view'
import { Button } from '../../ui/Button'
import { BuiltinCredentials } from '../settings/BuiltinCredentials'
import { Led } from '../../ui/Led'
import { TextInput } from '../../ui/TextInput'

// 「对话面板的 Agent」（#181）：对话面板里跟你聊天的 Agent 接本机的 OpenAlice；开发构建里多一个演示用的模拟 Agent。同一时间只连一个。
// 连着 OpenAlice 时探一次它的 /api/version，状态照实说：连上了（带版本）、连不上（带原因和怎么办）。

type Probe = { state: 'checking' } | { state: 'ok'; version: string } | { state: 'down'; message: string }

function useProbe(agent: AgentPref, open: boolean): Probe | null {
  const client = open && (agent.connected === 'openalice' || agent.connected === 'builtin') ? agentClient(agent) : null
  // 结果记着是探哪个客户端的：换了地址先算「正在连接」；关了窗就清掉，下次打开重新探。
  const [result, setResult] = useState<{ client: ChatBackend; credential: string | null; probe: Probe } | null>(null)
  if (client === null && result !== null) setResult(null)
  useEffect(() => {
    if (!client) return
    const controller = new AbortController()
    // probe 自己接住错误、不会 reject。
    void client.probe(controller.signal).then((answer) => {
      if (!controller.signal.aborted)
        setResult({
          client,
          credential: agent.credential,
          probe: answer.ok ? { state: 'ok', version: answer.version } : { state: 'down', message: answer.message },
        })
    })
    return () => controller.abort()
  }, [client, agent.credential])
  if (client === null) return null
  return result?.client === client && result.credential === agent.credential ? result.probe : { state: 'checking' }
}

function Row({
  name,
  note,
  tone,
  status,
  on,
  onToggle,
  children,
}: {
  name: string
  note: string
  tone: Tone
  status: string
  on: boolean
  onToggle: () => void
  children?: React.ReactNode
}) {
  const { t } = useLingui()
  return (
    <li className="kc-chat-agent">
      <div className="kc-chat-agent-head">
        <Bot aria-hidden="true" />
        <span className="kc-chat-agent-name">
          <b>{name}</b>
          <small>{note}</small>
          <span className="kc-conn-status" data-tone={tone}>
            <Led state={tone} label={status} />
            <span>{status}</span>
          </span>
        </span>
        <Button size="sm" aria-label={on ? t`断开 ${name}` : t`连接 ${name}`} onClick={onToggle}>
          {on ? t`断开` : t`连接`}
        </Button>
      </div>
      {children}
    </li>
  )
}

export function ChatAgents({
  agent,
  open,
  onChange,
}: {
  agent: AgentPref
  open: boolean
  onChange: (next: AgentPref) => void
}) {
  const { t } = useLingui()
  const probe = useProbe(agent, open)
  const [draft, setDraft] = useState(agent.url)
  // 地址在别处改了（存的时候被规整过），输入框跟着换：跟上一次的地址比，在渲染时调整。
  const [shownUrl, setShownUrl] = useState(agent.url)
  if (agent.url !== shownUrl) {
    setShownUrl(agent.url)
    setDraft(agent.url)
  }
  const toggle = (id: AgentId, on: boolean) =>
    onChange({ ...agent, connected: on ? id : agent.connected === id ? null : agent.connected })
  const commitUrl = () => {
    if (draft.trim() !== agent.url) onChange({ ...agent, url: draft })
  }

  const aliceOn = agent.connected === 'openalice'
  const unknownVersion = t`未知`
  const alice: { tone: Tone; status: string } = !aliceOn
    ? { tone: 'off', status: t`未连接` }
    : probe?.state === 'ok'
      ? { tone: 'ok', status: t`已连接，OpenAlice 版本 ${probe.version || unknownVersion}` }
      : probe?.state === 'down'
        ? { tone: 'warn', status: t`连不上（${probe.message}）：确认 OpenAlice 在本机运行、地址没写错` }
        : { tone: 'on', status: t`正在连接…` }

  const builtinOn = agent.connected === 'builtin'
  const builtin: { tone: Tone; status: string } = !builtinOn
    ? { tone: 'off', status: t`未连接` }
    : probe?.state === 'ok'
      ? { tone: 'ok', status: t`已连接，模型 ${probe.version}` }
      : probe?.state === 'down'
        ? { tone: 'warn', status: t`不能用（${probe.message}）` }
        : { tone: 'on', status: t`正在连接…` }

  return (
    <ul className="kc-chat-agents" aria-label={t`对话面板的 Agent`}>
      <Row
        name="OpenAlice"
        note={t({ message: '本机的 OpenAlice，在对话面板里跟你聊天', context: 'tooltip' })}
        {...alice}
        on={aliceOn}
        onToggle={() => toggle('openalice', !aliceOn)}
      >
        <label className="kc-chat-agent-url">
          <span>{t`地址`}</span>
          <TextInput
            size="sm"
            aria-label={t`OpenAlice 地址`}
            value={draft}
            spellCheck={false}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitUrl}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitUrl()
              if (event.key === 'Escape') setDraft(agent.url)
            }}
          />
        </label>
      </Row>
      <Row
        name={t`自带助手`}
        note={t({
          message: 'KATANA 自带，不用装 OpenAlice：模型跑在本机服务里，API key 存在本机服务的保险箱里，页面读不回来',
          context: 'tooltip',
        })}
        {...builtin}
        on={builtinOn}
        onToggle={() => toggle('builtin', !builtinOn)}
      >
        <BuiltinCredentials
          open={open}
          selected={agent.credential}
          onSelect={(credential) => onChange({ ...agent, credential })}
        />
      </Row>
      {SIM_AGENT_AVAILABLE && (
        <Row
          name={t`模拟 Agent`}
          note={t({ message: '开发版里的演示：按脚本回话，不是真的模型', context: 'tooltip' })}
          tone={agent.connected === 'sim' ? 'ok' : 'off'}
          status={agent.connected === 'sim' ? t`已连接` : t`未连接`}
          on={agent.connected === 'sim'}
          onToggle={() => toggle('sim', agent.connected !== 'sim')}
        />
      )}
    </ul>
  )
}
