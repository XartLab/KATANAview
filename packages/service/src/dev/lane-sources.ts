// SPDX-License-Identifier: AGPL-3.0-only
import { createDataSourceAdmin, createSourceTokens } from '../exchanges/custom/admin.ts'
import { createCustomSources } from '../exchanges/custom/sources.ts'
import { createVenueRegistry } from '../exchanges/custom/venues.ts'
import { createDefaultPackRegistry } from '../packs/index.ts'
import { createRunnerHost } from '../runners/host.ts'
import { mergeAdapterSets } from '../sources.ts'
import { createMemoryVault } from './memory-vault.ts'

// 管理接口和行情订阅读同一份车道内存。装包或导入配置只通知这一条车道上的连接。
export function createLaneSources(reserved: readonly string[]) {
  const tokens = createSourceTokens(createMemoryVault())
  const venues = createVenueRegistry({ usedBy: (code) => custom.usingVenue(code) })
  const custom = createCustomSources({
    reserved,
    tokenOf: tokens.tokenOf,
    venues: venues.codes,
  })
  const host = createRunnerHost()
  const packs = createDefaultPackRegistry({}, host)
  return {
    admin: createDataSourceAdmin(custom, tokens, { venues }),
    adapters: mergeAdapterSets(custom, host.adapters),
    packs,
    async close() {
      try {
        await packs.dispose()
      } finally {
        await host.close()
      }
    },
  }
}
