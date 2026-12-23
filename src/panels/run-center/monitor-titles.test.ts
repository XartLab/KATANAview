// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// 面板给每个事件码配了标题（走 lingui）。服务端新加一个会推送的事件码却没在面板配标题，这里变红。
const serviceRoot = join(import.meta.dirname, '../../../packages/service/src')

function serverEventCodes(): string[] {
  const found = new Set<string>()
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts'))
        for (const match of readFileSync(path, 'utf8').matchAll(/\bcode: '([a-z]+(?:\.[A-Za-z]+)+)'/g))
          found.add(match[1]!)
    }
  }
  walk(serviceRoot)
  found.delete('channel.test')
  return [...found].sort()
}

describe('监控页事件标题', () => {
  it('服务端会推送的每个事件码，面板都有标题', () => {
    const source = readFileSync(join(import.meta.dirname, 'MonitorView.tsx'), 'utf8')
    const codes = serverEventCodes()
    expect(codes).toContain('instance.attachFailed')
    expect(codes.filter((code) => !source.includes(`'${code}': t\``))).toEqual([])
  })
})
