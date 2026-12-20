// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  claudeAddCommand,
  EVENT_KINDS,
  mcpTokensClient,
  TOKEN_NAME,
  type EventKind,
  type IssuedToken,
  type McpToken,
  windowMax,
} from '../../connections/service/mcp-tokens'
import { ConfirmButton } from '../../panels/ledger-tables/ConfirmButton'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { IconButton } from '../../ui/IconButton'
import { TextInput } from '../../ui/TextInput'
import { UsageMeter, usageTone } from '../../ui/UsageMeter'

// 令牌（#451，决策记录 0060）：Claude Code、Codex 等命令行 Agent 经本机服务的 MCP 用 KATANA 的工具。每个 Agent 一个名字、一个令牌；
// 令牌明文只在发放后显示这一次（服务只存摘要，之后谁也读不回来），同时给出地址与可复制的登记命令。连上后它在「连接 › Agent」的「已连上的 Agent」里出现（身份 cli:<名字>），权限在那里设。
// 作废是二次确认；作废后它再调就是 401，已登记的权限不动。每行有近一分钟的用量条与被拒次数（#2778）：服务按令牌限流，超了 Agent 收到 429。
// 事件范围（事件流收哪几类）发令牌时选，存在服务里；换范围就是换新令牌（同名再发）。

/**
 * 开着时多久重读一次列表（用量是 Agent 在窗外用出来的）：用量按秒记、看的是近 60 秒，5 秒重读一次，条比实际最多慢 5 秒（推导：窗口的十二分之一，
 * 连发到 429 的过程看得出来），每次一个本机请求；只在页面看得见时读。
 */
const USAGE_POLL_MS = 5000

/** 列表的读取状态：读着、读不到（服务没连上或不是这一版）、读到了。 */
type Listing = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; tokens: McpToken[] }

export function McpTokens({ connected }: { connected: boolean }) {
  const { t } = useLingui()
  useDisplayZone()
  const [listing, setListing] = useState<Listing>({ state: 'loading' })
  const [name, setName] = useState('')
  const [events, setEvents] = useState<readonly EventKind[]>(EVENT_KINDS)
  const [issued, setIssued] = useState<IssuedToken | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [copied, setCopied] = useState<'idle' | 'token' | 'command' | 'failed'>('idle')

  useEffect(() => {
    if (!connected) return
    let live = true
    const load = () =>
      void mcpTokensClient
        .list()
        .then((rows) => live && setListing(rows ? { state: 'ready', tokens: rows } : { state: 'failed' }))
    load()
    // 「最近使用」与用量是 Agent 在窗外用出来的：回到这个窗口时重读一次，开着时每 USAGE_POLL_MS 重读（页面看不见时不读）。
    window.addEventListener('focus', load)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, USAGE_POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('focus', load)
    }
  }, [connected])
  useEffect(() => {
    if (copied === 'idle') return
    const timer = setTimeout(() => setCopied('idle'), 2400)
    return () => clearTimeout(timer)
  }, [copied])

  const eventName = (kind: EventKind) => (kind === 'alert' ? t`告警触发` : kind === 'rule' ? t`监控规则` : t`任务完成`)
  const eventsText = (kinds: readonly EventKind[]) =>
    kinds.length === EVENT_KINDS.length
      ? t`全部事件`
      : kinds.length === 0
        ? t`不推事件`
        : kinds.map(eventName).join(t`、`)

  const note = !connected
    ? t`本机服务没连上：连上以后才能发令牌。`
    : listing.state === 'loading'
      ? t`正在读令牌…`
      : listing.state === 'failed'
        ? t`读不到令牌：本机服务没有答复，或不是这一版。`
        : null
  if (note !== null || listing.state !== 'ready')
    return (
      <p className="kc-mcp-note" role="status">
        {note}
      </p>
    )

  const tokens = listing.tokens
  const valid = TOKEN_NAME.test(name)
  // 上限是服务的配置，每行一样；取第一行有的。
  const limit = tokens.find((row) => row.usage !== null)?.usage ?? null
  const replacing = tokens.some((row) => row.name === name)
  const issue = async () => {
    if (!valid) return
    const result = await mcpTokensClient.issue(name, events)
    if (result.ok) {
      setIssued(result.issued)
      setListing({ state: 'ready', tokens: result.tokens })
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
      setListing({ state: 'ready', tokens: next })
      if (issued?.name === target) setIssued(null)
    } else setProblem(t`没有作废成功：本机服务没有答复。`)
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
    <div className="kc-mcp">
      <form
        className="kc-mcp-form"
        aria-label={t`发令牌`}
        onSubmit={(event) => {
          event.preventDefault()
          void issue()
        }}
      >
        <div className="kc-mcp-issue">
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
        </div>
        <div className="kc-mcp-events" role="group" aria-label={t`推给它的事件`}>
          <span className="kc-mcp-events-label">{t`推给它的事件`}</span>
          {EVENT_KINDS.map((kind) => (
            <Checkbox
              key={kind}
              checked={events.includes(kind)}
              onChange={(checked) =>
                setEvents(EVENT_KINDS.filter((item) => (item === kind ? checked : events.includes(item))))
              }
            >
              {eventName(kind)}
            </Checkbox>
          ))}
        </div>
      </form>
      {replacing && <p className="k-help">{t`这个名字已经有令牌：再发就换新的，旧的立刻作废。`}</p>}
      {problem && (
        <p className="k-help kc-mcp-problem" role="alert">
          {problem}
        </p>
      )}
      {issued && (
        <div className="kc-mcp-issued" role="status" aria-label={t`新发的令牌`}>
          <p className="kc-mcp-warn">{t`「${issued.name}」的令牌只显示这一次：关掉设置窗或再发就看不到了。`}</p>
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
          <p className="k-help">{t`在终端里运行这条命令登记到 Claude Code（别的 Agent 照它的 MCP 登记方式填地址和 Authorization 头）：`}</p>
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
          <p className="k-help">{t`桌面版每次启动，地址里的端口都会变，要重新登记；网页版的端口固定。`}</p>
          {copied === 'failed' && <p className="k-help">{t`没复制上，点一下上面的文字全选后手动复制。`}</p>}
        </div>
      )}
      {tokens.length === 0 ? (
        <p className="kc-mcp-note" role="status">
          {t`还没有发过令牌。`}
        </p>
      ) : (
        <>
          {limit && (
            <p className="k-help kc-mcp-limit">
              {t`用量是近一分钟的调用次数，满格 ${windowMax(limit)} 次；用完了 Agent 会收到「请求太多」，过几秒再试。`}
            </p>
          )}
          <ul className="kc-mcp-rows" aria-label={t`已发的令牌`}>
            {tokens.map((row) => (
              <li key={row.name} className="kc-mcp-row">
                <span className="kc-cred-name">
                  <b title={row.name}>{row.name}</b>
                  <small>
                    {t`发放于 ${formatDateTime(row.createdAt)}`} ·{' '}
                    {row.lastUsedAt === null ? t`还没用过` : t`最近使用 ${formatDateTime(row.lastUsedAt)}`}
                  </small>
                  {row.events && <small>{eventsText(row.events)}</small>}
                </span>
                {row.usage && (
                  <span className="kc-mcp-usage" data-testid="mcp-usage">
                    <UsageMeter
                      value={row.usage.used}
                      max={windowMax(row.usage)}
                      label={t`${row.name} 近一分钟用量`}
                      valueText={t`${row.usage.used} / ${windowMax(row.usage)} 次，被拒 ${row.usage.denied} 次`}
                      tone={usageTone(row.usage.used, windowMax(row.usage), row.usage.denied > 0)}
                    />
                    <span className="kc-mcp-usage-nums">
                      <span className="kc-mcp-used">
                        <b>{row.usage.used}</b>/{windowMax(row.usage)}
                      </span>
                      <span className={row.usage.denied > 0 ? 'kc-mcp-denied is-on' : 'kc-mcp-denied'}>
                        {t`被拒 ${row.usage.denied}`}
                      </span>
                    </span>
                  </span>
                )}
                <ConfirmButton
                  label={t`作废 ${row.name}`}
                  confirmLabel={t`确认作废 ${row.name}？`}
                  onConfirm={() => void revoke(row.name)}
                >
                  {t`作废`}
                </ConfirmButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
