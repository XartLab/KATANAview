// SPDX-License-Identifier: AGPL-3.0-only
// Node 解析钩子（只给开发 / 测试入口）：相对引入不带扩展名时补 .ts 或 /index.ts。
// 市场包的模拟市场与目录代码是给打包器写的（引入不带扩展名），Node 的 --experimental-strip-types 直接跑它们需要这一步；
// 线上约定（market/wire）不需要，它的引入都带 .ts，服务的正式入口也不经过这里。
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const KNOWN_EXTENSION = /\.[cm]?[jt]sx?$|\.json$/

export async function resolve(specifier, context, next) {
  if (
    (specifier.startsWith('./') || specifier.startsWith('../')) &&
    !KNOWN_EXTENSION.test(specifier) &&
    context.parentURL
  ) {
    for (const suffix of ['.ts', '/index.ts']) {
      const url = new URL(specifier + suffix, context.parentURL)
      if (existsSync(fileURLToPath(url))) return next(url.href, context)
    }
  }
  return next(specifier, context)
}
