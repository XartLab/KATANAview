// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { check, findForbidden, findForbiddenInLine } from './check-internal-names.mjs'

describe('内部机器名检查', () => {
  it('内部机器名与本机路径命中，不分大小写', () => {
    expect(findForbiddenInLine('// 2026-10-23 在 AU-5090 实测')).toEqual(['内部机器名 AU-5090'])
    expect(findForbiddenInLine('runner xart-80-gate')).toEqual(['内部机器名 XART-80'])
    expect(findForbiddenInLine('cd F:/ci/KatanaConsole')).toEqual(['本机目录 F:/ci'])
    expect(findForbiddenInLine('cd D:\\projects\\k-atana')).toEqual(['本机目录 D:\\projects'])
    expect(findForbiddenInLine('cd d:/Projects/x')).toEqual(['本机目录 D:\\projects'])
  })

  it('路由标识（仓库变量与 runner 标签）允许出现，别处的 5070X 不允许', () => {
    expect(findForbiddenInLine('vars.CI_5070X_ENABLED == true')).toEqual([])
    expect(findForbiddenInLine("runs-on: 'ci-5070x-linux'")).toEqual([])
    expect(findForbiddenInLine("runs-on: 'ci-5070x-docker'")).toEqual([])
    expect(findForbiddenInLine('在 5070X 上实测')).toEqual(['内部机器名 5070X'])
    expect(findForbiddenInLine('ci-5070x-linux 与 5070X 同行')).toEqual(['内部机器名 5070X'])
  })

  it('普通文字与中性说法不命中，并报出行号', () => {
    expect(findForbidden('自托管 runner\n<runner 目录>\n实测\n')).toEqual([])
    expect(findForbidden('ok\nAU-5090 在这里\nok')).toEqual([{ line: 2, names: ['内部机器名 AU-5090'] }])
  })

  // 读遍全仓库的受控文件：单独跑约 0.5 秒，全量单测时与别的 worker 抢 CPU 和磁盘，2026-11-13 在 16 核机器上实测超过默认的 5 秒（#1829）。
  // 只放宽超时，不改断言（同 #1403 的做法）。
  it('受控的仓库文件里现在没有禁用词', { timeout: 30_000 }, () => {
    expect(check()).toEqual([])
  })
})
