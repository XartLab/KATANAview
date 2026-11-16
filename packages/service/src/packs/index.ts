// SPDX-License-Identifier: AGPL-3.0-only
// 扩展包装载层的出口（决策记录 0052，#2057）。M3（runners）、M5（widgets）在 createDefaultPackRegistry 里各加一行登记自己的类别。
import { createRunnerHost, type RunnerHost } from '../runners/host.ts'
import { runnersCategory } from '../runners/category.ts'
import { widgetsCategory } from '../widgets/category.ts'
import { registerBuiltinCategories } from './categories/index.ts'
import { createPackRegistry, type RegistryOptions } from './registry.ts'
import type { PackRegistry } from './types.ts'

export {
  createPackManager,
  defaultRunner,
  PROFILE_NAME,
  type CommandRunner,
  type Confirm,
  type PackManager,
} from './manager.ts'
export { createPackRegistry, type RegistryOptions } from './registry.ts'
export { PACK_API, PackError } from './types.ts'
export type {
  DumpRow,
  LoadContext,
  LoadResult,
  PackCategory,
  PackFiles,
  PackLog,
  PackIdentity,
  PackInspection,
  PackItem,
  PackPatch,
  PackPermissions,
  PackRegistry,
  PackStatus,
  PermissionNeeds,
  RegisteredItem,
  Undo,
} from './types.ts'

/** runners：登记数据集用的运行器宿主；服务里传 production.ts 造的那个（它的数据源并进了数据源清单），不传就是一个独立的。 */
export function createDefaultPackRegistry(
  options: RegistryOptions = {},
  runners: RunnerHost = createRunnerHost(),
): PackRegistry {
  const registry = createPackRegistry(options)
  registerBuiltinCategories(registry)
  registry.registerCategory(runnersCategory(runners))
  registry.registerCategory(widgetsCategory)
  return registry
}
