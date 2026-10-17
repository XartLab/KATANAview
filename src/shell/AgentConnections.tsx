// SPDX-License-Identifier: AGPL-3.0-only
import { Bot } from 'lucide-react'
import { useEffect, useState } from 'react'
import { agentClient, SIM_AGENT_AVAILABLE, type AgentId, type AgentPref } from '../connections/agents'
import type { AliceClient } from '../connections/alice'
import { Led } from '../ui/Led'
import { TextInput } from '../ui/TextInput'
import { Toggle } from '../ui/Toggle'

// 连接窗里的 Agent 一节（#181）：对话里的 Agent 接本机的 OpenAlice；开发与测试构建里多一个模拟 Agent。同一时间只连一个。
// 连着 OpenAlice 时探一次它的 /api/version，状态灯照实说：连上了（带版本）、连不上（带原因）。

type Probe = { state: 'checking' } | { state: 'ok'; version: string } | { state: 'down'; message: string }

function useProbe(agent: AgentPref, open: boolean): Probe | null {
  const client = open && agent.connected === 'openalice' ? agentClient(agent) : null
  // 结果记着是探哪个客户端的：换了地址先算「正在连接」；关了窗就清掉，下次打开重新探。
  const [result, setResult] = useState<{ client: AliceClient; probe: Probe } | null>(null)
  if (client === null && result !== null) setResult(null)
  useEffect(() => {
    if (!client) return
    const controller = new AbortController()
    // probe 自己接住错误、不会 reject。
    void client.probe(controller.signal).then((answer) => {
      if (!controller.signal.aborted)
        setResult({
          client,
          probe: answer.ok ? { state: 'ok', version: answer.version } : { state: 'down', message: answer.message },
        })
    })
    return () => controller.abort()
  }, [client])
  if (client === null) return null
  return result?.client === client ? result.probe : { state: 'checking' }
}

export function AgentConnections({
  agent,
  open,
  onChange,
}: {
  agent: AgentPref
  open: boolean
  onChange: (next: AgentPref) => void
}) {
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
  const aliceLed = !aliceOn ? (
    <Led state="off" label="未连接" />
  ) : probe?.state === 'ok' ? (
    <Led state="ok" label={`已连接 · OpenAlice ${probe.version}`} />
  ) : probe?.state === 'down' ? (
    <Led state="warn" label={`连不上：${probe.message}`} />
  ) : (
    <Led state="on" label="正在连接" />
  )
  const aliceNote = !aliceOn
    ? '本机的 OpenAlice；对话面板里的 Agent'
    : probe?.state === 'ok'
      ? `已连上 · 版本 ${probe.version || '未知'}`
      : probe?.state === 'down'
        ? `连不上（${probe.message}）：确认 OpenAlice 在本机运行、地址没写错`
        : '正在连接…'

  return (
    <div className="kc-table kc-connections kc-agent-connections" role="table" aria-label="Agent 连接">
      <div role="row" className="kc-table-row is-head">
        <span role="columnheader">状态</span>
        <span role="columnheader">Agent</span>
        <span role="columnheader">地址</span>
        <span role="columnheader">连接</span>
      </div>
      <div role="row" className="kc-table-row">
        <span role="cell">{aliceLed}</span>
        <span role="cell" className="kc-connection-name">
          <Bot aria-hidden="true" />
          <b>OpenAlice</b>
          <small>{aliceNote}</small>
        </span>
        <span role="cell">
          <TextInput
            size="sm"
            aria-label="OpenAlice 地址"
            value={draft}
            spellCheck={false}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitUrl}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitUrl()
              if (event.key === 'Escape') setDraft(agent.url)
            }}
          />
        </span>
        <span role="cell">
          <Toggle
            checked={aliceOn}
            label={`OpenAlice：${aliceOn ? '断开' : '连接'}`}
            onChange={(on) => toggle('openalice', on)}
          />
        </span>
      </div>
      {SIM_AGENT_AVAILABLE && (
        <div role="row" className="kc-table-row">
          <span role="cell">
            <Led
              state={agent.connected === 'sim' ? 'ok' : 'off'}
              label={agent.connected === 'sim' ? '已连接' : '未连接'}
            />
          </span>
          <span role="cell" className="kc-connection-name">
            <Bot aria-hidden="true" />
            <b>模拟 Agent</b>
            <small>按脚本回话，不是真的模型；正式构建里没有</small>
          </span>
          <span role="cell">开发与测试</span>
          <span role="cell">
            <Toggle
              checked={agent.connected === 'sim'}
              label={`模拟 Agent：${agent.connected === 'sim' ? '断开' : '连接'}`}
              onChange={(on) => toggle('sim', on)}
            />
          </span>
        </div>
      )}
    </div>
  )
}
