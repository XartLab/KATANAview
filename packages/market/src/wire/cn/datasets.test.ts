// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_DATASETS, CN_TIME_ZONE, datasetTimeZone } from './datasets.ts'

describe('数据集的钟点属于哪个时区', () => {
  it('登记在 CN_DATASETS 里的每一个都是上海的钟点，别的数据集没有自己的时区', () => {
    expect(CN_TIME_ZONE).toBe('Asia/Shanghai')
    for (const definition of CN_DATASETS) expect(datasetTimeZone(definition.id), definition.id).toBe('Asia/Shanghai')
    expect(datasetTimeZone('crypto.tickers')).toBeNull()
    expect(datasetTimeZone('macro.calendar')).toBeNull()
    expect(datasetTimeZone('cn.notRegistered')).toBeNull()
  })
})
