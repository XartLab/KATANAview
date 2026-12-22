// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from 'react'
import type { ConsoleController } from '../../workspace/store'

/**
 * 每隔一会儿查一遍待确认，等得太久没人处理的自动撤回（H04，超时的数在 workspace/proposals.ts 的 PENDING_TIMEOUT_MS）。
 * 查的间隔 15 秒：起步值（待定，没有实测，测量票 #2384），误差最多这么多；开着几个标签页各查各的，撤回是幂等的（已处理的不再动）。
 */
const SWEEP_MS = 15_000

export function usePendingExpiry(controller: ConsoleController) {
  useEffect(() => {
    const timer = setInterval(() => void controller.expirePending(), SWEEP_MS)
    return () => clearInterval(timer)
  }, [controller])
}
