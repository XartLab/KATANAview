// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'

/**
 * 持仓提醒（#3067）里「这本台账没有那笔买入」的批次，键是 `账户\n买入成交`。跟台账对账的监视器写，告警面板读：
 * 提醒照常生效，行上说明一句。
 */
export const lotsAbsent = createStore({ keys: new Set<string>() as ReadonlySet<string> })
