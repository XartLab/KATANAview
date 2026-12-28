// SPDX-License-Identifier: AGPL-3.0-only
import { querySimCnAttention, simLatestAnnouncements, type SimAshareRows } from '@katanaview/market/sim'
import { CN_KEY_NEWS } from '@katanaview/market/wire/cn/attention'
import type { DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { keyNewsSpec, keyNewsTable } from '../exchanges/ashare/key-news.ts'

// 模拟的重点资讯 cn.keyNews：模拟快讯与模拟公告交给 data-engine 归并，跟真实源同一条路。只给开发与测试，不是真实数据（决策记录 0009）。

export const simCnKeyNewsSpecs = (): DatasetSpec[] => [keyNewsSpec('sim')]

export const isSimCnKeyNews = (dataset: string): boolean => dataset === CN_KEY_NEWS.id

export async function querySimCnKeyNews(
  clock: { now(): number },
  params: Record<string, unknown>,
  source?: SimAshareRows,
): Promise<DatasetTable> {
  if (!CN_KEY_NEWS.params.safeParse(params).success) throw new WireError('invalid_request', '参数不对：没有参数')
  const [result] = await Promise.allSettled([querySimCnAttention(clock, 'cn.news', {}, source)])
  return keyNewsTable([{ provider: 'sim', result }], {
    status: 'fulfilled',
    value: simLatestAnnouncements(clock.now()),
  })
}
