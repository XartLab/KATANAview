// SPDX-License-Identifier: AGPL-3.0-only
// @katana-ui/react 没有导出 ./package.json。用 Vite 的 JSON 导入读取本机实装包，白板不另存一份版本号。
import { version } from '../../node_modules/@katana-ui/react/package.json'

export const katanaUIVersion: string = version
