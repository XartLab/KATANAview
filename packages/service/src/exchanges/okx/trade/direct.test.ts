// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { OkxApiError, type OkxPrivateRest } from '../account/rest.ts'
import type { OkxOrderRaw, OkxPendingAlgoRaw, OkxPositionRaw } from '../account/types.ts'
import { createOkxDirect } from './direct.ts'
import type { OkxTradeRest } from './rest.ts'

// 急停照 OKX 当场报的挂单办，这里逐个字段对官方文档（2026-12-27 读的）。没有在模拟盘上看过真的返回。
//
// 一、GET /api/v5/trade/orders-algo-pending（计划单）
//   https://www.okx.com/docs-v5/en/#order-book-trading-algo-trading-get-algo-order-list
//   - ordType 必填，一次一类：conditional、oco、chase（只有合约）、trigger、move_order_stop、iceberg、twap、smart_iceberg；
//     只有 conditional 和 oco 能用逗号写在一起。限频每个用户每 2 秒 20 次，一页最多 100 张，after 填 algoId 往前翻。
//   - 八类共用一张返回字段表，没有逐类写哪些有值：
//     reduceOnly     字符串 'true' / 'false'。文档的例子是一张现货 conditional，写着 'false'。
//     closeFraction  「平掉仓位的几成」。下单时只有合约的 conditional、oco 能带，只能是 1，单向持仓时必须同时 reduceOnly，
//                    这时 sz 可以不给；没带是空字符串。
//     posSide        单向持仓是 net（例子），双向持仓是 long / short。
//     state          live 或 pause（只有这两个；pause 是什么情形没写）。两种都还挂着，都算。
//     tgtCcy         sz 的单位，base_ccy / quote_ccy。
//     attachAlgoOrds 计划单触发以后随单挂的止盈止损、移动止损；下单时只有 trigger 能带。
//     linkedOrd      OCO 里先挂出去的那张限价止盈的委托号。
//     moveTriggerPx、activePx、callbackRatio、callbackSpread 只有 move_order_stop 有。
//     triggerPx 是 trigger 的，tpTriggerPx / slTriggerPx 是 conditional、oco 的。
//   - 下单时哪几类能带 reduceOnly 见
//     https://www.okx.com/docs-v5/en/#order-book-trading-algo-trading-post-place-algo-order
// 二、GET /api/v5/trade/orders-pending（普通单）
//   https://www.okx.com/docs-v5/en/#order-book-trading-trade-get-order-list
//   - 普通单随单挂的止盈止损，在父单全部成交以前只出现在这里的 attachAlgoOrds；全部成交以后才变成一张自己的计划单，
//     algoClOrdId 等于原来的 attachAlgoClOrdId，attachAlgoId 不会变成 algoId。
//   - algoId、algoClOrdId 有值：这张是计划单触发出来的。isTpLimit 'true'：OCO 的限价止盈，linkedAlgoOrd.algoId 指着它的止损。
// 三、POST /api/v5/trade/cancel-algos：每个用户每个品种每 2 秒 20 张，一次最多 10 张。
//   https://www.okx.com/docs-v5/en/#order-book-trading-algo-trading-post-cancel-algo-order
// 四、POST /api/v5/trade/amend-order：attachAlgoOrds 里 newTpTriggerPx / newSlTriggerPx 给 0 是删那一边；没写怎么删随单的移动止损。
//   https://www.okx.com/docs-v5/en/#order-book-trading-trade-post-amend-order
//
// 文档没写清、这里按保守的办的：
//   1. 哪几类真的会填 reduceOnly、closeFraction、posSide：没写 'true' 就当没标只减仓。
//   2. iceberg / smart_iceberg 认不认 reduceOnly，两个名字各返回哪些单：两类都读，一样判断。
//   3. 父单部分成交时随单的止盈止损算不算单独一张：两个接口都读，有哪张算哪张。
//   4. cancel-algos 能不能撤 iceberg、twap、chase、smart_iceberg：照撤，撤不掉写进「没撤成」。
//   5. OCO 的限价止盈带不带 reduceOnly：不看它，看 isTpLimit。

const CLASSES = ['conditional,oco', 'trigger', 'move_order_stop', 'iceberg', 'smart_iceberg', 'twap', 'chase']
const SWAP = 'BTC-USDT-SWAP'

type Row = Record<string, unknown>
const plain = (row: Row) =>
  ({
    instId: SWAP,
    instType: 'SWAP',
    clOrdId: '',
    side: 'buy',
    posSide: 'net',
    ordType: 'limit',
    state: 'live',
    px: '100',
    sz: '1',
    accFillSz: '0',
    reduceOnly: 'false',
    ...row,
  }) as unknown as OkxOrderRaw
/** 文档例子的样子：没用到的字段是空字符串，不是没有。 */
const algo = (row: Row) =>
  ({
    instId: SWAP,
    instType: 'SWAP',
    algoClOrdId: '',
    side: 'buy',
    posSide: 'net',
    ordType: 'conditional',
    state: 'live',
    sz: '1',
    reduceOnly: 'false',
    closeFraction: '',
    tgtCcy: '',
    triggerPx: '',
    tpTriggerPx: '',
    slTriggerPx: '',
    moveTriggerPx: '',
    activePx: '',
    attachAlgoOrds: [],
    linkedOrd: { ordId: '' },
    ...row,
  }) as unknown as OkxPendingAlgoRaw
const position = (pos: string, row: Row = {}) =>
  ({
    instId: SWAP,
    instType: 'SWAP',
    posSide: 'net',
    pos,
    avgPx: '100',
    mgnMode: 'cross',
    ...row,
  }) as unknown as OkxPositionRaw

function exchange(start: { orders?: OkxOrderRaw[]; algos?: OkxPendingAlgoRaw[]; positions?: OkxPositionRaw[] }) {
  let orders = start.orders ?? []
  let algos = start.algos ?? []
  const down = new Set<string>()
  /** 各类被限速到什么时候（performance.now()）。 */
  const limitedUntil = new Map<string, number>()
  /** 撤普通单先被拒几次才收下；一直被拒写 Infinity。 */
  const refuse = { left: 0, tries: 0 }
  /** 每类各读了几次。 */
  const reads: string[] = []
  const canceled: { id: string; at: number }[] = []
  const amended: unknown[] = []
  const submitted: unknown[] = []
  const load = <T>(part: string, rows: () => T[]) => {
    reads.push(part)
    if (performance.now() < (limitedUntil.get(part) ?? 0))
      return Promise.reject(new OkxApiError('50011', 'Too Many Requests', 'rate'))
    return down.has(part) ? Promise.reject(new Error('503')) : Promise.resolve(rows())
  }
  const rest = {
    pendingOrders: () => load('orders', () => orders),
    pendingAlgos: (type: string) => load(type, () => algos.filter((row) => type.split(',').includes(row.ordType))),
    positions: () => load('positions', () => start.positions ?? []),
  } as unknown as OkxPrivateRest
  const done = (id: string) => {
    canceled.push({ id, at: performance.now() })
    return Promise.resolve({ kind: 'ok' as const, data: {} })
  }
  const trade = {
    submit: (request: unknown) => {
      submitted.push(request)
      return Promise.resolve({ kind: 'ok' as const, data: {} })
    },
    cancel: ({ ordId }: { ordId: string }) => {
      refuse.tries += 1
      if (refuse.left > 0) {
        refuse.left -= 1
        return Promise.resolve({ kind: 'rejected' as const, code: '50001', message: 'Service temporarily unavailable' })
      }
      orders = orders.filter((row) => row.ordId !== ordId)
      return done(ordId)
    },
    cancelAlgo: ({ algoId }: { algoId: string }) => {
      algos = algos.filter((row) => row.algoId !== algoId)
      return done(algoId)
    },
    amend: (request: unknown) => {
      amended.push(request)
      return Promise.resolve({ kind: 'ok' as const, data: {} })
    },
  } as unknown as OkxTradeRest
  const direct = createOkxDirect({ uid: '1', known: true, rest, trade, metas: async () => new Map(), log: () => {} })
  return {
    down,
    limitedUntil,
    refuse,
    reads,
    canceled,
    amended,
    direct,
    submitted,
    ids: () => canceled.map(({ id }) => id).sort(),
    async clear() {
      const run = direct.clear(async () => false)
      await vi.advanceTimersByTimeAsync(60_000)
      return run
    },
  }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it.each([
  ['net', '2', 'sell'],
  ['net', '-2', 'buy'],
  ['long', '2', 'sell'],
  ['short', '2', 'buy'],
])('直接平仓只减仓：%s 持仓 %s 发 %s', async (posSide, qty, side) => {
  const { direct, submitted } = exchange({ positions: [position(qty, { posSide })] })
  const rows = await direct.positions()
  await direct.close(rows![0]!)
  expect(submitted).toMatchObject([
    { instId: SWAP, side, sz: '2', ...(posSide === 'net' ? { reduceOnly: true } : { posSide }) },
  ])
})

it('看挂单时某一类被限速满一个窗口：等到窗口过去读回来，不当成没有挂单', async () => {
  const okx = exchange({ algos: [algo({ algoId: 'a1', slTriggerPx: '90' })] })
  okx.limitedUntil.set('conditional,oco', performance.now() + 2_050)
  const look = okx.direct.look()
  await vi.advanceTimersByTimeAsync(3_000)
  expect(await look).toMatchObject({ missed: [], orders: [{ id: 'a1' }] })
})

it('看挂单时断网：照旧两秒就放手，写明哪一类没读到', async () => {
  const okx = exchange({})
  okx.down.add('trigger')
  const look = okx.direct.look()
  await vi.advanceTimersByTimeAsync(2_000)
  expect((await look).missed).toEqual(['trigger'])
})

// 端到端那条（okx-exits.test.ts）走真时钟，机器忙时两秒内可能只来得及试一次，次数在这里用假时钟管。
it.each([
  ['一直被拒：试三次就放手，不拖住平仓', Infinity, 3, []],
  ['前两次被拒：第三次撤掉', 2, 3, ['o1']],
  ['一次就撤掉：不多发', 0, 1, ['o1']],
])('平仓前撤挂单 %s', async (_name, refused, tries, canceled) => {
  const okx = exchange({ orders: [plain({ ordId: 'o1' })] })
  const { orders } = await okx.direct.look()
  expect(orders).toHaveLength(1)
  okx.refuse.left = refused
  const run = okx.direct.drop(orders)
  // 产品给平仓前撤单的上限（direct.ts 的 DROP_MS）
  await vi.advanceTimersByTimeAsync(2_000)
  await run
  expect(okx.refuse.tries).toBe(tries)
  expect(okx.ids()).toEqual(canceled)
})

describe('急停把每一类计划单都读到', () => {
  it('网关正在撤的本地算法和子单不再撤，外部算法照撤', async () => {
    const okx = exchange({
      orders: [plain({ ordId: 'child', algoId: 'local' })],
      algos: [
        algo({ algoId: 'local', ordType: 'twap' }),
        algo({ algoId: 'second', ordType: 'chase', algoClOrdId: 'ours' }),
        algo({ algoId: 'outside', ordType: 'smart_iceberg' }),
      ],
    })
    const run = okx.direct.clear(async () => false, new Set(['local', 'ours']))
    await vi.advanceTimersByTimeAsync(60_000)
    await run
    expect(okx.ids()).toEqual(['outside'])
  })

  it('八类都问，conditional 和 oco 一次问', async () => {
    const okx = exchange({})
    expect((await okx.clear()).missed).toEqual([])
    expect(okx.reads.slice(0, 8).sort()).toEqual(['orders', ...CLASSES].sort())
  })

  it.each([...CLASSES, 'orders', 'positions'])('%s 读不到：不算确认，点名；别的类照撤，不跟着重读', async (part) => {
    const okx = exchange({
      orders: [plain({ ordId: 'o1' })],
      algos: ['conditional', 'trigger', 'move_order_stop', 'iceberg', 'smart_iceberg', 'twap', 'chase'].map((ordType) =>
        algo({ algoId: ordType, ordType }),
      ),
    })
    okx.down.add(part)
    const result = await okx.clear()
    expect(result.missed).toEqual([part])
    const all = ['chase', 'conditional', 'iceberg', 'move_order_stop', 'o1', 'smart_iceberg', 'trigger', 'twap']
    const left = part === 'orders' ? ['o1'] : part.split(',')
    // 等触发的几类要看仓位才知道是不是开仓：仓位没读到就留着
    const unsure = part === 'positions' ? ['conditional', 'trigger', 'move_order_stop'] : []
    expect(okx.ids()).toEqual(all.filter((id) => !left.includes(id) && !unsure.includes(id)))
    expect(okx.reads.filter((item) => item === 'orders' && part !== 'orders').length).toBeLessThanOrEqual(3)
  })

  it('有一类一直不回话：别的类当场就撤，不等它', async () => {
    const okx = exchange({ orders: [plain({ ordId: 'o1' })], algos: [algo({ algoId: 't1', ordType: 'twap' })] })
    okx.down.add('trigger')
    const from = performance.now()
    await okx.clear()
    expect(okx.canceled.map(({ at }) => at - from)).toEqual([0, 0])
  })

  it('计划单每 2 秒最多撤 20 张', async () => {
    const okx = exchange({
      algos: Array.from({ length: 45 }, (_, index) => algo({ algoId: `t${index}`, ordType: 'twap' })),
    })
    await okx.clear()
    const from = okx.canceled[0]!.at
    const counts = [0, 2_000, 4_000].map((at) => okx.canceled.filter((item) => item.at - from === at).length)
    expect(counts).toEqual([20, 20, 5])
  })
})

describe('照字段判断', () => {
  const long = [position('2')]
  it('reduceOnly、closeFraction 留着；没有 sz 的按仓位写数量', async () => {
    const okx = exchange({
      positions: long,
      algos: [
        algo({ algoId: 'a1', side: 'sell', reduceOnly: 'true', slTriggerPx: '90', closeFraction: '1', sz: '' }),
        algo({ algoId: 'a2', ordType: 'twap', side: 'sell', reduceOnly: 'true' }),
        algo({ algoId: 'a3', ordType: 'iceberg', side: 'sell' }),
        algo({ algoId: 'a4', ordType: 'move_order_stop', side: 'sell', moveTriggerPx: '95', state: 'pause' }),
      ],
    })
    const result = await okx.clear()
    expect(okx.ids()).toEqual(['a3'])
    expect(
      result.kept.map(({ id, qty, price }) => ({ id, qty, price })).sort((a, b) => (a.id < b.id ? -1 : 1)),
    ).toEqual([
      { id: 'a1', qty: '2', price: '90' },
      { id: 'a2', qty: '1', price: null },
      { id: 'a4', qty: '1', price: '95' },
    ])
  })

  it('双向持仓看 posSide：平多的留，开多的撤', async () => {
    const okx = exchange({
      positions: [position('2', { posSide: 'long' })],
      algos: [
        algo({ algoId: 'close', side: 'sell', posSide: 'long', slTriggerPx: '90' }),
        algo({ algoId: 'open', side: 'buy', posSide: 'long', ordType: 'trigger', triggerPx: '110' }),
      ],
    })
    await okx.clear()
    expect(okx.ids()).toEqual(['open'])
  })

  it('OCO 的限价止盈（isTpLimit）留着，和它的止损算一组：不会当成多平了一倍', async () => {
    const okx = exchange({
      positions: long,
      orders: [
        plain({ ordId: 'tp', side: 'sell', px: '120', sz: '2', isTpLimit: 'true', linkedAlgoOrd: { algoId: 'sl' } }),
      ],
      algos: [algo({ algoId: 'sl', ordType: 'oco', side: 'sell', sz: '2', slTriggerPx: '90' })],
    })
    const result = await okx.clear()
    expect(okx.ids()).toEqual([])
    expect(result.kept.map((row) => row.reverse)).toEqual(['0', '0'])
  })

  it('冰山、时间加权拆出来的小单带着算法单号，不当成触发的止损', async () => {
    const okx = exchange({
      positions: long,
      orders: [
        plain({ ordId: 'slice', side: 'sell', algoId: 'ice' }),
        plain({ ordId: 'fired', side: 'sell', algoId: 'x' }),
      ],
      algos: [algo({ algoId: 'ice', ordType: 'iceberg', side: 'sell' })],
    })
    await okx.clear()
    expect(okx.ids()).toEqual(['ice', 'slice'])
  })

  it('没成交的父单：随单的止盈止损只在普通单的 attachAlgoOrds 里，跟着父单一起撤', async () => {
    const okx = exchange({
      orders: [plain({ ordId: 'o1', attachAlgoOrds: [{ attachAlgoId: 'x1', slTriggerPx: '90' }] })],
    })
    const result = await okx.clear()
    expect(okx.ids()).toEqual(['o1'])
    expect(okx.amended).toEqual([])
    expect(result.missed).toEqual([])
  })

  it('留着的现货卖单：随单的止损清掉；随单的移动止损文档没写怎么删，写进没撤成', async () => {
    const spot = { instId: 'BTC-USDT', instType: 'SPOT', side: 'sell' }
    const okx = exchange({
      orders: [
        plain({
          ...spot,
          ordId: 's1',
          attachAlgoOrds: [
            { attachAlgoId: 'x1', slTriggerPx: '90' },
            { attachAlgoId: 'x2', callbackRatio: '0.05' },
          ],
        }),
      ],
    })
    const result = await okx.clear()
    expect(okx.ids()).toEqual([])
    expect(okx.amended.length).toBeGreaterThan(0)
    expect(JSON.stringify(okx.amended)).not.toContain('x2')
    expect(result.failed).toContainEqual(
      expect.objectContaining({
        id: 'x2',
        reason: expect.objectContaining({ id: 'service.okx.direct.attachedStays' }),
      }),
    )
  })
})
