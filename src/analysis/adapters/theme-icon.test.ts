// SPDX-License-Identifier: AGPL-3.0-only
import { BatteryCharging, Cpu, Hash, MemoryStick } from 'lucide-react'
import { expect, it } from 'vite-plus/test'
import { themeIconOf } from './theme-icon'

it('名字里写得明白的才配图标，认不出的都是「#」', () => {
  expect(themeIconOf('存储芯片')).toBe(MemoryStick)
  expect(themeIconOf('先进封装')).toBe(Cpu)
  expect(themeIconOf('固态电池装备')).toBe(BatteryCharging)
  for (const name of ['央企', '珠海国资', 'BPO', '3GWh项目', '']) expect(themeIconOf(name)).toBe(Hash)
})
