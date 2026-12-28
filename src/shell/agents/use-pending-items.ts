// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import type { ConsoleController } from '../../workspace/store'

/** 订阅三处待确认的版本，变了才重新合并读。 */
export function usePendingItems(controller: ConsoleController) {
  const proposals = useSelector(controller.proposals.store, (state) => state.version)
  const orders = useSelector(controller.execution.store, (state) => state.pending)
  const ledger = useSelector(controller.ledger.store, (state) => state.version)
  // 版本与订单列表是读的输入（读的是三个可变的 store），所以放进依赖。
  // oxlint-disable-next-line react/exhaustive-deps
  return useMemo(() => controller.pendingItems(), [controller, proposals, orders, ledger])
}
