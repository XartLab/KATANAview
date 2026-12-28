// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vite-plus/test'

/** 括号里直接调用函数（返回值当清理函数用），而不是传函数名或写箭头函数。 */
const CALLED_INSIDE = /import\.meta\.hot\?\.\w+\(\s*(?!function\b|async\b)[\w$.]+(?:<[^>]*>)?\(/g

it('认得出这种写法，不误伤正常的', () => {
  expect('import.meta.hot?.dispose(start(x))'.match(CALLED_INSIDE)).toHaveLength(1)
  expect('import.meta.hot?.dispose(\n  start(x),\n)'.match(CALLED_INSIDE)).toHaveLength(1)
  expect('import.meta.hot?.dispose(stop)'.match(CALLED_INSIDE)).toBeNull()
  expect('import.meta.hot?.dispose(() => stop())'.match(CALLED_INSIDE)).toBeNull()
})

it('import.meta.hot?.x(…) 的括号里不启动东西：正式构建没有 hot，括号里的调用整个被跳过', () => {
  const files = execFileSync('git', ['ls-files', 'src/*.ts', 'src/*.tsx', 'packages/*.ts', 'packages/*.tsx'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)
  const found = files.flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(CALLED_INSIDE)].map(
      (match) => `${file}：先写 const stop = …，再 import.meta.hot?.dispose(stop)（${match[0]}…）`,
    ),
  )
  expect(files.length).toBeGreaterThan(500)
  expect(found).toEqual([])
})
