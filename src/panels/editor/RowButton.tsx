// SPDX-License-Identifier: AGPL-3.0-only
import type { ComponentProps } from 'react'

/** 编辑器里能点的一行字：名单、报错、日志、标签都用它；长相由所在的名单定。 */
export function RowButton(props: ComponentProps<'button'>) {
  return <button type="button" {...props} />
}
