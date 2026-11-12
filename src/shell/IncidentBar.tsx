// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from 'react'
import { sourceShortName } from '../connections/connection-view'
import { useServiceSources } from '../connections/data-sources'
import { engine as sharedEngine, type EngineStore } from '../connections/engine'
import { formatTime } from '../time/format'
import { Button } from '../ui/Button'
import { Led } from '../ui/Led'
import { connectionIncidents, SERVICE_KEY, type IncidentStore } from '../workspace/connection-sounds'
import type { ConsoleController } from '../workspace/store'
import { announce } from './notice'

// 顶栏下的横幅（#1803）：要人马上处理、不处理就不能安全接着交易的事，不弹几秒就收的提示，挂在这里直到状态解除。
// 照 modern-web-guidance 的 persistent-toast-notifications（2026-11-12 读：「Notifications that require immediate attention should
// instead use an alternative component. Examples include inline banners」）与设计稿 states.md 的告警阶梯（持续亮着、说清发生了什么、
// 影响什么、能做什么）。读屏用 alert（accessibility 第 8 节：assertive 只给断网这类事）。
// 现在两件：
// - 断线：本机服务或开着的行情断了。跟断开音同一份去抖判断（connection-sounds.ts）：连上过、报了断开才挂，打开页面时本来就没连上不挂
//   （顶栏的连接药丸已经是灰的）。全恢复了收起，弹一条「连接已恢复」；断着的那个被用户自己关掉不算恢复，不弹。
// - 交易锁上了、外部引擎没回执停下（原来只在交易锁牌子里写一句，读屏读不到按钮里的字，#708 的回执）。

export function IncidentBar({
  controller,
  onOpenConnections,
  incidents = connectionIncidents,
  engine = sharedEngine,
}: {
  controller: ConsoleController
  onOpenConnections: () => void
  incidents?: IncidentStore
  engine?: EngineStore
}) {
  const { t } = useLingui()
  const lost = useSelector(incidents, (state) => state.lost)
  const recoveries = useSelector(incidents, (state) => state.recoveries)
  const sources = useServiceSources()
  const locked = useSelector(controller.execution.store, (state) => state.locked)
  const engineState = useSyncExternalStore(engine.subscribe, engine.get, engine.get)
  const lockStop = locked ? engineState.view?.lockStop : undefined

  const seen = useRef({ lost: lost.length, recoveries })
  const recovered = useEffectEvent(() => announce({ title: t`连接已恢复`, tone: 'success' }))
  useEffect(() => {
    const before = seen.current
    seen.current = { lost: lost.length, recoveries }
    if (before.lost > 0 && lost.length === 0 && recoveries > before.recoveries) recovered()
  }, [lost.length, recoveries])

  const service = lost.find((item) => item.key === SERVICE_KEY)
  const since = lost.length > 0 ? formatTime(Math.min(...lost.map((item) => item.since))) : ''
  const names = lost.map((item) => {
    const source = sources.find((candidate) => candidate.id === item.key)
    return source ? sourceShortName(source) : item.key
  })
  return (
    <>
      {lost.length > 0 && (
        <div className="kc-incident" role="alert">
          <Led state="danger" label={t`断开`} />
          {/* 本机服务断了，行情一起断：只说服务，不把每个数据源再列一遍。 */}
          {service ? (
            <p>
              <b>{t`本机服务断开`}</b> {t`${since} 起；恢复前不能下单，行情和账户不更新`}
            </p>
          ) : (
            <p>
              <b>{t`行情断开`}</b> {t`${names.join('、')} · ${since} 起`}
            </p>
          )}
          <Button size="sm" onClick={onOpenConnections}>
            {t`管理连接…`}
          </Button>
        </div>
      )}
      {lockStop?.ok === false && (
        <div className="kc-incident" role="alert">
          <Led state="danger" label={t`引擎未确认停止`} />
          <p>
            <b>{t`引擎未确认停止`}</b> {/* 怎么办照运行中心的同一句（RunCenterBody）。 */}
            {lockStop.message
              ? t`交易已锁定，外部引擎没回执停下：${lockStop.message}。它可能还在跑，到运行引擎的那台机器上看一眼`
              : t`交易已锁定，外部引擎没回执停下。它可能还在跑，到运行引擎的那台机器上看一眼`}
          </p>
        </div>
      )}
    </>
  )
}
