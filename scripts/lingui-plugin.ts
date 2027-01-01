// SPDX-License-Identifier: AGPL-3.0-only
import { lingui } from '@lingui/vite-plugin'

// 生产构建把中文源文留在用它的代码里（插件默认只留 id）：中文目录就不必整份随首屏加载，见 src/i18n/i18n.ts。
// 应用与 e2e 测试台的主包、Worker 都用这一份，少配一处那里就只剩 id。
export const linguiPlugin = () => lingui({ macroTransform: { macro: { descriptorFields: 'message' } } })
