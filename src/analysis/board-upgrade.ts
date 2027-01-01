// SPDX-License-Identifier: AGPL-3.0-only
import { BUILT_IN_BOARDS, layoutKey, parseBoard, type Board } from './board'

// 存着的看板跟不跟新版面（#3124，用户 2026-12-26：点「看盘」切到的还是旧布局）。
// 从模板新建的看板带着它来自哪一版（base，layoutKey）：版面跟那一版一模一样就是没改过，读出来直接换成新的；改过的不动，只提示有新版面。

/** 加 base 之前发过的「盘前盘中盘后」的各版（layoutKey，由各次提交的 board.ts 算出来）。以后的版本存着 base，不往这里加。 */
const BEFORE_BASE: Readonly<Record<string, ReadonlySet<string>>> = {
  'cn-review': new Set([
    '12m9xuyg88l',
    '1966j3c7vqg',
    '1gkctwimbqw',
    '1r6zzcs3mya',
    '1td46jb7aim',
    '20fj2woojwo',
    '24yo5nreky3',
    '26g7h7hq6sb',
    '26y04th9na1',
    '9tmnb2szoq',
  ]),
}

const builtIn = (board: Board): Board | null =>
  board.preset !== undefined && board.preset in BEFORE_BASE
    ? (BUILT_IN_BOARDS.find((item) => item.id === board.preset)?.board ?? null)
    : null

/** current 是新的或不归这里管；fresh 是没改过、该换成新版面；custom 是改过、只提示。 */
export function boardAge(board: Board): 'current' | 'fresh' | 'custom' {
  const latest = builtIn(board)
  if (!latest || board.base === latest.base) return 'current'
  const key = layoutKey(board)
  if (key === latest.base) return 'current'
  const untouched = board.base === undefined ? BEFORE_BASE[board.preset!].has(key) : key === board.base
  return untouched ? 'fresh' : 'custom'
}

/** 换成新版面：停在原来那一页，手动换过页的还算换过。 */
export function upgradeBoard(board: Board): Board {
  const latest = builtIn(board)
  if (!latest?.pages) return board
  const id = board.pages?.[board.page ?? 0]?.id
  const page = Math.max(
    0,
    latest.pages.findIndex((item) => item.id === id),
  )
  return {
    ...latest,
    page,
    tiles: latest.pages[page].tiles,
    ...(board.pagePicked ? { pagePicked: board.pagePicked } : {}),
  }
}

/** 留着现在的版面、不再提示：记成新版的。 */
export function keepBoard(board: Board): Board {
  const latest = builtIn(board)
  return latest?.base ? { ...board, base: latest.base } : board
}

/**
 * 看板顶上写哪一句：offer 是「有新版面」，done 是「已换成新版面」、能撤销，null 是不写。before 是换之前的布局（面板设置 boardBefore）。
 * 换完又改过布局就不能撤销了：放回去会把后来的改动一起丢掉。
 */
export function updateBanner(board: Board, before: string): 'offer' | 'done' | null {
  const latest = builtIn(board)
  if (before !== '' && latest && layoutKey(board) === latest.base && parseBoard(before)) return 'done'
  return boardAge(board) === 'custom' ? 'offer' : null
}

/** 没改过的旧看板读出来就是新版面；别的原样返回。 */
export const freshBoard = (board: Board): Board => (boardAge(board) === 'fresh' ? upgradeBoard(board) : board)
