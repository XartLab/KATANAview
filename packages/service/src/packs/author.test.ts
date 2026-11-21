// SPDX-License-Identifier: AGPL-3.0-only
// katana-pack 的 create 与 check（#2060）：从模板起包、校验过、坏清单不过、两个样板包过；check 不联网（--offline），试取在 uzi 的映射测试里走真运行器。
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { buildWidget, checkPack, createPack, formatReport, idFromDir, widgetBuilds } from './author.ts'
import { devInstall } from './author-dev.ts'
import { main } from './author-cli.ts'
import { PackError } from './types.ts'

const EXAMPLES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'example-packs')
const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'katana-pack-author-'))
  cleanup.push(dir)
  return dir
}

describe('katana-pack create', () => {
  it('目录名成包 id；模板里的占位都换掉', async () => {
    expect(idFromDir('/x/katana-pack-My_Pack')).toBe('my-pack')
    const dir = join(tmp(), 'katana-pack-hello')
    const made = await createPack(dir, { name: 'Hello', author: 'Ann', now: () => new Date('2026-11-17T00:00:00Z') })
    expect(made.id).toBe('hello')
    expect(made.files).toContain('package.json')
    expect(made.files).toContain('optional/runner/server.mjs')
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    expect(manifest.katana.id).toBe('hello')
    expect(readFileSync(join(dir, 'LICENSE'), 'utf8')).toContain('Copyright (c) 2026 Ann')
    for (const file of made.files) expect(readFileSync(join(dir, file), 'utf8')).not.toMatch(/\{\{\w+\}\}/)
  })
  it('带一份按目录生成的数据集类型，给示例部件用；`types` 命令可以随时重生成', async () => {
    const dir = join(tmp(), 'katana-pack-typed')
    const made = await createPack(dir)
    const file = join(dir, 'optional/widget/src/katana-datasets.d.ts')
    expect(made.files).toContain('optional/widget/src/katana-datasets.d.ts')
    expect(readFileSync(file, 'utf8')).toContain("'cn.indices': {")
    const lines: string[] = []
    expect(await main(['types', dir], (line) => lines.push(line))).toBe(0)
    expect(readFileSync(join(dir, 'widgets-src/katana-datasets.d.ts'), 'utf8')).toBe(readFileSync(file, 'utf8'))
    expect(lines[0]).toMatch(/已写 .*katana-datasets\.d\.ts（\d+ 个数据集）/)
    expect(await main(['types', dir, '--service', 'http://127.0.0.1:1'], () => {})).toBe(2)
  })
  it('非空目录不覆盖，坏 id 不收', async () => {
    const dir = tmp()
    writeFileSync(join(dir, 'x'), '1')
    await expect(createPack(dir, { id: 'ok-id' })).rejects.toThrow('不是空目录')
    await expect(createPack(join(dir, 'sub'), { id: 'Bad_ID' })).rejects.toThrow('不合格')
  })
})

describe('katana-pack check', () => {
  it('新起的包过校验', async () => {
    const dir = join(tmp(), 'fresh')
    await createPack(dir, { id: 'fresh' })
    const report = await checkPack(dir, { offline: true })
    expect(report.errors).toEqual([])
    expect(report.ok).toBe(true)
    expect(formatReport(report)).toContain('通过：fresh')
  })
  it('清单坏了不过，原因带路径', async () => {
    const dir = join(tmp(), 'broken')
    await createPack(dir, { id: 'broken' })
    const path = join(dir, 'package.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8'))
    manifest.katana.contributes.tools[0].file = './tools/missing.json'
    writeFileSync(path, JSON.stringify(manifest))
    const report = await checkPack(dir, { offline: true })
    expect(report.ok).toBe(false)
    expect(report.errors.join('\n')).toContain('missing.json')
  })
  it('两个样板包都过', async () => {
    for (const name of ['ashare-market', 'uzi']) {
      const report = await checkPack(join(EXAMPLES, name), { offline: true })
      expect(report.errors, name).toEqual([])
      expect(report.ok, name).toBe(true)
    }
  }, 60_000)
  it('命令行：create 再 check 退出码', async () => {
    const dir = join(tmp(), 'cli-made')
    const lines: string[] = []
    expect(await main(['create', dir, '--name', 'Cli'], (line) => lines.push(line))).toBe(0)
    expect(await main(['check', dir, '--offline'], (line) => lines.push(line))).toBe(0)
    expect(await main(['create', dir], (line) => lines.push(line))).toBe(1)
    expect(existsSync(join(dir, 'datasets', 'indices.yaml'))).toBe(true)
  })
})

describe('部件编译入口', () => {
  it('只找清单里有源码的', async () => {
    const dir = join(tmp(), 'w')
    await createPack(dir, { id: 'widgety' })
    expect(await widgetBuilds(dir)).toEqual([])
  })
})

// ---- 独立审 #2123 的修改（每条一个修前会红的测试）----
describe('dev：权限确认与重复运行', () => {
  const PNPM_TIMEOUT = 120_000
  const dataOf = () => join(tmp(), 'data')
  const profile = (data: string) => join(data, 'packs', 'profiles', 'default.yaml')

  it(
    '不加 --yes 不装：没有终端就拒，profile 与 node_modules 都不留；加 --yes 才装，并醒目写明',
    async () => {
      const dir = join(tmp(), 'katana-pack-devp')
      await createPack(dir, { id: 'devp' })
      const data = dataOf()
      const lines: string[] = []
      expect(await main(['dev', dir, '--once', '--data-dir', data], (line) => lines.push(line))).toBe(1)
      expect(lines.join('\n')).toContain('api.example.com')
      expect(lines.join('\n')).toContain('没有装')
      expect(existsSync(profile(data))).toBe(false)
      expect(existsSync(join(data, 'packs', 'node_modules', 'katana-pack-devp'))).toBe(false)
      lines.length = 0
      expect(await main(['dev', dir, '--once', '--yes', '--data-dir', data], (line) => lines.push(line))).toBe(0)
      expect(lines.join('\n')).toContain('!! 已加 --yes')
      expect(readFileSync(profile(data), 'utf8')).toContain('katana-pack-devp')
    },
    PNPM_TIMEOUT,
  )

  it(
    '第二次运行：已装就重载，不重装，profile 里只有一项',
    async () => {
      const dir = join(tmp(), 'katana-pack-twice')
      await createPack(dir, { id: 'twice' })
      const data = dataOf()
      const lines: string[] = []
      const run = () => main(['dev', dir, '--once', '--yes', '--data-dir', data], (line) => lines.push(line))
      expect(await run()).toBe(0)
      lines.length = 0
      expect(await run()).toBe(0)
      expect(lines.join('\n')).toContain('已经装着')
      expect(readFileSync(profile(data), 'utf8').match(/katana-pack-twice/g)).toHaveLength(1)
    },
    PNPM_TIMEOUT,
  )

  it('pnpm 失败：带出原文，本机路径换成占位', async () => {
    const dir = join(tmp(), 'katana-pack-boom')
    await createPack(dir, { id: 'boom' })
    const data = dataOf()
    const result = await devInstall(dir, {
      dataDir: data,
      confirm: async () => true,
      run: async (_command, args, cwd) => {
        throw new PackError(`pnpm ${args.join(' ')} 失败：ERR_PNPM_BOOM cannot link ${dir} in ${cwd}`)
      },
    })
    expect(result.state).toBe('failed')
    const message = (result as { message: string }).message
    expect(message).toContain('ERR_PNPM_BOOM cannot link')
    expect(message).toContain('<包目录>')
    expect(message).not.toContain(dir)
    expect(message).not.toContain(data)
  })
})

describe('check 对照打包清单', () => {
  it('模板的 files 白名单覆盖所有贡献目录', () => {
    const template = JSON.parse(
      readFileSync(join(EXAMPLES, '..', '..', '..', 'templates', 'katana-pack', 'package.json'), 'utf8'),
    )
    for (const dirName of ['datasets', 'tools', 'boards', 'scripts', 'palettes', 'i18n', 'help', 'runner', 'dist'])
      expect(template.files).toContain(dirName)
  })
  it('清单引用的文件不在 pnpm pack 的清单里就不通过', async () => {
    const dir = join(tmp(), 'leaky')
    await createPack(dir, { id: 'leaky' })
    const path = join(dir, 'package.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8'))
    manifest.files = manifest.files.filter((name: string) => name !== 'tools')
    writeFileSync(path, JSON.stringify(manifest))
    const report = await checkPack(dir, { offline: true })
    expect(report.ok).toBe(false)
    expect(report.errors.join('\n')).toContain('tools/symbol-readout.json')
  }, 60_000)
  it('通过时如实说只查了工具与看板的外壳', async () => {
    const dir = join(tmp(), 'shallow')
    await createPack(dir, { id: 'shallow' })
    const report = await checkPack(dir, { offline: true })
    expect(report.ok).toBe(true)
    expect(formatReport(report)).toContain('只查了外壳：工具与看板的深校验在装进应用时做')
  }, 60_000)
})

describe('命令行路径', () => {
  it('相对路径按 INIT_CWD 解析，不按进程的工作目录', async () => {
    const parent = tmp()
    const lines: string[] = []
    const before = process.env.INIT_CWD
    process.env.INIT_CWD = parent
    try {
      expect(await main(['create', 'rel-pack', '--name', 'Rel'], (line) => lines.push(line))).toBe(0)
      expect(existsSync(join(parent, 'rel-pack', 'package.json'))).toBe(true)
      expect(await main(['check', 'rel-pack', '--offline'], (line) => lines.push(line))).toBe(0)
    } finally {
      if (before === undefined) delete process.env.INIT_CWD
      else process.env.INIT_CWD = before
    }
  }, 60_000)
  it('包带 bin：katana-pack', () => {
    const service = JSON.parse(readFileSync(join(EXAMPLES, '..', 'package.json'), 'utf8'))
    expect(service.bin['katana-pack']).toBe('./bin/katana-pack.mjs')
    expect(existsSync(join(EXAMPLES, '..', 'bin', 'katana-pack.mjs'))).toBe(true)
  })
})

describe('katana-pack 编译带 KatanaUI 的示例部件', () => {
  it('单文件脚本：样式与字体按 data: 内联，没有外链，部件源码里的类型引用也能过', async () => {
    const dir = join(tmp(), 'katana-pack-built')
    await createPack(dir)
    // 模板 README 的第一步：optional/widget/src 搬成 widgets-src。
    cpSync(join(dir, 'optional/widget/src'), join(dir, 'widgets-src'), { recursive: true })
    const out = await buildWidget(dir, { entry: 'dist/widget.js', source: join(dir, 'widgets-src/widget.tsx') })
    const code = readFileSync(out, 'utf8')
    // 沙箱页的 CSP 只放行内联脚本、内联样式与 data: 的字体：产物里不能指向任何外部地址。
    expect(code).toContain('createElement("style")')
    expect(code).toMatch(/data:font\/woff2;base64,/)
    expect(code).not.toMatch(/url\(["']?https?:/)
    expect(code).not.toMatch(/@import/)
    // 旁边没有单独的 .css 文件（会被页面的 CSP 挡住）。
    expect(existsSync(join(dir, 'dist', 'style.css'))).toBe(false)
  }, 120_000)
})
