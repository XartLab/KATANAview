// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterAll, expect, test } from 'vite-plus/test'
import { bundledLaunch, bundleRoot } from './engine-bundle.ts'
import { checkEngineSettings, parseEngineSettings } from './engine-process.ts'

const base = mkdtempSync(join(tmpdir(), 'engine-bundle-'))
afterAll(() => rmSync(base, { recursive: true, force: true }))

const root = join(base, 'bundle')
const interpreter = join(root, 'python', ...(process.platform === 'win32' ? ['python.exe'] : ['bin', 'python3']))
for (const file of [interpreter, join(root, 'k-atana', 'scripts', 'engine', 'run_node.py')]) {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, '')
}
// 工作区已经在：不去起解释器。
const dataDir = join(base, 'data')
mkdirSync(join(dataDir, 'workspace'), { recursive: true })
writeFileSync(join(dataDir, 'workspace', 'katana.toml'), '')

test('目录齐了才算随包引擎', () => {
  expect(bundleRoot(root)).toBe(root)
  expect(bundleRoot(join(base, 'data'))).toBeUndefined()
  expect(bundleRoot(undefined)).toBeUndefined()
})

test('随包引擎：直接起 run_node.py，工作区和状态在数据目录，网关在 PATH 最前', () => {
  const launch = bundledLaunch({ root, dataDir }, null)
  expect(launch.command).toBe(interpreter)
  expect(launch.args.slice(1)).toEqual(['--credentials-stdin', '--config', join(dataDir, 'engine.toml')])
  expect(launch.env.KATANA_WORKSPACE).toBe(join(dataDir, 'workspace'))
  expect(launch.env.KATANA_STATE_ROOT).toBe(join(dataDir, 'state'))
  // 风控记录不放在引擎自己的状态目录里。
  expect(launch.env.KATANA_RISK_DIR).not.toContain(dataDir)
  const path = Object.entries(launch.env).find(([key]) => key.toUpperCase() === 'PATH')![1]!
  expect(path.split(delimiter)[0]).toBe(join(root, 'uta'))
  expect(readFileSync(join(dataDir, 'engine.toml'), 'utf8')).toContain('mode = "demo"')
})

test('改过的默认配置不覆盖', () => {
  writeFileSync(join(dataDir, 'engine.toml'), 'mine')
  bundledLaunch({ root, dataDir }, null)
  expect(readFileSync(join(dataDir, 'engine.toml'), 'utf8')).toBe('mine')
})

test('文件夹只有带引擎时才能不填', () => {
  expect(parseEngineSettings({})).not.toHaveProperty('ok')
  expect(parseEngineSettings({}, true)).toEqual({ ok: true, settings: { folder: '' } })
  expect(checkEngineSettings({ folder: '' }, true)).toBeNull()
  expect(checkEngineSettings({ folder: '', config: 'relative.toml' }, true)).not.toBeNull()
})
