// SPDX-License-Identifier: AGPL-3.0-only
import { availableParallelism } from 'node:os'

// #3704：2026-12-31 在 4 核机器上实测 3 个 worker 总峰值 6～8 GB，根目录据此估算上限为 4。
// 在包内启动 Vitest 不会继承根配置。2027-01-01 在 16 个逻辑处理器上复现：
// market 和 service 各开 15 个 worker，再和应用单测并跑，逐笔回放和定时存档都会超过 5 秒。
export const maxWorkers = Math.max(1, Math.min(availableParallelism() - 1, 4))
