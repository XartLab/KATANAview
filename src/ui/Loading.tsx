// SPDX-License-Identifier: AGPL-3.0-only
import { Loading as LoadingBase } from '@katana-ui/react'
import type { ComponentProps, Ref } from 'react'
import { LoadingOrbit } from './LoadingOrbit'
import { useLoadingTexts } from './loading-texts'

// KatanaUI 0.8.0 的 Loading 在延迟结束后才挂载 header，沿用它的计时、超时和重试。
export function Loading({
  header,
  orbitRef,
  ...props
}: Omit<ComponentProps<typeof LoadingBase>, 'texts' | 'labels'> & { orbitRef?: Ref<HTMLSpanElement> }) {
  const labels = useLoadingTexts()
  return (
    <LoadingBase
      {...props}
      labels={labels}
      lines={1}
      header={
        <>
          {header}
          <LoadingOrbit label={labels.loadingLed} ref={orbitRef} />
        </>
      }
    />
  )
}
