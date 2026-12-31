// SPDX-License-Identifier: AGPL-3.0-only
import {
  amendPlan,
  cancelPlan,
  confirmPlan,
  matchedHolding,
  matchedTargets,
  fundLocks,
  sellLock,
  runPlan,
  type MatchingPlan,
} from './portfolio-matching'

export type SimCommand =
  | { action: 'next' | 'all' }
  | { action: 'cancel'; id?: number }
  | { action: 'amend'; id: number; price: string }
function apply(plan: MatchingPlan, cmd: SimCommand): MatchingPlan {
  switch (cmd.action) {
    case 'next':
      return runPlan(plan, true)
    case 'all':
      return runPlan(plan, false)
    case 'cancel':
      return cancelPlan(plan, cmd.id)
    case 'amend':
      return amendPlan(plan, cmd.id, cmd.price)
  }
}

function checkpoint(plan: MatchingPlan) {
  return JSON.stringify([
    plan.orders,
    plan.fills,
    [...plan.books],
    fundLocks(plan),
    plan.orders.map((o) => [matchedHolding(o), sellLock(o)]),
    matchedTargets(plan),
  ])
}

// 只保存本次模拟会话的序号、动作和限价。账户、资金、标的与盘口都只在本机副本内。
// 重连从锁定的首帧重放命令，不对旧余额重复应用回报。回读失败或核对不符均保持断开。
export function openSimulation(
  seed: MatchingPlan,
  store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  key: string,
) {
  const confirmed = confirmPlan(seed)
  if (!seed.ready || seed.confirmed || !confirmed.confirmed || seed.fills.length) return null
  let plan = confirmed
  let connected = true
  const commands: SimCommand[] = []
  const save = () => {
    store.setItem(key, JSON.stringify(commands))
  }
  save()
  return {
    current: () => plan,
    dispatch(cmd: SimCommand) {
      if (!connected) return false
      const next = apply(plan, cmd)
      if (next === plan || checkpoint(next) === checkpoint(plan)) return false
      commands.push({ ...cmd })
      try {
        save()
      } catch {
        commands.pop()
        return false
      }
      plan = next
      return true
    },
    disconnect() {
      connected = false
    },
    reconnect() {
      if (connected) return false
      try {
        const journal = store.getItem(key)
        if (journal !== JSON.stringify(commands)) return false
        const replayed = (JSON.parse(journal!) as SimCommand[]).reduce(apply, confirmed)
        if (checkpoint(replayed) !== checkpoint(plan)) return false
        plan = replayed
        connected = true
        return true
      } catch {
        return false
      }
    },
    dispose() {
      connected = false
      store.removeItem(key)
    },
  }
}
