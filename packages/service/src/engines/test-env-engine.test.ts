// 测试里起的服务（含拉起来的子进程）没给地址就连不出去：从哪个目录起都一样，不靠某份测试配置。
import { describe, expect, it } from 'vite-plus/test'
import { engineFromEnv, engineUrlFromEnv } from './nautilus-bridge.ts'

describe('测试环境的引擎地址', () => {
  it('没给地址就不连引擎', () => {
    expect(engineUrlFromEnv(process.env)).toBeNull()
    expect(engineFromEnv(process.env, () => {}, undefined)).toEqual({})
  })

  it.each(['VITEST', 'TEST_WORKER_INDEX', 'NODE_TEST_CONTEXT'])('带 %s 的子进程也一样', (mark) => {
    expect(engineUrlFromEnv({ [mark]: '0' })).toBeNull()
  })

  it('要连引擎的用例显式给地址', () => {
    expect(engineUrlFromEnv({ VITEST: 'true', KATANA_ENGINE_URL: 'ws://127.0.0.1:5000' })).toBe('ws://127.0.0.1:5000')
  })
})
