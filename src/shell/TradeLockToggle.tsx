// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Lock, LockOpen } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { engine as sharedEngine, type EngineStore } from '../connections/engine'
import type { ConsoleController } from '../workspace/store'

// 顶栏上的全局交易锁（决策记录 0006、0016，照 ATAS 的「锁定交易」与 7.0.9 的状态指示）：一直挂着，锁上时是红色小牌子写「交易已锁定」，
// 免得忘了开、或以为能下单。锁在本机服务里（决策记录 0029），按「只许减仓」判：增加仓位的下单、改单都拒，撤单、平仓、减仓照常；
// 已经挂在场所里的单照常撮合。刷新页面、开着的几个标签页、Agent 直连服务都是同一把锁；服务没连上时按钮不可点。
// 外部引擎（Nautilus 专用账户，#409）不经我们的网关：锁上时由本机服务叫它停（用户 2026-10-20 定的，决策记录 0029、0042 第 4 条）——对每个还在交易的实例发暂停、再发整台停止，
// 原因写「交易锁」（#708）；发的只有服务一处，这里不再发。服务把停止的回执放进引擎视图（lockStop），没确认就在牌子上写明「引擎未确认停止」，不让人以为全停了。
// 本机服务没配引擎就没有这条回执，牌子不写。

export function TradeLockToggle({
  controller,
  engine = sharedEngine,
}: {
  controller: ConsoleController
  engine?: EngineStore
}) {
  const locked = useSelector(controller.execution.store, (state) => state.locked)
  const connected = useSelector(controller.execution.store, (state) => state.connected)
  const engineState = useSyncExternalStore(engine.subscribe, engine.get, engine.get)
  const engineUnconfirmed = locked && engineState.view?.lockStop?.ok === false
  const { t } = useLingui()
  return (
    <button
      type="button"
      className={`kc-trade-lock${locked ? ' is-locked' : ''}`}
      aria-pressed={locked}
      aria-label={t`交易锁`}
      disabled={!connected}
      title={
        !connected
          ? t({ message: '本机服务没连上：交易锁在服务里，连上才能操作' })
          : locked
            ? t({
                message: '交易已锁定（只许减仓）：不能开仓、加仓，可以平仓、减仓、撤单。点一下解锁',
                context: 'tooltip',
              })
            : t({ message: '交易未锁定。点一下锁上：锁上后只许减仓，不能开仓、加仓', context: 'tooltip' })
      }
      onClick={() => {
        void controller.execution.setLocked(!locked)
      }}
    >
      {locked ? <Lock aria-hidden="true" /> : <LockOpen aria-hidden="true" />}
      {locked && <span>{t`交易已锁定`}</span>}
      {/* 只是牌子上的字（按钮的名字是「交易锁」，读屏不读里面的字）；要人处理的那句在顶栏下的横幅里（IncidentBar，#1803）。 */}
      {engineUnconfirmed && <span className="kc-trade-lock-engine">{t`引擎未确认停止`}</span>}
    </button>
  )
}
