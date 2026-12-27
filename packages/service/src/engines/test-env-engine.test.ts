// 测试里起的服务（含拉起来的子进程）默认不能连本机的真引擎：锁交易、急停的用例会把正在跑的引擎停掉。
import { describe, expect, it } from 'vite-plus/test'
import { engineUrlFromEnv } from './nautilus-bridge.ts'

describe('测试环境的引擎地址', () => {
  it('默认不连引擎', () => {
    expect(engineUrlFromEnv(process.env)).toBeNull()
  })
})
