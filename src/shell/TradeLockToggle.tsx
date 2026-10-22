// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { Lock, LockOpen } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { engine as sharedEngine, type EngineStore } from '../connections/engine'
import type { ConsoleController } from '../workspace/store'

// 顶栏上的全局交易锁（决策记录 0006、0016，照 ATAS 的「锁定交易」与 7.0.9 的状态指示）：一直挂着，锁上时是红色小牌子写「交易已锁定」，
// 免得忘了开、或以为能下单。锁上以后一切下单、改单、撤单、平仓、反手都拒；已经挂在场所里的单照常撮合。锁存在本机存储里，
// 刷新页面、开着的几个标签页都一样。
// 外部引擎（Nautilus 专用账户，#409）不经我们的网关：锁上时同时叫它停（用户 2026-10-20 定的）；它没回执就在牌子上写明「引擎未确认停止」，
// 不让人以为全停了。本机服务没配引擎就不发。锁是按钮上的动作：别的标签页锁上的由那一页发，页面打开时锁已经锁着不补发（引擎是它自己账户的网关，锁着也能起）。

export function TradeLockToggle({
  controller,
  engine = sharedEngine,
}: {
  controller: ConsoleController
  engine?: EngineStore
}) {
  const locked = useSelector(controller.execution.store, (state) => state.locked)
  const engineState = useSyncExternalStore(engine.subscribe, engine.get, engine.get)
  // 只有确知服务没配引擎时不发；引擎视图还没到（刚打开页面）也发，结果照样记下。
  const engineOff = engineState.view?.link === 'off'
  const engineUnconfirmed = locked && engineState.stop.status === 'failed'
  return (
    <button
      type="button"
      className={`kc-trade-lock${locked ? ' is-locked' : ''}`}
      aria-pressed={locked}
      aria-label="交易锁"
      title={
        locked
          ? '交易已锁定：不能下单、改单、撤单、平仓。点一下解锁'
          : '交易未锁定。点一下锁上：锁上后不能下单、改单、撤单、平仓'
      }
      onClick={() => {
        controller.execution.setLocked(!locked)
        if (!locked && !engineOff) void engine.stop()
      }}
    >
      {locked ? <Lock aria-hidden="true" /> : <LockOpen aria-hidden="true" />}
      {locked && <span>交易已锁定</span>}
      {engineUnconfirmed && (
        <span className="kc-trade-lock-engine" role="alert">
          引擎未确认停止
        </span>
      )}
    </button>
  )
}
