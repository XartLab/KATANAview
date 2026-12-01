// SPDX-License-Identifier: AGPL-3.0-only
import { createPluginHost } from '../plugins/host'
import { catalogItem, visibleCatalog, type CatalogEntry, type PanelKind } from './catalog'
import { PANELS } from './kit/points'
import { UnbuiltBody } from './kit/UnbuiltBody'
import type { PanelSpec } from './kit/types'
import { DEFAULT_PROFILE } from './packs/profile'

// 面板种类由内置包登记到插件宿主（决策记录 0056 第 2 步）；这里读登记表，出口跟原来一样。
export const plugins = createPluginHost()
plugins.activateAll(DEFAULT_PROFILE)

// 目录里没有实装的条目都走统一的「未实装」卡（写功能名、参照来源，不给假数据）。
const unbuiltSpecs = new Map<PanelKind, PanelSpec>()

export function isBuilt(kind: PanelKind): boolean {
  return plugins.get(PANELS, kind) !== undefined
}

export function specFor(kind: PanelKind): PanelSpec {
  const built = plugins.get(PANELS, kind)
  if (built) return built.value
  let spec = unbuiltSpecs.get(kind)
  if (!spec) {
    spec = { kind, tabs: [], fields: [], Body: UnbuiltBody }
    unbuiltSpecs.set(kind, spec)
  }
  return spec
}

export function panelName(kind: PanelKind): string {
  return catalogItem(kind)?.name ?? kind
}

/** 「+ › 新面板」、替换面板、空格子选择用的目录：正式构建不列未实装的面板（#722）。 */
export const MENU_CATALOG: readonly CatalogEntry[] = visibleCatalog(import.meta.env.PROD, isBuilt)
