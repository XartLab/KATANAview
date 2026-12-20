// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import type { DataSource } from '../../../connections/sources/source-types'
import { missingReason } from './missing-reason'

const source = (missing?: DataSource['missing']) => ({ missing }) as DataSource

describe('缺能力的原因', () => {
  it('经服务的数据源把服务说的原因带出来；同一个原因只说一遍，多项用分号连', () => {
    const s = source({ trades: '这个源没有逐笔', depth: '这个源没有逐笔', depthHistory: '套餐不够' })
    expect(missingReason(s, 'trades')).toBe('服务说：这个源没有逐笔')
    expect(missingReason(s, 'trades', 'depth', 'depthHistory')).toBe('服务说：这个源没有逐笔；套餐不够')
  })

  it('进程内的数据源没有这项记录、或者问的能力没缺：null，空态保持原文案', () => {
    expect(missingReason(source(), 'trades')).toBeNull()
    expect(missingReason(source({ trades: '没有' }), 'depth')).toBeNull()
  })
})

describe('缺能力的原因的英文', () => {
  afterEach(async () => {
    await activateLocale('zh-CN')
  })

  it('切到英文后，服务说的原因前面的前缀跟着换成英文', async () => {
    await activateLocale('en')
    const s = source({ trades: 'no tick trades here' })
    expect(missingReason(s, 'trades')).toBe('The service says: no tick trades here')
  })
})
