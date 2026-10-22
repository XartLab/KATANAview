// SPDX-License-Identifier: AGPL-3.0-only
/** 对话框里的结果说明：一直挂着、只换字，读屏才念得出来。 */
export function FormMessage({ text, bad }: { text: string | null; bad?: boolean }) {
  return (
    <p className={`kc-lt-message${bad ? ' is-bad' : ''}`} role="status">
      {text ?? ''}
    </p>
  )
}
