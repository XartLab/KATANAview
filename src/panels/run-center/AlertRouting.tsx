// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { monitorClient, type Destination, type MonitorView } from '../../connections/service/monitor'
import type { AlertCondition, AlertStatus } from '@katanaview/alerts'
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
import { describeRule } from '../kit/alerts/alerts'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'

// 告警路由（#1991 M1）：渠道（Webhook：飞书、Discord、Telegram、通用 JSON）、监控规则、价格提醒、静默、最近的投递。
// 判定与推送都在本机服务里，页面只管配置与看结果。渠道的地址是秘密：填进去以后只存进服务的保险箱，这里只显示主机名；
// 保险箱用不了（不是桌面版）就不能保存渠道，界面写明，不退回明文。邮件与微信这一版不做（待用户定）。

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
      <PriceAlerts view={view} run={run} />
      <Rules view={view} run={run} />
      <Silences view={view} run={run} />
      <Deliveries view={view} />
    </section>
  )
}

type Run = (call: Promise<{ ok: boolean; error?: string }>, success?: string) => Promise<void>

function SecretInput({
  value,
  onValue,
  placeholder,
}: {
  value: string
  onValue: (value: string) => void
  placeholder?: string
}) {
  const { t } = useLingui()
  const [shown, setShown] = useState(false)
  return (
    <span className="kc-mon-secret">
      <TextInput
        type={shown ? 'text' : 'password'}
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        onChange={(event) => onValue(event.target.value)}
      />
      <Button size="sm" type="button" onClick={() => setShown(!shown)}>
        {shown ? t`隐藏` : t`显示`}
      </Button>
    </span>
  )
}

// 表单版式照 Grafana 的 contact point 与 Uptime Kuma 的 Notification 对话框：列表 + 新增按钮，类型在上、每种类型只问它要的字段、
// 每个字段下面一句怎么拿；Telegram 填 Bot Token 与 Chat ID，地址由我们拼（两家都这样）；保存后立刻发测试（Grafana 的 Send test notification）。
function Destinations({ view, run }: { view: MonitorView; run: Run }) {
  const { t } = useLingui()
  const list = view.alerts.destinations
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [preset, setPreset] = useState<Destination['preset']>('feishu')
  const [chatId, setChatId] = useState('')
  const [busy, setBusy] = useState(false)
  const open = adding || list.length === 0
  const presets: readonly (readonly [Destination['preset'], string])[] = [
    ['feishu', t`飞书`],
    ['discord', 'Discord'],
    ['telegram', 'Telegram'],
    ['json', 'JSON'],
  ]
  const how: Record<Destination['preset'], string> = {
    feishu: t`在飞书群里：设置 → 群机器人 → 添加机器人 → 自定义机器人，复制它给的 Webhook 地址。`,
    discord: t`在 Discord 频道里：编辑频道 → 整合 → Webhook → 新建，复制 Webhook URL。`,
    telegram: t`在 Telegram 里找 @BotFather，发 /newbot 建机器人，把给你的 token 贴在这里。`,
    json: t`任何收 POST JSON 的地址都行，消息放在 text 字段里。`,
  }
  const label = presets.find(([id]) => id === preset)?.[1] ?? ''
  const secret = url.trim()
  const ready = secret !== '' && (preset !== 'telegram' || chatId.trim() !== '')
  const reset = () => {
    setUrl('')
    setName('')
    setChatId('')
    setAdding(false)
  }
  const save = async () => {
    setBusy(true)
    const added = await monitorClient.addDestination({
      name: name.trim() || label,
      url: preset === 'telegram' ? `https://api.telegram.org/bot${secret}/sendMessage` : secret,
      preset,
      ...(preset === 'telegram' ? { chatId: chatId.trim() } : {}),
    })
    const id = added.ok ? (added.value as { id?: string } | null)?.id : undefined
    if (!added.ok || !id) {
      await run(Promise.resolve(added))
      setBusy(false)
      return
    }
    reset()
    const tested = await monitorClient.testDestination(id)
    const verdict = tested.ok
      ? (tested.value as { ok?: boolean; reason?: string })
      : { ok: false, reason: tested.error }
    await run(
      Promise.resolve({ ok: true }),
      verdict.ok === false
        ? t`已保存，但测试消息没发出去（${String(verdict.reason)}）。检查一下地址对不对`
        : t`已保存，测试消息已发出，去看看有没有收到`,
    )
    setBusy(false)
  }
  return (
    <div className="kc-mon-group" role="group" aria-label={t`通知渠道`}>
      <div className="kc-mon-head">
        <h5>{t`通知渠道`}</h5>
        {!open && (
          <Button size="sm" onClick={() => setAdding(true)}>
            {t`添加渠道`}
          </Button>
        )}
      </div>
      {list.length === 0 && <p className="kc-mon-empty">{t`还没有渠道，要人处理的事现在只进通知中心。`}</p>}
      {list.length > 0 && (
        <ul>
          {list.map((item) => (
            <li key={item.id}>
              <strong>{item.name}</strong>
              <span>{item.host ?? t`地址读不出来`}</span>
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
      {open && (
        <form
          className="kc-mon-add"
          onSubmit={(event) => {
            event.preventDefault()
            if (ready && !busy) void save()
          }}
        >
          <Segmented
            label={t`渠道类型`}
            value={preset}
            options={presets}
            onValue={(value) => value && setPreset(value as Destination['preset'])}
          />
          <label className="kc-mon-field">
            <span>{preset === 'telegram' ? 'Bot Token' : t`Webhook 地址`}</span>
            <SecretInput value={url} onValue={setUrl} />
            <small>{how[preset]}</small>
          </label>
          {preset === 'telegram' && (
            <label className="kc-mon-field">
              <span>Chat ID</span>
              <TextInput value={chatId} onChange={(event) => setChatId(event.target.value)} />
              <small>{t`先给机器人发一条消息，再在浏览器打开 api.telegram.org/bot<token>/getUpdates，找到 chat 下的 id。`}</small>
            </label>
          )}
          <label className="kc-mon-field">
            <span>{t`渠道名称`}</span>
            <TextInput placeholder={label} value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <div className="kc-mon-actions">
            <Button type="submit" variant="primary" size="sm" disabled={!ready || busy}>
              {busy ? t`保存并测试中…` : t`保存并发测试消息`}
            </Button>
            {list.length > 0 && (
              <Button type="button" size="sm" onClick={reset}>
                {t`取消`}
              </Button>
            )}
          </div>
        </form>
      )}
    </div>
  )
}

type PriceAlert = {
  id: string
  symbol: string
  condition: AlertCondition
  price: number
  upper: number | null
  window: number | null
  status: AlertStatus
  triggeredAt: number | null
  createdAt: number
}
type PriceLog = PriceAlert & { alert: string; at: number; last: number }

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
  const { t } = useLingui()
  const [tab, setTab] = useState('alerts')
  const [symbol, setSymbol] = useState('')
  const [condition, setCondition] = useState('above')
  const [price, setPrice] = useState('')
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
  const conditions: readonly (readonly [string, string])[] = [
    ['above', t`上穿`],
    ['below', t`下穿`],
    ['greater', t`高于`],
    ['less', t`低于`],
  ]
  const alerts = view.alerts.prices.alerts as PriceAlert[]
  const log = view.alerts.prices.log as PriceLog[]
  const format = (value: number) => String(value)
  const name = (rule: PriceAlert) => `${rule.symbol} ${describeRule(rule, format)}`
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
      <form
        className="kc-mon-form"
        onSubmit={(event) => {
          event.preventDefault()
          void run(
            monitorClient.act({
              type: 'create',
              symbol: symbol.trim(),
              condition,
              price: Number(price),
              repeat: 'once',
            }),
            t`价格提醒已设`,
          )
        }}
      >
        <TextInput
          aria-label={t`提醒品种`}
          placeholder="BTCUSDT.OKX"
          value={symbol}
          onChange={(event) => setSymbol(event.target.value)}
        />
        <Select label={t`提醒条件`} value={condition} options={conditions} onValue={setCondition} />
        <TextInput
          aria-label={t`提醒价格`}
          inputMode="decimal"
          placeholder={t`价格`}
          value={price}
          onChange={(event) => setPrice(event.target.value)}
        />
        <Button type="submit" size="sm">
          {t`设提醒`}
        </Button>
      </form>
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
