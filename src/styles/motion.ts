// SPDX-License-Identifier: AGPL-3.0-only
// 带 import 属性：e2e 在 Node 里经 workspace/model 载入这里，Node 不认没有属性的 JSON 导入
import tokens from './motion.tokens.json' with { type: 'json' }

export const snappy = { type: 'spring' as const, ...tokens.snappy }
export const gentle = { type: 'spring' as const, ...tokens.gentle }
export const settle = { type: 'spring' as const, ...tokens.settle }
export const splitterTuning = tokens.splitter
