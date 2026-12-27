// SPDX-License-Identifier: AGPL-3.0-only
import type { FreshClock } from '@katanaview/execution/fresh-price'
import type { ServiceClock } from '@katanaview/market/wire/clock'

// 按交易所服务器时间校准本机时钟（#3260）：行情里的时间是交易所的，本机时钟快慢几秒就分不清一个价是新的还是补发的旧价。
// 偏差 = 服务器时间 − 本机发出与收到的中点。公开接口：
//   OKX   GET /api/v5/public/time   https://www.okx.com/docs-v5/en/#public-data-rest-api-get-system-time
//   币安  GET /fapi/v1/time         https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Check-Server-Time

/** 校成以后多久再校一次；没校成多久再试一次。 */
const EVERY_MS = 30_000
const RETRY_MS = 3000
/** 最近一次校成过了这么久就不算数：连着三次没校成。 */
const VALID_MS = 100_000
/** 一来一回超过这么久，中点不可信（偏差最多错一半）。 */
const MAX_TRIP_MS = 2000

export type ExchangeClock = FreshClock & {
  /** 重新连上了：起点作废，重新校。 */
  restart: () => void
  stop: () => void
}

export function createExchangeClock(
  local: ServiceClock,
  serverTime: (() => Promise<number>) | undefined,
  /** 暂停强平、恢复强平（start 从有到没有、从没有到有）。 */
  onChange: () => void,
): ExchangeClock {
  let offset: number | null = null
  let start: number | null = null
  let checkedAt = 0
  let triedAt = 0
  let failed = serverTime === undefined
  let asking = false
  let stopped = false
  let told: boolean
  const offsetNow = () => (offset !== null && Math.abs(local.now() - checkedAt) <= VALID_MS ? offset : null)
  const startNow = () => (offsetNow() === null ? null : start)
  const tell = () => {
    const state = startNow() === null
    if (stopped || state === told) return
    told = state
    onChange()
  }
  const sync = () => {
    if (!serverTime || asking || stopped) return
    asking = true
    const sent = local.now()
    triedAt = sent
    void (async () => {
      try {
        const server = await serverTime()
        const back = local.now()
        failed = !Number.isFinite(server) || server <= 0 || back < sent || back - sent > MAX_TRIP_MS
        if (!failed) {
          // 校完那一刻的交易所时间加上往返的一半：偏差最多错这么多，所以时间晚于它的事一定发生在校完以后
          start = startNow() ?? server + back - sent
          offset = server - (sent + back) / 2
          checkedAt = back
        }
      } catch {
        // 连不上就过一会儿再试；上一次校成的还在有效期内就先用着
        failed = true
      }
      asking = false
      tell()
    })()
  }
  told = true
  sync()
  let tickedAt = local.now()
  const stop = local.every(RETRY_MS, () => {
    const now = local.now()
    // 两次之间本机时钟走得不对：被拨过，或者机器睡过。往回拨的旧价会像是新的，校好以前先不认
    const step = now - tickedAt
    tickedAt = now
    if (step < RETRY_MS / 2) offset = null
    if (step < RETRY_MS / 2 || step > RETRY_MS * 2 || now - triedAt >= (failed ? RETRY_MS : EVERY_MS)) sync()
    tell()
  })
  return {
    local: () => local.now(),
    offset: offsetNow,
    start: startNow,
    restart: () => {
      start = null
      tell()
      sync()
    },
    stop: () => {
      stopped = true
      stop()
    },
  }
}
