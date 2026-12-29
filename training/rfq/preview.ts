// SPDX-License-Identifier: AGPL-3.0-only
// Standalone browser exercise. Only synthetic data, no connection to a service or an account.
import { createRfqDesk, type RfqAction, type RfqState } from '../../packages/service/src/dev/rfq/model'

const key = 'katana.training.rfq.v1'
async function simulate(action: RfqAction) {
  const saved = localStorage.getItem(key)
  const initial: RfqState | undefined = saved ? JSON.parse(saved) : undefined
  const desk = createRfqDesk({ initial })
  try {
    if (!initial && action.type === 'read') {
      await desk.dispatch({ type: 'request', symbol: 'BTC/USD', side: 'buy', qty: 2, providers: ['A', 'B', 'C'] })
    }
    const state = await desk.dispatch(action)
    localStorage.setItem(key, JSON.stringify(state))
    return state
  } finally {
    desk.close()
  }
}
export function dispatch(action: RfqAction) {
  return navigator.locks ? navigator.locks.request(key, () => simulate(action)) : simulate(action)
}
