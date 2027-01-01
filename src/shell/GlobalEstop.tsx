// SPDX-License-Identifier: AGPL-3.0-only
import { HoldToConfirm } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Info, ListChecks, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { engine as sharedEngine, type EngineStore } from '../connections/service/engine'
import { estop, ESTOP_KEY, openItems } from '../execution/estop'
import { readLiveOrders, readPositions } from '../panels/ledger-tables/ledger-view'
import { EstopReport, EstopScope, useEstopAccounts, type EstopPlace } from '../panels/run-center/EstopReport'
import { countOpenPositions, ESTOP_HOLD_MS, estopTone } from '../panels/run-center/monitor-model'
import { formatTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import type { ConsoleController } from '../workspace/store'
import './global-estop.css'
import { raise, useTopModal } from './top-modal'

// 顶栏常驻的「全局急停」：任何工作区按住 2 秒就停，结果在按钮下面原地展开，不跳页。底子是 QuantConnect 的停止与清仓分开：
// 这里只停，不提供平仓。按下去（还没满 2 秒）就展开范围说明：点一下的人看得到会停什么、要按住。
// 结果是 execution/estop.ts 的那一份，监控面板读的也是它；引擎回执由这里收（顶栏一直挂着）。

export function GlobalEstop({
  controller,
  onOpen,
  engine = sharedEngine,
}: {
  controller: ConsoleController
  onOpen: (place: EstopPlace) => void
  engine?: EngineStore
}) {
  const { t } = useLingui()
  useDisplayZone()
  const { execution, ledger } = controller
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  // 模态弹窗的遮罩盖着顶栏 (#3288): 开着时在最上面那个弹窗里再放一个急停按钮
  const modal = useTopModal()
  const record = useSyncExternalStore(estop.subscribe, estop.get, estop.get)
  const engineState = useSyncExternalStore(engine.subscribe, engine.get, engine.get)
  const accounts = useEstopAccounts(record, execution, ledger)

  const receipt = engineState.view?.lockStop
  useEffect(() => estop.receipt(receipt), [receipt, record])
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === ESTOP_KEY) estop.receive()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  // 只是看说明时点别处就收起；有结果时留着，边看边去别的面板核查，按叉或 Esc 收。
  useEffect(() => {
    if (!open || record) return
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open, record])

  const version = useSelector(ledger.store, (state) => state.version)
  // 台账镜像要跟服务连着、同步完才算数：断线时空的镜像不等于没有挂单
  const synced = useSelector(execution.store, (state) => state.connected && state.ledgerSynced)
  const ready = useSelector(ledger.store, (state) => state.status === 'ready' || state.status === 'unsaved')
  const known = synced && ready
  const tone = useMemo(
    () =>
      estopTone({
        instances:
          engineState.view?.snapshot?.instances ?? (engineState.view || engineState.code === 'unavailable' ? [] : null),
        workingOrders: known ? readLiveOrders(ledger).length : null,
        openPositions: known ? countOpenPositions(readPositions(ledger)) : null,
      }),
    // 台账是可变对象，读的输入是它的版本号
    // oxlint-disable-next-line react/exhaustive-deps
    [engineState, ledger, known, version],
  )

  const left = record ? openItems(record, accounts) : 0
  const naked =
    record?.outcome === 'done'
      ? accounts.reduce((sum, group) => sum + group.positions.filter((item) => item.naked).length, 0)
      : 0
  const reversible = record?.outcome === 'done' ? accounts.reduce((sum, group) => sum + group.reversible, 0) : 0
  const asked = record ? formatTime(record.askedAt) : ''
  const toggleLabel = !record
    ? t`急停会停什么`
    : record.outcome === 'refused'
      ? t`${asked} 的急停：没有执行`
      : left === null
        ? t`${asked} 的急停：未确认`
        : naked > 0
          ? t`${asked} 的急停：${naked} 个仓位没有止损`
          : reversible > 0
            ? t`${asked} 的急停：${reversible} 张单可能反向开仓或加仓`
            : left > 0
              ? t`${asked} 的急停：${left} 项没确认`
              : t`${asked} 的急停结果`
  const hold = (
    <span
      className="kc-estop-hold"
      // 急停不让任何接管键盘的层挡住（panels/kit/on-demand.tsx）
      data-never-hold=""
      onPointerDown={() => setOpen(true)}
      onKeyDown={(event) => {
        if (event.key === ' ' || event.key === 'Enter') setOpen(true)
      }}
    >
      <HoldToConfirm
        holdMs={ESTOP_HOLD_MS}
        tone={tone === 'danger' ? 'danger' : 'neutral'}
        onConfirm={() => {
          setOpen(true)
          void estop.run(execution.risk.estop)
        }}
        labels={{ hint: t`按住 ${ESTOP_HOLD_MS / 1000} 秒：锁交易、停引擎、撤开仓加仓的挂单；不平仓，保护单留着` }}
      >
        {t`全局急停`}
      </HoldToConfirm>
    </span>
  )
  return (
    <div
      ref={root}
      className="kc-estop"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return
        event.stopPropagation()
        setOpen(false)
        toggle.current?.focus()
      }}
    >
      {hold}
      {modal &&
        createPortal(
          <div popover="manual" className="kc-estop-float" ref={raise}>
            {hold}
            {record && <span role="status">{toggleLabel}</span>}
          </div>,
          modal,
        )}
      <span className="kc-estop-caption">{t`停策略、撤开仓单，不平仓`}</span>
      <button
        ref={toggle}
        type="button"
        className="kc-estop-toggle"
        data-open-items={left === 0 && naked === 0 && reversible === 0 ? undefined : 'true'}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={toggleLabel}
        title={toggleLabel}
        onClick={() => setOpen(!open)}
      >
        {record ? <ListChecks aria-hidden="true" /> : <Info aria-hidden="true" />}
        {record && <span>{toggleLabel}</span>}
      </button>
      {open && (
        <div id={panelId} className="kc-estop-pop" role="region" aria-label={t`全局急停`}>
          <button
            type="button"
            className="kc-estop-close"
            aria-label={t`收起`}
            onClick={() => {
              setOpen(false)
              toggle.current?.focus()
            }}
          >
            <X aria-hidden="true" />
          </button>
          <EstopReport
            execution={execution}
            ledger={ledger}
            onOpen={(place) => {
              // 窄屏上浮层盖住整屏：去核查就先收起，不然看不到打开的面板
              if (window.innerWidth < 600) setOpen(false)
              onOpen(place)
            }}
          />
          <p className="kc-estop-how">{t`按住「全局急停」${ESTOP_HOLD_MS / 1000} 秒触发，中途松手就取消。键盘按住空格或回车也一样。`}</p>
          {!record && <EstopScope />}
        </div>
      )}
    </div>
  )
}
