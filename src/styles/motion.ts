// SPDX-License-Identifier: AGPL-3.0-only
// 带 import 属性：e2e 在 Node 里经 workspace/model 载入这里，Node 不认没有属性的 JSON 导入
import springs from '@katana-ui/tokens/motion.tokens.json' with { type: 'json' }
import tokens from './motion.tokens.json' with { type: 'json' }

// 弹簧（snappy / gentle / settle）定义在 @katana-ui/react（@katana-ui/tokens 的 motion.tokens.json），CSS 缓动与 motion/react 共用同一份；
// 这里只留应用自己的动效参数（分隔条、橡皮筋）。
// 不从 @katana-ui/react/motion 转出：那是 node_modules 里的 .ts，Node（e2e 经 workspace/model 载入这里）不转译；两个弹簧的写法跟包里一样，参数同出自 tokens 包。
export const gentle = { type: 'spring' as const, ...springs.gentle }
export const settle = { type: 'spring' as const, ...springs.settle }
export const splitterTuning = tokens.splitter
