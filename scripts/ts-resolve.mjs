// SPDX-License-Identifier: AGPL-3.0-only
// 仓库里有不带扩展名的相对导入（打包器认，Node 不认）：命令行直接跑 ts 时补上 .ts。
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || !/^\.\.?\//.test(specifier)) throw error
      return next(`${specifier}.ts`, context)
    }
  },
})
