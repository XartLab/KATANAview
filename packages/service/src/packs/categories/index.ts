// SPDX-License-Identifier: AGPL-3.0-only
// 本模块（M1）登记的七类。runners（M3）与 widgets（M5）由各自的模块登记，这里不替它们写 schema。
import type { PackRegistry, Undo } from '../types.ts'
import { boardsCategory } from './boards.ts'
import { datasetsCategory } from './datasets.ts'
import { helpCategory } from './help.ts'
import { i18nCategory } from './i18n.ts'
import { palettesCategory } from './palettes.ts'
import { scriptsCategory } from './scripts.ts'
import { toolsCategory } from './tools.ts'

export function registerBuiltinCategories(registry: PackRegistry): Undo {
  const undos = [
    registry.registerCategory(datasetsCategory),
    registry.registerCategory(toolsCategory),
    registry.registerCategory(boardsCategory),
    registry.registerCategory(scriptsCategory),
    registry.registerCategory(i18nCategory),
    registry.registerCategory(palettesCategory),
    registry.registerCategory(helpCategory),
  ]
  return async () => {
    for (const undo of undos.reverse()) await undo()
  }
}
