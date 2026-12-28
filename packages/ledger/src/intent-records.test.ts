// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { IntentInput, LedgerAction } from './actions.ts'
import { createLedger, type Ledger } from './ledger-store.ts'
import { createMemoryPort } from './port.ts'
import { orderProvenance, type OrderProvenance } from './provenance.ts'
import { BTC_PERP, messageContaining, T0, why } from './test-data.ts'
import type { Intent, Order, StrategyVersion } from './types.ts'

// 台账第 4 版的四类新记录（#429）：意图、策略版本、账户快照、对账记录，加委托上的 by / intentId / clientId。

let counter = 0
async function setup() {
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * 3600_000,
    newId: () => `n${++counter}`,
  })
  await ledger.ready
  const id = (ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }).id
  ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
  return { ledger, id }
}

const humanIntent = (extra: Partial<IntentInput> = {}): IntentInput => ({
  instrument: BTC_PERP.ref,
  time: T0,
  by: 'human',
  verdict: 'allowed',
  request: { side: 'buy', type: 'limit', qty: '1', price: '99', stopPrice: null, reduceOnly: false },
  ...extra,
})
const snapshot = (extra: Record<string, unknown> = {}) => ({
  time: T0,
  equity: '1000.5',
  currency: 'USDT',
  source: 'exchange',
  reason: 'timer',
  ...extra,
})
const run = (extra: Record<string, unknown> = {}) => ({
  from: T0,
  to: T0 + 1000,
  layer: 'trades',
  status: 'ok',
  counts: { ours: 2, theirs: 2, matched: 2 },
  at: T0 + 2000,
  endpoint: '/api/v5/trade/fills',
  ...extra,
})
const version = (extra: Record<string, unknown> = {}) => ({
  strategyId: 'grid1',
  engine: 'nautilus',
  fingerprint: 'abcdef0123456789',
  params: { levels: '5' },
  firstSeenAt: T0,
  ...extra,
})

const act = (ledger: Ledger, action: unknown, origin: 'ui' | 'agent' = 'ui') =>
  ledger.action(action as LedgerAction, origin) as { ok: boolean; message?: string; id?: string; batchId?: string }

describe('台账第 4 版：四种新记录能新增、修改、软删，随批次撤销', () => {
  it('意图：新增、补结局、软删；被拒的也记', async () => {
    const { ledger, id } = await setup()
    const rejected = act(ledger, {
      type: 'intent.add',
      account: id,
      intents: [humanIntent({ verdict: 'rejected', rulesHit: ['max-position'] })],
    })
    expect(rejected, why(rejected)).toMatchObject({ ok: true })
    const [stored] = ledger.query({ kind: 'intents', account: id }) as Intent[]
    expect(stored).toMatchObject({
      verdict: 'rejected',
      rulesHit: ['max-position'],
      by: 'human',
      strategyVersionId: null,
    })
    // 被拒的意图 id 就是客户端委托号：字母数字、不超过 32 位
    expect(stored.id).toMatch(/^[A-Za-z0-9]{1,32}$/)

    const patched = act(ledger, {
      type: 'intent.update',
      updates: [
        {
          id: stored.id,
          patch: { verdict: 'unverified', arrival: { time: T0, bid: '98', ask: '99', last: null, source: 'book' } },
        },
      ],
    })
    expect(patched, why(patched)).toMatchObject({ ok: true })
    expect(ledger.query({ kind: 'intents', account: id })).toMatchObject([
      { verdict: 'unverified', arrival: { bid: '98', ask: '99' } },
    ])

    expect(act(ledger, { type: 'intent.delete', ids: [stored.id] })).toMatchObject({ ok: true })
    expect(ledger.query({ kind: 'intents', account: id })).toHaveLength(0)
  })

  it('J06 → J08 补记执行结果保留原计划，没写初始风险时不从入场和止损倒推', async () => {
    const { ledger, id } = await setup()
    const plan = { reason: '计划', entry: '99', stop: '95', target: '110', initialRisk: '4' }
    const added = act(ledger, {
      type: 'intent.add',
      account: id,
      intents: [
        { ...humanIntent({ plan: { ...plan } }), id: 'WithRisk' },
        { ...humanIntent({ plan: { ...plan, initialRisk: null } }), id: 'UnknownRisk' },
      ],
    })
    expect(added, why(added)).toMatchObject({ ok: true })
    const updated = act(ledger, {
      type: 'intent.update',
      updates: ['WithRisk', 'UnknownRisk'].map((key) => ({ id: key, patch: { verdict: 'unverified' } })),
    })
    expect(updated, why(updated)).toMatchObject({ ok: true })
    const intents = ledger.query({ kind: 'intents', account: id }) as Intent[]
    expect(intents.find((item) => item.id === 'WithRisk')?.plan).toEqual(plan)
    expect(intents.find((item) => item.id === 'UnknownRisk')?.plan).toEqual({ ...plan, initialRisk: null })
  })

  it('意图可以指定 id（= 发给交易所的 clOrdId），用过的和不合格式的拒绝', async () => {
    const { ledger, id } = await setup()
    expect(
      act(ledger, { type: 'intent.add', account: id, intents: [{ ...humanIntent(), id: 'ABC123def' }] }),
    ).toMatchObject({
      ok: true,
      id: 'ABC123def',
    })
    expect(
      act(ledger, { type: 'intent.add', account: id, intents: [{ ...humanIntent(), id: 'ABC123def' }] }),
    ).toMatchObject({
      ok: false,
      message: messageContaining('没用过'),
    })
    for (const bad of ['has-dash', 'x'.repeat(33)])
      expect(act(ledger, { type: 'intent.add', account: id, intents: [{ ...humanIntent(), id: bad }] }).ok).toBe(false)
  })

  it('策略版本：新增、更正引擎名、软删；同一份代码加配置只有一个版本，上一版必须是同一个策略', async () => {
    const { ledger, id } = await setup()
    const first = act(ledger, { type: 'strategyVersion.add', account: id, versions: [version()] })
    expect(first, why(first)).toMatchObject({ ok: true })
    const [v1] = ledger.query({ kind: 'strategyVersions', account: id }) as StrategyVersion[]
    expect(v1).toMatchObject({ strategyId: 'grid1', parentId: null, params: { levels: '5' } })
    // 同指纹再登记一次：不重复
    expect(act(ledger, { type: 'strategyVersion.add', account: id, versions: [version()] })).toMatchObject({
      ok: false,
      message: messageContaining('已经登记'),
    })
    // 新指纹，parentId 指着上一版
    expect(
      act(ledger, {
        type: 'strategyVersion.add',
        account: id,
        versions: [
          version({ fingerprint: '0123456789abcdef', params: { levels: '7' }, parentId: v1.id, firstSeenAt: T0 + 1 }),
        ],
      }).ok,
    ).toBe(true)
    // 上一版属于别的策略：拒绝
    expect(
      act(ledger, {
        type: 'strategyVersion.add',
        account: id,
        versions: [version({ strategyId: 'other', fingerprint: 'ffffffffffffffff', parentId: v1.id })],
      }),
    ).toMatchObject({ ok: false, message: messageContaining('同一个策略') })
    // 指纹和策略编号是版本的身份，不能改
    expect(
      act(ledger, { type: 'strategyVersion.update', updates: [{ id: v1.id, patch: { fingerprint: 'x' } }] }).ok,
    ).toBe(false)
    expect(
      act(ledger, { type: 'strategyVersion.update', updates: [{ id: v1.id, patch: { engine: '更正后的引擎名' } }] }).ok,
    ).toBe(true)
    expect(ledger.query({ kind: 'strategyVersions', account: id })).toMatchObject([
      { params: { levels: '5' }, engine: '更正后的引擎名' },
      { params: { levels: '7' } },
    ])
    expect(act(ledger, { type: 'strategyVersion.delete', ids: [v1.id] }).ok).toBe(true)
    expect(ledger.query({ kind: 'strategyVersions', account: id })).toHaveLength(1)
  })

  it('账户快照：新增、更正、软删；净值要是十进制数，来源和原因只认枚举', async () => {
    const { ledger, id } = await setup()
    expect(act(ledger, { type: 'snapshot.add', account: id, snapshots: [snapshot({ reason: 'day_roll' })] }).ok).toBe(
      true,
    )
    const [stored] = ledger.query({ kind: 'accountSnapshots', account: id }) as { id: string }[]
    expect(ledger.query({ kind: 'accountSnapshots', account: id })).toMatchObject([
      { equity: '1000.5', wallet: null, unrealized: null, source: 'exchange', reason: 'day_roll' },
    ])
    expect(
      act(ledger, {
        type: 'snapshot.update',
        updates: [{ id: stored.id, patch: { equity: '1001', source: 'derived' } }],
      }).ok,
    ).toBe(true)
    expect(ledger.query({ kind: 'accountSnapshots', account: id })).toMatchObject([
      { equity: '1001', source: 'derived' },
    ])
    for (const bad of [{ equity: 'abc' }, { source: 'guess' }, { reason: 'whenever' }, { currency: '' }, { time: 0 }])
      expect(
        act(ledger, { type: 'snapshot.add', account: id, snapshots: [snapshot(bad)] }).ok,
        JSON.stringify(bad),
      ).toBe(false)
    expect(act(ledger, { type: 'snapshot.update', updates: [{ id: stored.id, patch: { equity: 'oops' } }] }).ok).toBe(
      false,
    )
    expect(act(ledger, { type: 'snapshot.delete', ids: [stored.id] }).ok).toBe(true)
    expect(ledger.query({ kind: 'accountSnapshots', account: id })).toHaveLength(0)
  })

  it('对账记录：新增、补差异、软删；超出保留期记 incomplete 不记 ok，ok 不能带差异，diff 必须列差异', async () => {
    const { ledger, id } = await setup()
    expect(act(ledger, { type: 'reconcile.add', account: id, runs: [run()] }).ok).toBe(true)
    expect(act(ledger, { type: 'reconcile.add', account: id, runs: [run({ status: 'incomplete' })] }).ok).toBe(true)
    const diff = { kind: 'missing', ourId: 't1', theirId: null, field: null, ours: null, theirs: null }
    expect(act(ledger, { type: 'reconcile.add', account: id, runs: [run({ status: 'ok', diffs: [diff] })] }).ok).toBe(
      false,
    )
    expect(act(ledger, { type: 'reconcile.add', account: id, runs: [run({ status: 'diff' })] }).ok).toBe(false)
    expect(
      act(ledger, { type: 'reconcile.add', account: id, runs: [run({ counts: { ours: 1, theirs: 5, matched: 2 } })] })
        .ok,
    ).toBe(false)
    expect(act(ledger, { type: 'reconcile.add', account: id, runs: [run({ from: T0 + 5, to: T0 })] }).ok).toBe(false)
    const [first] = ledger.query({ kind: 'reconcileRuns', account: id }) as { id: string }[]
    expect(
      act(ledger, {
        type: 'reconcile.update',
        updates: [
          { id: first.id, patch: { status: 'diff', diffs: [diff], counts: { ours: 2, theirs: 1, matched: 1 } } },
        ],
      }),
    ).toMatchObject({ ok: true })
    expect(ledger.query({ kind: 'reconcileRuns', account: id })[0]).toMatchObject({ status: 'diff', diffs: [diff] })
    expect(act(ledger, { type: 'reconcile.delete', ids: [first.id] }).ok).toBe(true)
    expect(ledger.query({ kind: 'reconcileRuns', account: id })).toHaveLength(1)
  })

  it('撤销批次：四种记录跟着去掉，批次标成 undone；再撤一次不行', async () => {
    const { ledger, id } = await setup()
    const batches = [
      act(ledger, { type: 'intent.add', account: id, intents: [humanIntent(), humanIntent()] }),
      act(ledger, { type: 'strategyVersion.add', account: id, versions: [version()] }),
      act(ledger, { type: 'snapshot.add', account: id, snapshots: [snapshot()] }),
      act(ledger, { type: 'reconcile.add', account: id, runs: [run()] }),
    ]
    for (const batch of batches) expect(batch, why(batch)).toMatchObject({ ok: true, batchId: expect.any(String) })
    // 读接口会把已撤销批次的记录藏起来，所以数内存里还活着的（导出读的就是它）
    const count = async () => {
      const out = await ledger.exportAll()
      if (!out.ok) throw new Error(why(out))
      return [out.counts.intents, out.counts.strategyVersions, out.counts.accountSnapshots, out.counts.reconcileRuns]
    }
    expect(await count()).toEqual([2, 1, 1, 1])
    for (const [index, batch] of batches.entries()) {
      const undone = act(ledger, { type: 'batch.undo', batch: batch.batchId })
      expect(undone, why(undone)).toMatchObject({ ok: true })
      expect((await count()).filter((n) => n > 0)).toHaveLength(3 - index)
    }
    expect(await count()).toEqual([0, 0, 0, 0])
    expect(
      ledger.query({ kind: 'batches', account: id }).every((b) => (b as { state: string }).state === 'undone'),
    ).toBe(true)
    expect(act(ledger, { type: 'batch.undo', batch: batches[0].batchId }).ok).toBe(false)
  })

  it('意图的字段互相对得上：谁决定、批准、策略', async () => {
    const { ledger, id } = await setup()
    const versionId = (
      act(ledger, { type: 'strategyVersion.add', account: id, versions: [version()] }) as { id: string }
    ).id
    const add = (extra: Partial<IntentInput>) =>
      act(ledger, { type: 'intent.add', account: id, intents: [humanIntent(extra)] })
    // 人工单没有策略，也没有助手
    expect(add({ strategyId: 'grid1' }).ok).toBe(false)
    expect(add({ agent: 'claude:main' }).ok).toBe(false)
    // 策略单要有策略编号；版本指着不存在的，或别的策略的，都拒绝
    expect(add({ by: 'strategy' }).ok).toBe(false)
    expect(add({ by: 'strategy', strategyId: 'grid1', strategyVersionId: 'nope' }).ok).toBe(false)
    expect(add({ by: 'strategy', strategyId: 'other', strategyVersionId: versionId }).ok).toBe(false)
    expect(add({ by: 'strategy', strategyId: 'grid1', strategyVersionId: versionId }).ok).toBe(true)
    // 助手单要写是谁提的；approved 要有批准人和时间
    expect(add({ by: 'assistant_approved' }).ok).toBe(false)
    expect(add({ by: 'assistant_approved', agent: 'claude:main', verdict: 'approved' }).ok).toBe(false)
    expect(
      add({
        by: 'assistant_approved',
        agent: 'claude:main',
        verdict: 'approved',
        approvedBy: 'curry',
        approvedAt: T0 + 5,
      }).ok,
    ).toBe(true)
    // 请求、到达价、计划的形状
    expect(
      add({ request: { side: 'buy', type: 'limit', qty: '0', price: '1', stopPrice: null, reduceOnly: false } }).ok,
    ).toBe(false)
    expect(add({ arrival: { time: T0, bid: '98', ask: null, last: null, source: 'book' } }).ok).toBe(false)
    expect(add({ arrival: { time: T0, bid: null, ask: null, last: '99', source: 'mark' } }).ok).toBe(true)
    expect(add({ plan: { reason: 'x', entry: null, stop: null, target: null, initialRisk: '0' } }).ok).toBe(false)
    // by 与请求不能事后改
    const [first] = ledger.query({ kind: 'intents', account: id }) as Intent[]
    expect(act(ledger, { type: 'intent.update', updates: [{ id: first.id, patch: { by: 'external' } }] }).ok).toBe(
      false,
    )
  })

  it('谁能写：Agent 一概不写；实盘账户只由适配器写', async () => {
    const { ledger, id } = await setup()
    const refused = act(ledger, { type: 'snapshot.add', account: id, snapshots: [snapshot()] }, 'agent')
    expect(refused).toMatchObject({ ok: false, message: messageContaining('Agent 不写') })
    act(ledger, { type: 'snapshot.add', account: id, snapshots: [snapshot()] })
    const [stored] = ledger.query({ kind: 'accountSnapshots', account: id }) as { id: string }[]
    expect(
      act(ledger, { type: 'snapshot.update', updates: [{ id: stored.id, patch: { equity: '1' } }] }, 'agent').ok,
    ).toBe(false)
    expect(act(ledger, { type: 'snapshot.delete', ids: [stored.id] }, 'agent').ok).toBe(false)
    for (const action of [
      { type: 'intent.add', account: id, intents: [humanIntent()] },
      { type: 'strategyVersion.add', account: id, versions: [version()] },
      { type: 'reconcile.add', account: id, runs: [run()] },
    ])
      expect(act(ledger, action, 'agent').ok, action.type).toBe(false)

    const venue = ledger.claimAdapter('venue')
    const live = venue({
      type: 'account.create',
      name: '实盘',
      currency: 'USDT',
      source: 'live',
      external: { provider: 'okx', ref: 'main' },
    }) as { id: string }
    expect(act(ledger, { type: 'snapshot.add', account: live.id, snapshots: [snapshot()] }).ok).toBe(false)
    expect(act(ledger, { type: 'intent.add', account: live.id, intents: [humanIntent()] }).ok).toBe(false)
    expect(venue({ type: 'snapshot.add', account: live.id, snapshots: [snapshot()] } as never).ok).toBe(true)
    expect(venue({ type: 'reconcile.add', account: live.id, runs: [run()] } as never).ok).toBe(true)
  })

  it('删账户连四种新记录一起删', async () => {
    const { ledger, id } = await setup()
    act(ledger, { type: 'intent.add', account: id, intents: [humanIntent()] })
    act(ledger, { type: 'snapshot.add', account: id, snapshots: [snapshot()] })
    expect(act(ledger, { type: 'account.delete', account: id }).ok).toBe(false)
    expect(act(ledger, { type: 'account.delete', account: id, withRecords: true }).ok).toBe(true)
    expect(ledger.query({ kind: 'intents' })).toHaveLength(0)
    expect(ledger.query({ kind: 'accountSnapshots' })).toHaveLength(0)
  })
})

describe('台账第 4 版：委托多出来的 by / intentId / clientId，缺省时派生视图写「不可知」', () => {
  const orderInput = (extra: Record<string, unknown> = {}) => ({
    instrument: BTC_PERP.ref,
    side: 'buy',
    type: 'limit',
    qty: '1',
    price: '99',
    createdAt: T0,
    endedAt: T0 + 1,
    state: 'canceled',
    ...extra,
  })

  it('老来源的委托没有这三个字段：by 不知道，策略不知道，到达价不知道；不默认算人', async () => {
    const { ledger, id } = await setup()
    expect(act(ledger, { type: 'order.add', account: id, orders: [orderInput()] }).ok).toBe(true)
    const [stored] = ledger.query({ kind: 'orders', account: id }) as Order[]
    expect('by' in stored || 'intentId' in stored || 'clientId' in stored).toBe(false)
    expect(ledger.query({ kind: 'orderProvenance', account: id })).toEqual([
      {
        orderId: stored.id,
        by: 'unknown',
        intentId: null,
        clientId: null,
        strategy: 'unknown',
        arrival: 'unknown',
      },
    ])
  })

  it('有意图时从意图读：人工单明写没有策略，策略单带版本，没记到达价仍然不可知', async () => {
    const { ledger, id } = await setup()
    const versionId = (
      act(ledger, { type: 'strategyVersion.add', account: id, versions: [version()] }) as { id: string }
    ).id
    const human = act(ledger, { type: 'intent.add', account: id, intents: [humanIntent()] }).id!
    const auto = act(ledger, {
      type: 'intent.add',
      account: id,
      intents: [
        humanIntent({
          by: 'strategy',
          strategyId: 'grid1',
          strategyVersionId: versionId,
          arrival: { time: T0, bid: '98', ask: '100', last: null, source: 'book' },
        }),
      ],
    }).id!
    expect(
      act(ledger, {
        type: 'order.add',
        account: id,
        orders: [
          orderInput({ by: 'human', intentId: human, clientId: human }),
          orderInput({ by: 'strategy', intentId: auto, clientId: auto, createdAt: T0 + 5 }),
        ],
      }).ok,
    ).toBe(true)
    const [a, b] = ledger.query({ kind: 'orderProvenance', account: id }) as OrderProvenance[]
    expect(a).toMatchObject({ by: 'human', intentId: human, clientId: human, strategy: 'none', arrival: 'unknown' })
    expect(b).toMatchObject({
      by: 'strategy',
      strategy: { strategyId: 'grid1', versionId, version: { fingerprint: 'abcdef0123456789' } },
      arrival: { bid: '98', ask: '100' },
    })
  })

  it('策略单没记下版本 = 策略不可知（不是「没有策略」）；意图被删后回到不可知', () => {
    const order = { id: 'o1', by: 'strategy' as const, intentId: 'i1', clientId: 'i1' }
    expect(
      orderProvenance(
        order,
        () => undefined,
        () => undefined,
      ),
    ).toMatchObject({
      by: 'strategy',
      strategy: 'unknown',
      arrival: 'unknown',
    })
    expect(
      orderProvenance(
        { id: 'o2' },
        () => undefined,
        () => undefined,
      ),
    ).toMatchObject({ by: 'unknown' })
  })

  it('指着不存在的意图、不认识的 by 的委托写不进去', async () => {
    const { ledger, id } = await setup()
    expect(act(ledger, { type: 'order.add', account: id, orders: [orderInput({ intentId: 'ghost' })] })).toMatchObject({
      ok: false,
      message: messageContaining('没有这条意图'),
    })
    expect(act(ledger, { type: 'order.add', account: id, orders: [orderInput({ by: 'authorized' })] }).ok).toBe(false)
  })
})

describe('台账身份冻结与补丁校验', () => {
  it.each([false, true])('策略版本登记后参数冻结（初始为空=%s）', async (empty) => {
    const { ledger, id } = await setup()
    const params: Record<string, string> = empty ? {} : { levels: '5' }
    const added = act(ledger, { type: 'strategyVersion.add', account: id, versions: [version({ params })] })
    expect(added, why(added)).toMatchObject({ ok: true })
    expect(
      act(ledger, {
        type: 'strategyVersion.update',
        updates: [{ id: added.id, patch: { params: { levels: '8' } } }],
      }),
    ).toMatchObject({ ok: false, message: messageContaining('params') })
    expect(
      act(ledger, { type: 'strategyVersion.update', updates: [{ id: added.id, patch: { engine: '展示名更正' } }] }),
    ).toMatchObject({ ok: true })
    expect(ledger.query({ kind: 'strategyVersions', account: id })).toMatchObject([
      { id: added.id, fingerprint: 'abcdef0123456789', params, engine: '展示名更正' },
    ])
  })

  it.each([false, true])('意图软删后不复用编号（备份恢复=%s）', async (restore) => {
    const { ledger, id } = await setup()
    const added = act(ledger, {
      type: 'intent.add',
      account: id,
      intents: [
        { ...humanIntent(), id: 'Stable123', arrival: { time: T0, bid: '98', ask: '100', last: null, source: 'book' } },
      ],
    })
    expect(added, why(added)).toMatchObject({ ok: true })
    expect(
      act(ledger, {
        type: 'order.add',
        account: id,
        orders: [
          {
            instrument: BTC_PERP.ref,
            side: 'buy',
            type: 'limit',
            qty: '1',
            price: '99',
            createdAt: T0,
            endedAt: T0 + 1,
            state: 'canceled',
            by: 'human',
            intentId: added.id,
            clientId: added.id,
          },
        ],
      }),
    ).toMatchObject({ ok: true })
    expect(act(ledger, { type: 'intent.delete', ids: [added.id] })).toMatchObject({ ok: true })
    let current = ledger
    if (restore) {
      const backup = await ledger.exportAll()
      if (!backup.ok) throw new Error(why(backup))
      current = createLedger({
        open: () => Promise.resolve(createMemoryPort()),
        now: () => T0 + 24 * 3600_000,
        newId: () => 'restored' + ++counter,
      })
      await current.ready
      expect(await current.importAll(backup.json)).toMatchObject({ ok: true })
    }
    const before = await current.exportAll()
    if (!before.ok) throw new Error(why(before))
    expect(
      act(current, {
        type: 'intent.add',
        account: id,
        intents: [
          {
            ...humanIntent(),
            id: added.id,
            arrival: { time: T0, bid: '198', ask: '200', last: null, source: 'other' },
          },
        ],
      }),
    ).toMatchObject({ ok: false, message: messageContaining('没用过') })
    const after = await current.exportAll()
    if (!after.ok) throw new Error(why(after))
    expect(after.json).toBe(before.json)
    expect(current.query({ kind: 'orderProvenance', account: id })).toMatchObject([
      { intentId: added.id, arrival: 'unknown' },
    ])
    expect(
      act(current, { type: 'intent.add', account: id, intents: [{ ...humanIntent(), id: 'Fresh123' }] }),
    ).toMatchObject({ ok: true, id: 'Fresh123' })
    expect(act(current, { type: 'batch.undo', batch: added.batchId })).toMatchObject({ ok: true })
    expect(current.query({ kind: 'intents', account: id })).toMatchObject([{ id: 'Fresh123' }])
    expect(act(current, { type: 'intent.add', account: id, intents: [{ ...humanIntent(), id: added.id }] }).ok).toBe(
      false,
    )
  })

  it.each([42, 'x'.repeat(65)])('意图批准人补丁校验类型和长度：%s', async (approvedBy) => {
    const { ledger, id } = await setup()
    const added = act(ledger, {
      type: 'intent.add',
      account: id,
      intents: [humanIntent({ by: 'assistant_approved', agent: 'claude:main', verdict: 'unverified' })],
    })
    expect(added).toMatchObject({ ok: true })
    expect(
      act(ledger, {
        type: 'intent.update',
        updates: [{ id: added.id, patch: { verdict: 'approved', approvedBy, approvedAt: T0 + 5 } }],
      }),
    ).toMatchObject({ ok: false })
    expect(ledger.query({ kind: 'intents', account: id })).toMatchObject([
      { verdict: 'unverified', approvedBy: null, approvedAt: null },
    ])
    expect(
      act(ledger, {
        type: 'intent.update',
        updates: [{ id: added.id, patch: { verdict: 'approved', approvedBy: 'curry', approvedAt: T0 + 5 } }],
      }),
    ).toMatchObject({ ok: true })
  })

  it('意图策略版本补丁沿用新增路径的文本规范化', async () => {
    const { ledger, id } = await setup()
    const v = act(ledger, { type: 'strategyVersion.add', account: id, versions: [version()] })
    const added = act(ledger, {
      type: 'intent.add',
      account: id,
      intents: [humanIntent({ by: 'strategy', strategyId: 'grid1' })],
    })
    expect(v).toMatchObject({ ok: true })
    expect(added).toMatchObject({ ok: true })
    expect(
      act(ledger, {
        type: 'intent.update',
        updates: [{ id: added.id, patch: { strategyVersionId: '  ' + v.id + '  ' } }],
      }),
    ).toMatchObject({ ok: true })
    expect(ledger.query({ kind: 'intents', account: id })).toMatchObject([{ strategyVersionId: v.id }])
  })
})
