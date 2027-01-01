// SPDX-License-Identifier: AGPL-3.0-only
// 多账户层：一个连接一份账户管理器实例，这一层按连接 id 管它们，对外还是一个「账户管理器」的形状。各家通用：
// 交易所自己的管理器（只管「一次一个账户」那一套：会话、对账、重连、错误）原样用，每个实例只看得见保险箱里自己那一把密钥。
//
// 不退到别的账户：下单用的交易会话按 uid + 环境找（tradeSession(identity)），找不到是 null；台账的直连口子按台账账户号
// 里的 uid + 环境找。重复绑定（同 uid、同环境）保存时拒收，已经存重的第二个不打开账户通道。
import {
  applyAccountEvent,
  emptyAccountState,
  type AccountAlert,
  type AccountEvent,
  type AccountFeed,
  type AccountState,
} from '@katanaview/market/wire/account'
import type { Message, Text } from '@katanaview/market/wire/message'
import type { Capability } from '@katanaview/market/wire/protocol'
import type { DirectExchange } from '@katanaview/ledger'
import type { SecretVault } from '../secrets/vault.ts'
import type { ExchangeLedgerSink, ReportSource } from './account-sink.ts'

export type AccountIdentity = { uid: string; env: string }

/** 连接列表里的一行，这一层认得的那几项。 */
export type AccountRow = {
  id: string
  uid?: string
  env?: string
  stored?: string
  active: boolean
  connected: boolean
  link: string
  reason?: Text
  capabilities?: { account: Capability; trading: Capability }
}

export type ManagedAccount<Session extends AccountIdentity, Row extends AccountRow, Rec, Verdict, Status, Saved> = {
  capabilities(): { account: Capability; trading: Capability }
  watch(listener: () => void): () => void
  /** 订阅时给 connection 只看那个连接的账户；不给就是合起来看（见 view）。 */
  feed: AccountFeed
  /** identity 给了就只回那个账户的会话，没有是 null。 */
  tradeSession(identity?: AccountIdentity): Session | null
  attachLedger(sink: ExchangeLedgerSink): void
  status(): Status
  start(): void
  connections(): Row[]
  validate(record: Rec): Promise<Verdict>
  /** 没记 uid 的旧记录向交易所确认并补记；确认不了回原因。 */
  confirmUid(id: string): Promise<Message | null>
  configure(id: string, record: Rec): Promise<Saved>
  connect(id: string): Row | null
  disconnect(id: string): Row | null
  clear(id: string): Promise<void>
  close(): void
}

export type MultiAccountOptions<M, Rec, Verdict> = {
  /** 哪家交易所的账户。 */
  provider: DirectExchange
  vault: SecretVault
  /** 连接 id 在保险箱里的名字。 */
  vaultName(id: string): string
  /** 保险箱里现在有哪些连接。 */
  storedIds(): string[]
  /** 造一份管理器，它只看得见给它的保险箱；claim 见 claimAccount。 */
  make(vault: SecretVault, claim: (uid: string, env: string) => boolean): M
  /** 还没存密钥的连接能不能先记下「要连」（上限沿用管理器自己的那一个）。 */
  acceptsPending(id: string, pending: number): boolean
  /** 验证结果里的 uid；没通过是 undefined。 */
  uidOf(verdict: Verdict): string | undefined
  envOf(record: Rec): string
  /** 同一个交易所账户绑第二次：保存时抛的错、列表行上写的原因。other 是已经绑着它的连接。 */
  duplicate(other: string): { error: Error; reason: Text }
  /** 旧记录 other 的账户确认不了时给保存结果带的提醒。 */
  unconfirmed(other: string, why: Message): Message
}

type Member<M> = {
  manager: M
  state: AccountState
  live: boolean
  message?: Text
  stops: (() => void)[]
}

type Viewer = {
  onEvent: (event: AccountEvent) => void
  onStatus: Parameters<AccountFeed['subscribe']>[1]
  connection: string | undefined
  /** 合看时现在给它看的是哪几个账户（id 拼起来）；还没给过是 undefined。 */
  shown?: string
}

export function createMultiAccount<
  Session extends AccountIdentity,
  Row extends AccountRow,
  Rec,
  Verdict,
  Status extends { configured: boolean },
  Saved extends { connection: Row; warnings: Message[] },
>(
  options: MultiAccountOptions<ManagedAccount<Session, Row, Rec, Verdict, Status, Saved>, Rec, Verdict>,
): ManagedAccount<Session, Row, Rec, Verdict, Status, Saved> {
  type M = ManagedAccount<Session, Row, Rec, Verdict, Status, Saved>
  const members = new Map<string, Member<M>>()
  /** 用户连上的连接，先连的在前。 */
  let order: string[] = []
  /** 连了、但跟前面某个是同一个交易所账户的：不打开账户通道。 */
  const blocked = new Set<string>()
  /** 正在保存的连接：保存途中点「断开」不能把它这一份实例拆掉，不然存完就从列表里没了。 */
  const saving = new Set<string>()
  const listeners = new Set<() => void>()
  const viewers = new Set<Viewer>()
  let started = false
  let closed = false

  /** 只露出自己那一把密钥。id 是 null 的什么都看不见（一个连接也没有时，原因与能力由它说）。 */
  function scoped(id: string | null): SecretVault {
    const own = id === null ? null : options.vaultName(id)
    const { vault } = options
    return {
      status: () => vault.status(),
      read: (name) => vault.read(name),
      write: (name, value) => vault.write(name, value),
      remove: (name) => vault.remove(name),
      list: () => vault.list().filter((name) => name === own),
    }
  }

  const notify = () => {
    for (const listener of listeners) listener()
  }

  /**
   * 某个连接读到了自己的 uid（没记过 uid 的旧记录要到这一步才知道）。同一个账户归连接顺序靠前的那个：
   * 靠前的已经连着，这个关掉通道；这个靠前，把后面的关掉。
   */
  function claimAccount(id: string, uid: string, env: string): boolean {
    const mine = order.indexOf(id)
    if (mine < 0) return true
    const holders = rawRows().filter(
      (row) => row.id !== id && !blocked.has(row.id) && order.includes(row.id) && sameAccount(row, uid, env),
    )
    const earlier = holders.some((row) => order.indexOf(row.id) < mine)
    for (const loser of earlier ? [id] : holders.map((row) => row.id)) {
      blocked.add(loser)
      members.get(loser)?.manager.disconnect(loser)
    }
    if (earlier || holders.length > 0) changed()
    return !earlier
  }

  function open(id: string | null): Member<M> {
    const manager = options.make(scoped(id), (uid, env) => id === null || claimAccount(id, uid, env))
    const member: Member<M> = { manager, state: emptyAccountState(), live: false, stops: [] }
    return member
  }

  function watchMember(id: string | null, member: Member<M>) {
    member.stops.push(
      member.manager.watch(notify),
      member.manager.feed.subscribe(
        (event) => {
          member.state = applyAccountEvent(member.state, event)
          for (const viewer of viewers) {
            if (viewer.connection !== undefined) {
              if (viewer.connection === id) viewer.onEvent(event)
            } else if (member.live) {
              const shown = liveIds()
              // 只有它一个时原样转；几个都连着时只有告警能合在一起看
              if (shown.length === 1 || event.type === 'alert') viewer.onEvent(event)
            }
          }
        },
        (live, message) => {
          member.live = live
          member.message = message
          for (const viewer of viewers) {
            if (viewer.connection === undefined) sync(viewer)
            else if (viewer.connection === id) viewer.onStatus(live, message)
          }
        },
      ),
    )
  }

  const placeholder = open(null)
  watchMember(null, placeholder)

  function member(id: string): Member<M> {
    const found = members.get(id)
    if (found) return found
    const made = open(id)
    members.set(id, made)
    watchMember(id, made)
    if (ledger) attach(id, made)
    if (started) made.manager.start()
    return made
  }

  function drop(id: string) {
    const found = members.get(id)
    if (!found) return
    for (const stop of found.stops) stop()
    found.manager.close()
    members.delete(id)
    sources.delete(id)
  }

  const rawRows = (): Row[] =>
    [...members.values()].flatMap((each) => each.manager.connections()).sort((a, b) => (a.id < b.id ? -1 : 1))

  const sameAccount = (row: Row, uid: string, env: string) => row.uid === uid && row.env === env

  /** 在它前面连上、绑着同一个交易所账户的那个连接。 */
  function holderOf(id: string): string | undefined {
    const rows = rawRows()
    const row = rows.find((item) => item.id === id)
    if (row?.uid === undefined || row.env === undefined) return undefined
    const { uid, env } = row
    const before = order.includes(id) ? order.slice(0, order.indexOf(id)) : order
    return before.find(
      (other) => !blocked.has(other) && rows.some((item) => item.id === other && sameAccount(item, uid, env)),
    )
  }

  function rows(): Row[] {
    return rawRows().map((row) => {
      if (blocked.has(row.id)) {
        const holder = holderOf(row.id)
        const reason = holder === undefined ? undefined : options.duplicate(holder).reason
        const off: Capability = {
          ok: false,
          ...(reason === undefined ? {} : { reason: { code: 'disconnected' as const, text: reason } }),
        }
        return {
          ...row,
          connected: true,
          active: false,
          link: 'idle',
          ...(reason === undefined ? {} : { reason }),
          capabilities: { account: off, trading: off },
        }
      }
      const capabilities = members.get(row.id)?.manager.capabilities()
      return capabilities === undefined ? row : { ...row, capabilities }
    })
  }
  const rowOf = (id: string): Row | null => rows().find((item) => item.id === id) ?? null

  /** 代表全体说话的那个（能力、没连上的原因）：先连的可用连接；都没连时，读不出来的先说。 */
  function representative(): Member<M> {
    const stored = rawRows()
    const id =
      order.find(
        (each) => !blocked.has(each) && stored.some((row) => row.id === each && row.stored !== 'unreadable'),
      ) ??
      stored.find((row) => row.stored === 'unreadable')?.id ??
      stored[0]?.id
    return (id === undefined ? undefined : members.get(id)) ?? placeholder
  }

  const liveIds = (): string[] => [...members].filter(([, each]) => each.live).map(([id]) => id)

  /** 合起来看：只连着一个就是它的整份；几个都连着时账户的数不能相加冒充一个账户，只留告警。 */
  function view(ids: readonly string[]): AccountState {
    if (ids.length === 1) return members.get(ids[0]!)!.state
    const alerts = new Map<string, AccountAlert>()
    let syncedAt: number | null = null
    for (const id of ids) {
      const { state } = members.get(id)!
      for (const alert of state.alerts) alerts.set(alert.id, alert)
      if (state.syncedAt !== null) syncedAt = syncedAt === null ? state.syncedAt : Math.min(syncedAt, state.syncedAt)
    }
    return { ...emptyAccountState(), alerts: [...alerts.values()].sort((a, b) => a.time - b.time), syncedAt }
  }

  function sync(viewer: Viewer) {
    const ids = liveIds()
    const shown = ids.join(' ')
    const changed = viewer.shown !== shown
    viewer.shown = shown
    if (ids.length === 0) return viewer.onStatus(false, representative().message)
    if (changed) viewer.onEvent({ type: 'snapshot', state: view(ids) })
    viewer.onStatus(true)
  }

  // ---- 台账 ----

  let ledger: ExchangeLedgerSink | null = null
  const sources = new Map<string, ReportSource>()
  function attach(id: string, each: Member<M>) {
    each.manager.attachLedger({ ...ledger!, addSource: (source) => void sources.set(id, source) })
  }
  /** 台账账户号（<provider>:<uid>:<env>）是哪个连着的连接。 */
  const sourceOf = (ref: string): ReportSource | undefined => {
    const [, uid = '', env = ''] = ref.split(':')
    const row = rawRows().find(
      (item) => !blocked.has(item.id) && order.includes(item.id) && sameAccount(item, uid, env),
    )
    return row === undefined ? undefined : sources.get(row.id)
  }
  const combined: ReportSource = {
    provider: options.provider,
    handOver() {
      let handed = false
      // 每一个都要交，不能短路
      for (const source of sources.values()) handed = source.handOver() || handed
      return handed
    },
    reread() {
      for (const source of sources.values()) source.reread()
    },
    ready(ref) {
      if (ref !== undefined) return sourceOf(ref)?.ready() ?? false
      const connected = order.filter((id) => !blocked.has(id) && sources.has(id))
      return connected.length > 0 && connected.every((id) => sources.get(id)!.ready())
    },
    direct(ref) {
      const [, uid = '', env = ''] = ref.split(':')
      const all = rawRows()
      for (const row of all)
        if (sameAccount(row, uid, env)) {
          const found = sources.get(row.id)?.direct(ref)
          if (found) return found
        }
      // uid 还不知道的：只有唯一一个能答时才用（它动手前自己核对 uid），两个以上分不清就不给
      const unknown = all.flatMap((row) => {
        const found = row.uid === undefined ? sources.get(row.id)?.direct(ref) : null
        return found ? [found] : []
      })
      return unknown.length === 1 ? unknown[0]! : null
    },
  }

  // ---- 对外 ----

  function openChannel(id: string): void {
    const holder = holderOf(id)
    if (holder !== undefined) {
      blocked.add(id)
      return
    }
    blocked.delete(id)
    members.get(id)?.manager.connect(id)
  }

  /** 占着的那个断开、删掉或换了密钥以后，被拦下的重新看一遍。 */
  function retryBlocked() {
    for (const id of order) if (blocked.has(id)) openChannel(id)
  }

  const changed = () => {
    for (const viewer of viewers) if (viewer.connection === undefined) sync(viewer)
    notify()
  }

  /** 保存、删除排队做：查重与写入之间不能插进另一个保存。 */
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task)
    queue = run.catch(() => {})
    return run
  }

  return {
    capabilities() {
      const first = representative()
      const all = [
        first,
        ...[...members].filter(([id, each]) => each !== first && !blocked.has(id)).map(([, each]) => each),
      ]
      const capabilities = all.map((each) => each.manager.capabilities())
      return {
        account: (capabilities.find((item) => item.account.ok) ?? capabilities[0]!).account,
        trading: (capabilities.find((item) => item.trading.ok) ?? capabilities[0]!).trading,
      }
    },
    watch(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    feed: {
      subscribe(onEvent, onStatus, connection) {
        const viewer: Viewer = { onEvent, onStatus, connection }
        viewers.add(viewer)
        if (connection === undefined) sync(viewer)
        else {
          const found = members.get(connection)
          if (found?.live) {
            onEvent({ type: 'snapshot', state: found.state })
            onStatus(true)
          } else onStatus(false, found?.message)
        }
        return () => {
          viewers.delete(viewer)
        }
      },
    },
    tradeSession(identity) {
      for (const id of order) {
        const session = blocked.has(id) ? null : members.get(id)?.manager.tradeSession()
        if (session && (!identity || (session.uid === identity.uid && session.env === identity.env))) return session
      }
      return null
    },
    attachLedger(sink) {
      if (ledger || closed) return
      ledger = sink
      sink.addSource(combined)
      for (const [id, each] of members) attach(id, each)
    },
    status() {
      const status = representative().manager.status()
      return { ...status, configured: rawRows().length > 0 }
    },
    start() {
      if (started || closed) return
      started = true
      placeholder.manager.start()
      for (const each of members.values()) each.manager.start()
      for (const id of options.storedIds()) member(id)
    },
    connections: rows,
    validate: (record) => placeholder.manager.validate(record),
    confirmUid: (id) => member(id).manager.confirmUid(id),
    configure: (id, record) => {
      saving.add(id)
      return serial(async () => {
        // 没有其他连接可查重时，只做保存前的验证，避免重启时重复消耗账户配置接口的额度。
        const others = options.storedIds().some((stored) => stored !== id)
        const uid = others ? options.uidOf(await placeholder.manager.validate(record)) : undefined
        const warnings: Message[] = []
        if (uid !== undefined) {
          // 启动前就保存的（测试、命令行）：先把保险箱里已有的读进来，查重才看得见
          for (const stored of options.storedIds()) member(stored)
          const env = options.envOf(record)
          // 没记 uid 的旧记录先问交易所，免得同一个账户绑两次。问不到的不挡这次保存（一条坏旧记录不能让谁都存不了），
          // 照实带一句提醒；它真连上时 claimAccount 还会再查一次。环境不同的不可能是同一个账户，不问。
          for (const row of rawRows()) {
            if (row.id === id || row.uid !== undefined || (row.env !== undefined && row.env !== env)) continue
            const why = await members.get(row.id)?.manager.confirmUid(row.id)
            if (why) warnings.push(options.unconfirmed(row.id, why))
          }
          const other = rawRows().find((row) => row.id !== id && sameAccount(row, uid, env))
          if (other) throw options.duplicate(other.id).error
        }
        // 保存前由管理器验证，没通过时抛带原因的错，什么也不存
        const fresh = !members.has(id)
        const target = member(id)
        let saved: Saved
        try {
          saved = await target.manager.configure(id, record)
        } catch (error) {
          if (fresh && !order.includes(id)) drop(id)
          throw error
        }
        if (order.includes(id)) openChannel(id)
        retryBlocked()
        changed()
        return { ...saved, warnings: [...saved.warnings, ...warnings], connection: rowOf(id) ?? saved.connection }
      }).finally(() => saving.delete(id))
    },
    connect(id) {
      const stored = options.storedIds().includes(id)
      const pending = order.filter((each) => !rawRows().some((row) => row.id === each)).length
      if (!stored && !members.has(id) && !options.acceptsPending(id, pending)) return null
      member(id)
      if (!order.includes(id)) order = [...order, id]
      openChannel(id)
      changed()
      return rowOf(id)
    },
    disconnect(id) {
      order = order.filter((each) => each !== id)
      blocked.delete(id)
      members.get(id)?.manager.disconnect(id)
      if (!saving.has(id) && !options.storedIds().includes(id)) drop(id)
      retryBlocked()
      changed()
      return rowOf(id)
    },
    clear: (id) =>
      serial(async () => {
        await member(id).manager.clear(id)
        order = order.filter((each) => each !== id)
        blocked.delete(id)
        drop(id)
        retryBlocked()
        changed()
      }),
    close() {
      if (closed) return
      closed = true
      for (const each of [placeholder, ...members.values()]) {
        for (const stop of each.stops) stop()
        each.manager.close()
      }
      listeners.clear()
      viewers.clear()
    },
  }
}
