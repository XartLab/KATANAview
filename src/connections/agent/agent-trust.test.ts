// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { SIM_MOVERS } from '@katanaview/market/sim'
import { CN_DATASETS } from '@katanaview/market/wire/cn/datasets'
import { CRYPTO_TICKERS } from '@katanaview/market/wire/crypto'
import { describe, expect, it } from 'vite-plus/test'
import { DATASET_TRUST, datasetTrust, externalSourceName } from './agent-trust'

describe('数据集的可信度（#713）', () => {
  it('每个标准数据集都登记了 trust：新加的漏登记就红', () => {
    const ids = [...CN_DATASETS, CRYPTO_TICKERS, SIM_MOVERS].map((definition) => definition.id)
    expect(ids.filter((id) => !Object.hasOwn(DATASET_TRUST, id))).toEqual([])
  })

  it('行情是 platform，新闻和涨停原因（第三方写的文字）是 external，没登记的按 external', () => {
    expect(datasetTrust('cn.limitUp')).toBe('platform')
    expect(datasetTrust('crypto.tickers')).toBe('platform')
    expect(datasetTrust('news.items')).toBe('external')
    expect(datasetTrust('cn.limitUpReasons')).toBe('external')
    expect(datasetTrust('web.page')).toBe('external')
    // 原型链上的名字不算登记过
    expect(datasetTrust('toString')).toBe('external')
  })

  it('原因里的名字：登记过的用登记的，没登记的用数据源报的名字，再没有就是编号', () => {
    i18n.loadAndActivate({ locale: 'zh-CN', messages: {} })
    expect(externalSourceName(i18n, 'news.items')).toBe('新闻')
    expect(externalSourceName(i18n, 'calendar.economic', '经济日历')).toBe('经济日历')
    expect(externalSourceName(i18n, 'web.page')).toBe('web.page')
  })
})
