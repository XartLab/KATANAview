// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../../access.ts'
import { createLiveSources } from './live.ts'

// 正式运行的数据源只有 OKX（没有模拟行情），造出来不联网。
describe('正式运行的数据源', () => {
  it('main 身份看到一个 okx 数据源，没有 sim', () => {
    const live = createLiveSources()
    try {
      const scope = live.hub.scope(MAIN_PRINCIPAL)!
      expect(scope.sources.list().map((info) => info.id)).toEqual(['okx'])
      expect(scope.resolve('okx', scope.clock)).not.toBeNull()
      expect(scope.resolve('sim', scope.clock)).toBeNull()
    } finally {
      live.close()
    }
  })
})
