// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import {
  DESKTOP_ENTRIES,
  findChunks,
  findMainMarkers,
  findSimMarkers,
  MAIN_MARKERS,
  SIM_MARKERS,
} from './check-service-bundle.mjs'

const REPO = fileURLToPath(new URL('../../../', import.meta.url))
const walk = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(join(directory, entry.name))
      : entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')
        ? [readFileSync(join(directory, entry.name), 'utf8')]
        : [],
  )

describe('服务产物检查', () => {
  it('每个标记都真的出现在 dev/ 或模拟市场的源码里（标记不会悄悄过时）', () => {
    const source = [
      ...walk(join(REPO, 'packages/service/src/dev')),
      ...walk(join(REPO, 'packages/market/src/sim')),
    ].join('\n')
    for (const marker of SIM_MARKERS) expect(source, marker).toContain(marker)
  })

  it('把 dev/ 的入口源码塞进去会被报出来；注释里提到不算', () => {
    const lanes = readFileSync(join(REPO, 'packages/service/src/dev/lanes.ts'), 'utf8')
    expect(findSimMarkers(lanes)).toContain('createLanes')
    expect(findSimMarkers("const url = '/__test/lanes'")).toEqual(['/__test/lanes'])
    expect(findSimMarkers('// createSimFeed 只在开发入口里\n/* SIM1USDT */\nconst a = 1')).toEqual([])
  })

  it('主进程的标记：真的是 ws 里的字符串，主进程的包里有它就报', () => {
    const ws = readFileSync(join(REPO, 'packages/service/node_modules/ws/lib/permessage-deflate.js'), 'utf8')
    expect(findMainMarkers(ws)).toContain('permessage-deflate')
    expect(MAIN_MARKERS.length).toBeGreaterThan(0)
    expect(findMainMarkers('const a = 1')).toEqual([])
  })
})

describe('findChunks', () => {
  it('只有入口不报；多出来的 .cjs 分块要报，别的文件不管', () => {
    expect(findChunks(['main.cjs', 'preload.cjs', 'service.cjs', 'web'], DESKTOP_ENTRIES)).toEqual([])
    expect(findChunks(['main.cjs', 'dist-abc.cjs', 'rolldown-runtime-x.cjs', 'a.map'], DESKTOP_ENTRIES)).toEqual([
      'dist-abc.cjs',
      'rolldown-runtime-x.cjs',
    ])
    expect(findChunks(['katana-web.cjs', 'x.cjs'], ['katana-web.cjs'])).toEqual(['x.cjs'])
  })
})
