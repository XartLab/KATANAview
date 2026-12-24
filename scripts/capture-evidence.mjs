// SPDX-License-Identifier: AGPL-3.0-only
// 只连接仓库工具和已安装的 design-pipeline。取证、回执与文件校验仍由官方 CLI 执行。
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'

const skill = resolve(process.env.DESIGN_PIPELINE_HOME ?? join(homedir(), '.agents', 'skills', 'design-pipeline'))
const cli = join(skill, 'scripts', 'designer-pipeline.cjs')
const args = process.argv.slice(2)

function evidence(command, options) {
  const json = execFileSync(process.execPath, [cli, 'evidence', command, ...options, '--json'], {
    encoding: 'utf8',
    windowsHide: true,
  })
  return JSON.parse(json)
}

try {
  const capture = evidence('capture', [
    '--project-root',
    process.cwd(),
    '--adapter-path',
    join(skill, 'adapters', 'agent-browser.cjs'),
    '--agent-browser',
    'node_modules/agent-browser/bin/agent-browser.js',
    '--playwright-module',
    'node_modules/playwright',
    ...(args.includes('--chrome') ? [] : ['--chrome', chromium.executablePath()]),
    ...args,
  ])
  const receipt = resolve(args[args.indexOf('--output-root') + 1], 'receipt.json')
  const result = evidence('check', ['--receipt', receipt, '--require-files'])
  console.log(
    JSON.stringify({
      path: receipt,
      capture: capture.receipt.status,
      check: result.status,
      probe: capture.receipt.adapter.probe,
    }),
  )
  if (capture.receipt.status !== 'complete' || result.status !== 'complete') process.exitCode = 1
} catch (error) {
  console.error(error.stdout || error.message)
  process.exitCode = 1
}
