// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { frameLabel } from '@katanaview/market/frames'
import type { ReactNode } from 'react'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import type { LaunchBlocker } from './tsmom'

export type LaunchFixes = {
  pickStrategy: () => void
  /** 把图上的脚本换成现在这版。 */
  script: (capital: number) => void
  timeframe: (id: string) => void
  connect: () => void
  show: () => void
  clearExits: () => void
}

/** 「启动」灰着的时候，逐条写明差什么，后面跟着能补上的按钮；只能等的没有按钮。 */
export function LaunchBlockers({ blockers, fixes }: { blockers: readonly LaunchBlocker[]; fixes: LaunchFixes }) {
  const { t } = useLingui()
  const button = (label: string, onClick: () => void) => (
    <Button key={label} size="sm" onClick={onClick}>
      {label}
    </Button>
  )
  const line = (blocker: LaunchBlocker): [string, ReactNode?] => {
    switch (blocker.kind) {
      case 'strategy':
        return [
          t`引擎里没有图上这个策略：它只跑自己的策略，脚本搬不过去。现在跟回测对过仓位的是时间序列动量。`,
          button(t`改用时间序列动量`, fixes.pickStrategy),
        ]
      case 'symbol':
        return [t`引擎只能跑 OKX 的 USDT 永续，图上不是。`, button(t`换品种`, fixes.pickStrategy)]
      case 'source':
        return [t`要用本机服务的 OKX 行情，现在没连上。`, button(t`行情连接`, fixes.connect)]
      case 'timeframe':
        return [
          t`引擎跑不了图上这个周期：OKX 实时 K 线只有 1 到 30 分钟、1 到 12 小时和日线。换成`,
          ['M1', 'H1', 'D'].map((id) => button(textOf(frameLabel(id)), () => fixes.timeframe(id))),
        ]
      case 'script':
        return [
          t`图上的动量策略是旧版本或改过的脚本，引擎不认。换掉以后能跟旧的比，也能切回去。`,
          blocker.capital === null
            ? button(t`改用时间序列动量`, fixes.pickStrategy)
            : button(t`换成现在这版`, () => fixes.script(blocker.capital!)),
        ]
      case 'hidden':
        return [t`策略图层藏起来了。`, button(t`显示图层`, fixes.show)]
      case 'exits':
        return [
          t`引擎没有止损、止盈和最长持有，带着它们回测的结果跟启动后对不上。`,
          button(t`清掉离场规则`, fixes.clearExits),
        ]
      case 'failed':
        return [t`回测没跑成，先看下面写的原因。`]
      case 'running':
        return [t`回测还没算完，算完就能点。`]
      case 'bars':
        return [t`回测区间太短，这组参数至少要 ${blocker.need} 根。在下面把区间选长一点。`]
    }
  }
  return (
    <ul className="kc-backtest-launch" aria-label={t`还不能启动`}>
      {blockers.map((blocker) => {
        const [text, fix] = line(blocker)
        return (
          <li key={blocker.kind} data-blocker={blocker.kind}>
            {t`还不能启动：${text}`}
            {fix}
          </li>
        )
      })}
    </ul>
  )
}
