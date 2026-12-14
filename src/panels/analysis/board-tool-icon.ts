// SPDX-License-Identifier: AGPL-3.0-only
import { Activity, BellRing, ChartColumn, Clock, Flame, Layers, Trophy, Zap, type LucideIcon } from 'lucide-react'

// 看板格头上的小图标（2026-11-30，寻龙看盘视觉打磨）：只给 A 股这批工具配，没配的工具格头照旧只有名字。
// 图标来自应用已经依赖的 lucide-react，装饰性的（aria-hidden），名字才是读屏要读的。
const ICONS: Readonly<Record<string, LucideIcon>> = {
  'cn-market-pulse': Activity,
  'cn-market-breadth': ChartColumn,
  'cn-ladder-groups': Layers,
  'cn-limit-ladder': Layers,
  'cn-seal-times': Clock,
  'cn-theme-pool': Flame,
  'cn-themes': Flame,
  'cn-limit-up-feed': Zap,
  'cn-dragon-tiger': Trophy,
  'monitor-feed': BellRing,
}

export const boardToolIcon = (id: string): LucideIcon | undefined => ICONS[id]
