// SPDX-License-Identifier: AGPL-3.0-only
import tokens from './motion.tokens.json'

// 弹簧（snappy / gentle / settle）定义在 @katanaview/ui（packages/ui/src/tokens/motion.tokens.json），CSS 缓动与 motion/react 共用同一份；
// 这里只留应用自己的动效参数（分隔条、橡皮筋）。
export { snappy, gentle } from '@katanaview/ui/motion'
export const splitterTuning = tokens.splitter
