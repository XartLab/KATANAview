// SPDX-License-Identifier: AGPL-3.0-only
import type { ExecutionGateway } from '@katanaview/execution'
import type { PaperInstance } from '@katanaview/market/wire/trading'
import type { Holding, Run } from './paper-strategy-orders.ts'
import { follow } from './paper-track.ts'

export const matchingDown = /*i18n*/ { id: 'service.paper.matchingStopped', message: '撮合已停，需重启本机服务' }

/** 停机不平仓：手上还有仓位时，累计盈亏接着跟实价走；平掉记最后一次就定住。返回要不要存盘。
 * 重启后要等到第一笔报价再调，别拿旧收盘价画出一个假坑。 */
export function followStopped(run: Run, held: Holding | null, now: number): boolean {
  if (run.state !== 'stopped' || !run.track || !held?.today) return false
  const flat = held.net.isZero()
  if (flat && run.settled) return false
  const grew = follow(run.track, now, held.today.plus(run.baseline).toNumber())
  run.settled = flat
  return grew || flat
}

/** 手动单的占量随挂单和实仓变化，只在推送时叠加，撤单后恢复原动作。 */
export function paperInstance(
  run: Run,
  held: Holding | null,
  down: boolean | undefined,
  gateway: ExecutionGateway,
): PaperInstance {
  const {
    id,
    state,
    missed,
    started,
    track,
    input: { account, instrument, name, interval, dailyLoss, expect },
  } = run
  let { lastAction } = run
  if (
    state === 'running' &&
    held &&
    !held.net.isZero() &&
    held.working.some((order) => order.reduceOnly && order.exit?.leg === 'stopLoss')
  ) {
    const shared = gateway.paperManualReduction(account, instrument, held.net)
    if (shared.gt(0))
      lastAction = /*i18n*/ {
        id: 'service.paper.manualReduction',
        message: '手动挂单占用 {qty} · {action}',
        values: { qty: shared.toFixed(), action: lastAction },
      }
  }
  return {
    id,
    state: down ? 'retrying' : state,
    lastAction,
    missed,
    account,
    instrument,
    name,
    interval,
    dailyLoss,
    expect,
    started,
    track: track?.points,
    today: held?.today?.toFixed() ?? null,
  }
}
