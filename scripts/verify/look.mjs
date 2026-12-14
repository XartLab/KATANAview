// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify look <看板> [--at <时刻>]：在车道上打开一份内置看板模板，量「看得见的样子」指标，出 look.json 与截图（#2207，#2206 第 3 层的机器部分）。
// 指标：可见数据格数、字号种数与最小字号、对比度（WCAG 公式，不是 axe，见 look-core.mjs）、被截断的格子数、空白占比、行高、数字列的对齐与小数位、设计系统外的颜色。
// 看板 id 是 src/analysis/board.ts 里 builtIn 的第一个参数，例：cn-live（综合看盘）、cn-theme-moves、cn-limit-up-review、cn-after。
// 证据包 .verify/<短提交>-look-<看板>/：look.json、manifest.json、full.png、tile-<序>-<格名>.png。一分钟规矩：超过 60 秒 manifest 标 overBudget（同 drive）。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fmtSeconds, isDirty, parseArgs, ROOT, shortCommit, VERIFY_DIR } from './common.mjs'
import { DEFAULT_AT, openLaneSession, settleBoard } from './lane-session.mjs'
import {
  checkContrast,
  judgeColumn,
  loadPalette,
  median,
  numericColumn,
  offSystemColors,
  whitespaceRatio,
} from './look-core.mjs'
import { measureBoard } from './look-page.mjs'

const BUDGET_MS = 60_000

/** 页面量到的原始数据 → 指标。palette 可注入（单测）。 */
export function summarize(raw, palette) {
  const contrast = checkContrast(raw.contrastGroups)
  const off = offSystemColors(raw.usedColors, palette)
  const tiles = raw.tiles.map((tile) => {
    const columns = tile.columns
      .filter((col) => numericColumn(col.cells))
      .map((col) => judgeColumn(col.header, col.cells))
    return {
      name: tile.name,
      rect: tile.rect,
      dataCells: tile.dataCells,
      dataRows: tile.dataRows,
      textNodes: tile.textNodes,
      rowHeight: {
        min: Math.min(...tile.rowHeights, Infinity) === Infinity ? null : Math.min(...tile.rowHeights),
        median: median(tile.rowHeights),
        max: tile.rowHeights.length ? Math.max(...tile.rowHeights) : null,
      },
      whitespace: whitespaceRatio(tile.rect.w, tile.rect.h, tile.rects),
      truncated: tile.truncated,
      emptyState: tile.emptyState,
      numericColumns: columns,
    }
  })
  const area = tiles.reduce((sum, tile) => sum + tile.rect.w * tile.rect.h, 0)
  const sizes = Object.keys(raw.fontSizes).map((key) => parseFloat(key))
  const columns = tiles.flatMap((tile) => tile.numericColumns)
  return {
    totals: {
      tiles: tiles.length,
      emptyStateTiles: tiles.filter((tile) => tile.emptyState.length > 0).length,
      visibleDataCells: tiles.reduce((sum, tile) => sum + tile.dataCells, 0),
      visibleDataRows: tiles.reduce((sum, tile) => sum + tile.dataRows, 0),
      fontSizeKinds: sizes.length,
      minFontPx: sizes.length ? Math.min(...sizes) : null,
      contrastChecked: contrast.checked,
      contrastFailing: contrast.failing,
      truncatedCells: tiles.reduce((sum, tile) => sum + tile.truncated.length, 0),
      whitespaceRatio: area
        ? Math.round(
            (tiles.reduce((sum, tile) => sum + tile.whitespace * tile.rect.w * tile.rect.h, 0) / area) * 1000,
          ) / 1000
        : null,
      numericColumns: columns.length,
      numericColumnsNotRightAligned: columns.filter((col) => !col.rightAligned).length,
      numericColumnsMixedDecimals: columns.filter((col) => !col.decimalsConsistent).length,
      offSystemColors: off.length,
    },
    fonts: { sizes: raw.fontSizes, families: raw.families, smoothing: raw.smoothing, dpr: raw.dpr },
    contrast,
    offSystemColors: off,
    tiles,
  }
}

const slug = (text) => text.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')

export async function look(argv) {
  const { positional, flags } = parseArgs(argv)
  const board = positional[0]
  const at = flags.at === true ? positional[1] : flags.at || DEFAULT_AT
  if (!board) {
    console.error(
      '用法：pnpm verify look <看板 id> [--at <时刻>]\n例：pnpm verify look cn-live（综合看盘）；id 见 src/analysis/board.ts 的 builtIn',
    )
    return 2
  }
  const started = Date.now()
  let session
  try {
    session = await openLaneSession({ at, board })
  } catch (error) {
    console.error(`look 失败：${error.message}`)
    return 1
  }
  try {
    const { page } = session
    const rows = await settleBoard(page)
    const out = join(VERIFY_DIR, `${shortCommit()}-look-${board}`)
    rmSync(out, { recursive: true, force: true })
    mkdirSync(out, { recursive: true })
    await page.screenshot({ path: join(out, 'full.png') })
    const raw = await page.evaluate(measureBoard)
    if (raw.error) throw new Error(raw.error)
    const shots = {}
    const tileEls = page.locator('.kc-board .kc-board-tile')
    for (let index = 0; index < (await tileEls.count()); index += 1) {
      const el = tileEls.nth(index)
      const name = (await el.getAttribute('aria-label')) ?? `格${index + 1}`
      const file = `tile-${String(index + 1).padStart(2, '0')}-${slug(name)}.png`
      await el.screenshot({ path: join(out, file) }).catch(() => {})
      shots[name] = file
    }
    const summary = summarize(raw, loadPalette())
    const durationMs = Date.now() - started
    const body = {
      kind: 'look',
      journey: `look-${board}`,
      board,
      boardName: session.boardName,
      commit: shortCommit(),
      dirty: isDirty(),
      at,
      viewport: raw.viewport,
      theme: raw.theme,
      updown: raw.updown,
      settledRows: rows,
      durationMs,
      budgetMs: BUDGET_MS,
      overBudget: durationMs > BUDGET_MS,
      status: 'done',
      screenshots: { full: 'full.png', tiles: shots },
      ...summary,
    }
    writeFileSync(join(out, 'look.json'), `${JSON.stringify(body, null, 2)}\n`)
    // manifest.json 是证据包的通用入口（evidence、report 都读它）；指标全文在 look.json。
    const { tiles, contrast, offSystemColors: off, fonts, ...head } = body
    writeFileSync(
      join(out, 'manifest.json'),
      `${JSON.stringify({ ...head, files: ['look.json', 'full.png'] }, null, 2)}\n`,
    )
    const t = summary.totals
    console.log(
      `look ${board}（${session.boardName}）@ ${at}：${fmtSeconds(durationMs)}${body.overBudget ? '（超过一分钟预算）' : ''}；证据包 ${relative(ROOT, out)}`,
    )
    console.log(
      `  ${t.tiles} 格（${t.emptyStateTiles} 格是空态）；可见数据格 ${t.visibleDataCells}、行 ${t.visibleDataRows}；字号 ${t.fontSizeKinds} 种、最小 ${t.minFontPx}px`,
    )
    console.log(
      `  对比度不达标 ${t.contrastFailing}/${t.contrastChecked} 处文字；被截断 ${t.truncatedCells} 处；空白占比 ${t.whitespaceRatio}`,
    )
    console.log(
      `  数字列 ${t.numericColumns} 列：没右对齐 ${t.numericColumnsNotRightAligned}、小数位不一致 ${t.numericColumnsMixedDecimals}；设计系统外的颜色 ${t.offSystemColors} 种`,
    )
    return 0
  } catch (error) {
    console.error(`look 失败：${error.message}`)
    return 1
  } finally {
    await session.close()
  }
}
