// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 测试夹具里的报错文字，只有跑测试的人看 */
// 止盈止损的随机测试（Hegel 状态机）：同一套动作和性质，跑在假币安、假 OKX、模拟盘三个场子上（trading/exits.hegel.test.ts）。
// 模型只记「用户要的是什么」：仓位多大、哪些价位上该有止损止盈。交易所上实际挂着什么、台账怎么记，都拿来跟它比。
import * as hegel from '@hegeldev/hegel'
import * as gs from '@hegeldev/hegel/generators'

export type Side = 'buy' | 'sell'
export type Leg = 'stopLoss' | 'takeProfit'
export type Exits = { stopLoss?: number; takeProfit?: number }
/** 一条保护（同一张交易所单带两条腿的，算两条）。 */
export type Guard = { leg: Leg; price: number; qty: number; side: Side; reduceOnly: boolean }
type Reply = { ok: boolean; message?: unknown; partial?: unknown }

/** 一个场子：数量都按手算（一手是多少币由场子定）。 */
export type World = {
  /** 市价开、加 qty 手；exits 是随单带的止盈止损。 */
  enter(side: Side, qty: number, exits: Exits): Promise<Reply>
  /** 挂一张不会马上成交的限价开仓单。 */
  rest(side: Side, qty: number, exits: Exits): Promise<Reply>
  /** 平掉 qty 手；whole 是点「平仓」全平（界面上部分平仓只收小于仓位的数量，全平不带数量）。 */
  reduce(qty: number, whole: boolean): Promise<Reply>
  protect(change: { stopLoss?: number | null; takeProfit?: number | null }): Promise<Reply>
  /** 直接撤台账里这条保护单。 */
  cancel(id: string): Promise<Reply>
  /**
   * 挂一张限价开仓单，先成交 first 手；带了止盈的，止盈接着把这些平掉；再成交剩下的（#3618）。
   * 不能照吩咐一笔笔成交的场子不给。
   */
  piecewise?(side: Side, qty: number, first: number, exits: Exits): Promise<Reply>
  /** 直接改台账里这张止盈的价；lose 是交易所照办了、回话丢了，refuse 是请求没送到（#3619）。 */
  amend?(id: string, price: number, fault?: 'lose' | 'refuse'): Promise<Reply>
  /** 接下来撤止盈的头几次都没送到（#3620）。 */
  dropCancels?(): void
  /** 断线再连上；没有连接的场子不给。 */
  reconnect?(): Promise<void>
  estop(): Promise<unknown>
  /** 把行情推到这个价；交易所不会自己按价触发的场子不给。 */
  moveTo?(price: number): void
  /** 交易所上的实际情况。position 多为正、空为负；opening 是还挂着的会加仓的单。 */
  venue(): { position: number; guards: Guard[]; opening: number }
  /** 台账里记的；没成交的入场单带的腿不算（还没生效）。 */
  ledger(): { position: number; guards: (Guard & { id: string })[] }
  stop(): Promise<void> | void
}

type Wanted = { leg: Leg; price: number }
type State = {
  world: World
  side: Side
  position: number
  wanted: Wanted[]
  /** 还挂着几张开仓单；点平仓、急停都会把它们撤光。 */
  resting: number
  halted: boolean
  /** 每一步做了什么、回了什么，失败时一起打出来。 */
  steps: string[]
}

// 假交易所就在本机，一个来回几毫秒；等这么久还没对上就当对不上了。
const SETTLE_MS = 1500
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const keyOf = (guards: readonly Wanted[], leg?: Leg) =>
  guards
    .filter((item) => !leg || item.leg === leg)
    .map((item) => `${item.leg}@${item.price}`)
    .toSorted()
const missing = (from: readonly string[], all: readonly string[]) => {
  const rest = [...all]
  return from.filter((item) => {
    const at = rest.indexOf(item)
    if (at >= 0) rest.splice(at, 1)
    return at < 0
  })
}

/** 性质：每条返回说不通的地方，空串是没问题。 */
const LAWS: Record<string, (state: State) => string> = {
  没去掉的保护都还在交易所上: ({ world, wanted }) => missing(keyOf(wanted), keyOf(world.venue().guards)).join(),
  交易所上没有多出来的保护单: ({ world, wanted }) => missing(keyOf(world.venue().guards), keyOf(wanted)).join(),
  台账与交易所一致: ({ world }) => {
    const line = ({ position, guards }: { position: number; guards: Guard[] }) =>
      `仓位 ${position}；${guards
        .map((item) => `${item.leg}@${item.price}×${item.qty}`)
        .toSorted()
        .join(' ')}`
    const [ledger, venue] = [line(world.ledger()), line(world.venue())]
    return ledger === venue ? '' : `台账 ${ledger}，交易所 ${venue}`
  },
  仓位是照吩咐来的: ({ world, side, position }) => {
    const held = world.venue().position
    return held === (side === 'buy' ? position : -position) ? '' : `交易所 ${held}，该是 ${side} ${position}`
  },
  保护单只会平仓: ({ world }) => {
    const { position, guards } = world.venue()
    return guards
      .filter((item) => (item.side === 'sell') !== position > 0 || (!item.reduceOnly && item.qty > Math.abs(position)))
      .map((item) => `仓位 ${position} 时挂着 ${item.side} ${item.leg}@${item.price}×${item.qty}`)
      .join()
  },
  会开仓的挂单只剩用户留着的: ({ world, resting }) => {
    const { opening } = world.venue()
    return opening === resting ? '' : `交易所还挂着 ${opening} 张，该剩 ${resting} 张`
  },
}
const broken = (state: State) => Object.values(LAWS).some((law) => law(state) !== '')

/** 等回报都落定：所有性质都成立就往下走，到点还不成立的由 invariants 报。 */
async function settle(state: State) {
  const end = Date.now() + SETTLE_MS
  while (broken(state) && Date.now() < end) await sleep(3)
}

const prices = (side: Side, leg: Leg) => {
  // 现价一直是 60000；止损、止盈各在它两边，整千
  const below = (side === 'buy') === (leg === 'stopLoss')
  return gs.integers({ minValue: 1, maxValue: 9 }).map((n) => (below ? 60_000 - n * 1000 : 60_000 + n * 1000))
}
const lots = (maxValue: number) => gs.integers({ minValue: 1, maxValue })
const LEGS: readonly Leg[] = ['stopLoss', 'takeProfit']

function drawExits(tc: hegel.TestCase, side: Side): Exits {
  const exits: Exits = {}
  for (const leg of LEGS) if (tc.draw(gs.booleans())) exits[leg] = tc.draw(prices(side, leg))
  return exits
}
const wantedOf = (exits: Exits): Wanted[] =>
  LEGS.flatMap((leg) => (exits[leg] === undefined ? [] : [{ leg, price: exits[leg] }]))

async function step(state: State, what: string, run: () => Promise<Reply>, then: () => void) {
  const reply = await run()
  state.steps.push(`${what} → ${reply.ok ? '成功' : `没成：${JSON.stringify(reply.message)}`}`)
  if (reply.ok) then()
  await settle(state)
}

const RULES: Record<string, (tc: hegel.TestCase, state: State) => Promise<void>> = {
  async 开仓或加仓(tc, state) {
    tc.assume(!state.halted)
    if (state.position === 0) state.side = tc.draw(gs.sampledFrom(['buy', 'sell'] as const))
    const qty = tc.draw(lots(3))
    const exits = drawExits(tc, state.side)
    await step(
      state,
      `市价 ${state.side} ${qty} ${JSON.stringify(exits)}`,
      () => state.world.enter(state.side, qty, exits),
      () => {
        state.position += qty
        state.wanted.push(...wantedOf(exits))
      },
    )
  },
  async 挂一张开仓单(tc, state) {
    tc.assume(!state.halted)
    const side = tc.draw(gs.sampledFrom(['buy', 'sell'] as const))
    const qty = tc.draw(lots(3))
    const exits = drawExits(tc, side)
    await step(
      state,
      `限价 ${side} ${qty} ${JSON.stringify(exits)}`,
      () => state.world.rest(side, qty, exits),
      () => {
        state.resting += 1
      },
    )
  },
  async 分笔成交(tc, state) {
    tc.assume(!state.halted && state.world.piecewise !== undefined)
    if (state.position === 0) state.side = tc.draw(gs.sampledFrom(['buy', 'sell'] as const))
    const first = tc.draw(lots(2))
    const qty = first + tc.draw(lots(2))
    const exits = drawExits(tc, state.side)
    await step(
      state,
      `限价 ${state.side} ${qty}，先成交 ${first} ${JSON.stringify(exits)}`,
      () => state.world.piecewise!(state.side, qty, first, exits),
      () => {
        state.position += exits.takeProfit === undefined ? qty : qty - first
        state.wanted.push(...wantedOf(exits))
      },
    )
  },
  async 改止盈没成再改(tc, state) {
    const { world, wanted } = state
    const takes = world.ledger().guards.filter((item) => item.leg === 'takeProfit')
    tc.assume(world.amend !== undefined && takes.length === 1)
    const { id } = takes[0]!
    const old = wanted.find((item) => item.leg === 'takeProfit')!
    const [lost, next] = [tc.draw(prices(state.side, 'takeProfit')), tc.draw(prices(state.side, 'takeProfit'))]
    tc.assume(lost !== old.price && next !== lost && next !== old.price)
    const fault = tc.draw(gs.sampledFrom(['lose', 'refuse'] as const))
    await step(
      state,
      `改止盈 ${lost}（${fault === 'lose' ? '丢了回话' : '没送到'}）`,
      () => world.amend!(id, lost, fault),
      () => {
        if (fault === 'lose') old.price = lost
      },
    )
    // 查明以前拒是对的，查明以后一定要能改
    const end = Date.now() + 4000
    let reply = await world.amend!(id, next)
    while (!reply.ok && Date.now() < end) {
      await sleep(50)
      reply = await world.amend!(id, next)
    }
    state.steps.push(`再改止盈 ${next} → ${JSON.stringify(reply.message ?? '成功')}`)
    if (!reply.ok) throw new Error(`丢过一次回话，止盈再也改不了\n${state.steps.join('\n')}`)
    old.price = next
    await settle(state)
  },
  async 平仓(tc, state) {
    tc.assume(state.position > 0)
    const qty = tc.draw(lots(state.position))
    await step(
      state,
      `平 ${qty}`,
      () => state.world.reduce(qty, qty === state.position),
      () => {
        state.position -= qty
        if (state.position > 0) return
        state.wanted = []
        state.resting = 0
      },
    )
  },
  async 改止盈止损(tc, state) {
    tc.assume(state.position > 0)
    const change: { stopLoss?: number | null; takeProfit?: number | null } = {}
    for (const leg of LEGS) {
      const what = tc.draw(gs.sampledFrom(['不动', '设', '去掉'] as const))
      if (what === '设') change[leg] = tc.draw(prices(state.side, leg))
      if (what === '去掉') change[leg] = null
    }
    tc.assume(Object.keys(change).length > 0)
    await step(
      state,
      `改 ${JSON.stringify(change)}`,
      () => state.world.protect(change),
      () => {
        for (const leg of LEGS) {
          const value = change[leg]
          if (value === undefined) continue
          state.wanted = state.wanted.filter((item) => item.leg !== leg)
          if (value !== null) state.wanted.push({ leg, price: value })
        }
      },
    )
  },
  async 直接撤一条腿(tc, state) {
    const guards = state.world.ledger().guards.toSorted((a, b) => (a.leg + a.price < b.leg + b.price ? -1 : 1))
    tc.assume(guards.length > 0)
    const guard = guards[tc.draw(gs.integers({ minValue: 0, maxValue: guards.length - 1 }))]!
    await step(
      state,
      `撤 ${guard.leg}@${guard.price}`,
      () => state.world.cancel(guard.id),
      () => {
        const at = state.wanted.findIndex((item) => item.leg === guard.leg && item.price === guard.price)
        state.wanted.splice(at, 1)
      },
    )
  },
  async 断线重连(tc, state) {
    tc.assume(state.world.reconnect !== undefined)
    await state.world.reconnect!()
    state.steps.push('断线重连')
    await settle(state)
  },
  async 急停(tc, state) {
    tc.assume(!state.halted)
    await state.world.estop()
    state.halted = true
    state.resting = 0
    state.steps.push('急停')
    await settle(state)
  },
}

// 断线重连随时都能做、又最慢，急停以后只剩减仓：一样多地抽，步数全花在它们身上（实测一半是断线）。
const WEIGHTS: Record<string, number> = { 断线重连: 0.2, 急停: 0.2 }

/**
 * 收尾：行情穿过所有止损。止损加起来盖得住仓位的要平光，别的保护跟着撤；怎么样都不能打成反向仓。
 * 还有开仓挂单时不做：同一波行情会让它们成交，分不清仓位是谁动的。
 */
async function trip(state: State) {
  const { world, side } = state
  const before = world.venue()
  const stops = before.guards.filter((item) => item.leg === 'stopLoss')
  if (!world.moveTo || before.opening > 0 || stops.length === 0) return
  const covered = stops.reduce((sum, item) => sum + item.qty, 0) >= Math.abs(before.position)
  const dropped = world.dropCancels !== undefined && before.guards.length > stops.length
  if (dropped) world.dropCancels!()
  state.steps.push(`行情穿过所有止损${dropped ? '，撤止盈的请求丢了' : ''}`)
  world.moveTo(side === 'buy' ? 50_500 : 69_500)
  const problem = () => {
    const { position, guards } = world.venue()
    if (Math.sign(position) === -Math.sign(before.position)) return `反向开仓：${before.position} 变成 ${position}`
    // 急停锁着、又没人点平仓时，别的保护留到解锁再收（gateway.ts 的 sweepClosedExits：急停刚撤的入场单可能其实成交了）
    const left = state.halted ? 0 : guards.length
    if (covered && (position !== 0 || left > 0)) return `仓位 ${position}，还挂着 ${keyOf(guards).join()}`
    return world.ledger().position === position ? '' : `台账仓位 ${world.ledger().position}，交易所 ${position}`
  }
  const end = Date.now() + SETTLE_MS + (dropped ? 4000 : 0)
  while (problem() !== '' && Date.now() < end) await sleep(3)
  if (problem()) throw new Error(`止损触发以后：${problem()}\n${state.steps.join('\n')}`)
}

/** 在一个场子上跑一串随机动作，每一步之后查全部性质。 */
export async function exerciseExits(tc: hegel.TestCase, start: () => Promise<World>, stepCount: number) {
  const world = await start()
  const state: State = { world, side: 'buy', position: 0, wanted: [], resting: 0, halted: false, steps: [] }
  try {
    await hegel.stateful.runAsync(
      tc,
      {
        rules: Object.fromEntries(
          Object.entries(RULES).map(([name, apply]) => [name, { weight: WEIGHTS[name] ?? 1, apply }]),
        ),
        invariants: Object.fromEntries(
          Object.entries(LAWS).map(([name, law]) => [
            name,
            {
              alwaysCheck: true,
              check: () => {
                const problem = law(state)
                if (problem) throw new Error(`${name}：${problem}\n${state.steps.join('\n')}`)
              },
            },
          ]),
        ),
      },
      state,
      { stepCount },
    )
    await trip(state)
  } finally {
    await world.stop()
  }
}
