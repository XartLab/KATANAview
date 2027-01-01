// SPDX-License-Identifier: AGPL-3.0-only
// 重试间隔和交易所收单时限要用同一只单调钟，不能受系统校时影响。
export type RetryClock = {
  now(): number
  after(ms: number, run: () => void): ReturnType<typeof setTimeout>
}

export const retryClock: RetryClock = {
  now: () => performance.now(),
  after: (ms, run) => setTimeout(run, ms),
}
