// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from 'react'

/**
 * 这份工具是不是画在看板的一格里。分量（EmphasisProvider）只在看板里由区域给；单开的分析面板没有区域，
 * 它里面写了 lg 的读数是这个工具最要紧的那个数，照旧画大字（决策记录 0059：大字档只给报头，是看板里的规矩）。
 */
export const BoardCellContext = createContext(false)

/** 看板那一块的涨跌颜色（决策记录 0019）：A 股看板在用户没选过时是 cn。挂到 body 上的悬停卡出了看板那一块，要自己带上。 */
export const UpDownContext = createContext<'cn' | undefined>(undefined)

export const useInBoardCell = (): boolean => useContext(BoardCellContext)

/**
 * 这一格改用组件库的件画（看盘「盘中」重搭，docs/architecture/ashare-board/live-tiles.md）。由看板格子给，单开的分析面板和别的页照旧。
 * 用户看过满意后旧画法删掉，这个开关一起删。
 */
export const LibraryViewContext = createContext(false)

export const useLibraryView = (): boolean => useContext(LibraryViewContext)
