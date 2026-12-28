// SPDX-License-Identifier: AGPL-3.0-only
import { venueById } from '@katanaview/market/catalog'
import { useLingui } from '@lingui/react/macro'
import { ChevronDown, FileCode2, FlaskConical, Settings, Trash2 } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import {
  connectionEnvName,
  connectionName,
  CUSTOM_API,
  isLocalPathConnection,
  isProcessConnection,
  providerName,
  type Connection,
} from '../../connections/connect/connection'
import { channelName } from '../../connections/connect/connection-list'
import { CHANNELS, type ConnectionChannels, type Led as LedTone } from '../../connections/connect/connection-state'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { iconButtonClass } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { VenueLogo } from '../../ui/VenueLogo'

// 连接列表的一行（#1458）：提供方的标识、名称、环境牌（实盘 / 模拟盘）、三盏灯（行情 / 账户 / 能否下单）、启动时自动连接、操作（测试、设置、删除、连接 / 断开）。
// 列和操作照 ATAS X 的连接管理器（help.atas.net，2026-10-30 读：类型、名称、状态、Auto-Connect、设置、删除、连接 / 断开）；「测试」是我们加的。
// 错误和说明写在行内，不弹单独的对话框。实盘要密钥的连接灰着：开放条件写在行里，没有下单入口。

const RANK: Record<LedTone, number> = { off: 0, ok: 1, on: 2, warn: 3, danger: 4 }

export type TestResult = { ok: boolean; text: string }

function Mark({ provider }: { provider: string }) {
  const venue = venueById(provider)
  if (venue) return <VenueLogo venue={venue} size={28} />
  return (
    <span className="kc-venue-mark kc-conn-mark" aria-hidden="true">
      {provider === 'sim' ? (
        <FlaskConical />
      ) : provider === CUSTOM_API ? (
        <FileCode2 />
      ) : (
        providerName(provider).slice(0, 1)
      )}
    </span>
  )
}

export function ConnectionRow({
  connection,
  providerLabel,
  channels,
  warnings,
  uid,
  test,
  testing,
  summary,
  form,
  onToggle,
  onAutoConnect,
  onTest,
  onSettings,
  onDelete,
}: {
  connection: Connection
  /** 提供方给人看的名字（服务报的数据源名，没有就是已知提供方的名字）。 */
  providerLabel: string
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

  // 同一句话（实盘没开放这类三条通道一样的）只写一次。
  const notes = new Map<string, { names: string[]; tone: LedTone }>()
  for (const id of CHANNELS) {
    const channel = channels[id]
    if (channel.detail === '') continue
    const before = notes.get(channel.detail)
    const tone = before && RANK[before.tone] >= RANK[channel.led] ? before.tone : channel.led
    notes.set(channel.detail, { names: [...(before?.names ?? []), channelName(id)], tone })
  }

  const remove = async () => {
    setDeleting(true)
    setDeleteError(null)
    const message = await onDelete()
    setDeleting(false)
    if (message !== null) setDeleteError(message)
  }

  return (
    <li className={`kc-conn-row${connection.on ? ' is-on' : ''}`} aria-label={name}>
      <div className="kc-conn-row-main">
        <span className="kc-conn-row-id">
          <Mark provider={connection.provider} />
          <span className="kc-conn-row-name">
            <b>{name}</b>
            <small>
              {providerLabel}
              {!local && (
                <>
                  {' · '}
                  <span
                    className="kc-conn-env"
                    data-env={
                      connection.provider === 'sim' ||
                      connection.provider === CUSTOM_API ||
                      isProcessConnection(connection)
                        ? 'sim'
                        : connection.env
                    }
                  >
                    {connectionEnvName(connection.provider, connection.env, connection.id)}
                  </span>
                  {uid !== undefined && <span className="kc-conn-uid">UID {uid}</span>}
                </>
              )}
            </small>
          </span>
        </span>
        <span className="kc-conn-lamps" role="group" aria-label={t`状态`}>
          {CHANNELS.map((id) => (
            <span className="kc-conn-lamp" key={id}>
              <Led state={channels[id].led} label={t`${channelName(id)}：${channels[id].text}`} />
              <span>
                <b>{channelName(id)}</b>
                <small data-tone={channels[id].led}>{channels[id].text}</small>
              </span>
            </span>
          ))}
        </span>
        <span className="kc-conn-row-auto">
          {!local && (
            <Checkbox checked={connection.autoConnect} onChange={onAutoConnect}>
              {t`自动连接`}
            </Checkbox>
          )}
        </span>
        <span className="kc-conn-row-actions">
          {confirming ? (
            <>
              <span className="kc-conn-confirm">
                {local
                  ? t`删除「${name}」？服务里保存的路径也会一起删掉，通达信的文件不会动。`
                  : t`删除「${name}」？保存的密钥也会一起删掉。`}
              </span>
              <Button size="sm" variant="danger" disabled={deleting} onClick={() => void remove()}>
                {t`确认删除`}
              </Button>
              <Button size="sm" disabled={deleting} onClick={() => setConfirming(false)}>
                {t`取消`}
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" disabled={testing} onClick={onTest} aria-label={t`测试 ${name}`}>
                {testing ? t`正在测试…` : t`测试`}
              </Button>
              <button type="button" className={iconButtonClass()} aria-label={t`设置 ${name}`} onClick={onSettings}>
                <Settings />
              </button>
              <button
                type="button"
                className={iconButtonClass()}
                aria-label={t`删除 ${name}`}
                onClick={() => {
                  setDeleteError(null)
                  setConfirming(true)
                }}
              >
                <Trash2 />
              </button>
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
            </>
          )}
        </span>
      </div>
      {[...notes].map(([detail, { names, tone }]) => {
        const where = names.join(t`、`)
        return (
          <p className="kc-conn-note" key={detail} data-tone={tone}>
            {t`${where}：${detail}`}
          </p>
        )
      })}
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
