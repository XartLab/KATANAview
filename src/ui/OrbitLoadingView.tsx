// SPDX-License-Identifier: AGPL-3.0-only
import { LoadingView as LoadingViewBase } from '@katana-ui/react'
import type { ComponentProps } from 'react'
import { LoadingOrbit } from './LoadingOrbit'
import { useLoadingTexts } from './loading-texts'

export function OrbitLoadingView({
  header,
  ...props
}: Omit<ComponentProps<typeof LoadingViewBase>, 'texts' | 'labels'>) {
  const labels = useLoadingTexts()
  return (
    <LoadingViewBase
      labels={labels}
      {...props}
      header={
        <>
          {header}
          <LoadingOrbit label={labels.loadingLed} />
        </>
      }
    />
  )
}
