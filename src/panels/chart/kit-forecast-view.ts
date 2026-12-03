// SPDX-License-Identifier: AGPL-3.0-only
export function forecastView(length: number, horizon?: number) {
  if (horizon === undefined || !Number.isFinite(horizon) || horizon <= 0)
    return { from: Math.max(0, length - 100), to: length + 20 }
  const future = Math.ceil(horizon)
  return { from: Math.max(0, length - Math.max(20, Math.min(100, future * 4))), to: length + future + 2 }
}

export function forecastViewAfterLoad(length: number, horizon: number, interacted: boolean) {
  return interacted ? null : forecastView(length, horizon)
}
