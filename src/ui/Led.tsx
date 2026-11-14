// SPDX-License-Identifier: AGPL-3.0-only
import { Led as LedBase, LINK_GROUPS, type LedState, type LinkGroup } from '@katana-ui/react'

// 组件卡 StatusLED。件本体在 @katana-ui/react（katana/led.tsx，#1860），这里留着应用里原来的引入路径。
export const Led = LedBase
export { LINK_GROUPS, type LedState, type LinkGroup }
