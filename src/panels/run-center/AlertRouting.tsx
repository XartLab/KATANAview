// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { alertsOffline } from '../../connections/service/alerts-mirror'
import { monitorClient, type MonitorView } from '../../connections/service/monitor'
import { useAlertMirror } from '../../connections/service/use-alert-mirror'
import type { AlertAction, AlertRule } from '@katanaview/alerts'
import { formatDate, formatDateTime, formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import {
  Skeleton,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  MenuItemLabel,
  SearchField,
} from '@katana-ui/react'
import { Segmented } from '../../ui/Segmented'
import { ALERT_TONE, alertState, filterSortAlerts, type AlertSort, type AlertState } from './monitor-model'
import { usePanelHost } from '../kit/host'
import { describeRule } from '../kit/alerts/alerts'
import type { ActionResult } from '../kit/types'
import { Button } from '../../ui/Button'
import { ChannelMark } from '../../ui/ChannelMark'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import {
  ALL_INSTANCES,
  DEFAULT_THRESHOLD,
  joinNames,
  metricName,
  metricUnit,
  parseThreshold,
  pickedChannels,
  ruleName,
  silenceEnd,
  targetLabel,
  targetOptions,
  type Metric,
  type SilenceLength,
  type TargetGroup,
} from './alert-forms-model'
import { PickRow } from './PickRow'

// 告警规则（#1991 M1）：监控规则、价格提醒、静默。判定与推送都在本机服务里，页面只管配置与看结果。
// 价格提醒这一块只有列表与日志（读告警镜像）；新建走「新建提醒…」，开的是图上 Alt+A 同一个窗（#732，决策记录 0041）。
// 通知渠道在「设置 › 推送渠道」（Channels.tsx）：没选渠道的规则发给所有开着的渠道。
// 监控规则与静默的建表单是分组行（照 iOS 设置，#2921）：点一行在下方展开选项；选项、规则名、校验在 alert-forms-model.ts。

export function AlertRouting({
  view,
  refresh,
  onNewAlert,
}: {
  view: MonitorView
  refresh: () => void
  /** 打开建价格提醒的窗；不给就不摆「新建提醒…」。 */
  onNewAlert?: () => void
}) {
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
      <PriceAlerts view={view} run={run} onNewAlert={onNewAlert} />
      <CnWatchEntry />
      <Rules view={view} run={run} />
      <Silences view={view} run={run} />
    </section>
  )
}

type Run = (call: Promise<{ ok: boolean; error?: string }>, success?: string) => Promise<void>

/** A 股异动规则（#3038）的入口：规则多、下拉多，在单独的面板里建（cn-watch-rules），这里只放一个打开它的按钮。 */
function CnWatchEntry() {
  const { t } = useLingui()
  const host = usePanelHost()
  return (
    <div className="kc-mon-group" role="group" aria-label={t`A 股异动规则`}>
      <h5>{t`A 股异动规则`}</h5>
      <p className="kc-mon-empty">{t`涨停/炸板/板块/封单触线提醒，页面关了也判。`}</p>
      <div>
        <Button size="sm" onClick={() => host.showPanel('cnWatchRules')}>
          {t`打开 A 股异动规则`}
        </Button>
      </div>
    </div>
  )
}

/** 控制器回的 ActionResult 转成这里 run 认的形状。 */
const reply = (call: Promise<ActionResult>) =>
  call.then((done): { ok: boolean; error?: string } => (done.ok ? { ok: true } : { ok: false, error: done.message }))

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

function PriceAlerts({ view, run, onNewAlert }: { view: MonitorView; run: Run; onNewAlert?: () => void }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const mirror = useAlertMirror()
  const [tab, setTab] = useState('alerts')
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
  // 连不上服务时不拿最后一次读到的旧列表冒充现在的（跟告警面板一样）。
  const online = mirror.link === 'online'
  const alerts = online ? mirror.book.alerts : []
  const log = online ? mirror.book.log.filter((item) => !item.watch?.late) : []
  const escalated = online ? mirror.escalated : []
  const send = (action: AlertAction) => reply(host.alertAction(action))
  const format = (value: number) => String(value)
  const name = (rule: AlertRule & { symbol: string }) => `${rule.symbol} ${describeRule(rule, format)}`
  const mutedNow = (alert: { symbol: string }) =>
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
      state: alertState(alert.status, mutedNow(alert), escalated.includes(alert.id)),
      time: alert.triggeredAt ?? alert.createdAt,
    })),
    query,
    sort,
  )
  const everyone = (type: 'stop' | 'resume' | 'delete', pick: (alert: (typeof alerts)[number]) => boolean) =>
    void run(
      Promise.all(alerts.filter(pick).map((alert) => host.alertAction({ type, id: alert.id }))).then((done) =>
        reply(Promise.resolve(done.find((item) => !item.ok) ?? { ok: true })),
      ),
    )
  const days = new Map<string, typeof log>()
  for (const item of log) days.set(dayKey(item.at), [...(days.get(dayKey(item.at)) ?? []), item])
  return (
    <div className="kc-mon-group" role="group" aria-label={t`价格提醒`}>
      <h5>{t`价格提醒`}</h5>
      {onNewAlert && (
        <div>
          <Button size="sm" onClick={onNewAlert}>
            {t`新建提醒…`}
          </Button>
        </div>
      )}
      <Segmented
        label={t`提醒视图`}
        value={tab}
        options={[
          ['alerts', t`提醒`],
          ['log', t`日志`],
        ]}
        onValue={setTab}
      />
      {!online ? (
        <p className="kc-mon-empty" role="status">
          {mirror.link === 'offline' ? alertsOffline() : <Skeleton shape="inline" label={t`正在读取提醒…`} />}
        </p>
      ) : tab === 'alerts' ? (
        <>
          <div className="kc-mon-toolbar" role="toolbar" aria-label={t`提醒工具条`}>
            <SearchField
              className="flex-1 min-w-0 w-auto"
              label={t`搜索提醒`}
              placeholder={t`按名称或品种搜索`}
              labels={{ clear: t`清空搜索` }}
              value={query}
              onValueChange={setQuery}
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
                    onClick={() => void run(send({ type: 'delete', id: row.alert.id }))}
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
            <Button size="sm" onClick={() => void run(send({ type: 'clearLog' }))}>
              {t`清空`}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" aria-label={t`日志更多操作`}>
                  ⋯
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void Promise.all(escalated.map((id) => monitorClient.ack(id)))}>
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
    </div>
  )
}

function Rules({ view, run }: { view: MonitorView; run: Run }) {
  const { t } = useLingui()
  const [target, setTarget] = useState(ALL_INSTANCES)
  const [metric, setMetric] = useState<Metric>('errors')
  const [threshold, setThreshold] = useState(String(DEFAULT_THRESHOLD.errors))
  const [only, setOnly] = useState<readonly string[]>([])
  const rules = view.alerts.rules
  const channels = view.alerts.destinations
  const targets = targetOptions(view)
  const sections: Record<TargetGroup, string | undefined> = {
    all: undefined,
    instance: t`实例`,
    source: t`数据源`,
    account: t`账户`,
    engine: undefined,
  }
  const picked = pickedChannels(only, channels)
  const nameOf = (id: string) => channels.find((channel) => channel.id === id)?.name ?? id
  const parsed = parseThreshold(threshold, metric)
  const label = targetLabel(target, targets)
  return (
    <div className="kc-mon-group" role="group" aria-label={t`监控规则`}>
      <h5>{t`监控规则`}</h5>
      {rules.length === 0 ? (
        <p className="kc-mon-empty">{t`还没有规则`}</p>
      ) : (
        <ul aria-label={t`规则列表`}>
          {rules.map((rule) => {
            const to = pickedChannels(rule.destinations, channels)
            return (
              <li key={rule.id}>
                <span>
                  {ruleName(rule.target, targetLabel(rule.target, targets), rule.metric, rule.threshold)}
                  {to.length > 0 && ` · ${t`只发给 ${joinNames(to.map(nameOf))}`}`}
                </span>
                <Button size="sm" variant="danger" onClick={() => void run(monitorClient.removeRule(rule.id))}>
                  {t`删除`}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <form
        className="kc-form"
        aria-label={t`新建监控规则`}
        onSubmit={(event) => {
          event.preventDefault()
          if (!parsed.ok) return
          void run(
            monitorClient.addRule({
              name: ruleName(target, label, metric, parsed.value),
              target,
              metric,
              threshold: parsed.value,
              tier: 'action',
              ...(picked.length > 0 ? { destinations: picked } : {}),
            }),
            t`规则已保存`,
          )
          setOnly([])
        }}
      >
        <div className="kc-form-card">
          <PickRow
            label={t`看谁`}
            value={label}
            options={targets.map((option) => ({
              id: option.target,
              label: option.label,
              section: sections[option.group],
            }))}
            selected={[target]}
            onPick={setTarget}
          />
          <PickRow
            label={t`看什么`}
            value={metricName(metric, target)}
            options={(['errors', 'latencyP95'] as const).map((id) => ({ id, label: metricName(id, target) }))}
            selected={[metric]}
            onPick={(next) => {
              const value = next as Metric
              if (value !== metric) setThreshold(String(DEFAULT_THRESHOLD[value]))
              setMetric(value)
            }}
          />
          <label className="kc-form-field">
            <span className="kc-pick-label">{t`超过多少`}</span>
            <TextInput
              size="sm"
              inputMode="decimal"
              aria-invalid={!parsed.ok}
              value={threshold}
              onChange={(event) => setThreshold(event.target.value)}
            />
            <span className="kc-form-unit">{metricUnit(metric)}</span>
          </label>
          {!parsed.ok && (
            <p className="kc-form-reason" role="alert">
              {parsed.reason}
            </p>
          )}
          {channels.length > 0 && (
            <PickRow
              multi
              label={t`发给`}
              value={picked.length === 0 ? t`所有开着的渠道` : joinNames(picked.map(nameOf))}
              options={[
                { id: '', label: t`所有开着的渠道` },
                ...channels.map((channel) => ({
                  id: channel.id,
                  label: (
                    <>
                      <ChannelMark preset={channel.preset} size={20} />
                      {channel.name}
                    </>
                  ),
                  ...(channel.enabled ? {} : { note: t`已关` }),
                })),
              ]}
              selected={picked.length === 0 ? [''] : picked}
              onPick={(id) =>
                setOnly(id === '' ? [] : picked.includes(id) ? picked.filter((item) => item !== id) : [...picked, id])
              }
            />
          )}
        </div>
        <p className="kc-form-foot">{t`按最近 5 分钟计`}</p>
        <Button type="submit" size="sm" disabled={!parsed.ok}>
          {t`保存规则`}
        </Button>
      </form>
    </div>
  )
}

function Silences({ view, run }: { view: MonitorView; run: Run }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const [length, setLength] = useState<SilenceLength>('1h')
  const [minutes, setMinutes] = useState('30')
  const [note, setNote] = useState('')
  const lengths: readonly (readonly [SilenceLength, string])[] = [
    ['15m', t`15 分钟`],
    ['1h', t`1 小时`],
    ['4h', t`4 小时`],
    ['today', t`到今天结束`],
    ['custom', t`自定义`],
  ]
  const end = silenceEnd(length, view.at, minutes, zone)
  const lengthName = lengths.find(([id]) => id === length)![1]
  return (
    <div className="kc-mon-group" role="group" aria-label={t`静默`}>
      <h5>{t`静默`}</h5>
      {view.alerts.silences.length === 0 ? (
        <p className="kc-mon-empty">{t`没有静默`}</p>
      ) : (
        <ul aria-label={t`静默列表`}>
          {view.alerts.silences.map((silence) => (
            <li key={silence.id}>
              <span>
                {formatDateTime(silence.from)} → {formatDateTime(silence.to)}
                {silence.note && ` · ${silence.note}`}
              </span>
              <Button size="sm" onClick={() => void run(monitorClient.removeSilence(silence.id))}>
                {t`取消`}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="kc-form"
        aria-label={t`新建静默`}
        onSubmit={(event) => {
          event.preventDefault()
          if (!end.ok) return
          void run(
            monitorClient.addSilence({ from: view.at, to: end.to, note: note.trim() }),
            t`静默已设：这段时间内不推送，通知中心照常记录`,
          )
          setNote('')
        }}
      >
        <div className="kc-form-card">
          <PickRow
            label={t`时长`}
            value={length === 'custom' ? t`${minutes.trim() || '—'} 分钟` : lengthName}
            options={lengths.map(([id, label]) => ({ id, label }))}
            selected={[length]}
            onPick={(id) => setLength(id as SilenceLength)}
          />
          {length === 'custom' && (
            <label className="kc-form-field">
              <span className="kc-pick-label">{t`分钟数`}</span>
              <TextInput
                size="sm"
                inputMode="numeric"
                aria-invalid={!end.ok}
                value={minutes}
                onChange={(event) => setMinutes(event.target.value)}
              />
              <span className="kc-form-unit">{t`分钟`}</span>
            </label>
          )}
          {!end.ok && (
            <p className="kc-form-reason" role="alert">
              {end.reason}
            </p>
          )}
          <label className="kc-form-field is-wide">
            <span className="kc-pick-label">{t`备注`}</span>
            <TextInput
              size="sm"
              placeholder={t`可不填`}
              maxLength={200}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </div>
        {end.ok && <p className="kc-form-foot">{t`到 ${formatDateTime(end.to)}`}</p>}
        <Button type="submit" size="sm" disabled={!end.ok}>
          {t`从现在起静默`}
        </Button>
      </form>
    </div>
  )
}
