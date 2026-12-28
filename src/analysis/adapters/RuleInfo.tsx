// SPDX-License-Identifier: AGPL-3.0-only
import { Button, Popover, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { InfoIcon } from 'lucide-react'

/** 件右上角的 ⓘ：口径收在弹层里，格里只写数。 */
export function RuleInfo({ text }: { text: string }) {
  const { t } = useLingui()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" aria-label={t`口径`}>
          <InfoIcon aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="kc-im-rule">
        {text}
      </PopoverContent>
    </Popover>
  )
}
