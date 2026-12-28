// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parseServerFrame } from './link.ts'
import {
  CAPABILITY_IDS,
  OPS,
  opAllows,
  PROTOCOL_VERSION,
  SUBPROTOCOL,
  clientFrameSchema,
  hasCapability,
  replayClockSchema,
  sourceInfoSchema,
  type OpInput,
  type OpName,
} from './protocol.ts'
import { createHarness, SIM1, sourceInfo } from './test-support.ts'

describe('参数校验', () => {
  it('limit：null 还原成 Infinity，负数、多余字段、NaN 都拒绝', () => {
    const params = OPS['bars.get'].params
    const base = { source: 'sim', symbol: SIM1, interval: 'M1' }
    expect(params.parse({ ...base, limit: null })).toMatchObject({ limit: Infinity })
    expect(params.parse({ ...base, limit: 5 })).toMatchObject({ limit: 5 })
    expect(params.safeParse({ ...base, limit: -1 }).success).toBe(false)
    expect(params.safeParse({ ...base, limit: Number.NaN }).success).toBe(false)
    expect(params.safeParse({ ...base, limit: 1, extra: 1 }).success).toBe(false)
    expect(params.safeParse({ ...base }).success).toBe(false)
  })

  it('子协议名带版本号', () => {
    expect(SUBPROTOCOL).toBe(`katana.v${PROTOCOL_VERSION}`)
  })

  it('客户端帧是严格的：多一个字段、缺 id、不认识的类型都不过', () => {
    expect(clientFrameSchema.safeParse({ type: 'open', id: '1', op: 'bars.get', params: {} }).success).toBe(true)
    expect(clientFrameSchema.safeParse({ type: 'close', id: '1' }).success).toBe(true)
    expect(clientFrameSchema.safeParse({ type: 'ping' }).success).toBe(true)
    expect(clientFrameSchema.safeParse({ type: 'ping', extra: 1 }).success).toBe(false)
    expect(clientFrameSchema.safeParse({ type: 'close' }).success).toBe(false)
    expect(clientFrameSchema.safeParse({ type: 'auth', ticket: 'x' }).success).toBe(false)
  })

  it('回放时钟参数：严格，步长与速度必须是正数，rev 是非负整数', () => {
    const ok = { session: 1, rev: 0, step: 1000, speed: 1, playing: true, wall: 1, time: 1 }
    expect(replayClockSchema.safeParse(ok).success).toBe(true)
    expect(replayClockSchema.safeParse({ ...ok, step: 0 }).success).toBe(false)
    expect(replayClockSchema.safeParse({ ...ok, rev: -1 }).success).toBe(false)
    expect(replayClockSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false)
  })

  it('数据源声明：不认识的能力键丢掉、数据源照收（加能力键不升协议版本）；没写的能力就是没有', () => {
    const info = sourceInfo(['depth'])
    expect(sourceInfoSchema.parse(JSON.parse(JSON.stringify(info)))).toEqual(info)
    const newer = sourceInfoSchema.parse({ ...info, capabilities: { ...info.capabilities, nothing: { ok: true } } })
    expect(newer.capabilities).toEqual(info.capabilities)
    expect(sourceInfoSchema.safeParse({ ...info, capabilities: { bars: { ok: 'yes' } } }).success).toBe(false)
    expect(hasCapability(info, 'bars')).toBe(true)
    expect(hasCapability(info, 'depth')).toBe(false)
    expect(hasCapability({ ...info, capabilities: {} }, 'bars')).toBe(false)
  })
})

describe('服务发来的帧（前端一侧宽松地读）', () => {
  it('认得的帧读出来；不认识的类型、缺字段、不是 JSON 都忽略', () => {
    expect(parseServerFrame('{"type":"done","id":"1"}')).toEqual({ type: 'done', id: '1' })
    expect(parseServerFrame('{"type":"status","id":"1","live":false,"message":"断了"}')).toEqual({
      type: 'status',
      id: '1',
      live: false,
      message: '断了',
    })
    expect(parseServerFrame('{"type":"from-the-future","id":"1"}')).toBeNull()
    expect(parseServerFrame('{"type":"data"}')).toBeNull()
    expect(parseServerFrame('not json')).toBeNull()
    expect(parseServerFrame('null')).toBeNull()
  })

  it('error 帧的 upstream（交易所码、HTTP 状态）读出来；形状不对丢掉（#1670）', () => {
    const frame = (upstream: string) =>
      `{"type":"error","id":"1","code":"source_error","message":"m","upstream":${upstream}}`
    expect(parseServerFrame(frame('{"code":"http:451","status":451}'))).toMatchObject({
      upstream: { code: 'http:451', status: 451 },
    })
    expect(parseServerFrame(frame('{"code":"50105"}'))).toMatchObject({ upstream: { code: '50105' } })
    for (const bad of ['{}', '{"status":"451"}', '"451"', 'null'])
      expect(parseServerFrame(frame(bad))).not.toHaveProperty('upstream')
  })

  it('不认识的错误代码当 internal，不认识的原因代码丢掉原因：以后服务加了代码，旧界面照样结束这条通道', () => {
    const known =
      '{"type":"error","id":"1","code":"unsupported","message":"m","reason":{"code":"tier_insufficient","text":"t"}}'
    expect(parseServerFrame(known)).toMatchObject({ code: 'unsupported', reason: { code: 'tier_insufficient' } })
    const future =
      '{"type":"error","id":"1","code":"quota_exceeded","message":"m","reason":{"code":"new_reason","text":"t"}}'
    const frame = parseServerFrame(future)
    expect(frame).toMatchObject({ type: 'error', code: 'internal' })
    expect(frame).not.toHaveProperty('reason')
  })
})

describe('op 表', () => {
  // 每个 op 的最小合法参数；Record<OpName, …> 保证加了 op 这里不写就编译不过。
  const minimal: { [Op in OpName]: OpInput<Op> } = {
    'sources.watch': {},
    'replay.set': { session: 1, rev: 1, step: 1000, speed: 1, playing: false, wall: 0, time: 0 },
    'replay.seen': { session: 1, time: 0 },
    'replay.end': { session: 1 },
    'directory.get': { source: 'sim' },
    'quotes.subscribe': { source: 'sim', refs: [SIM1] },
    'bars.get': { source: 'sim', symbol: SIM1, interval: 'M1', limit: 1 },
    'query.get': { source: 'sim', dataset: 'sim.movers', params: {} },
    'bars.subscribe': { source: 'sim', symbol: SIM1, interval: 'M1' },
    'trades.get': { source: 'sim', symbol: SIM1, limit: 1 },
    'trades.subscribe': { source: 'sim', symbol: SIM1 },
    'liquidations.get': { source: 'sim', symbol: SIM1, limit: 1 },
    'liquidations.subscribe': { source: 'sim', symbol: SIM1 },
    'orders.get': { source: 'sim', symbol: SIM1, limit: 1 },
    'orders.subscribe': { source: 'sim', symbol: SIM1 },
    'depth.subscribe': { source: 'sim', symbol: SIM1 },
    'depth.history': { source: 'sim', symbol: SIM1, start: 0, end: 0, step: 1000 },
    'volumeAtPrice.get': { source: 'sim', symbol: SIM1, start: 0, end: 0 },
    'account.watch': { source: 'sim' },
    'historyCache.get': {},
    'historyCache.clear': {},
    'tradeArchive.get': {},
    'tradeArchive.set': { instruments: ['BTCUSDT-PERP.OKX'], days: 30, capBytes: 2_000_000_000 },
    'tradeCoverage.get': { source: 'okx', symbol: 'BTCUSDT-PERP.OKX', start: 0, end: 1 },
    'tradeBars.get': { source: 'okx', symbol: 'BTCUSDT-PERP.OKX', ms: 300_000, tickSize: 0.1, start: 0 },
    'derivatives.watch': { symbols: [] },
  }

  it('表里每个 op 的最小参数都过校验，服务那边每个 op 都有实现（没有实现是 internal）', async () => {
    const h = createHarness()
    for (const name of Object.keys(OPS) as OpName[]) {
      expect(OPS[name].params.safeParse(minimal[name]).success, name).toBe(true)
      const errors: string[] = []
      const channel = h.transport.link.open(name, minimal[name], {
        data: () => {},
        status: () => {},
        done: () => {},
        error: (error) => errors.push(error.code),
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      channel.close()
      expect(
        errors.filter((code) => code === 'internal'),
        name,
      ).toEqual([])
    }
    await h.transport.flush()
  })

  it('本机存的历史的管理只给界面，Agent 调不了', () => {
    for (const op of [
      'historyCache.get',
      'historyCache.clear',
      'tradeArchive.get',
      'tradeArchive.set',
      'derivatives.watch',
    ] as const) {
      expect(opAllows('ui', op), op).toBe(true)
      expect(opAllows('agent', op), op).toBe(false)
    }
  })

  it('每个带能力的 op，能力 id 都在能力表里', () => {
    for (const def of Object.values(OPS)) if (def.capability !== null) expect(CAPABILITY_IDS).toContain(def.capability)
  })
})
