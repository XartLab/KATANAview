// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { monitorClient, type Destination, type MonitorView } from '../../connections/monitor'
import type { AlertRule, AlertStatus } from '@katanaview/alerts'
import { formatDate, formatDateTime, formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MenuItemLabel,
} from '@katana-ui/react'
import { Segmented } from '../../ui/Segmented'
import { ALERT_TONE, alertState, filterSortAlerts, type AlertSort, type AlertState } from './monitor-model'
import { describeRule } from '../kit/alerts'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { AshareRules } from './AshareRules'
import { CreateAlertDialog } from './CreateAlertDialog'

// 告警路由（#1991 M1）：渠道（Webhook：飞书、企业微信、Discord、Telegram、通用 JSON，和邮件）、A 股监控规则、监控规则、价格提醒、静默、最近的投递。
// 判定与推送都在本机服务里，页面只管配置与看结果。渠道的地址是秘密：填进去以后只存进服务的保险箱，这里只显示主机名；
// 邮件的密码同样只进保险箱（服务器、登录名、收件人不是秘密，列表里显示）。保险箱用不了（不是桌面版）就不能保存渠道，界面写明，不退回明文。

export function AlertRouting({ view, refresh }: { view: MonitorView; refresh: () => void }) {
  // 显示时区变了要重画（决策记录 0023）。
  useDisplayZone()
  const { t } = useLingui()
  const [note, setNote] = useState<string | null>(null)
  const run = async (call: Promise<{ ok: boolean; error?: string }>, success?: string) => {
    const result = await call
    setNote(
      result.ok
        ? (success ?? null)
        : (result as { error: string }).error === 'vault_unavailable'
          ? t`这台机器的保险箱用不了（只有桌面版能保存密钥），渠道地址存不下来`
          : t`没有成功：${(result as { error: string }).error}`,
    )
    refresh()
  }

  return (
    <section className="kc-mon-alerts" aria-label={t`告警`}>
      <h4>{t`告警`}</h4>
      {note && (
        <p className="kc-mon-note" role="status">
          {note}
        </p>
      )}
      <Destinations view={view} run={run} />
      <AshareRules view={view} run={run} refresh={refresh} />
      <PriceAlerts view={view} run={run} />
      <Rules view={view} run={run} />
      <Silences view={view} run={run} />
      <Deliveries view={view} />
    </section>
  )
}

type Run = (call: Promise<{ ok: boolean; error?: string }>, success?: string) => Promise<void>

function Destinations({ view, run }: { view: MonitorView; run: Run }) {
  const { t } = useLingui()
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [preset, setPreset] = useState<Destination['preset']>('feishu')
  const [chatId, setChatId] = useState('')
  // 邮件：服务器、登录名、收件人、连接方式写在服务的配置里，密码进保险箱。
  const [smtp, setSmtp] = useState({
    host: '',
    port: '465',
    security: 'ssl',
    username: '',
    from: '',
    to: '',
    password: '',
  })
  const list = view.alerts.destinations
  const presets: readonly (readonly [Destination['preset'], string])[] = [
    ['feishu', t`飞书`],
    ['wecom', t`企业微信`],
    ['discord', 'Discord'],
    ['telegram', 'Telegram'],
    ['email', t`邮件`],
    ['json', 'JSON'],
  ]
  return (
    <div className="kc-mon-group" role="group" aria-label={t`通知渠道`}>
      <h5>{t`通知渠道`}</h5>
      {list.length === 0 ? (
        <p className="kc-mon-empty">{t`还没有渠道：要人处理的事和规则点了渠道的会推送，没有渠道就只进通知中心`}</p>
      ) : (
        <ul>
          {list.map((item) => (
            <li key={item.id}>
              <strong>{item.name}</strong>
              <span>
                {item.email ? t`${item.email.host}，发给 ${item.email.to.join('、')}` : (item.host ?? t`地址读不出来`)}
              </span>
              <span>{item.enabled ? t`开着` : t`关着`}</span>
              <Button size="sm" onClick={() => void run(monitorClient.setDestinationEnabled(item.id, !item.enabled))}>
                {item.enabled ? t`关掉` : t`打开`}
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  void run(
                    monitorClient
                      .testDestination(item.id)
                      .then((r) =>
                        r.ok && (r.value as { ok?: boolean }).ok === false
                          ? { ok: false, error: String((r.value as { reason?: string }).reason) }
                          : r,
                      ),
                    t`测试消息已发出`,
                  )
                }
              >
                {t`发测试消息`}
              </Button>
              <Button size="sm" variant="danger" onClick={() => void run(monitorClient.removeDestination(item.id))}>
                {t`删除`}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="kc-mon-form"
        onSubmit={(event) => {
          event.preventDefault()
          const adding =
            preset === 'email'
              ? monitorClient.addDestination({
                  name,
                  preset,
                  email: {
                    host: smtp.host.trim(),
                    port: Number(smtp.port),
                    security: smtp.security as 'ssl' | 'starttls' | 'none',
                    username: smtp.username.trim(),
                    from: smtp.from.trim(),
                    to: smtp.to
                      .split(/[\s,，;；]+/)
                      .map((item) => item.trim())
                      .filter(Boolean),
                  },
                  password: smtp.password,
                })
              : monitorClient.addDestination({ name, url, preset, ...(chatId ? { chatId } : {}) })
          void run(adding, t`渠道已保存`).then(() => {
            setUrl('')
            setSmtp((current) => ({ ...current, password: '' }))
          })
        }}
      >
        <TextInput
          aria-label={t`渠道名称`}
          placeholder={t`名称`}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Select
          label={t`渠道类型`}
          value={preset}
          options={presets}
          onValue={(value) => setPreset(value as Destination['preset'])}
        />
        {preset === 'email' ? (
          <>
            <TextInput
              aria-label={t`SMTP 服务器`}
              placeholder="smtp.example.com"
              value={smtp.host}
              onChange={(event) => setSmtp({ ...smtp, host: event.target.value })}
            />
            <TextInput
              aria-label={t`SMTP 端口`}
              inputMode="numeric"
              value={smtp.port}
              onChange={(event) => setSmtp({ ...smtp, port: event.target.value })}
            />
            <Select
              label={t`连接方式`}
              value={smtp.security}
              options={[
                ['ssl', t`SSL（465）`],
                ['starttls', t`STARTTLS（587）`],
                ['none', t`不加密`],
              ]}
              onValue={(security) => setSmtp({ ...smtp, security })}
            />
            <TextInput
              aria-label={t`登录名`}
              autoComplete="off"
              value={smtp.username}
              onChange={(event) => setSmtp({ ...smtp, username: event.target.value })}
            />
            <TextInput
              aria-label={t`SMTP 密码`}
              placeholder={t`密码（保存后不再显示）`}
              type="password"
              autoComplete="off"
              value={smtp.password}
              onChange={(event) => setSmtp({ ...smtp, password: event.target.value })}
            />
            {smtp.security === 'none' && smtp.password !== '' && (
              <p className="kc-alert-hint" role="status">
                {t`不加密时密码会明文发送`}
              </p>
            )}
            <TextInput
              aria-label={t`发件人`}
              placeholder={t`不写就用登录名`}
              value={smtp.from}
              onChange={(event) => setSmtp({ ...smtp, from: event.target.value })}
            />
            <TextInput
              aria-label={t`收件人`}
              placeholder={t`邮箱，逗号隔开`}
              value={smtp.to}
              onChange={(event) => setSmtp({ ...smtp, to: event.target.value })}
            />
          </>
        ) : (
          <TextInput
            aria-label={t`渠道地址`}
            placeholder={
              preset === 'wecom' ? t`群机器人地址或 key（保存后不再显示）` : t`Webhook 地址（保存后不再显示）`
            }
            type="password"
            autoComplete="off"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        )}
        {preset === 'telegram' && (
          <TextInput
            aria-label={t`Telegram 对话号`}
            placeholder="chat_id"
            value={chatId}
            onChange={(event) => setChatId(event.target.value)}
          />
        )}
        <Button type="submit" variant="primary" size="sm">
          {t`保存渠道`}
        </Button>
      </form>
    </div>
  )
}

type PriceAlert = AlertRule & {
  id: string
  symbol: string
  name?: string
  interval?: string
  status: AlertStatus
  triggeredAt: number | null
  createdAt: number
}
type PriceLog = PriceAlert & { alert: string; at: number; last: number; message?: string }

const dayKey = (at: number) => formatDate(at)

/** 小喇叭划线：静默中的标记（图标跟文字一起，不只靠颜色）。 */
function MutedIcon() {
  return (
    <svg className="kc-mon-muted-icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path d="M3 6h2.5L9 3v10L5.5 10H3z" fill="currentColor" />
      <path d="M11 5l3 6M14 5l-3 6" stroke="currentColor" strokeWidth="1.2" fill="none" />
    </svg>
  )
}

function PriceAlerts({ view, run }: { view: MonitorView; run: Run }) {
  const { t, i18n } = useLingui()
  const [tab, setTab] = useState('alerts')
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<AlertSort>('time')
  const words: Record<AlertState, string> = {
    active: t`生效`,
    muted: t`生效 — 静默中`,
    triggered: t`已停止 — 已触发`,
    stopped: t`已停止 — 手动`,
    expired: t`已过期`,
    escalated: t`已升级（已升级通知）`,
  }
  const alerts = view.alerts.prices.alerts as PriceAlert[]
  const log = view.alerts.prices.log as PriceLog[]
  const format = (value: number) => String(value)
  // 用户起了名字（按周期判定的告警可以带）就用名字；日志里是触发时替换好占位符的名字。
  const name = (rule: PriceAlert) => rule.name ?? `${rule.symbol} ${describeRule(rule, format)}`
  const mutedNow = (alert: PriceAlert) =>
    view.alerts.silences.some(
      (silence) =>
        silence.from <= view.at &&
        view.at < silence.to &&
        (silence.code === undefined || silence.code === 'alert.price') &&
        (silence.subject === undefined || silence.subject === alert.symbol),
    )
  const rows = filterSortAlerts(
    alerts.map((alert) => ({
      alert,
      name: name(alert),
      symbol: alert.symbol,
      state: alertState(alert.status, mutedNow(alert), view.alerts.escalated.includes(alert.id)),
      time: alert.triggeredAt ?? alert.createdAt,
    })),
    query,
    sort,
  )
  const everyone = (type: 'stop' | 'resume' | 'delete', pick: (alert: PriceAlert) => boolean) =>
    void Promise.all(alerts.filter(pick).map((alert) => monitorClient.act({ type, id: alert.id }))).then(() =>
      run(Promise.resolve({ ok: true })),
    )
  const days = new Map<string, PriceLog[]>()
  for (const item of log) days.set(dayKey(item.at), [...(days.get(dayKey(item.at)) ?? []), item])
  return (
    <div className="kc-mon-group" role="group" aria-label={t`价格提醒`}>
      <h5>{t`价格提醒（服务端判定）`}</h5>
      <Segmented
        label={t`提醒视图`}
        value={tab}
        options={[
          ['alerts', t`提醒`],
          ['log', t`日志`],
        ]}
        onValue={setTab}
      />
      {tab === 'alerts' ? (
        <>
          <div className="kc-mon-toolbar" role="toolbar" aria-label={t`提醒工具条`}>
            <TextInput
              aria-label={t`搜索提醒`}
              placeholder={t`按名称或品种搜索`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Select
              label={t`提醒排序`}
              value={sort}
              options={[
                ['time', t`按时间`],
                ['status', t`按状态`],
                ['name', t`按名称`],
              ]}
              onValue={(next) => setSort(next as AlertSort)}
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" aria-label={t`更多操作`}>
                  ⋯
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => everyone('stop', (alert) => alert.status === 'active')}>
                  <MenuItemLabel>{t`全部停止`}</MenuItemLabel>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => everyone('resume', (alert) => alert.status !== 'active')}>
                  <MenuItemLabel>{t`全部恢复`}</MenuItemLabel>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => everyone('delete', (alert) => alert.status !== 'active')}>
                  <MenuItemLabel>{t`删除已停止`}</MenuItemLabel>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {rows.length === 0 ? (
            <p className="kc-mon-empty">{alerts.length === 0 ? t`还没有价格提醒` : t`没有符合的提醒`}</p>
          ) : (
            <ul aria-label={t`提醒列表`}>
              {rows.map((row) => (
                <li key={row.alert.id} className="kc-mon-two">
                  <strong>{row.name}</strong>
                  <span className="kc-mon-sub">
                    {row.alert.symbol} ·{' '}
                    <span className={`kc-mon-status is-${ALERT_TONE[row.state]}`} data-state={row.state}>
                      {row.state === 'muted' && <MutedIcon />}
                      {words[row.state]}
                    </span>{' '}
                    · {formatDateTime(row.time)}
                  </span>
                  {row.state === 'escalated' && (
                    <Button size="sm" onClick={() => void run(monitorClient.ack(row.alert.id))}>
                      {t`确认`}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => void run(monitorClient.act({ type: 'delete', id: row.alert.id }))}
                  >
                    {t`删除`}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <div aria-label={t`触发日志`} role="group">
          <div className="kc-mon-toolbar" role="toolbar" aria-label={t`日志工具条`}>
            <Button size="sm" onClick={() => void run(monitorClient.act({ type: 'clearLog' }))}>
              {t`清空`}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" aria-label={t`日志更多操作`}>
                  ⋯
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => void Promise.all(view.alerts.escalated.map((id) => monitorClient.ack(id)))}
                >
                  <MenuItemLabel>{t`确认全部已升级的提醒`}</MenuItemLabel>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {log.length === 0 ? <p className="kc-mon-empty">{t`还没有触发过`}</p> : null}
          {[...days].map(([day, items]) => (
            <section key={day} aria-label={day}>
              <h6>{day}</h6>
              <ul>
                {items.map((item) => (
                  <li key={item.id} className="kc-mon-two">
                    <strong>{name(item)}</strong>
                    <span className="kc-mon-sub">
                      {item.symbol} · {formatTime(item.at)}
                    </span>
                    <span className="kc-mon-sub">
                      {view.alerts.deliveries
                        .filter((d) => d.refs.includes(item.id))
                        .map((d) => `${d.destination}${d.ok ? '' : t`（失败）`}`)
                        .join(', ') || t`没有渠道投递`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
        {t`建告警…`}
      </Button>
      <CreateAlertDialog
        open={creating}
        onOpenChange={setCreating}
        destinations={view.alerts.destinations}
        onCreate={async (action) => {
          const reply = await monitorClient.act(action)
          if (!reply.ok) return reply.error
          const result = reply.value as {
            ok: boolean
            message?: { id: string; message: string; values?: Record<string, string | number> }
          }
          if (!result.ok) return result.message ? i18n._(result.message) : t`没有建成`
          await run(Promise.resolve({ ok: true }), t`告警已建`)
          return null
        }}
      />
    </div>
  )
}

function Rules({ view, run }: { view: MonitorView; run: Run }) {
  const { t } = useLingui()
  const [target, setTarget] = useState('instance:*')
  const [threshold, setThreshold] = useState('3')
  const rules = view.alerts.rules
  return (
    <div className="kc-mon-group" role="group" aria-label={t`监控规则`}>
      <h5>{t`监控规则`}</h5>
      {rules.length === 0 ? (
        <p className="kc-mon-empty">{t`还没有规则`}</p>
      ) : (
        <ul>
          {rules.map((rule) => (
            <li key={rule.id}>
              <strong>{rule.name}</strong>
              <span>
                {rule.target} · {rule.metric === 'errors' ? t`窗口内错误数` : t`延迟 p95`} ≥ {rule.threshold}
              </span>
              <Button size="sm" variant="danger" onClick={() => void run(monitorClient.removeRule(rule.id))}>
                {t`删除`}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="kc-mon-form"
        onSubmit={(event) => {
          event.preventDefault()
          void run(
            monitorClient.addRule({
              name: t`实例错误率超限`,
              target,
              metric: 'errors',
              threshold: Number(threshold),
              tier: 'action',
            }),
            t`规则已保存`,
          )
        }}
      >
        <TextInput
          aria-label={t`规则目标`}
          placeholder="instance:*"
          value={target}
          onChange={(event) => setTarget(event.target.value)}
        />
        <TextInput
          aria-label={t`规则阈值`}
          inputMode="numeric"
          placeholder={t`5 分钟内错误数`}
          value={threshold}
          onChange={(event) => setThreshold(event.target.value)}
        />
        <Button type="submit" size="sm">
          {t`加「错误率超限」规则`}
        </Button>
      </form>
    </div>
  )
}

function Silences({ view, run }: { view: MonitorView; run: Run }) {
  const { t } = useLingui()
  const [minutes, setMinutes] = useState('60')
  const [note, setNote] = useState('')
  return (
    <div className="kc-mon-group" role="group" aria-label={t`静默`}>
      <h5>{t`静默`}</h5>
      {view.alerts.silences.length === 0 ? (
        <p className="kc-mon-empty">{t`没有静默`}</p>
      ) : (
        <ul>
          {view.alerts.silences.map((silence) => (
            <li key={silence.id}>
              <span>
                {formatDateTime(silence.from)} → {formatDateTime(silence.to)}
              </span>
              <span>{silence.note}</span>
              <Button size="sm" onClick={() => void run(monitorClient.removeSilence(silence.id))}>
                {t`取消`}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="kc-mon-form"
        onSubmit={(event) => {
          event.preventDefault()
          const from = view.at
          void run(
            monitorClient.addSilence({ from, to: from + Number(minutes) * 60_000, note }),
            t`静默已设：这段时间内不推送，通知中心照常记录`,
          )
        }}
      >
        <TextInput
          aria-label={t`静默分钟数`}
          inputMode="numeric"
          value={minutes}
          onChange={(event) => setMinutes(event.target.value)}
        />
        <TextInput
          aria-label={t`静默备注`}
          placeholder={t`备注`}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <Button type="submit" size="sm">
          {t`从现在起静默`}
        </Button>
      </form>
    </div>
  )
}

function Deliveries({ view }: { view: MonitorView }) {
  const { t } = useLingui()
  const items = view.alerts.deliveries
  return (
    <div className="kc-mon-group" role="group" aria-label={t`最近的推送`}>
      <h5>{t`最近的推送`}</h5>
      {items.length === 0 ? (
        <p className="kc-mon-empty">{t`还没有推送过`}</p>
      ) : (
        <ul>
          {items.slice(0, 20).map((item, index) => (
            <li key={`${item.at}|${item.destination}|${index}`} data-ok={item.ok}>
              <time>{formatDateTime(item.at)}</time>
              <strong>{item.destination}</strong>
              <span>{item.ok ? t`已发送` : t`失败`}</span>
              {item.reason && <span className="kc-mon-bad">{item.reason}</span>}
              {item.count > 1 && <span>{t`合并了 ${item.count} 条`}</span>}
              {item.escalated && <span>{t`升级`}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
