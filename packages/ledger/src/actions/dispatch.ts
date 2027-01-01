// SPDX-License-Identifier: AGPL-3.0-only
import { type LedgerData } from '../data.ts'
import { type Changes } from '../types.ts'
import { type LedgerAction, type LedgerResult, type ActionContext } from './types.ts'
import { fail, isRecord } from './helpers.ts'
import { addTrades } from './trades.ts'
import { addCashflows } from './cashflows.ts'
import { addSimple, updateOrders, deleteSimple } from './orders.ts'
import { batchAction, playbookAction, tagAction, reviewAction } from './journal-and-batches.ts'
import { addProvenance, updateProvenance, deleteProvenance } from './provenance-crud.ts'
import { applyAccountOrTradeMutation } from './account-dispatch.ts'

export function applyLedgerAction(
  data: LedgerData,
  action: LedgerAction,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (!isRecord(action) || typeof action.type !== 'string')
    return fail(/*i18n*/ { id: 'ledger.fail.badAction', message: '动作不合法' })
  switch (action.type) {
    case 'account.create':
    case 'account.update':
    case 'account.reset':
    case 'account.delete':
    case 'instrument.upsert':
    case 'trade.update':
    case 'trade.annotate':
      return applyAccountOrTradeMutation(data, action, ctx)
    case 'trade.add':
      return addTrades(data, action, ctx)
    case 'import.commit':
      return addTrades(data, { ...action, trades: action.rows }, ctx)
    case 'playbook.create':
    case 'playbook.update':
    case 'playbook.delete':
      return playbookAction(data, action, ctx)
    case 'tag.create':
    case 'tag.update':
    case 'tag.delete':
      return tagAction(data, action, ctx)
    case 'review.set':
    case 'review.delete':
      return reviewAction(data, action, ctx)
    case 'trade.delete':
      return deleteSimple(data, 'trades', action.ids, ctx)
    case 'order.add':
      return addSimple(data, 'orders', action.account, action.orders, ctx, action.type)
    case 'order.update':
      return updateOrders(data, action.updates, ctx)
    case 'order.delete':
      return deleteSimple(data, 'orders', action.ids, ctx)
    case 'cashflow.add':
      return addCashflows(data, action.account, action.cashflows, ctx, action.type)
    case 'cashflow.delete':
      return deleteSimple(data, 'cashflows', action.ids, ctx)
    case 'intent.add':
      return addProvenance(data, 'intents', action.account, action.intents, ctx, action.type)
    case 'intent.update':
      return updateProvenance(data, 'intents', action.updates, ctx)
    case 'intent.delete':
      return deleteProvenance(data, 'intents', action.ids, ctx)
    case 'strategyVersion.add':
      return addProvenance(data, 'strategyVersions', action.account, action.versions, ctx, action.type)
    case 'strategyVersion.update':
      return updateProvenance(data, 'strategyVersions', action.updates, ctx)
    case 'strategyVersion.delete':
      return deleteProvenance(data, 'strategyVersions', action.ids, ctx)
    case 'snapshot.add':
      return addProvenance(data, 'accountSnapshots', action.account, action.snapshots, ctx, action.type)
    case 'snapshot.update':
      return updateProvenance(data, 'accountSnapshots', action.updates, ctx)
    case 'snapshot.delete':
      return deleteProvenance(data, 'accountSnapshots', action.ids, ctx)
    case 'reconcile.add':
      return addProvenance(data, 'reconcileRuns', action.account, action.runs, ctx, action.type)
    case 'reconcile.update':
      return updateProvenance(data, 'reconcileRuns', action.updates, ctx)
    case 'reconcile.delete':
      return deleteProvenance(data, 'reconcileRuns', action.ids, ctx)
    case 'batch.undo':
    case 'batch.accept':
    case 'batch.reject':
      return batchAction(data, action.type, action.batch, ctx)
    default:
      return fail(
        /*i18n*/ {
          id: 'ledger.fail.unknownAction',
          message: '没有这个动作：{type}',
          values: { type: String((action as { type: unknown }).type) },
        },
      )
  }
}
