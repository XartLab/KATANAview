// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 线上约定（packages/market/src/wire）前端与本机服务共用：不碰 DOM，也不碰 Node。依赖规则 market-wire-pure 管 import，这里扫全局变量与 node: 引入
// （依赖规则看不见全局变量）。服务的 Node 入口用 --experimental-strip-types 直接加载这些文件，所以导入也都要带 .ts 后缀。

const WIRE = fileURLToPath(new URL('../packages/market/src/wire/', import.meta.url))

const FORBIDDEN_GLOBALS =
  /(?<![.\w'"])(window|document|localStorage|sessionStorage|indexedDB|navigator|location|self|Worker|WebSocket|fetch|process|Buffer|__dirname|__filename|require|global|globalThis)\b/

const sources = readdirSync(WIRE, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== 'test-support.ts')
  .map((name) => ({ name, text: readFileSync(join(WIRE, name), 'utf8') }))

/** 去掉注释和字符串，只扫代码。 */
const code = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''")

describe('线上约定（market/wire）不带 Node 与 DOM', () => {
  it('有源文件可扫', () => {
    expect(sources.length).toBeGreaterThan(5)
  })

  it.each(sources)('$name：没有 DOM / Node 的全局变量，没有 node: 引入，相对引入都带 .ts 后缀', ({ text }) => {
    const bare = code(text)
    expect(bare.match(FORBIDDEN_GLOBALS)?.[0]).toBeUndefined()
    expect(text).not.toMatch(/from 'node:|require\(|import\('node:/)
    for (const [, path] of text.matchAll(/from '(\.[^']*)'/g)) expect(path).toMatch(/\.ts$/)
    // 引入只有同目录、品种类型（import type）、图表包类型、zod 和把 zod 转成 JSON Schema 的 zod-to-json-schema（数据集的参数，dataset.ts）。
    // 图表包的单笔大小算法 order-tally 也算：它自己不碰 Node 与 DOM，服务和图表共用。
    for (const [, path] of text.matchAll(/from '([^.][^']*)'/g))
      expect(['zod', 'zod-to-json-schema', '@katanaview/chart/datafeed', '@katanaview/chart/order-tally', '@katanaview/rfq-core']).toContain(
        path,
      )
  })

  it('服务的 Node 入口（--experimental-strip-types）能直接加载出口文件，拿得到版本号与服务端、前端一侧的实现', () => {
    const script = `const m = await import(${JSON.stringify(pathToFileURL(join(WIRE, 'index.ts')).href)})
      console.log(JSON.stringify([m.PROTOCOL_VERSION, typeof m.createChannelServer, typeof m.createRemoteSource, typeof m.replayTime]))`
    const run = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script], {
      encoding: 'utf8',
    })
    expect(
      run.stderr.replace(/\(node:\d+\) ExperimentalWarning[^\n]*\n|\(Use `node --trace-warnings[^\n]*\n/g, ''),
    ).toBe('')
    expect(JSON.parse(run.stdout)).toEqual([6, 'function', 'function', 'function'])
  })

  it('扫描本身能报出问题（正面证明）', () => {
    expect(code('const x = window.innerWidth').match(FORBIDDEN_GLOBALS)?.[0]).toBe('window')
    expect(code('const x = process.env.A').match(FORBIDDEN_GLOBALS)?.[0]).toBe('process')
    expect(code("const x = 'window' // document").match(FORBIDDEN_GLOBALS)).toBeNull()
    expect(code('const t = obj.self + a.location').match(FORBIDDEN_GLOBALS)).toBeNull()
  })
})
