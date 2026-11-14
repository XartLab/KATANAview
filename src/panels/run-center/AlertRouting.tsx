// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { monitorClient, type Destination, type MonitorView } from '../../connections/monitor'
import type { AlertCondition, AlertStatus } from '@katanaview/alerts'
import { formatDate, formatDateTime, formatTime } from '../../time/format'
import { Segmented } from '../../ui/Segmented'
import { describeRule } from '../kit/alerts'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'

// 告警路由（#1991 M1）：渠道（Webhook：飞书、Discord、Telegram、通用 JSON）、监控规则、价格提醒、静默、最近的投递。
// 判定与推送都在本机服务里，页面只管配置与看结果。渠道的地址是秘密：填进去以后只存进服务的保险箱，这里只显示主机名；
// 保险箱用不了（不是桌面版）就不能保存渠道，界面写明，不退回明文。邮件与微信这一版不做（待用户定）。

export function AlertRouting({ view, refresh }: { view: MonitorView; refresh: () => void }) {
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

function Destinations({ view, run }: { view: MonitorView; run: Run }) {
  const { t } = useLingui()
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [preset, setPreset] = useState<Destination['preset']>('feishu')
  const [chatId, setChatId] = useState('')
  const list = view.alerts.destinations
  const presets: readonly (readonly [Destination['preset'], string])[] = [
    ['feishu', t`飞书`],
    ['discord', 'Discord'],
    ['telegram', 'Telegram'],
    ['json', 'JSON'],
  ]
  return (
    <div className="kc-mon-group" role="group" aria-label={t`通知渠道`}>
      <h5>{t`通知渠道`}</h5>
      {list.length === 0 ? (
        <p className="kc-mon-empty">{t`还没有渠道：只有要人处理的事会推送，没有渠道就只进通知中心`}</p>
      ) : (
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
      <form
        className="kc-mon-form"
        onSubmit={(event) => {
          event.preventDefault()
          void run(
            monitorClient.addDestination({ name, url, preset, ...(chatId ? { chatId } : {}) }),
            t`渠道已保存`,
          ).then(() => {
            setUrl('')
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
        <TextInput
          aria-label={t`渠道地址`}
          placeholder={t`Webhook 地址（保存后不再显示）`}
          type="password"
          autoComplete="off"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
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

/** 状态词照 TradingView：Active / Stopped — Triggered / Stopped — Manually / Expired；再加我们的「静默中」。 */
function useStatusWords() {
  const { t } = useLingui()
  return (alert: PriceAlert, muted: boolean) => {
    if (alert.status === 'active') return muted ? t`生效 — 静默中` : t`生效`
    if (alert.status === 'triggered') return t`已停止 — 已触发`
    if (alert.status === 'stopped') return t`已停止 — 手动`
    return t`已过期`
  }
}

const dayKey = (at: number) => formatDate(at)

function PriceAlerts({ view, run }: { view: MonitorView; run: Run }) {
  const { t } = useLingui()
  const [tab, setTab] = useState('alerts')
  const [symbol, setSymbol] = useState('')
  const [condition, setCondition] = useState('above')
  const [price, setPrice] = useState('')
  const statusWord = useStatusWords()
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
        alerts.length === 0 ? (
          <p className="kc-mon-empty">{t`还没有价格提醒`}</p>
        ) : (
          <ul aria-label={t`提醒列表`}>
            {alerts.map((alert) => (
              <li key={alert.id} className="kc-mon-two">
                <strong>{name(alert)}</strong>
                <span className="kc-mon-sub">
                  {alert.symbol} ·{' '}
                  <span className={`kc-mon-status is-${alert.status}`}>{statusWord(alert, mutedNow(alert))}</span> ·{' '}
                  {formatDateTime(alert.triggeredAt ?? alert.createdAt)}
                </span>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => void run(monitorClient.act({ type: 'delete', id: alert.id }))}
                >
                  {t`删除`}
                </Button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <div aria-label={t`触发日志`} role="group">
          <Button size="sm" onClick={() => void run(monitorClient.act({ type: 'clearLog' }))}>
            {t`清空`}
          </Button>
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
                        .filter((d) => d.code === 'alert.price' && Math.abs(d.at - item.at) <= 60_000)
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
