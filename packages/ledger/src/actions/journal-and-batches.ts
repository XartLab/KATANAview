// SPDX-License-Identifier: AGPL-3.0-only
import { type LedgerData } from '../data.ts'
import {
  TAG_GROUPS,
  type Changes,
  type Playbook,
  type Tag,
  type TagGroup,
  type TripReview,
} from '../types.ts'
import {
  MAX_ROWS,
  MAX_NAME,
  MAX_NOTE,
  MAX_PLAYBOOKS,
  MAX_TAGS,
  MAX_REVIEW_NOTE,
  MAX_REVIEW_TAGS,
  MAX_TRIP_ID,
  type LedgerAction,
  type LedgerResult,
  type ActionContext,
} from './types.ts'
import {
  fail,
  done,
  isRecord,
  text,
  writeDenied,
  dead,
  removeAll,
} from './helpers.ts'

export function batchAction(
  data: LedgerData,
  type: 'batch.undo' | 'batch.accept' | 'batch.reject',
  batchId: string,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin === 'agent')
    return fail(/*i18n*/ { id: 'ledger.batch.agentCannot', message: 'Agent 不能确认、撤销批次' })
  const batch = data.batches.get(batchId)
  if (!batch) return fail(/*i18n*/ { id: 'ledger.batch.notFound', message: '没有这个批次' })
  const account = data.accounts.get(batch.accountId)
  if (account) {
    const denied = writeDenied(account, ctx.origin)
    if (denied) return fail(denied)
  }
  if (type === 'batch.accept') {
    if (batch.state !== 'pending')
      return fail(/*i18n*/ { id: 'ledger.batch.notPending', message: '这个批次不在待确认' })
    return done(
      { batches: [{ ...batch, state: 'applied' }] },
      {
        batchId,
        message: /*i18n*/ { id: 'ledger.batch.accepted', message: '已接受 {added} 条', values: { added: batch.added } },
      },
    )
  }
  const required = type === 'batch.undo' ? 'applied' : 'pending'
  if (batch.state !== required)
    return fail(
      type === 'batch.undo'
        ? /*i18n*/ { id: 'ledger.batch.onlyUndoApplied', message: '只能撤销已应用的批次' }
        : /*i18n*/ { id: 'ledger.batch.onlyRejectPending', message: '只能拒绝待确认的批次' },
    )
  const trades = batch.ids.trades.flatMap((id) => {
    const trade = data.trades.get(id)
    return trade ? [{ ...dead(trade, ctx.now), dedupeKey: null }] : []
  })
  const orders = batch.ids.orders.flatMap((id) => (data.orders.get(id) ? [dead(data.orders.get(id)!, ctx.now)] : []))
  const cashflows = batch.ids.cashflows.flatMap((id) =>
    data.cashflows.get(id) ? [dead(data.cashflows.get(id)!, ctx.now)] : [],
  )
  const intents = removeAll(data.intents, batch.ids.intents, ctx.now)
  const strategyVersions = removeAll(data.strategyVersions, batch.ids.strategyVersions, ctx.now)
  const accountSnapshots = removeAll(data.accountSnapshots, batch.ids.accountSnapshots, ctx.now)
  const reconcileRuns = removeAll(data.reconcileRuns, batch.ids.reconcileRuns, ctx.now)
  const state = type === 'batch.undo' ? 'undone' : 'rejected'
  const removed =
    trades.length +
    orders.length +
    cashflows.length +
    intents.length +
    strategyVersions.length +
    accountSnapshots.length +
    reconcileRuns.length
  return done(
    {
      trades,
      orders,
      cashflows,
      intents,
      strategyVersions,
      accountSnapshots,
      reconcileRuns,
      batches: [{ ...batch, state }],
    },
    {
      batchId,
      message: /*i18n*/ {
        id: 'ledger.batch.finished',
        message: '{what}，{removed} 条记录去掉',
        values: {
          what:
            state === 'undone'
              ? /*i18n*/ { id: 'ledger.batch.undone', message: '已撤销' }
              : /*i18n*/ { id: 'ledger.batch.rejected', message: '已拒绝' },
          removed,
        },
      },
    },
  )
}

/** 剧本的名字不重名（不分大小写）；除了 except 自己。 */
const nameTaken = (data: LedgerData, name: string, except?: string) =>
  [...data.playbooks.values()].some((p) => p.id !== except && p.name.toLowerCase() === name.toLowerCase())

export function playbookAction(
  data: LedgerData,
  action: Extract<LedgerAction, { type: 'playbook.create' | 'playbook.update' | 'playbook.delete' }>,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin !== 'ui') return fail(/*i18n*/ { id: 'ledger.playbook.uiOnly', message: '剧本只能在界面上建、改、删' })
  if (action.type === 'playbook.delete') {
    const playbook = data.playbooks.get(action.id)
    if (!playbook) return fail(/*i18n*/ { id: 'ledger.playbook.notFound', message: '没有这个剧本' })
    const trades = [...data.trades.values()].filter((t) => t.playbookId === playbook.id)
    const reviews = [...data.tripReviews.values()].filter((r) => r.playbookId === playbook.id)
    return done(
      {
        playbooks: [dead(playbook, ctx.now)],
        trades: trades.map((t) => ({ ...t, playbookId: null })),
        tripReviews: reviews.map((r) => ({ ...r, playbookId: null })),
      },
      {
        message: /*i18n*/ {
          id: 'ledger.playbook.deleted',
          message: '已删剧本「{name}」，{trades} 笔成交、{reviews} 份复盘不再属于任何剧本',
          values: { name: playbook.name, trades: trades.length, reviews: reviews.length },
        },
      },
    )
  }
  const patch = action.type === 'playbook.create' ? action : action.patch
  const existing = action.type === 'playbook.update' ? data.playbooks.get(action.id) : undefined
  if (action.type === 'playbook.update' && !existing)
    return fail(/*i18n*/ { id: 'ledger.playbook.notFound', message: '没有这个剧本' })
  const name = patch.name === undefined && existing ? existing.name : text(patch.name, MAX_NAME)
  if (!name) return fail(/*i18n*/ { id: 'ledger.playbook.needsName', message: '剧本要有名字（1 到 64 个字）' })
  if (nameTaken(data, name, existing?.id))
    return fail(/*i18n*/ { id: 'ledger.playbook.nameTaken', message: '已经有叫「{name}」的剧本', values: { name } })
  const icon = patch.icon === undefined ? (existing?.icon ?? '') : patch.icon
  const description = patch.description === undefined ? (existing?.description ?? '') : patch.description
  if (typeof icon !== 'string' || icon.trim().length > 16)
    return fail(/*i18n*/ { id: 'ledger.playbook.badIcon', message: '图标是一个表情符号' })
  if (typeof description !== 'string' || description.length > MAX_NOTE)
    return fail(/*i18n*/ { id: 'ledger.fail.descriptionTooLong', message: '说明不超过 500 字' })
  if (!existing && data.playbooks.size >= MAX_PLAYBOOKS)
    return fail(
      /*i18n*/ { id: 'ledger.playbook.tooMany', message: '最多 {MAX_PLAYBOOKS} 个剧本', values: { MAX_PLAYBOOKS } },
    )
  const playbook: Playbook = {
    id: existing?.id ?? `p-${ctx.newId()}`,
    name,
    icon: icon.trim(),
    description,
    createdAt: existing?.createdAt ?? ctx.now,
    rev: existing?.rev ?? 0,
    deletedAt: null,
  }
  return done(
    { playbooks: [playbook] },
    {
      id: playbook.id,
      message: existing
        ? /*i18n*/ { id: 'ledger.playbook.updated', message: '已改剧本「{name}」', values: { name } }
        : /*i18n*/ { id: 'ledger.playbook.created', message: '已建剧本「{name}」', values: { name } },
    },
  )
}

/** 标签的名字在同一组里不重名（不分大小写）；除了 except 自己。 */
const tagNameTaken = (data: LedgerData, group: TagGroup, name: string, except?: string) =>
  [...data.tags.values()].some(
    (t) => t.id !== except && t.group === group && t.name.toLowerCase() === name.toLowerCase(),
  )

export function tagAction(
  data: LedgerData,
  action: Extract<LedgerAction, { type: 'tag.create' | 'tag.update' | 'tag.delete' }>,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin !== 'ui')
    return fail(/*i18n*/ { id: 'ledger.tag.uiOnly', message: '标签（错误类型）只能在界面上建、改、删' })
  if (action.type === 'tag.delete') {
    const tag = data.tags.get(action.id)
    if (!tag) return fail(/*i18n*/ { id: 'ledger.tag.notFound', message: '没有这个标签' })
    const reviews = [...data.tripReviews.values()].filter((r) => r.tagIds.includes(tag.id))
    return done(
      {
        tags: [dead(tag, ctx.now)],
        tripReviews: reviews.map((r) => ({ ...r, tagIds: r.tagIds.filter((id) => id !== tag.id) })),
      },
      {
        message: /*i18n*/ {
          id: 'ledger.tag.deleted',
          message: '已删标签「{name}」，{reviews} 份复盘不再带它',
          values: { name: tag.name, reviews: reviews.length },
        },
      },
    )
  }
  const existing = action.type === 'tag.update' ? data.tags.get(action.id) : undefined
  if (action.type === 'tag.update' && !existing)
    return fail(/*i18n*/ { id: 'ledger.tag.notFound', message: '没有这个标签' })
  const patch = action.type === 'tag.create' ? action : action.patch
  const group = action.type === 'tag.create' ? (action.group ?? 'mistake') : existing!.group
  if (!TAG_GROUPS.includes(group))
    return fail(
      /*i18n*/ { id: 'ledger.tag.badGroup', message: '标签的组是 {list}', values: { list: TAG_GROUPS.join(', ') } },
    )
  const name = patch.name === undefined && existing ? existing.name : text(patch.name, MAX_NAME)
  if (!name) return fail(/*i18n*/ { id: 'ledger.tag.needsName', message: '标签要有名字（1 到 64 个字）' })
  if (tagNameTaken(data, group, name, existing?.id))
    return fail(/*i18n*/ { id: 'ledger.tag.nameTaken', message: '已经有叫「{name}」的标签', values: { name } })
  const description = patch.description === undefined ? (existing?.description ?? '') : patch.description
  if (typeof description !== 'string' || description.length > MAX_NOTE)
    return fail(/*i18n*/ { id: 'ledger.fail.descriptionTooLong', message: '说明不超过 500 字' })
  if (!existing && data.tags.size >= MAX_TAGS)
    return fail(/*i18n*/ { id: 'ledger.tag.tooMany', message: '最多 {MAX_TAGS} 个标签', values: { MAX_TAGS } })
  const tag: Tag = {
    id: existing?.id ?? `tg-${ctx.newId()}`,
    group,
    name,
    description,
    createdAt: existing?.createdAt ?? ctx.now,
    rev: existing?.rev ?? 0,
    deletedAt: null,
  }
  return done(
    { tags: [tag] },
    {
      id: tag.id,
      message: existing
        ? /*i18n*/ { id: 'ledger.tag.updated', message: '已改标签「{name}」', values: { name } }
        : /*i18n*/ { id: 'ledger.tag.created', message: '已建标签「{name}」', values: { name } },
    },
  )
}

// ---- 意图、策略版本、账户快照、对账记录（#429） ----
// 四类记录的写入形状一样：add 一批（挂一个批次，撤销批次时一起去掉）、update 补证据、delete 软删。
// 谁能写同成交：live / sim / replay 账户只由适配器写，手工、导入账户由界面、导入器写。Agent 一概不写：这四类是系统自己记的事实
// （谁决定、净值、对过账），不是 Agent 补录的账。

export function reviewAction(
  data: LedgerData,
  action: Extract<LedgerAction, { type: 'review.set' | 'review.delete' }>,
  ctx: ActionContext,
): { changes: Changes; result: LedgerResult } {
  if (ctx.origin !== 'ui') return fail(/*i18n*/ { id: 'ledger.review.uiOnly', message: '交易复盘只能在界面上写、删' })
  if (action.type === 'review.delete') {
    const review = data.tripReviews.get(action.id)
    if (!review) return fail(/*i18n*/ { id: 'ledger.review.notFound', message: '没有这份复盘' })
    return done(
      { tripReviews: [dead(review, ctx.now)] },
      { message: /*i18n*/ { id: 'ledger.review.deleted', message: '已删复盘' } },
    )
  }
  const id = text(action.id, MAX_TRIP_ID)
  const account = data.accounts.get(String(action.account))
  if (!id || !account)
    return fail(/*i18n*/ { id: 'ledger.review.needsTrip', message: '复盘要写明是哪一笔交易（id）和它的账户' })
  if (!id.startsWith(`${account.id}|`))
    return fail(/*i18n*/ { id: 'ledger.review.wrongAccount', message: '这笔交易不属于这个账户' })
  if (!isRecord(action.patch)) return fail(/*i18n*/ { id: 'ledger.review.patchNotObject', message: 'patch 要是对象' })
  const existing = data.tripReviews.get(id)
  if (existing && existing.accountId !== account.id)
    return fail(/*i18n*/ { id: 'ledger.review.wrongAccount', message: '这笔交易不属于这个账户' })
  const { note, playbookId, tagIds } = action.patch
  if (note !== undefined && (typeof note !== 'string' || note.length > MAX_REVIEW_NOTE))
    return fail(
      /*i18n*/ {
        id: 'ledger.review.noteTooLong',
        message: '复盘笔记不超过 {MAX_REVIEW_NOTE} 字',
        values: { MAX_REVIEW_NOTE },
      },
    )
  if (
    playbookId !== undefined &&
    playbookId !== null &&
    (typeof playbookId !== 'string' || !data.playbooks.has(playbookId))
  )
    return fail(/*i18n*/ { id: 'ledger.review.noPlaybook', message: '没有这个剧本；先 playbook.create' })
  if (tagIds !== undefined) {
    if (!Array.isArray(tagIds) || tagIds.length > MAX_REVIEW_TAGS)
      return fail(
        /*i18n*/ {
          id: 'ledger.review.tooManyTags',
          message: '错误类型最多挂 {MAX_REVIEW_TAGS} 个',
          values: { MAX_REVIEW_TAGS },
        },
      )
    if (new Set(tagIds).size !== tagIds.length)
      return fail(/*i18n*/ { id: 'ledger.review.duplicateTags', message: '错误类型有重复' })
    if (tagIds.some((tagId) => typeof tagId !== 'string' || !data.tags.has(tagId)))
      return fail(/*i18n*/ { id: 'ledger.review.noTag', message: '没有这个标签；先 tag.create' })
  }
  if (!existing && data.tripReviews.size >= MAX_ROWS)
    return fail(/*i18n*/ { id: 'ledger.review.tooMany', message: '最多 {MAX_ROWS} 份复盘', values: { MAX_ROWS } })
  const review: TripReview = {
    id,
    accountId: account.id,
    note: note ?? existing?.note ?? '',
    playbookId: playbookId === undefined ? (existing?.playbookId ?? null) : playbookId,
    tagIds: tagIds ?? existing?.tagIds ?? [],
    createdAt: existing?.createdAt ?? ctx.now,
    updatedAt: ctx.now,
    rev: existing?.rev ?? 0,
    deletedAt: null,
  }
  return done(
    { tripReviews: [review] },
    {
      id,
      message: existing
        ? /*i18n*/ { id: 'ledger.review.updated', message: '已改复盘' }
        : /*i18n*/ { id: 'ledger.review.written', message: '已写复盘' },
    },
  )
}

