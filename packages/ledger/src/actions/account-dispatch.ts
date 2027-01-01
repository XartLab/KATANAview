// SPDX-License-Identifier: AGPL-3.0-only
import { dedupeIndexKey, type LedgerData } from '../data.ts'
import { isMessage } from '../message.ts'
import { ACCOUNT_SOURCES, type Account, type Changes, type PaperMeta, type ReplayMeta } from '../types.ts'
import {
  MAX_ACCOUNTS,
  MAX_NAME,
  MAX_NOTE,
  MAX_ID,
  MAX_MARGIN_SETTINGS,
  type LedgerAction,
  type LedgerResult,
  type ActionContext,
} from './types.ts'
import { fail, done, isRecord, text, optText, isAdapter, writeDenied, dead } from './helpers.ts'
import { venueMetaFrom, marginSettingFrom, replayMetaFrom, paperMetaFrom } from './account-meta.ts'
import { parseTrade, dedupeKeyOf, specFrom } from './trades.ts'

export type AccountAndTradeMutationAction = Extract<
  LedgerAction,
  | { type: 'account.create' }
  | { type: 'account.update' }
  | { type: 'account.reset' }
  | { type: 'account.delete' }
  | { type: 'instrument.upsert' }
  | { type: 'trade.update' }
  | { type: 'trade.annotate' }
>

export function applyAccountOrTradeMutation(
  data: LedgerData,
  action: AccountAndTradeMutationAction,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  switch (action.type) {
    case 'account.create': {
      const name = text(action.name, MAX_NAME)
      const currency = text(action.currency, 16)
      if (!name || !currency)
        return fail(
          /*i18n*/ { id: 'ledger.account.needsNameAndCurrency', message: '账户要有名字（1 到 64 个字）和币种' },
        )
      const source = action.source ?? 'manual'
      if (!ACCOUNT_SOURCES.includes(source))
        return fail(
          /*i18n*/ {
            id: 'ledger.account.badSource',
            message: '来源是 {list}',
            values: { list: ACCOUNT_SOURCES.join(', ') },
          },
        )
      if (!isAdapter(ctx.origin) && source !== 'manual' && source !== 'import')
        return fail(/*i18n*/ { id: 'ledger.account.adapterCreates', message: '模拟、回放、实盘的账户只由适配器创建' })
      if (isAdapter(ctx.origin) && (source === 'manual' || source === 'import'))
        return fail(/*i18n*/ { id: 'ledger.account.adapterNoManual', message: '适配器不创建手工、导入账户' })
      if (data.accounts.size >= MAX_ACCOUNTS)
        return fail(
          /*i18n*/ { id: 'ledger.account.tooMany', message: '最多 {MAX_ACCOUNTS} 个账户', values: { MAX_ACCOUNTS } },
        )
      const positionMode = action.positionMode ?? 'netting'
      const costMethod = action.costMethod ?? 'fifo'
      if (positionMode !== 'netting' && positionMode !== 'hedge')
        return fail(/*i18n*/ { id: 'ledger.account.badPositionMode', message: 'positionMode 是 netting 或 hedge' })
      if (costMethod !== 'fifo' && costMethod !== 'average')
        return fail(/*i18n*/ { id: 'ledger.account.badCostMethod', message: 'costMethod 是 fifo 或 average' })
      const external = action.external ?? null
      if (external !== null && (!isRecord(external) || !text(external.provider, 32) || !text(external.ref, MAX_ID)))
        return fail(/*i18n*/ { id: 'ledger.account.badExternal', message: 'external 要有 provider 与 ref' })
      if (external !== null && source === 'manual')
        return fail(/*i18n*/ { id: 'ledger.account.manualNoExternal', message: '手工账户不带 external' })
      let replay: ReplayMeta | null = null
      if (action.replay !== undefined) {
        if (!isAdapter(ctx.origin) || source !== 'replay')
          return fail(
            /*i18n*/ { id: 'ledger.account.replayByAdapter', message: '回放交易的设置只由适配器记在回放账户上' },
          )
        const parsed = replayMetaFrom(action.replay)
        if (isMessage(parsed)) return fail(parsed)
        replay = parsed
      }
      let paper: PaperMeta | null = null
      if (action.paper !== undefined) {
        if (!isAdapter(ctx.origin) || source !== 'paper')
          return fail(
            /*i18n*/ { id: 'ledger.account.paperByAdapter', message: '模拟盘的设置只由适配器记在模拟盘账户上' },
          )
        const parsed = paperMetaFrom(action.paper)
        if (isMessage(parsed)) return fail(parsed)
        paper = parsed
      }
      const id = `a-${ctx.newId()}`
      const account: Account = {
        id,
        name,
        source,
        currency,
        positionMode,
        costMethod,
        external,
        ...(replay ? { replay } : {}),
        ...(paper ? { paper } : {}),
        archivedAt: null,
        createdAt: ctx.now,
        rev: 0,
        deletedAt: null,
      }
      return done(
        { accounts: [account] },
        { id, message: /*i18n*/ { id: 'ledger.account.created', message: '已建账户「{name}」', values: { name } } },
      )
    }
    case 'account.update': {
      const account = data.accounts.get(action.account)
      if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
      if (
        ctx.origin === 'agent' &&
        (action.patch.costMethod || action.patch.positionMode || action.patch.archived !== undefined)
      )
        return fail(
          /*i18n*/ {
            id: 'ledger.account.agentCannotChange',
            message: 'Agent 不能改记账方法、仓位模式或归档；请在界面上改',
          },
        )
      const next: Account = { ...account }
      const patch = action.patch
      if (patch.name !== undefined) {
        const name = text(patch.name, MAX_NAME)
        if (!name) return fail(/*i18n*/ { id: 'ledger.account.badName', message: '名字 1 到 64 个字' })
        next.name = name
      }
      if (patch.costMethod !== undefined) {
        if (patch.costMethod !== 'fifo' && patch.costMethod !== 'average')
          return fail(/*i18n*/ { id: 'ledger.account.badCostMethod', message: 'costMethod 是 fifo 或 average' })
        next.costMethod = patch.costMethod
      }
      if (patch.positionMode !== undefined) {
        if (patch.positionMode !== 'netting' && patch.positionMode !== 'hedge')
          return fail(/*i18n*/ { id: 'ledger.account.badPositionMode', message: 'positionMode 是 netting 或 hedge' })
        if (
          patch.positionMode !== account.positionMode &&
          [...data.trades.values()].some((t) => t.accountId === account.id)
        )
          return fail(/*i18n*/ { id: 'ledger.account.hasTrades', message: '已经有成交的账户不能改仓位模式' })
        next.positionMode = patch.positionMode
      }
      if (patch.archived !== undefined) next.archivedAt = patch.archived ? ctx.now : null
      if (patch.external !== undefined || patch.replay !== undefined) {
        if (!isAdapter(ctx.origin) || account.source !== 'replay')
          return fail(
            /*i18n*/ { id: 'ledger.account.replayBindByAdapter', message: '回放账户的绑定与进度只由适配器改' },
          )
        if (patch.external !== undefined) {
          const { external } = patch
          if (!isRecord(external) || !text(external.provider, 32) || !text(external.ref, MAX_ID))
            return fail(/*i18n*/ { id: 'ledger.account.badExternal', message: 'external 要有 provider 与 ref' })
          next.external = { provider: external.provider as string, ref: external.ref as string }
        }
        if (patch.replay !== undefined) {
          if (!account.replay)
            return fail(/*i18n*/ { id: 'ledger.account.noReplaySettings', message: '这个账户没有回放交易的设置' })
          const merged = replayMetaFrom({ ...account.replay, ...patch.replay })
          if (isMessage(merged)) return fail(merged)
          next.replay = merged
        }
      }
      if (patch.paper !== undefined) {
        if (!isAdapter(ctx.origin) || account.source !== 'paper' || !account.paper || !isRecord(patch.paper))
          return fail(
            /*i18n*/ { id: 'ledger.account.paperByAdapter', message: '模拟盘的设置只由适配器记在模拟盘账户上' },
          )
        const { commissionRate, commissionMin, stampRate, transferRate, slippageBps, fees } = patch.paper
        const merged = paperMetaFrom({
          ...account.paper,
          ...(commissionRate !== undefined ? { commissionRate } : {}),
          ...(commissionMin !== undefined ? { commissionMin } : {}),
          ...(stampRate !== undefined ? { stampRate } : {}),
          ...(transferRate !== undefined ? { transferRate } : {}),
          ...(slippageBps !== undefined ? { slippageBps } : {}),
          ...(fees !== undefined ? { fees } : {}),
        })
        if (isMessage(merged)) return fail(merged)
        next.paper = merged
      }
      if (patch.venue !== undefined) {
        const bitAccount = account.external?.provider === 'bit'
        if (
          !isAdapter(ctx.origin) ||
          (account.source !== 'sim' && account.source !== 'live') ||
          bitAccount !== (ctx.origin === 'adapter:bit') ||
          (!bitAccount && isRecord(patch.venue) && patch.venue.bit !== undefined)
        )
          return fail(
            /*i18n*/ {
              id: 'ledger.account.venueByAdapter',
              message: '交易所账户的通道状态与对账结果只由适配器记在模拟、实盘账户上',
            },
          )
        const venue = venueMetaFrom(patch.venue)
        if (isMessage(venue)) return fail(venue)
        next.venue = venue
      }
      if (patch.margin !== undefined) {
        if (
          !isAdapter(ctx.origin) ||
          (account.source !== 'replay' &&
            account.source !== 'sim' &&
            account.source !== 'paper' &&
            account.source !== 'live')
        )
          return fail(
            /*i18n*/ {
              id: 'ledger.account.marginByAdapter',
              message: '保证金模式与杠杆只由适配器记在模拟盘、回放、实盘账户上',
            },
          )
        const setting = marginSettingFrom(patch.margin)
        if (isMessage(setting)) return fail(setting)
        const rest = (account.margin ?? []).filter((item) => item.instrument !== setting.instrument)
        if (rest.length >= MAX_MARGIN_SETTINGS)
          return fail(
            /*i18n*/ {
              id: 'ledger.account.tooManyMargins',
              message: '一个账户最多记 {MAX_MARGIN_SETTINGS} 个品种的保证金设置',
              values: { MAX_MARGIN_SETTINGS },
            },
          )
        next.margin = [...rest, setting]
      }
      if (patch.pendingLiquidations !== undefined) {
        if (!isAdapter(ctx.origin) || (account.source !== 'paper' && account.source !== 'replay'))
          return fail(/*i18n*/ { id: 'ledger.account.localLiquidation', message: '只有本机撮合能记录待强平仓位' })
        if (patch.pendingLiquidations.length) next.pendingLiquidations = patch.pendingLiquidations
        else delete next.pendingLiquidations
      }
      return done({ accounts: [next] })
    }
    case 'account.reset': {
      if (!isAdapter(ctx.origin))
        return fail(/*i18n*/ { id: 'ledger.account.resetByAdapter', message: '模拟盘重置只由适配器做' })
      const account = data.accounts.get(action.account)
      if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
      if (account.source !== 'paper' || !account.paper)
        return fail(/*i18n*/ { id: 'ledger.account.notPaper', message: '这不是模拟盘账户，不能重置' })
      const ofAccount = <T extends { accountId: string }>(map: Map<string, T>) =>
        [...map.values()].filter((r) => r.accountId === account.id)
      const reset = { ...account, paper: { ...account.paper, resets: account.paper.resets + 1, lastResetAt: ctx.now } }
      delete reset.pendingLiquidations
      return done(
        {
          accounts: [reset],
          trades: ofAccount(data.trades).map((t) => ({ ...dead(t, ctx.now), dedupeKey: null })),
          orders: ofAccount(data.orders).map((o) => dead(o, ctx.now)),
          cashflows: ofAccount(data.cashflows).map((c) => dead(c, ctx.now)),
          accountSnapshots: ofAccount(data.accountSnapshots).map((s) => dead(s, ctx.now)),
        },
        {
          id: account.id,
          message: /*i18n*/ {
            id: 'ledger.account.reset',
            message: '模拟盘「{name}」已重置',
            values: { name: account.name },
          },
        },
      )
    }
    case 'account.delete': {
      if (ctx.origin !== 'ui')
        return fail(/*i18n*/ { id: 'ledger.account.deleteUiOnly', message: '删账户只能在界面上做' })
      const account = data.accounts.get(action.account)
      if (!account) return fail(/*i18n*/ { id: 'ledger.fail.noAccount', message: '没有这个账户' })
      const trades = [...data.trades.values()].filter((t) => t.accountId === account.id)
      const orders = [...data.orders.values()].filter((o) => o.accountId === account.id)
      const cashflows = [...data.cashflows.values()].filter((c) => c.accountId === account.id)
      const batches = [...data.batches.values()].filter((b) => b.accountId === account.id)
      const reviews = [...data.tripReviews.values()].filter((r) => r.accountId === account.id)
      const ofAccount = <T extends { accountId: string }>(map: Map<string, T>) =>
        [...map.values()].filter((r) => r.accountId === account.id)
      const intents = ofAccount(data.intents)
      const strategyVersions = ofAccount(data.strategyVersions)
      const accountSnapshots = ofAccount(data.accountSnapshots)
      const reconcileRuns = ofAccount(data.reconcileRuns)
      if (
        trades.length +
          orders.length +
          cashflows.length +
          intents.length +
          strategyVersions.length +
          accountSnapshots.length +
          reconcileRuns.length >
          0 &&
        !action.withRecords
      )
        return fail(
          /*i18n*/ {
            id: 'ledger.account.hasRecords',
            message: '账户里还有记录；确认连记录一起删，要带 withRecords: true',
          },
        )
      return done(
        {
          accounts: [dead(account, ctx.now)],
          trades: trades.map((t) => ({ ...dead(t, ctx.now), dedupeKey: null })),
          orders: orders.map((o) => dead(o, ctx.now)),
          cashflows: cashflows.map((c) => dead(c, ctx.now)),
          batches: batches.map((b) => dead(b, ctx.now)),
          tripReviews: reviews.map((r) => dead(r, ctx.now)),
          intents: intents.map((r) => dead(r, ctx.now)),
          strategyVersions: strategyVersions.map((r) => dead(r, ctx.now)),
          accountSnapshots: accountSnapshots.map((r) => dead(r, ctx.now)),
          reconcileRuns: reconcileRuns.map((r) => dead(r, ctx.now)),
        },
        {
          message: /*i18n*/ {
            id: 'ledger.account.deleted',
            message: '已删账户「{name}」',
            values: { name: account.name },
          },
        },
      )
    }
    case 'instrument.upsert': {
      if (ctx.origin === 'agent' && data.instruments.has(isRecord(action.spec) ? String(action.spec.ref) : ''))
        return fail(
          /*i18n*/ {
            id: 'ledger.instrument.agentCannotChange',
            message: 'Agent 不能改已有品种的规格（会改变历史盈亏）；请在界面上改',
          },
        )
      const ref = isRecord(action.spec) ? text(action.spec.ref, MAX_ID) : null
      const spec = specFrom(
        action.spec,
        ref ? data.instruments.get(ref) : undefined,
        /*i18n*/ { id: 'ledger.where.spec', message: '品种规格' },
      )
      if (isMessage(spec)) return fail(spec)
      return done({ instruments: [spec] }, { id: spec.ref })
    }
    case 'trade.update': {
      if (ctx.origin === 'agent')
        return fail(
          /*i18n*/ { id: 'ledger.trade.agentCannotChange', message: 'Agent 只能补录，不能改已有成交；请在界面上改' },
        )
      const trade = data.trades.get(action.id)
      if (!trade) return fail(/*i18n*/ { id: 'ledger.trade.notFound', message: '没有这笔成交' })
      const account = data.accounts.get(trade.accountId)
      if (!account) return fail(/*i18n*/ { id: 'ledger.trade.accountMissing', message: '成交所属的账户不存在' })
      const denied = writeDenied(account, ctx.origin)
      if (denied) return fail(denied)
      const parsed = parseTrade(
        { ...trade, ...action.patch, instrument: trade.instrument },
        /*i18n*/ { id: 'ledger.where.thisTrade', message: '这笔成交' },
        account,
        data,
        ctx.now,
        new Map(),
      )
      if (isMessage(parsed)) return fail(parsed)
      const key = dedupeKeyOf(parsed, 0)
      const clash = data.dedupe.get(dedupeIndexKey(account.id, key))
      if (clash && clash !== trade.id)
        return fail(/*i18n*/ { id: 'ledger.trade.wouldDuplicate', message: '改完会和另一笔成交重复' })
      const { id, accountId, seq, batchId, origin } = trade
      return done({
        trades: [{ ...parsed, id, accountId, seq, batchId, origin, dedupeKey: key, rev: trade.rev, deletedAt: null }],
      })
    }
    case 'trade.annotate': {
      const trade = data.trades.get(action.id)
      if (!trade) return fail(/*i18n*/ { id: 'ledger.trade.notFound', message: '没有这笔成交' })
      const note = action.note === undefined ? trade.note : optText(action.note, MAX_NOTE)
      const playbookId = action.playbookId === undefined ? trade.playbookId : optText(action.playbookId, MAX_ID)
      if (note === undefined || playbookId === undefined)
        return fail(/*i18n*/ { id: 'ledger.trade.badNote', message: '备注不超过 500 字，剧本 id 不超过 64 字' })
      if (
        action.playbookId !== undefined &&
        playbookId !== null &&
        !ctx.externalPlaybooks &&
        !data.playbooks.has(playbookId)
      )
        return fail(/*i18n*/ { id: 'ledger.review.noPlaybook', message: '没有这个剧本；先 playbook.create' })
      return done({ trades: [{ ...trade, note: note ?? '', playbookId }] })
    }
  }
}
