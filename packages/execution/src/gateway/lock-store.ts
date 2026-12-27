// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Global trade lock persistence and reactive GatewayState store.
 */
import { createStore } from '@tanstack/store'
import type { Logger } from '@katanaview/ledger'
import type { RiskChange } from '../classify.ts'
import { reject, type GatewayResult, type Message } from '../types.ts'
import { TRADE_LOCK_KEY, type GatewayState, type GatewayDeps } from './types.ts'

/** Dependency contract for createLockStore. */
export interface LockStoreDeps {
  readonly deps: GatewayDeps
  readonly storage: GatewayDeps['storage']
  readonly log: Logger
  readonly riskUnreadable: () => Message | null
}

/**
 * Global trade lock persistence and reactive GatewayState store.
 */
export function createLockStore(ctx: LockStoreDeps) {
  const { deps, storage, log, riskUnreadable } = ctx

  // ---- 锁 ----

  let memoryLock = false
  const readLock = (): boolean => {
    try {
      const stored = storage.getItem(TRADE_LOCK_KEY)
      if (stored === null) return memoryLock
      if (stored === '1') return true
      if (stored === '0') return false
      // 读到的既不是 0 也不是 1：当作锁着（不静默放行）
      return true
    } catch {
      return true
    }
  }
  const store = createStore<GatewayState>({
    locked: readLock(),
    pending: deps.initialPending ? structuredClone(deps.initialPending) : [],
    ended: null,
    version: 0,
  })
  const bump = (patch: Partial<GatewayState> = {}) =>
    store.setState((current) => ({ ...current, ...patch, version: current.version + 1 }))
  /** 每次要用锁都现读存储（别的标签页刚改的也算数），并让界面跟上。 */
  const isLocked = (): boolean => {
    const locked = readLock()
    if (locked !== store.state.locked) bump({ locked })
    return locked
  }
  /** 锁或风控存储读不出来的原因；读得出来是 null。 */
  const unreadableReason = (): Message | null => {
    try {
      const stored = storage.getItem(TRADE_LOCK_KEY)
      if (stored !== null && stored !== '0' && stored !== '1')
        return /*i18n*/ { id: 'execution.lock.contentUnreadable', message: '交易锁的存储内容读不出来' }
    } catch {
      return /*i18n*/ { id: 'execution.lock.storageUnreadable', message: '交易锁的存储读不出来' }
    }
    return riskUnreadable()
  }
  /**
   * 按动作对敞口的影响放行（决策记录 0029 第 4 节）：锁着（或锁、风控的存储读不出来）时，
   * 减少敞口和不增加敞口的放行；增加敞口的、分类算不出的（null）一律拒。没锁就全放行。
   */
  function lockGate(exposure: RiskChange | null): GatewayResult | null {
    const unreadable = unreadableReason()
    if (unreadable === null && !isLocked()) return null
    if (exposure === 'reduce' || exposure === 'neutral') return null
    return reject(
      'locked',
      unreadable !== null
        ? /*i18n*/ {
            id: 'execution.lock.unreadableAsLocked',
            message: '{unreadable}，按锁着处理：只许减仓，这个动作会增加敞口',
            values: { unreadable },
          }
        : /*i18n*/ { id: 'execution.lock.reduceOnlyIncreases', message: '交易已锁定，只许减仓：这个动作会增加敞口' },
    )
  }
  const lockEngaged = (): boolean => isLocked() || unreadableReason() !== null

  function setLocked(locked: boolean): void {
    memoryLock = locked
    try {
      storage.setItem(TRADE_LOCK_KEY, locked ? '1' : '0')
    } catch {
      /* 存储不可用时只在本次会话里锁 */
    }
    bump({ locked: readLock() })
    log.info('execution', locked ? '交易已锁定' : '交易已解锁')
  }

  function refreshLock(): void {
    void isLocked()
  }

  return {
    store,
    bump,
    readLock,
    isLocked,
    setLocked,
    refreshLock,
    unreadableReason,
    lockGate,
    lockEngaged,
  }
}

/** Public contract returned by createLockStore. */
export type LockStore = ReturnType<typeof createLockStore>

