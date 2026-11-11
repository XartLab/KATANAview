// SPDX-License-Identifier: AGPL-3.0-only
import { BUILT_IN_TOOLS } from '../../analysis/tools'

/** 看板里一个工具的名字；写着一个现在没有的工具编号（内置工具改名、删了）时照实显示编号。 */
export const boardToolName = (id: string): string => BUILT_IN_TOOLS.find((tool) => tool.id === id)?.name ?? id
