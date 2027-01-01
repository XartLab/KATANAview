// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { findOverlaySpec, type DrawingKind } from '@katanaview/chart'

/** 工具拿起后图表上的落点提示：画笔类按住拖动画，变长的（折线、路径、Ghost feed）逐点单击、双击结束，其余单击落点。 */
export function placementHint(kind: DrawingKind): string {
  const spec = findOverlaySpec(kind)
  if (spec?.freehand) return i18n._({ id: 'drawing.hint.freehand', message: '按住拖动画' })
  if (spec?.variableLength) return i18n._({ id: 'drawing.hint.variable-length', message: '逐点单击 · 双击结束' })
  return i18n._({ id: 'drawing.hint.click', message: '单击图表落点' })
}
