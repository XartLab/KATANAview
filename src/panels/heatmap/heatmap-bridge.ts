// SPDX-License-Identifier: AGPL-3.0-only
import { createStore } from '@tanstack/react-store'

/** 工具条的「回到实时」够不着主体，经这张表找到它（跟市场深度的「回到中间」一样）。 */
export const heatmapViews = new Map<string, { live(): void }>()
/** 各个热力图是不是正跟着实时走：工具条按它决定「回到实时」能不能点。 */
export const heatmapFollowing = createStore<Record<string, boolean>>({})
/** 成交量场自动档按 K 线挑出的档位（最小价位的倍数）：工具条的价位合并显示它。 */
export const heatmapSteps = createStore<Record<string, number>>({})
