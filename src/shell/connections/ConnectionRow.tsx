// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ChevronDown, RefreshCw, Settings, Trash2 } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import {
  connectionEnvName,
  connectionEnvTone,
  connectionName,
  CUSTOM_API,
  isLocalPathConnection,
  isProcessConnection,
  needsSecretsFor,
  type Connection,
} from '../../connections/connect/connection'
import { channelName } from '../../connections/connect/connection-list'
import { hasChannel, rowProblems } from '../../connections/connect/connection-next'
import {
  CHANNELS,
  type Channel,
  type ChannelId,
  type ConnectionChannels,
} from '../../connections/connect/connection-state'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { iconButtonClass } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { ProviderMark } from './ProviderMark'

// 连接表的一行（#1458，#1455 重做）：名称、环境牌、状态（行情 / 账户 / 下单三盏灯，没有的那条不画）、自动连接、测试 / 设置 / 删除、连接 / 断开。
// 列、行高和操作的位置照 ATAS X 的 Connections 窗（help.atas.net 72000612212，2026-12-30 读）；「测试」是我们加的。
// 正常的行只有一行高。有问题才在下面多一行：原因，后面跟着能点的下一步。没有下单入口。

export type TestResult = { ok: boolean; text: string }

/** 灯旁边的短词：表格一格放得下；全文在灯的读屏文字和悬停里。 */
function useShortText() {
  const { t } = useLingui()
  return (connection: Connection, id: ChannelId, channel: Channel): string => {
    const { status } = channel
    if (isProcessConnection(connection) && status.kind === 'connected') return t`运行中`
    const name = isProcessConnection(connection) ? '' : id === 'trading' ? t`下单` : channelName(id)
    switch (status.kind) {
      case 'idle':
        return t`${name}未连接`
      case 'manual':
        return t`${name}已断开`
      case 'unconfigured':
        return t`${name}未配置`
      case 'verifying':
        return status.step ?? (isProcessConnection(connection) ? t`正在启动` : t`${name}连接中`)
      case 'connected':
        return status.stale ? t`${name}可能过期` : id === 'trading' ? t`可以下单` : t`${name}已连接`
      case 'reconnecting':
        return isProcessConnection(connection) ? t`正在重启` : t`${name}重连中`
      case 'error':
        return isProcessConnection(connection) ? t`没起来` : t`${name}出错`
      case 'unavailable':
        return t`${name}不可用`
    }
  }
}

export function ConnectionRow({
  connection,
  channels,
  warnings,
  uid,
  test,
  testing,
  summary,
  form,
  onToggle,
  onRestart,
  onAutoConnect,
  onTest,
  onSettings,
  onDelete,
}: {
  connection: Connection
  channels: ConnectionChannels
  /** 服务给的提醒（比如密钥带交易或提现权限）。 */
  warnings: readonly string[]
  /** 密钥对应的交易所账户 UID（保存时验过的）；没有就不写。 */
  uid?: string | undefined
  test: TestResult | null
  testing: boolean
  /** 连上的账户概览；没有就不给「账户概览」按钮。 */
  summary: ReactNode
  /** 设置表单，打开时放在这一行下面。 */
  form: ReactNode
  onToggle: () => void
  /** 本机进程没起来：停掉再起一次。 */
  onRestart: () => void
  onAutoConnect: (next: boolean) => void
  onTest: () => void
  onSettings: () => void
  onDelete: () => Promise<string | null>
}) {
  const { t } = useLingui()
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [showSummary, setShowSummary] = useState(false)
  const summaryId = useId()
  // 读本机文件夹的连接（本地通达信）：没有环境，也没有连接 / 断开与自动连接（路径存着就是连着）。
  const local = isLocalPathConnection(connection)
  const name = connectionName(connection)

  const short = useShortText()
  const shown = CHANNELS.filter((id) => hasChannel(connection, id))
  // 没连着的时候三条通道是同一句话：只写一次。
  const off = !connection.on && !local
  const problems = rowProblems(connection, channels)
  const process = isProcessConnection(connection)

  const remove = async () => {
    setDeleting(true)
    setDeleteError(null)
    const message = await onDelete()
    setDeleting(false)
    if (message !== null) setDeleteError(message)
  }

  return (
    <li className="kc-conn-row" aria-label={name} data-on={connection.on || local ? '' : undefined}>
      <div className="kc-conn-cells">
        <span className="kc-conn-name">
          <ProviderMark provider={connection.provider} name={name} />
          <b title={name}>{name}</b>
          {uid !== undefined && <small className="kc-conn-uid">UID {uid}</small>}
        </span>
        <span className="kc-conn-env" data-env={local ? 'plain' : connectionEnvTone(connection)}>
          {local ? t`本机` : connectionEnvName(connection.provider, connection.env, connection.id)}
        </span>
        <span className="kc-conn-lamps" role="group" aria-label={t`状态`}>
          {(off ? shown.slice(0, 1) : shown).map((id) => (
            <span className="kc-conn-lamp" key={id} data-tone={channels[id].led} title={channels[id].text}>
              <Led state={channels[id].led} label={t`${channelName(id)}：${channels[id].text}`} />
              <span aria-hidden="true">{off ? channels[id].text : short(connection, id, channels[id])}</span>
            </span>
          ))}
        </span>
        <span className="kc-conn-auto">
          {!local && (
            <Checkbox checked={connection.autoConnect} onChange={onAutoConnect}>
              <span className="kc-visually-hidden">{t`自动连接`}</span>
            </Checkbox>
          )}
        </span>
        <span className="kc-conn-tools">
          <button
            type="button"
            className={iconButtonClass()}
            aria-label={t`测试 ${name}`}
            title={t`测试`}
            aria-busy={testing}
            disabled={testing}
            onClick={onTest}
          >
            <RefreshCw className={testing ? 'kc-probe-spin' : undefined} />
          </button>
          <button
            type="button"
            className={iconButtonClass()}
            aria-label={t`设置 ${name}`}
            title={t`设置`}
            aria-expanded={form !== null}
            onClick={onSettings}
          >
            <Settings />
          </button>
          <button
            type="button"
            className={iconButtonClass()}
            aria-label={t`删除 ${name}`}
            title={t`删除`}
            onClick={() => {
              setDeleteError(null)
              setConfirming(true)
            }}
          >
            <Trash2 />
          </button>
        </span>
        <span className="kc-conn-switch">
          {!local && (
            <Button
              size="sm"
              variant={connection.on ? undefined : 'primary'}
              onClick={onToggle}
              aria-label={connection.on ? t`断开 ${name}` : t`连接 ${name}`}
            >
              {connection.on ? t`断开` : t({ message: '连接', context: '连接按钮' })}
            </Button>
          )}
        </span>
      </div>
      {confirming && (
        <div className="kc-conn-line" role="group" aria-label={t`删除 ${name}`}>
          <p className="kc-conn-confirm">
            {local
              ? t`删除「${name}」？服务里保存的路径也会一起删掉，通达信的文件不会动。`
              : !needsSecretsFor(connection) && connection.provider !== CUSTOM_API
                ? t`删除「${name}」？以后可以再加回来。`
                : t`删除「${name}」？保存的密钥也会一起删掉。`}
          </p>
          <Button size="sm" variant="danger" disabled={deleting} onClick={() => void remove()}>
            {t`确认删除`}
          </Button>
          <Button size="sm" disabled={deleting} onClick={() => setConfirming(false)}>
            {t`取消`}
          </Button>
        </div>
      )}
      {problems.map((problem) => (
        <div className="kc-conn-line" key={problem.text}>
          <p className="kc-conn-note" data-tone={problem.tone}>
            {problem.text}
          </p>
          {process && problem.tone === 'danger' && (
            <Button size="sm" onClick={onRestart}>
              {t`重新启动`}
            </Button>
          )}
          {problem.next === 'settings' && form === null && (
            <Button size="sm" onClick={onSettings}>
              {t`改设置`}
            </Button>
          )}
          {problem.next === 'retry' && !process && (
            <Button size="sm" disabled={testing} onClick={onTest}>
              {testing ? t`正在重试…` : t`重试`}
            </Button>
          )}
        </div>
      ))}
      {warnings.map((warning) => (
        <p className="kc-okx-note is-warn" key={warning}>
          {warning}
        </p>
      ))}
      {test && (
        <p className={`kc-okx-note ${test.ok ? 'is-ok' : 'is-error'}`} role={test.ok ? 'status' : 'alert'}>
          {test.text}
        </p>
      )}
      {deleteError && (
        <p className="kc-okx-note is-error" role="alert">
          {deleteError}
        </p>
      )}
      {summary && (
        <>
          <button
            type="button"
            className="kc-conn-more"
            aria-expanded={showSummary}
            aria-controls={summaryId}
            onClick={() => setShowSummary(!showSummary)}
          >
            {t`账户概览`}
            <ChevronDown className={showSummary ? 'is-open' : undefined} aria-hidden="true" />
          </button>
          {showSummary && <div id={summaryId}>{summary}</div>}
        </>
      )}
      {form}
    </li>
  )
}
