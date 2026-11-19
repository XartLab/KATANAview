// SPDX-License-Identifier: AGPL-3.0-only
import type { Plugin } from '../../plugins/types'
import { PANELS } from '../kit/points'
import type { PanelSpec } from '../kit/types'

/** 内置包的版本：跟应用一起编译、一起发，目前都是 1.0.0；包之间不单独升版。 */
const BUILTIN_VERSION = '1.0.0'

/** 一个只登记面板种类的内置包（决策记录 0056 第 2 步：这一步只搬登记）。 */
export function panelPack(id: string, specs: readonly PanelSpec[], after?: readonly string[]): Plugin {
  return {
    id,
    version: BUILTIN_VERSION,
    builtin: true,
    after,
    activate(ctx) {
      for (const spec of specs) ctx.register(PANELS, spec.kind, spec)
    },
  }
}
