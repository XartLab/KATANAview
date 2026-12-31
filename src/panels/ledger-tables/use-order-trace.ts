// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useSyncExternalStore } from 'react'
import type { Ledger } from '@katanaview/ledger'
import { engineFresh } from '@katanaview/market/wire/engine'
import { engine } from '../../connections/service/engine'
import { useNow } from '../../ui/use-now'
import { traceFromEngine } from '../run-center/strategy/analysis-engine'
import { useLedgerRead } from './use-ledger'

// 委托表、账户历史与追踪窗用同一份只读核对规则。断线或过期时只读原台账。
export function useOrderTrace(id?: string) {
  const state = useSyncExternalStore(engine.subscribe, engine.get, engine.get)
  const now = useNow(1000)
  const source =
    !state.code && state.view && !state.view.protocolMismatch && engineFresh(state.view, now) ? state.view : null
  return useLedgerRead(useCallback((ledger: Ledger) => traceFromEngine(ledger, source, id), [source, id]))
}
