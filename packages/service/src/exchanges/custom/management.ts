// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { firstAdmin } from '../../credential-admin.ts'
import { createAshareProbeAdmin, CUSTOM_PROBE_PATH } from '../ashare/probe-admin.ts'
import { createAshareProbe } from '../ashare/probe.ts'
import { createDataSourceAdmin, type SourceTokens } from './admin.ts'
import { customProbeTargets } from './probe-targets.ts'
import type { CustomSources } from './sources.ts'
import type { VenueRegistry } from './venues.ts'

// 配置、密钥和重新检测必须绑定同一份源清单。测试车道和主范围都从这里装配。
export function createSourceManagement(
  custom: CustomSources,
  tokens: SourceTokens,
  venues: VenueRegistry,
  clock: ServiceClock,
  dataDir?: string,
) {
  const probe = createAshareProbe({
    providers: customProbeTargets(custom, clock),
    clock,
    ...(dataDir ? { dataDir, file: join('data-sources', 'probe.json') } : {}),
  })
  return {
    credentials: () => tokens.admins(custom),
    dataSources: firstAdmin(
      createDataSourceAdmin(custom, tokens, { venues, now: clock.now }),
      createAshareProbeAdmin(probe, CUSTOM_PROBE_PATH),
    ),
  }
}
