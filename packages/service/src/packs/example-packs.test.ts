// SPDX-License-Identifier: AGPL-3.0-only
// UZI 样板包的映射：用 UZI-Skill 契约（data-contracts.md，提交 3a295334）里的样例形状做夹具，真运行（要 Python、akshare、联网）没有验证。
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { checkPack } from './author.ts'

const UZI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'example-packs', 'uzi')
const load = async (name: string) => (await import(join(UZI, name))) as Record<string, any>
const fixture = async (name: string) =>
  JSON.parse(await (await import('node:fs/promises')).readFile(join(UZI, 'fixtures', name), 'utf8'))

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('UZI 映射', () => {
  it('评委共识按流派：全员弃权的流派是「不可用」，不当中性', async () => {
    const { consensusRows } = await load('runner/map.mjs')
    const rows = consensusRows(await fixture('panel.json'))
    const by = Object.fromEntries(rows.map((row: any) => [row.school, row]))
    expect(by.A).toMatchObject({
      judges: 3,
      bullish: 1,
      neutral: 1,
      bearish: 1,
      abstain: 0,
      state: 'available',
      avgScore: 55.7,
    })
    expect(by.C).toMatchObject({
      judges: 2,
      abstain: 2,
      state: 'unavailable',
      bullish: null,
      neutral: null,
      bearish: null,
      avgScore: null,
    })
    expect(by.F).toMatchObject({ judges: 2, bullish: 1, abstain: 1, state: 'available' })
    expect(rows.map((row: any) => row.school)).toEqual(['A', 'B', 'C', 'D', 'F'])
  })
  it('没有面板文件：没有行', async () => {
    const { consensusRows } = await load('runner/map.mjs')
    expect(consensusRows(null)).toEqual([])
  })
  it('估值摘要、催化剂日历、龙虎榜', async () => {
    const { valuationRows, catalystRows, lhbRows, fetchedAt } = await load('runner/map.mjs')
    const raw = await fixture('raw-data.json')
    expect(valuationRows(raw, '002273.XSHE')).toEqual([
      {
        symbol: '002273.XSHE',
        price: 29.03,
        dcfIntrinsic: 20.73,
        safetyMarginPct: -28.6,
        dcfVerdict: '🟠 略微高估',
        lboIrrPct: 21.7,
        compsVerdict: '🟢 便宜（PE 低于 75% 同行）',
        rating: '减持 (Underperform)',
        targetPrice: 20.73,
      },
    ])
    expect(catalystRows(raw).map((row: any) => row.date)).toEqual(['2026-04-15', '2026-04-28', '2026-06-30'])
    const seats = lhbRows(raw)
    expect(seats).toHaveLength(3)
    expect(seats[0]).toMatchObject({ seat: '机构专用', kind: 'institution', net: 44_000_000, youzi: null })
    expect(seats[2]).toMatchObject({ youzi: '成都帮', kind: 'seat', date: '2026-04-09' })
    expect(fetchedAt(raw)).toBe(Date.parse('2026-04-14T12:34:56+08:00'))
  })
  it('上游没核实 / 标了 fallback：空表，不冒充「没有」', async () => {
    const { valuationRows, lhbRows } = await load('runner/map.mjs')
    const raw = await fixture('raw-data.json')
    raw.dimensions['16_lhb'].data.verified = false
    raw.dimensions['20_valuation_models'].fallback = true
    expect(lhbRows(raw)).toEqual([])
    expect(valuationRows(raw, 'x')).toEqual([])
    expect(valuationRows({ dimensions: {} }, 'x')).toEqual([])
  })
  it('品种写法换成 UZI 的', async () => {
    const { toUziTicker } = await load('runner/uzi.mjs')
    expect(toUziTicker('600519.XSHG')).toBe('600519.SH')
    expect(toUziTicker('002273.XSHE')).toBe('002273.SZ')
    expect(toUziTicker('002273.SZ')).toBe('002273.SZ')
  })
  it('真运行器：经 MCP 起进程，四个数据集各取到表（缓存是夹具，不起 Python）', async () => {
    const work = mkdtempSync(join(tmpdir(), 'katana-uzi-'))
    cleanup.push(work)
    const pack = join(work, 'uzi')
    cpSync(UZI, pack, { recursive: true, filter: (source) => !source.includes('node_modules') })
    const cache = join(pack, 'vendor', 'UZI-Skill', 'skills', 'deep-analysis', 'scripts', '.cache', '002273.SZ')
    mkdirSync(cache, { recursive: true })
    // 夹具文件名用短横线（命名规则），UZI 缓存里叫 raw_data.json。
    cpSync(join(UZI, 'fixtures', 'raw-data.json'), join(cache, 'raw_data.json'))
    cpSync(join(UZI, 'fixtures', 'panel.json'), join(cache, 'panel.json'))
    cpSync(join(UZI, '..', '..', 'node_modules'), join(pack, 'node_modules'), { recursive: true, dereference: false })
    const symbol = { symbol: '002273.XSHE' }
    const report = await checkPack(pack, {
      params: { 'uzi.consensus': symbol, 'uzi.valuation': symbol, 'uzi.catalysts': symbol, 'uzi.lhb': symbol },
    })
    expect(report.errors).toEqual([])
    expect(report.trials.sort()).toEqual([
      '运行器 uzi › uzi.catalysts：取到 3 行，4 列',
      '运行器 uzi › uzi.consensus：取到 5 行，9 列',
      '运行器 uzi › uzi.lhb：取到 3 行，7 列',
      '运行器 uzi › uzi.valuation：取到 1 行，9 列',
    ])
  }, 120_000)
})

describe('UZI 运行器的输入与来源', () => {
  it('品种只认「六位代码.场所」，路径片段与参数样子的都拒', async () => {
    const { assertSymbol, loadReports } = await load('runner/uzi.mjs')
    for (const good of ['600519.XSHG', '002273.SZ', '430047.BJSE']) expect(assertSymbol(good)).toBe(good)
    for (const bad of ['../../x', '--help', '600519', '600519.XSHG/../..', '-600519.SH', '60051.SH', '600519.XXXX', ''])
      expect(() => assertSymbol(bad), bad).toThrow('symbol must look like')
    await expect(loadReports('../../etc', { dir: UZI, allowRun: false })).rejects.toThrow('symbol must look like')
  })
  it('运行上游之前核对 HEAD 是钉死的提交；不是就报错', async () => {
    const { assertPinned, headOf, PINNED_COMMIT } = await load('runner/uzi.mjs')
    const work = mkdtempSync(join(tmpdir(), 'katana-uzi-git-'))
    cleanup.push(work)
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: work, stdio: 'pipe' })
    git('init', '-q')
    git('commit', '-q', '--allow-empty', '-m', 'x')
    expect(await headOf(work)).not.toBe(PINNED_COMMIT)
    await expect(assertPinned(work)).rejects.toThrow('expected 3a295334')
    await expect(assertPinned(join(work, 'no-such'))).rejects.toThrow('unknown revision')
  })
  it('目录不是钉死的提交时，缓存里读出来的表标「未核对」，不冒充钉死的版本', async () => {
    const work = mkdtempSync(join(tmpdir(), 'katana-uzi-src-'))
    cleanup.push(work)
    const cache = join(work, 'skills', 'deep-analysis', 'scripts', '.cache', '002273.SZ')
    mkdirSync(cache, { recursive: true })
    cpSync(join(UZI, 'fixtures', 'raw-data.json'), join(cache, 'raw_data.json'))
    const { loadReports } = await load('runner/uzi.mjs')
    expect((await loadReports('002273.XSHE', { dir: work, allowRun: false })).pinned).toBe(false)
  })
})
