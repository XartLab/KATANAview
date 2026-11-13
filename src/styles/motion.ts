// SPDX-License-Identifier: AGPL-3.0-only
// 带 import 属性：e2e 在 Node 里经 workspace/model 载入这里，Node 不认没有属性的 JSON 导入
import tokens from './motion.tokens.json' with { type: 'json' }

// 弹簧（snappy / gentle / settle）定义在 @katanaview/ui（packages/ui/src/tokens/motion.tokens.json），CSS 缓动与 motion/react 共用同一份；
// 这里只留应用自己的动效参数（分隔条、橡皮筋）。
export { snappy, gentle, settle } from '@katanaview/ui/motion'
export const splitterTuning = tokens.splitter
