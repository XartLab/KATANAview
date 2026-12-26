// SPDX-License-Identifier: AGPL-3.0-only
import { guessTitle } from '../../analysis/pine/declaration'
import { parseScript, SCRIPT_REF } from '../../analysis/script/definition'
import type { Layer } from './types'

const titleOf = (ref: string, script: string): string | null => {
  if (ref !== SCRIPT_REF) return guessTitle(script)
  const check = parseScript(script)
  return check.ok ? check.definition.title : null
}

/**
 * 图上哪一层是这份脚本的旧版：先认记着的那一层（id），没记着就认声明标题一样的，最后加的那层。
 * 改了再加，该换掉它，不是再叠一层。
 */
export function earlierLayer(
  layers: readonly Layer[],
  ref: string,
  script: string,
  id: string | null = null,
): Layer | undefined {
  const mine = layers.filter((layer) => layer.ref === ref && layer.script !== undefined)
  const title = titleOf(ref, script)
  return (
    mine.find((layer) => layer.id === id) ??
    (title === null ? undefined : mine.filter((layer) => titleOf(ref, layer.script!) === title).at(-1))
  )
}
