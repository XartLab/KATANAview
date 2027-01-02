// SPDX-License-Identifier: AGPL-3.0-only
import { HoldToConfirm } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { ListChecks, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { engine as sharedEngine, type EngineStore } from '../connections/service/engine'
import { estop, ESTOP_KEY, openItems } from '../execution/estop'
import { readLiveOrders, readPositions } from '../panels/ledger-tables/ledger-view'
import { EstopReport, useEstopAccounts, type EstopPlace } from '../panels/run-center/EstopReport'
import { countOpenPositions, ESTOP_HOLD_MS, estopTone } from '../panels/run-center/monitor-model'
import { formatTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import type { ConsoleController } from '../workspace/store'
import './global-estop.css'
import { onboardingPending } from './onboarding/onboarding-model'
import { raise, useTopModal } from './top-modal'

// 弹窗保留急停入口，外壳持续接收回执，有记录时才显示结果。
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
  const toggle = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  // 模态弹窗的遮罩盖着顶栏 (#3288): 开着时在最上面那个弹窗里放一个急停按钮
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
  if (!modal && !record) return null
  return (
    <div
      className="kc-estop"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return
        event.stopPropagation()
        setOpen(false)
        toggle.current?.focus()
      }}
    >
      {modal &&
        // 全新安装的初始化界面（连同它上面叠的对话框）不放浮动急停：没有可停的东西。老用户从菜单重走时照样在。
        modal.isConnected &&
        !(onboardingPending() && document.querySelector('.kc-onb')) &&
        createPortal(
          <div popover="manual" className="kc-estop-float" ref={raise}>
            {hold}
            {record && <span role="status">{toggleLabel}</span>}
          </div>,
          modal,
        )}
      {record && (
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
          <ListChecks aria-hidden="true" />
          <span>{toggleLabel}</span>
        </button>
      )}
      {open && record && (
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
        </div>
      )}
    </div>
  )
}
