// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { countdownText, fundingText, upcomingFunding } from './dom-funding'

const table = (rows: DatasetTable['rows']): DatasetTable => ({
  dataset: 'crypto.funding',
  asOf: 0,
  availableAt: 0,
  source: { provider: 'okx', fallback: false },
  rows,
})

describe('盘口梯旁的资金费率', () => {
  it('取还没结算的那一行；只有已结算的（没有下一期）是 null，不拿最近一期冒充', () => {
    expect(
      upcomingFunding(
        table([
          { time: 1, fundingRate: 0.01, settled: true },
          { time: 2, fundingRate: -0.0123, settled: false },
        ]),
      ),
    ).toEqual({ rate: -0.0123, next: 2 })
    expect(upcomingFunding(table([{ time: 1, fundingRate: 0.01, settled: true }]))).toBeNull()
    expect(upcomingFunding(table([{ time: 2, fundingRate: null, settled: false }]))).toBeNull()
  })

  it('费率带符号四位小数，倒计时 hh:mm:ss，过了预计结算时刻不写负数', () => {
    expect(fundingText(0.01)).toBe('+0.0100%')
    expect(fundingText(-0.0123)).toBe('-0.0123%')
    expect(fundingText(0)).toBe('0.0000%')
    expect(countdownText(10_000 + 3_723_000, 10_000)).toBe('01:02:03')
    expect(countdownText(10_000, 10_000)).toBe('00:00:00')
    expect(countdownText(9_000, 10_000)).toBeNull()
  })
})
