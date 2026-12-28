// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { IconButton } from '../../ui/IconButton'

/** what 是重放什么，不写是当天走势。 */
export function ReplayButton(props: { playing: boolean; disabled: boolean; what?: string; onClick: () => void }) {
  const { t } = useLingui()
  return (
    <IconButton
      label={props.playing ? t`停止重放` : (props.what ?? t`重放当天走势`)}
      title={props.playing ? t`停止重放` : (props.what ?? t`用 12 秒重放当天走势`)}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <span aria-hidden="true" className="kc-br-play">
        {props.playing ? '■' : '▶'}
      </span>
    </IconButton>
  )
}
