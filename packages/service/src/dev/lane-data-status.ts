// SPDX-License-Identifier: AGPL-3.0-only
// 测试车道上的数据状态（#2377，只在开发 / 测试入口里有）：每条车道一个自己的本地仓库（系统临时目录里，车道删了就删），
// 浏览器测试用 POST /__test/lanes/<lane>/data-status 往里预置一个日线序列并留一段缺口；「重新取」走的是真路径——
// 序列的来源是这条车道的模拟行情（sim），refetchRange 向它取、写进仓库、记取数结果，页面再读 GET /data-status。
// 主范围不在这里：开着 KATANA_DATA_DIR 时用服务自己的仓库（createMainDataStatus）。

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Principal } from '../access.ts'
import type { DataStatusScope } from '../data-status/route.ts'
import type { BackfillSource } from '../warehouse/backfill.ts'
import { fetchFeedBars, createFeedBackfillSource } from '../warehouse/bars-store.ts'
import { openWarehouse, type Warehouse } from '../warehouse/warehouse.ts'
import { dailyIdle } from '../data-status/daily-prepare.ts'
import { msToNs } from '@katanaview/market/wire/standard/fixed'
import { barToOhlcv, intervalOfOhlcvSchema } from '@katanaview/market/bars-standard'
import type { ServedFeed } from '@katanaview/market/wire/source'
import type { OhlcvSchemaName } from '@katanaview/market/wire/standard/records'
import { SIM_SOURCE_ID } from './sim-source.ts'

export type DataStatusFixture = {
  schema: OhlcvSchemaName
  /** 品种的 ref（如 BTCUSDT.SIM）。 */
  instrument: string
  /** 已存的区间 [from, to)（毫秒，UTC 日边界）与其中留空的缺口 [gapFrom, gapTo)。 */
  from: number
  to: number
  gapFrom: number
  gapTo: number
  /** 之后这条车道的数据集操作向模拟行情取数时：每次先等 delayMs（看得见进行中，#2860）、或一律按这句原因失败（看得见失败）。不给就恢复正常。 */
  delayMs?: number
  fail?: string
}

/** 车道里取数的延时上限：浏览器测试只要能看见「进行中」，5 秒足够，再长只会拖慢测试（测试用的数，不是产品阈值）。 */
export const MAX_LANE_DELAY_MS = 5000

export type LaneDataStatus = {
  scopeOf(principal: Principal, now: () => number, feed: () => ServedFeed | undefined): Promise<DataStatusScope>
  /** 预置：已存区间里除缺口外的部分从这条车道的模拟行情取来写进去，来源记 sim。 */
  seed(principal: Principal, fixture: DataStatusFixture, feed: ServedFeed, now: () => number): Promise<void>
  remove(principal: Principal): Promise<void>
}

/** 按夹具给模拟行情的取数加延时或失败（只在测试车道里）。 */
function withFault(
  source: BackfillSource,
  fault: Pick<DataStatusFixture, 'delayMs' | 'fail'> | undefined,
): BackfillSource {
  if (!fault?.delayMs && fault?.fail === undefined) return source
  return {
    id: source.id,
    async fetch(series, from, to, signal) {
      if (fault.delayMs) await new Promise((resolve) => setTimeout(resolve, fault.delayMs))
      signal.throwIfAborted()
      if (fault.fail !== undefined) throw new Error(fault.fail)
      return source.fetch(series, from, to, signal)
    },
  }
}

export function createLaneDataStatus(): LaneDataStatus {
  const opened = new Map<Principal, Promise<{ dir: string; warehouse: Warehouse }>>()
  const faults = new Map<Principal, Pick<DataStatusFixture, 'delayMs' | 'fail'>>()
  const open = (principal: Principal, now: () => number) => {
    let found = opened.get(principal)
    if (!found) {
      found = mkdtemp(join(tmpdir(), 'katana-lane-warehouse-')).then(async (dir) => ({
        dir,
        warehouse: await openWarehouse({ dir: join(dir, 'warehouse'), now }),
      }))
      opened.set(principal, found)
    }
    return found.then((entry) => entry.warehouse)
  }
  return {
    async scopeOf(principal, now, feed) {
      const warehouse = await open(principal, now)
      return {
        warehouse,
        sourceOf: (series) => {
          const served = feed()
          const source =
            series.source === SIM_SOURCE_ID && served
              ? createFeedBackfillSource(new Map([[SIM_SOURCE_ID, served]]), SIM_SOURCE_ID)
              : undefined
          return source && withFault(source, faults.get(principal))
        },
        // 自选补日 K（W19）：车道里只有模拟行情一个来源
        sourceById: (source) => {
          const served = feed()
          return source === SIM_SOURCE_ID && served
            ? createFeedBackfillSource(new Map([[SIM_SOURCE_ID, served]]), SIM_SOURCE_ID)
            : undefined
        },
        now,
      }
    },
    async seed(principal, fixture, feed, now) {
      const warehouse = await open(principal, now)
      faults.set(principal, { delayMs: fixture.delayMs, fail: fixture.fail })
      const series = { schema: fixture.schema, instrument: fixture.instrument }
      if (fixture.schema !== 'ohlcv-1d') throw new Error('预置只做日线')
      const interval = intervalOfOhlcvSchema(fixture.schema)
      for (const [from, to] of [
        [fixture.from, fixture.gapFrom],
        [fixture.gapTo, fixture.to],
      ] as const) {
        if (to <= from) continue
        const bars = await fetchFeedBars(
          feed,
          fixture.instrument,
          interval,
          msToNs(from),
          msToNs(to),
          new AbortController().signal,
        )
        await warehouse.put({
          ...series,
          source: SIM_SOURCE_ID,
          records: bars.map((bar) => barToOhlcv(fixture.schema, fixture.instrument, bar)),
          from: msToNs(from),
          to: msToNs(to),
        })
      }
    },
    async remove(principal) {
      const found = opened.get(principal)
      if (!found) return
      opened.delete(principal)
      faults.delete(principal)
      const { dir, warehouse } = await found
      // 自选的补日 K（W19）可能还在往这个车道的仓库里写：等它写完再关、再删
      await dailyIdle(warehouse)
      await warehouse.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}
