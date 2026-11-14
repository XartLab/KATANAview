// SPDX-License-Identifier: AGPL-3.0-only
import { RollingText as RollingTextBase, rollSlots } from '@katana-ui/react'

// 数字逐位滚动。件本体在 @katana-ui/react（katana/rolling-text.tsx，#1860），这里留着应用里原来的引入路径。
export const RollingText = RollingTextBase
export { rollSlots }
