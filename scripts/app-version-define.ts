// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'

// 产品版本号只有一个出处：根 package.json 的 version，构建时注入成 __APP_VERSION__（src/shell/app-info.ts 读它）。
// 应用的 vite.config.ts 与浏览器测试台的 e2e/vite.config.ts 都要注入：测试台也会引到读它的外壳组件，少了就整页报错。
const version = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string })
  .version

export const appVersionDefine = { __APP_VERSION__: JSON.stringify(version) }
