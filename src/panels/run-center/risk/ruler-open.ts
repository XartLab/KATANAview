// SPDX-License-Identifier: AGPL-3.0-only

// 「离回撤线还有多远」展开没有：记在浏览器本地，下次打开还是这样。只是个便利，存不了就当收起。
const KEY = 'katana.runCenter.rulerOpen'

export function readRulerOpen(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function writeRulerOpen(open: boolean): void {
  try {
    localStorage.setItem(KEY, open ? '1' : '0')
  } catch {
    // 存不了（隐私模式、配额）就不记
  }
}
