// SPDX-License-Identifier: AGPL-3.0-only
import { crc32 as nodeCrc32 } from 'node:zlib'
import { describe, expect, it } from 'vite-plus/test'
import { bookChecksum, CHECKSUM_DEPTH, createBook, crc32, type RawLevel } from './book.ts'
import type { OkxBookData } from './types.ts'

// 校验和用 node 自带的 zlib.crc32 当标准答案（独立于我们自己写的 crc32）。拼接规则本身来自 OKX 官方文档，读不到，记忆里的写法，待核对（见 book.ts）。
const oracle = (text: string) => nodeCrc32(text) | 0

const row = (price: string, size: string): string[] => [price, size, '0', '1']
const raw = (price: string, size: string): RawLevel => ({ price, size })

function message(
  bids: string[][],
  asks: string[][],
  seq: { prev: number; id: number },
  checksum?: number,
): OkxBookData {
  return {
    bids,
    asks,
    ts: '1760000000000',
    prevSeqId: seq.prev,
    seqId: seq.id,
    ...(checksum === undefined ? {} : { checksum }),
  }
}

/** 先把增量应用到一本一样的参照盘口上，用结果算出该有的校验和，再把它放进消息里。 */
function sealed(book: ReturnType<typeof createBook>, action: 'snapshot' | 'update', data: OkxBookData): OkxBookData {
  const probe = createBook()
  const now = book.levels()
  probe.apply('snapshot', {
    bids: now.bids.map((level) => row(level.price, level.size)),
    asks: now.asks.map((level) => row(level.price, level.size)),
    ts: data.ts,
    prevSeqId: -1,
    seqId: 0,
  })
  const applied = probe.apply(action === 'snapshot' ? 'snapshot' : 'update', {
    ...data,
    prevSeqId: action === 'snapshot' ? data.prevSeqId : 0,
    seqId: action === 'snapshot' ? data.seqId : 1,
  })
  if (!applied.ok) throw new Error(`参照订单簿应用失败：${applied.detail}`)
  const view = probe.levels()
  return { ...data, checksum: bookChecksum(view.bids, view.asks) }
}

describe('crc32', () => {
  it('标准测试向量 "123456789" 是 0xCBF43926（有符号 -873187034）', () => {
    expect(crc32('123456789')).toBe(-873_187_034)
    expect(crc32('123456789')).toBe(oracle('123456789'))
  })

  it('空串是 0，和 node 的 zlib.crc32 对得上（含非 ASCII）', () => {
    expect(crc32('')).toBe(0)
    for (const text of ['100:1:101:3', '0.50:12.340:0.51:7', '价:量']) expect(crc32(text)).toBe(oracle(text))
  })
})

describe('bookChecksum', () => {
  it('买卖交叉：买1价:买1量:卖1价:卖1量:买2价:买2量，用原字符串', () => {
    const bids = [raw('100', '1'), raw('99.50', '2')]
    const asks = [raw('101', '3')]
    expect(bookChecksum(bids, asks)).toBe(oracle('100:1:101:3:99.50:2'))
  })

  it('一侧不足时只拼另一侧剩下的', () => {
    const bids = [raw('100', '1')]
    const asks = [raw('101', '3'), raw('102', '4'), raw('103', '5')]
    expect(bookChecksum(bids, asks)).toBe(oracle('100:1:101:3:102:4:103:5'))
  })

  it('只取前 25 档', () => {
    const bids = Array.from({ length: 40 }, (_, i) => raw(String(1000 - i), '1'))
    const asks = Array.from({ length: 40 }, (_, i) => raw(String(1001 + i), '2'))
    const expected: string[] = []
    for (let i = 0; i < CHECKSUM_DEPTH; i++) expected.push(`${1000 - i}:1`, `${1001 + i}:2`)
    expect(bookChecksum(bids, asks)).toBe(oracle(expected.join(':')))
    expect(bookChecksum(bids, asks)).not.toBe(bookChecksum(bids.slice(0, 24), asks.slice(0, 24)))
  })
})

describe('createBook', () => {
  it('books 的零校验占位值按序号续接，缺序号和跳号仍拒绝', () => {
    const feed = createBook()
    const snapshot = message([row('99', '4')], [row('100', '6')], { prev: -1, id: 2 }, 0)
    expect(feed.apply('snapshot', { ...snapshot, seqId: undefined }).ok).toBe(false)
    expect(feed.apply('snapshot', snapshot).ok).toBe(true)
    expect(feed.apply('update', message([row('99', '7')], [], { prev: 2, id: 3 }, 0)).ok).toBe(true)
    expect(feed.levels().bids).toEqual([raw('99', '7')])
    expect(feed.apply('update', message([], [], { prev: 4, id: 5 }, 0))).toMatchObject({ ok: false, reason: 'gap' })
    expect(feed.levels().bids).toEqual([])
  })
  const snapshot = (book = createBook()) => {
    const data = sealed(
      book,
      'snapshot',
      message([row('100.0', '1'), row('99.5', '2')], [row('100.5', '3'), row('101.0', '4')], { prev: -1, id: 10 }),
    )
    return { book, data, result: book.apply('snapshot', data) }
  }

  it('整本：按价格排好，价格与数量保留原字符串', () => {
    const { book, result } = snapshot()
    expect(result.ok).toBe(true)
    expect(book.levels()).toEqual({
      bids: [raw('100.0', '1'), raw('99.5', '2')],
      asks: [raw('100.5', '3'), raw('101.0', '4')],
    })
  })

  it('增量：改量、新增、数量 0 删档；返回的是这条推送里变的档', () => {
    const { book } = snapshot()
    const update = sealed(
      book,
      'update',
      message([row('100.0', '0'), row('99.0', '5')], [row('100.5', '7')], { prev: 10, id: 11 }),
    )
    const result = book.apply('update', update)
    expect(result).toMatchObject({
      ok: true,
      changed: { bids: [raw('100.0', '0'), raw('99.0', '5')], asks: [raw('100.5', '7')] },
    })
    expect(book.levels()).toEqual({
      bids: [raw('99.5', '2'), raw('99.0', '5')],
      asks: [raw('100.5', '7'), raw('101.0', '4')],
    })
  })

  it('同一档价格写法不同（"0.50" 与 "0.5"）算同一档，存最新的写法', () => {
    const book = createBook()
    book.apply('snapshot', message([row('0.50', '1')], [row('0.60', '1')], { prev: -1, id: 1 }))
    book.apply('update', message([row('0.5', '2')], [], { prev: 1, id: 2 }))
    expect(book.levels().bids).toEqual([raw('0.5', '2')])
  })

  it('序号接得上才应用；prevSeqId 对不上是断档，订单簿清空等重订', () => {
    const { book } = snapshot()
    const result = book.apply('update', message([row('100.0', '9')], [], { prev: 12, id: 13 }))
    expect(result).toMatchObject({ ok: false, reason: 'gap' })
    expect(book.levels()).toEqual({ bids: [], asks: [] })
    // 清空之后再来增量，是「没有整本」。
    expect(book.apply('update', message([], [], { prev: 13, id: 14 }))).toMatchObject({ ok: false, reason: 'orphan' })
  })

  it('seqId 比 prevSeqId 小（序号重置）按断档处理', () => {
    const { book } = snapshot()
    expect(book.apply('update', message([], [], { prev: 10, id: 3 }))).toMatchObject({ ok: false, reason: 'gap' })
  })

  it('没带序号的增量保守按断档处理', () => {
    const { book } = snapshot()
    expect(book.apply('update', { bids: [], asks: [], ts: '1' })).toMatchObject({ ok: false, reason: 'gap' })
  })

  it('空增量（心跳，prevSeqId == seqId）接得上就行，序号不动', () => {
    const { book } = snapshot()
    const result = book.apply('update', sealed(book, 'update', message([], [], { prev: 10, id: 10 })))
    expect(result).toMatchObject({ ok: true, changed: { bids: [], asks: [] } })
    expect(book.apply('update', message([row('99.0', '1')], [], { prev: 9, id: 11 }))).toMatchObject({
      ok: false,
      reason: 'gap',
    })
  })

  it('校验和不符：整本重订，订单簿清空，不留一本对不上的', () => {
    const { book, data } = snapshot()
    expect(data.checksum).toBeTypeOf('number')
    const bad = { ...sealed(book, 'update', message([row('99.0', '5')], [], { prev: 10, id: 11 })) }
    bad.checksum = (bad.checksum ?? 0) + 1
    expect(book.apply('update', bad)).toMatchObject({ ok: false, reason: 'checksum' })
    expect(book.levels()).toEqual({ bids: [], asks: [] })
  })

  it('整本的校验和不符一样拒绝', () => {
    const book = createBook()
    const data = message([row('100', '1')], [row('101', '1')], { prev: -1, id: 1 }, 12345)
    expect(book.apply('snapshot', data)).toMatchObject({ ok: false, reason: 'checksum' })
  })

  it('没有整本就来增量：orphan', () => {
    expect(createBook().apply('update', message([], [], { prev: 1, id: 2 }))).toMatchObject({
      ok: false,
      reason: 'orphan',
    })
  })

  it('一档不是数：malformed，不留半本', () => {
    const book = createBook()
    expect(book.apply('snapshot', message([row('abc', '1')], [], { prev: -1, id: 1 }))).toMatchObject({
      ok: false,
      reason: 'malformed',
    })
    expect(book.levels()).toEqual({ bids: [], asks: [] })
  })

  it('再来一本整本就是重置：老档不留', () => {
    const { book } = snapshot()
    book.apply('snapshot', message([row('50', '1')], [row('51', '1')], { prev: -1, id: 99 }))
    expect(book.levels()).toEqual({ bids: [raw('50', '1')], asks: [raw('51', '1')] })
  })
})
