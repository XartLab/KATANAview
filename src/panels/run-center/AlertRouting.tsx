// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { monitorClient, type MonitorView } from '../../connections/service/monitor'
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
import { ChannelMark } from '../../ui/ChannelMark'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'

// 告警规则（#1991 M1）：监控规则、价格提醒、静默。判定与推送都在本机服务里，页面只管配置与看结果。
// 通知渠道在「设置 › 推送渠道」（Channels.tsx）：开着的渠道自动收到所有要处理的告警，规则里不用再选。

export function AlertRouting({ view, refresh }: { view: MonitorView; refresh: () => void }) {
  // 显示时区变了要重画（决策记录 0023）。
  useDisplayZone()
  const { t } = useLingui()
  const [note, setNote] = useState<string | null>(null)
  const run = async (call: Promise<{ ok: boolean; error?: string }>, success?: string) => {
    const result = await call
    setNote(result.ok ? (success ?? null) : t`没有成功：${(result as { error: string }).error}`)
    refresh()
  }

  return (
    <section className="kc-mon-alerts" aria-label={t`告警规则`}>
      {note && (
        <p className="kc-mon-note" role="status">
          {note}
        </p>
      )}
      <PriceAlerts view={view} run={run} />
      <Rules view={view} run={run} />
      <Silences view={view} run={run} />
    </section>
  )
}

type Run = (call: Promise<{ ok: boolean; error?: string }>, success?: string) => Promise<void>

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
  const [only, setOnly] = useState<readonly string[]>([])
  const rules = view.alerts.rules
  const channels = view.alerts.destinations
  const nameOf = (id: string) => channels.find((channel) => channel.id === id)?.name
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
                {rule.destinations && ` · ${t`只发给 ${rule.destinations.map(nameOf).filter(Boolean).join('、')}`}`}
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
              ...(only.length > 0 ? { destinations: [...only] } : {}),
            }),
            t`规则已保存`,
          )
          setOnly([])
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
        {channels.length > 0 && (
          <div className="kc-chan-only" role="group" aria-label={t`这条规则发给哪些渠道`}>
            <small>
              {only.length === 0 ? t`发给所有开着的渠道；点下面的渠道可改成只发给它们` : t`只发给选中的渠道`}
            </small>
            <div className="kc-chan-picks">
              {channels.map((channel) => (
                <button
                  key={channel.id}
                  type="button"
                  className="kc-chan-pick"
                  aria-pressed={only.includes(channel.id)}
                  onClick={() =>
                    setOnly(only.includes(channel.id) ? only.filter((id) => id !== channel.id) : [...only, channel.id])
                  }
                >
                  <ChannelMark preset={channel.preset} size={20} />
                  {channel.name}
                </button>
              ))}
            </div>
          </div>
        )}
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
