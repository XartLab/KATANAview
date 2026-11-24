// SPDX-License-Identifier: AGPL-3.0-only
import { definePoint } from '../../plugins/types'
import type { PanelSpec } from './types'

/** 扩展点「面板种类」：项 id 是面板的 kind，值是 PanelSpec。规范跟着 PanelSpec 留在这一层（决策记录 0056）。 */
export const PANELS = definePoint<PanelSpec>('panels')
