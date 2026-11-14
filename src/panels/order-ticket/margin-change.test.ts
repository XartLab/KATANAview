// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { PERP, tradingEnv, type TradingEnv } from '../../execution/test-env'
import { applyMarginChange, onMarginChanged } from './margin-change'

// 面板改杠杆与保证金模式（#1043）：真网关、真执行客户端（内存链路）。面板显示的值是服务里的值（margin.setting），
// 所以「被拒时面板显示不变」就是被拒以后重读到的设置没变，原因是网关的说明。

let env: TradingEnv
afterEach(() => env.dispose())

const read = async (account: string) => {
  const asked = await env.client.margin.setting(account, PERP)
  if (!asked.ok || !('setting' in asked) || !asked.setting) throw new Error('读不到保证金设置')
  return asked.setting
}

describe('applyMarginChange', () => {
  it('改完（成功或被拒）通知别的面板重读这个账户这个品种', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '100000' })
    const before = await read(account)
    const seen: string[] = []
    const off = onMarginChanged((changed, ref) => seen.push(`${changed}|${ref}`))
    await applyMarginChange(
      env.client,
      account,
      PERP,
      { mode: before.mode, leverage: before.leverage },
      { mode: before.mode, leverage: before.leverage / 2 },
    )
    off()
    expect(seen).toEqual([`${account}|${PERP}`])
  })

  it('杠杆从默认改到 10x：网关里的设置变了，估算按新杠杆算（所需保证金翻倍）', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '100000' })
    const before = await read(account)
    const request = { account, instrument: PERP, side: 'buy' as const, type: 'limit' as const, qty: '1', price: '1000' }
    const marginAt = async () => {
      const estimated = await env.client.margin.estimate(request)
      if (!estimated.ok || !('estimate' in estimated)) throw new Error('估不出')
      return Number(estimated.estimate.initialMargin)
    }
    const wide = await marginAt()
    const result = await applyMarginChange(
      env.client,
      account,
      PERP,
      { mode: before.mode, leverage: before.leverage },
      { mode: before.mode, leverage: before.leverage / 2 },
    )
    await env.settle()
    expect(result).toEqual({ ok: true })
    expect((await read(account)).leverage).toBe(before.leverage / 2)
    expect(await marginAt()).toBeCloseTo(wide * 2, 8)
  })

  it('网关拒绝（杠杆超过最大）：返回网关的原因，服务里的杠杆不变', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '100000' })
    const before = await read(account)
    const result = await applyMarginChange(
      env.client,
      account,
      PERP,
      { mode: before.mode, leverage: before.leverage },
      { mode: before.mode, leverage: before.maxLeverage + 1 },
    )
    await env.settle()
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.message).toContain(`1 到 ${before.maxLeverage}`)
    expect((await read(account)).leverage).toBe(before.leverage)
  })

  it('交易锁着，加杠杆被拒：写原因，杠杆不变', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '100000' })
    const before = await read(account)
    await env.client.setLocked(true)
    await env.settle()
    const result = await applyMarginChange(
      env.client,
      account,
      PERP,
      { mode: before.mode, leverage: before.leverage },
      { mode: before.mode, leverage: before.leverage + 1 },
    )
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('锁') })
    expect((await read(account)).leverage).toBe(before.leverage)
  })

  it('改模式被拒就不再改杠杆：先模式后杠杆，第一个被拒就停', async () => {
    env = await tradingEnv()
    const account = await env.openReplay({ initialCash: '100000' })
    const before = await read(account)
    const calls: string[] = []
    const result = await applyMarginChange(
      {
        setMarginMode: () => (calls.push('mode'), Promise.resolve({ ok: false, code: 'position', message: '有持仓' })),
        setLeverage: () => (calls.push('leverage'), Promise.resolve({ ok: true })),
      },
      account,
      PERP,
      { mode: 'cross', leverage: before.leverage },
      { mode: 'isolated', leverage: before.leverage - 1 },
    )
    expect(result).toEqual({ ok: false, message: '有持仓' })
    expect(calls).toEqual(['mode'])
  })
})
