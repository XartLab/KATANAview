// SPDX-License-Identifier: AGPL-3.0-only
// 一张台账委托在币安可能先后是几张单：币安只有合约的限价单能原地改，别的改价要换一张新的，换出来的客户端号是「原号-序号」。
// 对外始终是原来那个号，几张里只认最新的一张；条件单触发以后下出来的单也认回条件单的号。
import { isOurs } from './mapping.ts'

const REVISED = /^(k[A-Za-z0-9]{8,31})-(\d{1,3})$/
const split = (clientId: string): { base: string; turn: number } => {
  const found = REVISED.exec(clientId)
  return found ? { base: found[1]!, turn: Number(found[2]) } : { base: clientId, turn: 0 }
}
const join = (base: string, turn: number) => (turn === 0 ? base : `${base}-${turn}`)

export type ClientIds = ReturnType<typeof createClientIds>

export function createClientIds() {
  /** 原号 → 现在是第几张。 */
  const turns = new Map<string, number>()
  /** 触发出来的委托（品种/委托号）→ 条件单的号。 */
  const triggered = new Map<string, string>()
  /** 正在换单的：中途读到的账户还说不准现在是哪张。 */
  const busy = new Set<string>()

  return {
    baseOf: (clientId: string) => split(clientId).base,
    /** 现在挂着的那张的号。 */
    current: (base: string) => join(base, turns.get(base) ?? 0),
    /** 换一张新的：先占下号，后面到的旧单的回报就不会当成这张委托结束了；没换成退回去。 */
    next(base: string) {
      const before = turns.get(base) ?? 0
      turns.set(base, before + 1)
      busy.add(base)
      return {
        clientId: join(base, before + 1),
        undo: () => void turns.set(base, before),
        done: () => void busy.delete(base),
      }
    },
    /** 正在换单：现在是哪张还说不准。 */
    busy: (base: string) => busy.has(base),
    /** 换过新的、却还挂着的旧单：台账不认它，要撤掉。 */
    leftover(clientId: string) {
      const { base, turn } = split(clientId)
      return isOurs(base) && !busy.has(base) && turn < (turns.get(base) ?? 0)
    },
    /** 见到一张单：它比记着的新就跟上。 */
    seen(clientId: string) {
      const { base, turn } = split(clientId)
      if (isOurs(base) && turn > (turns.get(base) ?? 0)) turns.set(base, turn)
    },
    /** 从账户读回来的全部号：每张委托现在是其中最新的那张（换单没回话时，靠它知道换成了没有）。 */
    sync(clientIds: readonly string[]) {
      const latest = new Map<string, number>()
      for (const { base, turn } of clientIds.map(split))
        if (isOurs(base)) latest.set(base, Math.max(turn, latest.get(base) ?? 0))
      for (const [base, turn] of latest) if (!busy.has(base)) turns.set(base, turn)
    },
    /** 被换掉的旧单：它的结束不是这张委托的结束。成交过的不算——那是真的成交了。 */
    replaced(clientId: string, filled: number) {
      const { base, turn } = split(clientId)
      return filled === 0 && turn < (turns.get(base) ?? 0)
    },
    /** 旧单在被换掉以前先成交了，新的那张多出来。 */
    surplus(clientId: string, filled: number): string | null {
      const { base, turn } = split(clientId)
      const now = turns.get(base) ?? 0
      return isOurs(base) && filled > 0 && turn < now ? join(base, now) : null
    },
    link: (orderId: string, clientAlgoId: string) => void triggered.set(orderId, clientAlgoId),
    /** 这张委托的客户端号：触发出来的用条件单的。 */
    raw: (orderId: string, clientId: string) => triggered.get(orderId) ?? clientId,
    linked: (orderId: string) => triggered.has(orderId),
  }
}
