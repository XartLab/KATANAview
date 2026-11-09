// SPDX-License-Identifier: AGPL-3.0-only
import type { ExecutionClient } from '../../execution/client'

// 下单面板改保证金模式与杠杆（#1043）：确定后先改模式、再改杠杆，各经 Execution Gateway（host.execution，决策记录 0026），
// 面板不自己判能不能改（锁、有持仓不许切模式、杠杆范围都在网关）。第一个被拒就停，原因交给弹层写出来；已经成功的那一项不回滚
// （网关里每一项是独立的改动），所以调用方在成功或被拒之后都要重读一次保证金设置，面板显示的永远是服务里的值。

export type MarginTarget = { mode: 'cross' | 'isolated'; leverage: number }
export type MarginChangeResult = { ok: true } | { ok: false; message: string }

export async function applyMarginChange(
  execution: Pick<ExecutionClient, 'setLeverage' | 'setMarginMode'>,
  account: string,
  instrument: string,
  current: MarginTarget,
  next: MarginTarget,
): Promise<MarginChangeResult> {
  if (next.mode !== current.mode) {
    const result = await execution.setMarginMode(account, instrument, next.mode)
    if (!result.ok) return { ok: false, message: result.message }
  }
  if (next.leverage !== current.leverage) {
    const result = await execution.setLeverage(account, instrument, next.leverage)
    if (!result.ok) return { ok: false, message: result.message }
  }
  return { ok: true }
}
