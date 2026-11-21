// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { WIDGET_DATASET_NAMESPACES } from '@katana/widget-sdk'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { loadCatalog } from './author.ts'
import { datasetCatalog, datasetCatalogSchema, renderDatasetTypes, schemaToType } from './dataset-catalog.ts'

describe('数据集目录', () => {
  const catalog = datasetCatalog()

  it('列出标准数据集，格式过 schema，同一份输入永远同一份输出', () => {
    expect(catalog.datasets.length).toBeGreaterThan(20)
    expect(datasetCatalogSchema.safeParse(catalog).success).toBe(true)
    expect(JSON.stringify(datasetCatalog())).toBe(JSON.stringify(catalog))
    const ids = catalog.datasets.map((entry) => entry.id)
    expect(ids).toEqual([...ids].sort((a, b) => a.localeCompare(b)))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('只列部件查得到的命名空间：账户、台账这类不在，开发用的 sim 也不在', () => {
    for (const entry of catalog.datasets) {
      expect(WIDGET_DATASET_NAMESPACES.has(entry.namespace), entry.id).toBe(true)
      expect(entry.id.startsWith(`${entry.namespace}.`)).toBe(true)
    }
    expect(catalog.datasets.some((entry) => entry.namespace === 'sim')).toBe(false)
  })

  it('带名字、字段（含单位与角色）、参数、市场', () => {
    const indices = catalog.datasets.find((entry) => entry.id === 'cn.indices')!
    expect(indices.markets).toEqual(['XSHG', 'XSHE', 'BJSE'])
    expect(indices.fields.map((field) => field.name)).toEqual(expect.arrayContaining(['symbol', 'name', 'last']))
    const boards = catalog.datasets.find((entry) => entry.id === 'cn.boards')!
    expect(boards.params).toMatchObject({ required: ['type'], properties: { type: { enum: ['concept', 'industry'] } } })
    expect(catalog.datasets.find((entry) => entry.id === 'crypto.tickers')!.markets).toEqual([])
  })
})

describe('参数的 JSON Schema 转 TS 类型', () => {
  it('对象、必填、枚举、数组、数、布尔', () => {
    expect(
      schemaToType({
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['concept', 'industry'] },
          days: { type: 'integer' },
          flag: { type: 'boolean' },
          kinds: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } },
          'odd-name': { type: 'string' },
        },
        required: ['type'],
      }),
    ).toBe(
      "{ type: 'concept' | 'industry'; days?: number; flag?: boolean; kinds?: ('a' | 'b')[]; 'odd-name'?: string }".replace(
        "'odd-name'",
        '"odd-name"',
      ),
    )
  })
  it('认不得的写成 unknown，空对象写 {}', () => {
    expect(schemaToType({ type: 'null' })).toBe('unknown')
    expect(schemaToType({ type: 'object' })).toBe('{}')
  })
})

describe('生成的类型声明', () => {
  const text = renderDatasetTypes(datasetCatalog())

  it('每个数据集一项，带 params 与 row；字段按类型、缺的是 null', () => {
    for (const entry of datasetCatalog().datasets) expect(text).toContain(`'${entry.id}': {`)
    expect(text).toContain("declare module '@katana/widget-sdk'")
    expect(text).toContain('symbol: string | null')
    expect(text).toContain('/** Name (')
  })

  it('同一份目录永远生成同一份文本', () => {
    expect(renderDatasetTypes(datasetCatalog())).toBe(text)
  })
})

describe('生成的类型真的起作用（用 TypeScript 编一遍）', () => {
  const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
  it('声明能编译；已登记的数据集参数写错、字段类型写错都报错，没登记的编号仍可用', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-types-'))
    try {
      writeFileSync(join(dir, 'katana-datasets.d.ts'), renderDatasetTypes(datasetCatalog()))
      writeFileSync(
        join(dir, 'probe.ts'),
        [
          "import type { WidgetHost } from '@katana/widget-sdk'",
          'declare const host: WidgetHost',
          "export async function typed() { const table = await host.query('cn.boards', { type: 'concept' }); const name: string | null = table.rows[0]!.name; return name }",
          '// @ts-expect-error 参数的枚举值不对',
          "export const badParam = host.query('cn.boards', { type: 'bogus' })",
          '// @ts-expect-error 缺必填参数 type',
          "export const missing = host.query('cn.boards', {})",
          '// @ts-expect-error name 是 string | null，不是 number',
          "export async function wrongRow() { const table = await host.query('cn.boards', { type: 'concept' }); const n: number = table.rows[0]!.name; return n }",
          "export const free = host.query('pack.my.dataset', { anything: 1 })",
          '',
        ].join('\n'),
      )
      writeFileSync(
        join(dir, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            strict: true,
            noEmit: true,
            module: 'esnext',
            moduleResolution: 'bundler',
            target: 'es2023',
            lib: ['es2023', 'dom'],
            types: [],
            allowImportingTsExtensions: true,
            paths: { '@katana/widget-sdk': [join(REPO, 'packages/widget-sdk/src/index.ts')] },
          },
          include: ['*.ts'],
        }),
      )
      await promisify(execFile)(join(REPO, 'node_modules/.bin/tsrs'), ['-p', join(dir, 'tsconfig.json')], { cwd: REPO })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('GET /datasets', () => {
  const ORIGIN = 'katana://app'
  const TOKEN = generateToken()
  const running: Service[] = []
  afterEach(async () => {
    await Promise.all(running.splice(0).map((service) => service.close()))
  })
  async function start() {
    const service = createService({ token: TOKEN, allowedOrigins: [ORIGIN], version: '1.2.3' })
    running.push(service)
    return service.listen()
  }

  it('带 token 回目录；不带 token 是 401', async () => {
    const port = await start()
    const reply = await send({ port, path: '/datasets', headers: goodHeaders(port, ORIGIN, TOKEN) })
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toEqual(datasetCatalog())
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    delete headers.authorization
    expect((await send({ port, path: '/datasets', headers })).status).toBe(401)
  })

  it('命令行凭 token 与给定的 Origin 取到同一份目录；token 错了报清楚', async () => {
    const port = await start()
    const url = `http://127.0.0.1:${port}`
    expect(await loadCatalog({ url, token: TOKEN, origin: ORIGIN })).toEqual(datasetCatalog())
    await expect(loadCatalog({ url, token: 'nope', origin: ORIGIN })).rejects.toThrow(/401/)
  })
})
