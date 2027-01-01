// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Check, Copy } from 'lucide-react'
import { useEffect, useEffectEvent, useState } from 'react'
import {
  claudeAddCommand,
  MAX_PER_MINUTE,
  mcpTokensClient,
  TOKEN_NAME,
  UNLIMITED,
  type IssuedToken,
  type McpToken,
} from '../../connections/service/mcp-tokens'
import { ConfirmButton } from '../../panels/ledger-tables/ConfirmButton'
import { formatDateTime, formatTime, sameDay } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { NumberInput } from '../../ui/NumberInput'
import { useNow } from '../../ui/use-now'
import { nextDraft } from './mcp-limit-draft'
import { TextInput } from '../../ui/TextInput'
import type { AgentPref } from '../../connections/agent/agents'

// 「MCP 令牌」（#451，决策记录 0060）：Claude Code、Codex 等命令行 Agent 经本机服务的 MCP 用 KATANA 的工具。每个 Agent 一个名字、一个令牌；
// 令牌明文只在发放后显示这一次（服务只存摘要，之后谁也读不回来），同时给出地址与可复制的登记命令。连上后它在上面「已连上的 Agent」里出现（身份 cli:<名字>），权限在那里设。
// 作废是二次确认；作废后它再调就是 401，已登记的权限不动（删登记要在上面的 Agent 行里点）。
// 对话收件人：「用于对话」把这个令牌选成对话面板的收件人（存名字 + 发放时刻，agents.ts 的 AgentPref.mcp，同一时刻只一个）；
// 再点一次是断开。作废/重发把现在选的那个冲掉时顺手清掉选择（只当还是它时，不动别人后来选的）；令牌登记着不等于对方在线，在线与否看对话面板的探活。
// 限流（#3049）：每行一个每分钟上限（数字框，0 = 不限，默认 120），停手 SAVE_DELAY_MS 后交给服务、立即生效；旁边是被限的次数与最近一次的时刻。

/** 数字框每改一下（打字、方向键、拖）都会回调：停手这么久再交给服务，拖一下不发几十个请求。400 毫秒约是两次按键之间的停顿（待定，没有实测）。 */
const SAVE_DELAY_MS = 400
const count = new Intl.NumberFormat('en-US')

type Copied = 'idle' | 'token' | 'command' | 'failed'

export function McpTokens({
  open,
  agent,
  onAgent,
}: {
  open: boolean
  agent: AgentPref
  onAgent: (next: AgentPref) => void
}) {
  const { t } = useLingui()
  useDisplayZone()
  const [tokens, setTokens] = useState<McpToken[] | null>(null)
  const [name, setName] = useState('')
  const [issued, setIssued] = useState<IssuedToken | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [copied, setCopied] = useState<Copied>('idle')

  useEffect(() => {
    if (!open) return
    let live = true
    const load = () => void mcpTokensClient.list().then((rows) => live && setTokens(rows))
    load()
    // 「最近使用」是 Agent 在窗外用出来的：回到这个窗口时重读一次，不另开定时轮询。
    window.addEventListener('focus', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
    }
  }, [open])
  useEffect(() => {
    if (copied === 'idle') return
    const timer = setTimeout(() => setCopied('idle'), 2400)
    return () => clearTimeout(timer)
  }, [copied])

  const valid = TOKEN_NAME.test(name)
  const replacing = tokens?.some((row) => row.name === name) === true
  const issue = async () => {
    if (!valid) return
    const result = await mcpTokensClient.issue(name)
    if (result.ok) {
      setIssued(result.issued)
      setTokens(result.tokens)
      setName('')
      setProblem(null)
      return
    }
    setProblem(
      result.reason === 'name'
        ? t`名字只能用小写字母、数字和 -，最多 64 个字符。`
        : result.reason === 'too_many'
          ? t`令牌已经发满了，先作废不用的。`
          : result.reason === 'offline'
            ? t`没有连上本机服务。`
            : t`本机服务没有答复。`,
    )
  }
  const revoke = async (target: string) => {
    const next = await mcpTokensClient.revoke(target)
    if (next) {
      setTokens(next)
      if (issued?.name === target) setIssued(null)
      // 作废把现在选的对话收件人冲掉了：顺手清掉选择。只当当前偏好还是那个收件人时动——之后选的别的收件人/别的后端不跟着清。
      if (agent.connected === 'mcp' && agent.mcp?.name === target)
        onAgent({ ...agent, connected: null, mcp: undefined })
    } else setProblem(t`没有作废成功：本机服务没有答复。`)
  }
  /** 选这个令牌当对话收件人 / 断开（再点一次）。存的是名字 + 发放时刻，服务认收件人靠它；同名重发后时刻变了，原选择在列表重读时自然对不上。 */
  const useForChat = (row: McpToken) => {
    if (agent.connected === 'mcp' && agent.mcp?.name === row.name && agent.mcp.createdAt === row.createdAt)
      onAgent({ ...agent, connected: null, mcp: undefined })
    else onAgent({ ...agent, connected: 'mcp', mcp: { name: row.name, createdAt: row.createdAt } })
  }
  const saved = (next: McpToken | null) => {
    if (!next) return setProblem(t`没有改成上限：本机服务没有答复。`)
    setTokens((rows) => rows?.map((row) => (row.name === next.name ? next : row)) ?? rows)
  }
  const copy = (text: string, what: 'token' | 'command') => {
    // 不在安全上下文里（或浏览器不让写剪贴板）时没有 navigator.clipboard：如实说没复制上，文字本身点一下全选，能手动复制。
    const write = navigator.clipboard?.writeText(text)
    if (!write) return setCopied('failed')
    write.then(
      () => setCopied(what),
      () => setCopied('failed'),
    )
  }

  return (
    <section className="kc-conn-section kc-mcp" aria-label={t`MCP 令牌`}>
      <h3 className="k-label">{t`MCP 令牌`}</h3>
      <p className="k-help">
        {t({
          message: '选「用于对话」指定收件人。客户端须订阅信箱并保持通知流连接；使用工作台工具时要开着 KATANA 窗口。',
          context: 'tooltip',
        })}
      </p>
      {tokens === null ? (
        <p className="k-help">{t`读不到本机服务的 MCP 令牌（服务没连上，或不是这一版）。`}</p>
      ) : (
        <>
          <form
            className="kc-mcp-form"
            aria-label={t`发 MCP 令牌`}
            onSubmit={(event) => {
              event.preventDefault()
              void issue()
            }}
          >
            <TextInput
              size="sm"
              aria-label={t`Agent 的名字`}
              placeholder="claude-code"
              spellCheck={false}
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <Button size="sm" type="submit" disabled={!valid}>
              {replacing ? t`换新令牌` : t`发令牌`}
            </Button>
          </form>
          {replacing && <p className="k-help">{t`这个名字已经有令牌：再发就换新的，旧的立刻作废。`}</p>}
          {problem && (
            <p className="k-help kc-mcp-problem" role="alert">
              {problem}
            </p>
          )}
          {issued && (
            <div className="kc-mcp-issued" role="status" aria-label={t`新发的令牌`}>
              <p className="kc-mcp-warn">{t`「${issued.name}」的令牌只显示这一次：关掉这扇窗或再发就看不到了。`}</p>
              <div className="kc-invite-box">
                <p className="kc-invite-text" data-testid="mcp-token">
                  {issued.token}
                </p>
                <IconButton
                  label={copied === 'token' ? t`已复制` : t`复制令牌`}
                  onClick={() => copy(issued.token, 'token')}
                >
                  {copied === 'token' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                </IconButton>
              </div>
              <p className="k-help">
                {t`地址：`}
                <code data-testid="mcp-url">{issued.url}</code>
              </p>
              <p className="k-help">{t`在终端运行这条命令，登记到 Claude Code：`}</p>
              <div className="kc-invite-box">
                <p className="kc-invite-text" data-testid="mcp-command">
                  {claudeAddCommand(issued)}
                </p>
                <IconButton
                  label={copied === 'command' ? t`已复制` : t`复制命令`}
                  onClick={() => copy(claudeAddCommand(issued), 'command')}
                >
                  {copied === 'command' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                </IconButton>
              </div>
              <p className="k-help">{t`桌面版每次启动端口会变，需重新登记`}</p>
              {copied === 'failed' && <p className="k-help">{t`没复制上，点一下上面的文字全选后手动复制。`}</p>}
            </div>
          )}
          {tokens.length === 0 ? (
            <p className="k-help">{t`还没有发过令牌。`}</p>
          ) : (
            <>
              <ul className="kc-mcp-rows">
                {tokens.map((row) => (
                  <TokenRow
                    key={row.name}
                    row={row}
                    selected={
                      agent.connected === 'mcp' && agent.mcp?.name === row.name && agent.mcp.createdAt === row.createdAt
                    }
                    stale={
                      agent.connected === 'mcp' && agent.mcp?.name === row.name && agent.mcp.createdAt !== row.createdAt
                    }
                    onRevoke={() => void revoke(row.name)}
                    onSaved={saved}
                    onUseForChat={() => useForChat(row)}
                  />
                ))}
              </ul>
              <p className="k-help">{t`每个令牌每分钟上限，0 为不限`}</p>
            </>
          )}
        </>
      )}
    </section>
  )
}

/** 令牌列表的一行：名字与发放、使用时间 · 每分钟上限 · 被限记录 · 作废 / 用于对话。 */
function TokenRow({
  row,
  selected,
  stale,
  onRevoke,
  onSaved,
  onUseForChat,
}: {
  row: McpToken
  /** 现在选的就是这个令牌（名字 + 发放时刻都对上）。 */
  selected: boolean
  /** 名字对上、发放时刻对不上：同名令牌重发过，现在选的收件人已失效。 */
  stale: boolean
  onRevoke: () => void
  onSaved: (next: McpToken | null) => void
  onUseForChat: () => void
}) {
  const { t } = useLingui()
  // 时刻：今天的只写「今天 时:分:秒」，别的天写全日期；一行里三个时刻都照这个写，窄的时候少占一半宽。
  // 「今天」按分钟重读一次就够（跨零点后一分钟内改成全日期）。
  const now = useNow(60_000)
  const when = (time: number) => (sameDay(time, now) ? t`今天 ${formatTime(time)}` : formatDateTime(time))
  const [draft, setDraft] = useState(row.perMinute)
  // 服务那边的值变了（保存回来、重读列表、别的窗口改过）：渲染时对一下上一次见到的值（React 文档「props 变了调整状态」的写法），不另开 effect。
  const [seen, setSeen] = useState(row.perMinute)
  if (seen !== row.perMinute) {
    setSeen(row.perMinute)
    // 用户在等回答时接着改了，就不拿回答覆盖（mcp-limit-draft.ts）
    setDraft(nextDraft(draft, seen, row.perMinute))
  }
  const save = useEffectEvent((perMinute: number) => void mcpTokensClient.setLimit(row.name, perMinute).then(onSaved))
  useEffect(() => {
    if (draft === row.perMinute) return
    const timer = setTimeout(() => save(draft), SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [draft, row.perMinute])
  return (
    <li className="kc-mcp-row">
      <span className="kc-cred-name">
        <b title={row.name}>{row.name}</b>
        {stale && <small className="kc-mcp-stale">{t`已失效（令牌重发过）`}</small>}
        <small>
          {t`发放于 ${when(row.createdAt)}`} ·{' '}
          {row.lastUsedAt === null ? t`还没用过` : t`最近使用 ${when(row.lastUsedAt)}`}
        </small>
      </span>
      <span className="kc-mcp-limit">
        <NumberInput
          size="sm"
          width={108}
          label={t`${row.name} 每分钟上限`}
          // 「不限」时不带单位：「不限 次/分」读不通
          unit={draft === UNLIMITED ? undefined : t`次/分`}
          value={draft}
          min={UNLIMITED}
          max={MAX_PER_MINUTE}
          step={10}
          autoValue={UNLIMITED}
          autoText={t({ message: '不限', context: 'MCP 令牌的每分钟上限' })}
          onValueChange={setDraft}
        />
      </span>
      <span className="kc-mcp-limited" data-testid="mcp-limited">
        {row.limitedCount === 0 || row.lastLimitedAt === null ? (
          <small>{t`没被限过`}</small>
        ) : (
          <>
            <b>{t`被限 ${count.format(row.limitedCount)} 次`}</b>
            <small>{t`最近 ${when(row.lastLimitedAt)}`}</small>
          </>
        )}
      </span>
      <Button
        size="sm"
        className="kc-mcp-chat"
        variant={selected ? 'primary' : undefined}
        aria-label={t`把「${row.name}」用于对话`}
        aria-pressed={selected}
        onClick={onUseForChat}
      >
        {selected ? t`用于对话中` : t`用于对话`}
      </Button>
      <ConfirmButton label={t`作废 ${row.name}`} confirmLabel={t`确认作废 ${row.name}？`} onConfirm={onRevoke}>
        {t`作废`}
      </ConfirmButton>
    </li>
  )
}
