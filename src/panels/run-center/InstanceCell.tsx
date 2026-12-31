// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import type { EngineInstanceRecord, EngineSnapshot } from '@katanaview/market/wire/engine'
import { useState } from 'react'
import { useDirectoryView } from '../../connections/sources/data-sources'
import { commonQuote } from '../kit/engine-symbol'
import { formatTimeOrDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Led } from '../../ui/Led'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { heldElsewhere, heldPositions } from './attention-model'
import { HeldSize } from './HeldSize'
import { heldUnits } from './held-size'
import { instanceAlerts, type InstanceAlert } from './instance-alerts'
import { LaunchBacktest } from './LaunchBacktest'
import {
  closeStopOffer,
  planLevelsOf,
  type PlanLevels,
  instanceActionName,
  instanceActions,
  instanceLed,
  instanceStateName,
  pnlTone,
  sideName,
  versionLabel,
  type InstanceAction,
  type InstanceRow,
} from './run-center-model'
import { stopGap, stopGapText, type WatchRow } from './watch-model'

// 实例列表一行里的几格。宽的时候一格一列，窄的时候 InstancesView 把它们叠进一格（样式在 instances.css）。
// 每格最多两行字；放不下的说明在选中后的细节里（InstanceDetail）。

const DASH = '—'

/** 一行里有哪几格；宽时就是列的 id。 */
export type InstanceCellId = 'identity' | 'symbol' | 'position' | 'today' | 'line' | 'launch' | 'actions'

export function InstanceCell({
  part,
  item,
  snapshot,
  record,
  live,
  current,
  now,
  ...actions
}: {
  part: InstanceCellId
  item: WatchRow
  snapshot: EngineSnapshot
  record: EngineInstanceRecord | undefined
  live: boolean
  /** false：快照过期，持仓写明是过期前的。 */
  current: boolean
  now: number
} & ActionProps) {
  const { row } = item
  const { byRef } = useDirectoryView()
  switch (part) {
    case 'identity':
      return <IdentityCell row={row} alerts={instanceAlerts(item, snapshot, record, now, byRef)} live={live} />
    case 'symbol':
      return <SymbolCell row={row} />
    case 'position':
      return (
        <PositionCell row={row} snapshot={snapshot} current={current} now={now} onEditLevels={actions.onEditLevels} />
      )
    case 'today':
      return <TodayCell row={row} />
    case 'line':
      return <GapCell item={item} />
    case 'launch':
      return <LaunchBacktest record={record} instance={row.instance} schema={row.schema} />
    case 'actions':
      return <ActionsCell row={row} {...actions} />
  }
}

/** 状态、策略名、实例名；下面一行是要人知道的事，没有事就写版本。 */
function IdentityCell({ row, alerts, live }: { row: InstanceRow; alerts: readonly InstanceAlert[]; live: boolean }) {
  const { t } = useLingui()
  const { instance } = row
  const { state } = instance
  const stateText = instanceStateName(state)
  const version = versionLabel(row.version, row.versionDate)
  return (
    <div className="kc-ins-identity">
      <span className="kc-ins-state" data-tone={instanceLed(state)}>
        <Led state={instanceLed(state)} label={t`状态：${stateText}`} />
        <span>{stateText}</span>
      </span>
      <span className="kc-ins-name">
        <strong title={row.name}>{row.name}</strong>
        <span title={instance.id}>{instance.id}</span>
        {live && <span className="kc-run-exec is-live">{t`实盘`}</span>}
      </span>
      {alerts.length > 0 ? (
        <span
          className={
            alerts.every((item) => item.key.startsWith('no-stop-design:')) ? 'kc-ins-alerts is-info' : 'kc-ins-alerts'
          }
          title={alerts.map((item) => item.full).join('\n')}
        >
          {alerts.map((item) => item.text).join(' · ')}
        </span>
      ) : (
        <span className="kc-ins-meta" title={row.version}>
          {t`版本 ${version}`}
        </span>
      )}
    </div>
  )
}

function SymbolCell({ row }: { row: InstanceRow }) {
  const { account, symbols } = row.instance
  return (
    <div className="kc-ins-symbol">
      <span title={symbols.join(' / ')}>{symbols.map(instrumentCode).join(' / ')}</span>
      <span className="kc-ins-sub">{account}</span>
    </div>
  )
}

/** 名下的仓位和浮动盈亏；引擎用的价是几点的写在悬停里，过期了另有提醒。 */
function PositionCell({
  row,
  snapshot,
  current,
  now,
  onEditLevels,
}: {
  row: InstanceRow
  snapshot: EngineSnapshot
  /** false：快照过期，写明是过期前的。 */
  current: boolean
  now: number
  onEditLevels: () => void
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { instance } = row
  const levels = planLevelsOf(snapshot, instance.id)
  const held = heldPositions(snapshot, instance.id).filter(({ position }) => Number(position.quantity) !== 0)
  const several = held.length > 1
  const [first] = held
  const shared = instance.unrealized === undefined && (several || !!first?.sharedInstrument)
  const value = instance.unrealized !== undefined ? instance.unrealized : (first?.position.unrealizedPnl ?? null)
  const at = instance.unrealized !== undefined ? instance.priceTs : first?.position.priceTs
  const tone = shared ? null : pnlTone(value)
  const time = at == null ? null : formatTimeOrDateTime(at, now, zone)
  return (
    <div className="kc-ins-position">
      {held.length === 0 ? (
        <span className="kc-ins-sub">
          {heldElsewhere(snapshot, instance.id, instance.symbols) ? t`仓位对不上` : t`空仓`}
        </span>
      ) : (
        <>
          {held.map(({ position }) => (
            <span key={`${position.instrumentId}:${position.positionSide}`}>
              {several && `${instrumentCode(position.instrumentId)} `}
              {sideName(position.positionSide)}{' '}
              <HeldSize
                instruments={heldUnits(snapshot)}
                instrumentId={position.instrumentId}
                quantity={position.quantity}
              />
            </span>
          ))}
          <span className="kc-ins-sub" title={time === null ? undefined : t`按 ${time} 的价算的`}>
            {shared ? (
              t`浮盈见细节`
            ) : value === null ? (
              t`浮盈没有价格`
            ) : (
              <>
                {t`浮盈`} <span className={`kc-run-pnl${tone ? ` is-${tone}` : ''}`}>{value}</span>
              </>
            )}
          </span>
        </>
      )}
      {levels && <PlanLevelsLine id={instance.id} levels={levels} onEdit={onEditLevels} />}
      {!current && <span className="kc-attention-stale">{t`过期前的持仓`}</span>}
    </div>
  )
}

/** 计划持仓的止损、止盈价和「改」：引擎报了 plan_levels 才有。 */
function PlanLevelsLine({ id, levels, onEdit }: { id: string; levels: PlanLevels; onEdit: () => void }) {
  const { t } = useLingui()
  const stop = levels.stop ?? t`无`
  const takeProfit = levels.takeProfit ?? t`无`
  return (
    <span className="kc-ins-levels" onClick={(event) => event.stopPropagation()}>
      <span className="kc-ins-sub">{t`止损 ${stop}`}</span>
      <span className="kc-ins-sub">{t`止盈 ${takeProfit}`}</span>
      <Button variant="link" size="sm" aria-label={t`改 ${id} 的止损、止盈价`} onClick={onEdit}>
        {t`改`}
      </Button>
    </span>
  )
}

function TodayCell({ row }: { row: InstanceRow }) {
  const { t } = useLingui()
  const { pnlToday, fillsToday, symbols } = row.instance
  const tone = pnlTone(pnlToday)
  const currency = commonQuote(symbols, useDirectoryView().byRef)
  return (
    <div className="kc-ins-today" title={t`今日盈亏和今日成交：今天成交，不含隔夜仓`}>
      <span>
        <span className="kc-ins-label">{t`今日`} </span>
        <span className={`kc-run-pnl${tone ? ` is-${tone}` : ''}`}>{pnlToday ?? DASH}</span>
        {currency && pnlToday !== null && <span className="kc-ins-unit"> {currency}</span>}
      </span>
      <span className="kc-ins-sub">
        <FillCount count={fillsToday} />
      </span>
    </div>
  )
}

/** 今日成交笔数；有新成交时数字闪一下（成交到了的反馈，不是装饰）。 */
function FillCount({ count }: { count: number | null }) {
  const { t } = useLingui()
  const [first] = useState(count)
  if (count === null) return t`成交笔数没报`
  return (
    <Trans>
      成交
      <span key={count} className={`kc-run-fills${count !== first ? ' is-new' : ''}`}>
        {count}
      </span>
      笔
    </Trans>
  )
}

/** 离停手还差多少：一行只说最先会让它停手的那条线，下面一条细的用量条。 */
function GapCell({ item }: { item: WatchRow }) {
  const { t } = useLingui()
  const { ruler } = item
  const currency = commonQuote(item.row.instance.symbols, useDirectoryView().byRef)
  const { text, usedPct, hot } = stopGap(ruler, currency)
  // 百分数在、又没到 100 的才是「还差多少」；别的几句自己是整句。
  const measured = usedPct !== null && usedPct < 100
  const lined = ruler.state === 'tripped' || usedPct !== null
  const sentence = stopGapText(ruler, currency)
  return (
    <div
      className={`kc-ins-gap${hot ? ' is-hot' : usedPct === null ? ' is-none' : ''}`}
      title={lined ? t`${sentence}。引擎的回撤线，到线后只许减仓` : sentence}
    >
      <span className="kc-ins-gap-text">
        <span>
          {measured && <span className="kc-ins-label">{t`离停手`}</span>}
          {text}
        </span>
        {measured && <span className="kc-ins-sub">{t`已用 ${usedPct}%`}</span>}
      </span>
      {usedPct !== null && (
        <span
          className="kc-ins-meter"
          role="meter"
          aria-label={t`回撤线已用`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={usedPct}
        >
          <i style={{ inlineSize: `${usedPct}%` }} />
        </span>
      )}
    </div>
  )
}

export type InstancePane = 'detail' | 'params' | 'limits'

/** 每个指令固定一个位置：状态变了，别的按钮不挪窝，「停止」一直在同一格。 */
const SLOT: Record<InstanceAction, 1 | 2 | 3> = { pause: 1, stop_entries: 2, resume: 1, remove: 2, stop: 3 }

type ActionProps = {
  /** 全局交易锁锁着：恢复是加风险的，锁着时不让恢复。 */
  locked: boolean
  /** 这一行展开着哪一块。 */
  open: InstancePane | null
  onCommand: (command: InstanceAction | 'close_stop') => void
  /** 打开改止损、止盈价的框。 */
  onEditLevels: () => void
  onToggle: (pane: InstancePane) => void
}

function ActionsCell({ row, locked, open, onCommand, onToggle }: { row: InstanceRow } & ActionProps) {
  const { t } = useLingui()
  const { id, state } = row.instance
  const commands = instanceActions(state)
  // 上次没平完的实例多一个钮，进同一个确认框；停了的实例引擎不收这条指令，不给。
  const closeAgain = row.instance.closeUnfinished && closeStopOffer(row.instance, true) !== null
  // 只停开仓时暂停和恢复同时在，恢复让到第二格。
  const slotOf = (command: InstanceAction) => (command === 'resume' && commands.includes('pause') ? 2 : SLOT[command])
  const panes: [InstancePane, string, string][] = [
    ['params', t`参数`, t`参数 ${id}`],
    ...(state === 'stopped' || state === 'error'
      ? []
      : [['limits', t`限额`, t`限额 ${id}`] satisfies [InstancePane, string, string]]),
  ]
  return (
    <span className="kc-ins-actions" onClick={(event) => event.stopPropagation()}>
      {[...commands]
        .sort((a, b) => slotOf(a) - slotOf(b))
        .map((command) => {
          const blocked = command === 'resume' && locked
          const name = instanceActionName(command)
          return (
            <span
              key={command}
              title={blocked ? t`交易锁锁着` : undefined}
              data-command={command}
              style={{ gridColumn: slotOf(command) }}
            >
              <Button
                size="sm"
                variant="ghost"
                disabled={blocked}
                aria-label={t`${name} ${id}`}
                onClick={() => onCommand(command)}
              >
                {name}
              </Button>
            </span>
          )
        })}
      {closeAgain && (
        <span className="kc-ins-close-again">
          <Button size="sm" aria-label={t`平仓并停止 ${id}`} onClick={() => onCommand('close_stop')}>
            {t`平仓并停止…`}
          </Button>
        </span>
      )}
      {panes.map(([pane, name, label], index) => (
        <span key={pane} style={{ gridColumn: 4 + index }}>
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open === pane}
            aria-label={label}
            onClick={() => onToggle(pane)}
          >
            {name}
          </Button>
        </span>
      ))}
    </span>
  )
}
