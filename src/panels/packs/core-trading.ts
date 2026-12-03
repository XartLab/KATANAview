// SPDX-License-Identifier: AGPL-3.0-only
import { accountsSpec } from '../accounts/spec'
import { journalSpec } from '../journal/spec'
import { lossLimitsSpec } from '../loss-limits/spec'
import { orderTicketSpec } from '../order-ticket/spec'
import { ordersSpec } from '../orders/spec'
import { positionsSpec } from '../positions/spec'
import { rebalanceSpec } from '../rebalance/spec'
import { replayTradingSpec } from '../replay-trading/spec'
import { riskBoardSpec } from '../risk-board/spec'
import { tradesSpec } from '../trades/spec'
import { panelPack } from './define'

export const coreTrading = panelPack('core-trading', [
  orderTicketSpec,
  accountsSpec,
  positionsSpec,
  ordersSpec,
  tradesSpec,
  journalSpec,
  lossLimitsSpec,
  riskBoardSpec,
  rebalanceSpec,
  replayTradingSpec,
])
