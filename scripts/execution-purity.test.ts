import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'

// 台账包与执行包（packages/ledger、packages/execution，决策记录 0029）要在浏览器和本机服务的 Node 进程里加载同一份代码，
// 单测也不用起服务：不碰 DOM，不碰浏览器存储，也不碰 Node。依赖规则（ledger-execution-no-node-builtins、ledger-standalone、
// execution-standalone）管 import；这里扫依赖规则看不见的全局变量，再把外部依赖钉死成各包 package.json 里写的那几个。
// 内核（packages/kernel）同理：它是拆出来的那部分「不需要浏览器」的代码，引擎与平台函数在浏览器、Worker 与 Node 里跑同一份。
// 测试文件可以用 Node 与 DOM 的东西（例：读文件做结构检查），不扫。

const REPO = fileURLToPath(new URL('../', import.meta.url))

const FORBIDDEN_GLOBALS =
  /(?<![.\w'"])(document|localStorage|sessionStorage|indexedDB|navigator|location|self|Worker|WebSocket|BroadcastChannel|fetch|process|Buffer|__dirname|__filename|require|global|globalThis)\b/

// window 在这两个包里还是风控日界线的局部变量名（DayWindow 的 start / end / key），所以不按词扫，只扫当全局用的写法：
// typeof window、window[…]、window.<DayWindow 以外的成员>。
const WINDOW_GLOBAL = /\btypeof\s+window\b|(?<![.\w'"])window\s*\[|(?<![.\w'"])window\.(?!(?:start|end|key)\b)\w+/

const PACKAGES = [
  { name: 'ledger', allowed: ['@tanstack/store', 'bignumber.js'] },
  { name: 'execution', allowed: ['@katanaview/ledger', '@katanaview/ledger/testing', '@tanstack/store'] },
  // 内核同样不带浏览器：分析组件的平台函数与数据源形状只认这几个包，图表包与市场包只用类型。
  {
    name: 'kernel',
    allowed: [
      '@a2ui/web_core',
      '@a2ui/web_core/catalog',
      '@a2ui/web_core/reactivity',
      '@a2ui/web_core/v1_0',
      '@katanaview/chart',
      '@katanaview/market',
      '@katanaview/market/wire',
      'zod',
    ],
  },
] as const

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}

/** 去掉注释和字符串，只扫代码。 */
const code = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''")

/** 所有 import / export … from 与动态 import() 的出处。 */
const specifiers = (text: string): string[] =>
  [
    ...text.matchAll(/^(?:import|export)\b[^\n]*?\bfrom\s+'([^']+)'/gm),
    ...text.matchAll(/^\}\s*from\s+'([^']+)'/gm),
    ...text.matchAll(/^import\s+'([^']+)'/gm),
    ...text.matchAll(/\b(?:import|require)\(\s*'([^']+)'/g),
  ].map((m) => m[1]!)

const problems = (text: string, allowed: readonly string[]): string[] => {
  const found: string[] = []
  const bare = code(text)
  const global = bare.match(FORBIDDEN_GLOBALS)?.[0] ?? (WINDOW_GLOBAL.test(bare) ? 'window' : undefined)
  if (global) found.push(`全局变量 ${global}`)
  for (const spec of specifiers(text)) {
    if (spec.startsWith('.')) continue
    if (spec.startsWith('node:')) found.push(`Node 内置模块 ${spec}`)
    else if (!allowed.includes(spec)) found.push(`包 package.json 之外的依赖 ${spec}`)
  }
  return found
}

const sourcesOf = (name: string) =>
  walk(join(REPO, 'packages', name, 'src'))
    .filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts'))
    .map((path) => ({ file: relative(REPO, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))

describe.each(PACKAGES)('$name 包不带 Node、DOM 与浏览器存储', ({ name, allowed }) => {
  const sources = sourcesOf(name)

  it('有源文件可扫', () => {
    expect(sources.length).toBeGreaterThan(5)
  })

  it.each(sources)('$file：没有 DOM / Node 的全局变量，没有 node: 引入，外部依赖都在白名单里', ({ text }) => {
    expect(problems(text, allowed)).toEqual([])
  })

  it('package.json 的依赖就是白名单里的外部包（工作区内的包除外）', () => {
    const manifest = JSON.parse(readFileSync(join(REPO, 'packages', name, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
    }
    // 白名单写的是引入用的说明符（@a2ui/web_core/catalog），package.json 写包根；`@scope/name/sub` 算 `@scope/name`。
    const roots = [
      ...new Set(
        allowed.map((spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!)),
      ),
    ].sort()
    expect(Object.keys(manifest.dependencies).sort()).toEqual(roots)
  })
})

describe('扫描本身能报出问题（正面证明）', () => {
  it('Node 内置模块、DOM 与浏览器存储的全局变量、白名单之外的依赖都报', () => {
    expect(problems("import 'node:fs'\n", [])).toEqual(['Node 内置模块 node:fs'])
    expect(problems("import { readFileSync } from 'node:fs'\n", [])).toEqual(['Node 内置模块 node:fs'])
    expect(problems('const x = window.innerWidth', [])).toEqual(['全局变量 window'])
    expect(problems('if (typeof window !== "undefined") run()', [])).toEqual(['全局变量 window'])
    expect(problems("localStorage.setItem('a', 'b')", [])).toEqual(['全局变量 localStorage'])
    expect(problems('const bus = new BroadcastChannel("a")', [])).toEqual(['全局变量 BroadcastChannel'])
    expect(problems("import { createStore } from '@tanstack/react-store'", ['@tanstack/store'])).toEqual([
      '包 package.json 之外的依赖 @tanstack/react-store',
    ])
  })

  it('注释、字符串与对象属性里的同名词不算', () => {
    expect(problems("const x = 'window' // document", [])).toEqual([])
    expect(problems('const t = obj.self + a.location', [])).toEqual([])
    expect(problems("import { a } from './a'", [])).toEqual([])
    expect(problems('const window = dayWindow(clock, now)\nreturn window.end - window.start', [])).toEqual([])
    expect(problems("const text = `from 'x'` // import 'y'", [])).toEqual([])
  })
})
