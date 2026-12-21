// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { currentReplay, nextSession, replayTime, setReplay, startReplay } from '../../../connections/sources/replay'
import { tradingEnv, type TradingEnv } from '../../../execution/test-env'
import type { PanelHost } from '../../kit/host'
import { resolveSettings } from '../../kit/config'
import type { PanelContext } from '../../kit/types'
import { chartSpec } from '../spec'
import { setMode } from '../../kit/replay/replay-mode'
import { continueReplay, exitReplay, jumpToRealtime, startTemplate, templateOf } from './replay-session'

// 回放交易跟回放控制条的接线（决策记录 0029）：退出回放只是暂停（账户留着、之后能继续），跳回实时结束这次回放交易；继续回放时顺带接上同一个起点的暂停账户。
// 回放时钟用真的 connections/replay.ts（控制条用的就是它）；回放账户在服务里（内存里的交易主机），
// 页面把回放时钟同步给服务的那一步（service-sources.ts 的 replay.set）在这里用 env.followReplay() 经同一条链路发；撮合的来源不放逐笔（这里只看账户的状态）。

const SYMBOL = 'PERP@t'
const START = Date.UTC(2026, 0, 5, 10)
const STEP = 60_000

let env: TradingEnv | null = null
let unsubscribe: (() => void) | null = null

async function setup() {
  env = await tradingEnv({
    specs: {
      [SYMBOL]: {
        ref: SYMBOL,
        kind: 'linear',
        base: 'P',
        quote: 'USDT',
        tickSize: '1',
        contractSize: '1',
        qtyStep: '0',
      },
    },
  })
  const { client: execution, ledger, settle } = env
  // 页面把回放时钟同步给服务的那一步（replay.set / replay.end，和命令同一条链路、同样先进先出）
  unsubscribe = env.followReplay()
  const dispatched: unknown[] = []
  const ctx = {
    instance: { id: 'chart-1', symbol: SYMBOL },
    settings: resolveSettings(chartSpec, {}),
    dispatch: (action: unknown) => {
      dispatched.push(action)
      return { ok: true }
    },
  } as unknown as PanelContext
  const host = {
    execution,
    store: { get: () => ({ workspace: { workspaces: [] } }) },
    panelAction: () => ({ ok: true }),
  } as unknown as PanelHost
  const begin = async (start = START, time = start) => {
    setMode({ owner: 'chart-1', scope: 'single', step: STEP, speed: 1, pick: false, peers: [] })
    setReplay(
      startReplay(
        { session: nextSession(), scope: 'single', owner: 'chart-1', start, step: STEP, speed: 1, time },
        Date.now(),
      ),
    )
    await settle()
  }
  const open = async () => {
    const opened = await execution.openReplayAccount({ name: '回放', currency: 'USDT', instrument: SYMBOL })
    await settle()
    return opened
  }
  return { ledger, execution, ctx, host, dispatched, begin, open, settle }
}

afterEach(() => {
  unsubscribe?.()
  unsubscribe = null
  setReplay(null)
  setMode(null)
  env?.dispose()
  env = null
})

describe('回放交易与回放控制条', () => {
  it('退出回放只是暂停：账户留着，下次继续回放时（同一个起点）顺带接上', async () => {
    const { execution, ctx, host, dispatched, begin, open, settle } = await setup()
    await begin()
    const opened = await open()
    expect(opened.ok).toBe(true)
    await execution.place({
      account: opened.ok ? opened.id! : '',
      instrument: SYMBOL,
      side: 'buy',
      type: 'limit',
      qty: '1',
      price: '90',
    })

    exitReplay(ctx)
    await settle()
    expect(execution.replayAccount()).toBeUndefined()
    expect(execution.pausedReplayAccounts()).toHaveLength(1)
    const save = (
      dispatched.find(
        (a) => (a as { type: string }).type === 'replaySession' && (a as { session: unknown }).session,
      ) as {
        session: Parameters<typeof continueReplay>[2]
      }
    ).session

    continueReplay(ctx, host, save)
    await settle()
    expect(execution.replayAccount()?.id).toBe(opened.ok ? opened.id : '')
    expect(execution.pausedReplayAccounts()).toEqual([])
  })

  it('起点不同的暂停账户不自动接，留在暂停列表里让用户自己选', async () => {
    const { execution, ctx, host, begin, open, settle } = await setup()
    await begin()
    await open()
    exitReplay(ctx)
    await settle()
    continueReplay(ctx, host, {
      scope: 'single',
      symbol: SYMBOL,
      timeframe: 'M5',
      start: START + STEP * 100,
      time: START + STEP * 100,
      step: null,
      speed: 1,
      peers: [],
    })
    await settle()
    expect(execution.replayAccount()).toBeUndefined()
    expect(execution.pausedReplayAccounts()).toHaveLength(1)
  })

  it('跳回实时：结束这次回放交易、撤掉挂单，不能再继续；没成交过就不弹结果', async () => {
    const { execution, ctx, host, ledger, begin, open, settle } = await setup()
    await begin()
    const opened = await open()
    const account = opened.ok ? opened.id! : ''
    await execution.place({ account, instrument: SYMBOL, side: 'buy', type: 'limit', qty: '1', price: '90' })
    jumpToRealtime(ctx, host)
    await settle()
    expect(currentReplay()).toBeNull()
    expect(execution.store.state.ended).toBeNull()
    expect(execution.pausedReplayAccounts()).toEqual([])
    const row = (ledger.query({ kind: 'accounts' }) as { replay: { endedAt: number | null } }[])[0]
    expect(row.replay.endedAt).not.toBeNull()
    expect((ledger.query({ kind: 'orders' }) as { state: string }[]).map((o) => o.state)).toEqual(['canceled'])
  })

  it('回放模板：存的是起点不是看到哪；从模板开是新的一段，从起点开始、暂停着，原来的回放账户变成暂停着的', async () => {
    const { execution, ctx, host, dispatched, begin, open, settle } = await setup()
    await begin(START, START + STEP * 30)
    await open()
    const template = templateOf(ctx, '急跌')
    expect(template).toMatchObject({ name: '急跌', symbol: SYMBOL, start: START, step: STEP, speed: 1 })
    expect(template).not.toHaveProperty('time')
    const before = currentReplay()!.session

    startTemplate(ctx, host, { ...template!, speed: 10 })
    await settle()
    const replay = currentReplay()!
    expect(replay.session).not.toBe(before)
    expect(replay.start).toBe(START)
    expect(replayTime(replay, Date.now())).toBe(START)
    expect(replay.playing).toBe(false)
    expect(replay.speed).toBe(10)
    expect(execution.replayAccount()).toBeUndefined()
    expect(execution.pausedReplayAccounts()).toHaveLength(1)
    expect(dispatched).toContainEqual({ type: 'replaySession', session: null })
  })

  it('没在回放（或回放不是这张图发起的）存不了模板', async () => {
    const { ctx } = await setup()
    expect(templateOf(ctx, '空')).toBeNull()
  })
})
