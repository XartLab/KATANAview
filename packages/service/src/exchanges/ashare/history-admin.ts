// SPDX-License-Identifier: AGPL-3.0-only
// A 股日线存档状态（#2499）：GET /ashare/history 回 DayBarsStatus（day-status.ts），只读；过的关同 routing-admin.ts：只给 ui 角色。

import type { AdminRoute } from '../../credential-admin.ts'
import type { DayBars } from './day-bars.ts'

export const ASHARE_HISTORY_PATH = '/ashare/history'

export function createAshareHistoryAdmin(history: Pick<DayBars, 'status'>): AdminRoute {
  return async (request, pathname, role) => {
    if (pathname !== ASHARE_HISTORY_PATH) return null
    if (role !== 'ui') return { status: 403, body: { error: 'forbidden' } }
    if (request.method !== 'GET') return { status: 405, body: { error: 'method_not_allowed' } }
    return { status: 200, body: await history.status() }
  }
}
