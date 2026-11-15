// SPDX-License-Identifier: AGPL-3.0-only
// 浏览器测试用：把夹具扩展（e2e/fixtures/extensions/<扩展>/）的部件打成单文件脚本（IIFE，React 与 SDK 一起打进去），
// 连同 package.json 放到 node_modules/.cache/katana-e2e/extensions/<扩展>/；浏览器测试经 /__test/packs 把这个目录装进本机服务的登记表。
// 用法：node e2e/fixtures/extensions/build.mjs
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'

const ROOT = resolve(import.meta.dirname, '..', '..', '..')
const EXTENSIONS = ['demo-widgets']
export const OUT = join(ROOT, 'node_modules', '.cache', 'katana-e2e', 'extensions')

for (const extension of EXTENSIONS) {
  const source = join(import.meta.dirname, extension)
  const out = join(OUT, extension)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  cpSync(join(source, 'package.json'), join(out, 'package.json'))
  const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'))
  for (const widget of manifest.katana.contributes.widgets) {
    const name = widget.entry.replace(/^dist\//, '').replace(/\.js$/, '')
    await build({
      root: ROOT,
      configFile: false,
      publicDir: false,
      logLevel: 'warn',
      define: { 'process.env.NODE_ENV': '"production"' },
      build: {
        write: true,
        outDir: join(out, 'dist'),
        emptyOutDir: false,
        minify: false,
        sourcemap: false,
        lib: {
          entry: join(source, 'src', `${name}.ts`),
          name: 'katanaWidget',
          formats: ['iife'],
          fileName: () => `${name}.js`,
        },
      },
    })
  }
}
