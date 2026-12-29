// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { tdxLocalDetector } from './detect.ts'

const missing = () => Promise.reject(new Error('not found'))

it('默认文件夹里有 vipdoc 才算找到，交出去的是 vipdoc 的完整路径', async () => {
  const detector = tdxLocalDetector({ platform: 'win32' }, (path) =>
    path === 'D:\\new_tdx64' ? Promise.resolve('D:\\new_tdx64\\vipdoc') : missing(),
  )
  expect(await detector.detect()).toEqual({
    provider: 'tdx-local',
    summary: 'D:\\new_tdx64\\vipdoc',
    fields: { path: 'D:\\new_tdx64\\vipdoc' },
  })
})

it('没装、装了没下载过日线、不是 Windows：都不报', async () => {
  expect(await tdxLocalDetector({ platform: 'win32' }, missing).detect()).toBeNull()
  expect(await tdxLocalDetector({ platform: 'linux' }, (path) => Promise.resolve(path)).detect()).toBeNull()
})
