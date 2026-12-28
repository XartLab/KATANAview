// SPDX-License-Identifier: AGPL-3.0-only
// 通达信官网的每日盘后包（www.tdx.com.cn/products/data/data/g4day/YYYYMMDD.zip，约 2.7MB，收盘后约 17 点发布）：
// 一个交易日沪深京全部证券的不复权日线（昨收、开高低收、量（股）、额（元））和 GBK 名称。品种目录（代码、名称）从它来，北交所日线的备源也是它。
//
// 包里每个市场一对文件：{sh|sz|bj}{YYMMDD}.cod（代码表，每条 150 字节）与 .md1（行情块，每块 512 字节），小端。布局（#462 调研笔记第 1 节「通达信」，
// 事实来自 vibe-astock 的解析与 jing2uo/tdx2db（MIT）的 tdx/merge.go，2026-10-22 读，照事实自己写）：
//   代码表：[0,6) 代码（ASCII 数字），[32,34) 行情块序号（uint16），[40,72) 名称（GBK，\0 结尾）。
//   行情块：[4,12) 昨收，[12,44) 开、高、低、收（四个 double），[56,64) 量（uint64），[72,80) 额（double）。
// 北交所文件从 2022-05-06 的包起才有。通达信自编的板块指数（880、881）当日无价、整块是 0，不是证券，跳过。

import { unzipSync } from 'fflate'
import { UpstreamError } from '../http.ts'
import { ASHARE_VENUES, type AshareVenue } from './symbols.ts'

export const TDX_PACKAGE_URL = 'https://www.tdx.com.cn/products/data/data/g4day/'

const PREFIX: Record<AshareVenue, string> = { XSHG: 'sh', XSHE: 'sz', BJSE: 'bj' }
const COD = 150
const MD1 = 512
/** 北交所文件最早出现的那天（再早的包只有沪深）。 */
const BSE_FIRST_DAY = '20220506'

export type PackageRow = {
  venue: AshareVenue
  code: string
  name: string
  prevClose: number
  open: number
  high: number
  low: number
  close: number
  /** 股（指数是通达信原值）。 */
  volume: number
  /** 元。 */
  amount: number
}

/** 解析时多少只交一次。 */
const STEP_ROWS = 200

const broken = (text: string) => new UpstreamError(`通达信盘后包${text}，文件可能残缺或格式已变`)

/** 解析一天的盘后包（ymd 是 YYYYMMDD）。缺文件、条数对不上、代码或名称坏了都抛 UpstreamError，不把半个市场当全市场。 */
export function parsePackage(zip: Uint8Array, ymd: string): PackageRow[] {
  const steps = parsePackageSteps(zip, ymd)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

/** 同 parsePackage，按市场解压、每 STEP_ROWS 只交一次：整包一口气解要连着占约 0.3 秒（#3465）。 */
export function* parsePackageSteps(zip: Uint8Array, ymd: string): Generator<undefined, PackageRow[]> {
  const rows: PackageRow[] = []
  const gbk = new TextDecoder('gbk', { fatal: true })
  for (const venue of ASHARE_VENUES) {
    const stem = `${PREFIX[venue]}${ymd.slice(2)}`
    const files = unzipSync(zip, { filter: (file) => file.name === `${stem}.cod` || file.name === `${stem}.md1` })
    yield
    const cod = files[`${stem}.cod`]
    const md1 = files[`${stem}.md1`]
    if (!cod || !md1) {
      if (venue === 'BJSE' && ymd < BSE_FIRST_DAY) continue
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
      throw broken(`缺少 ${stem}.cod / .md1`)
    }
    if (cod.length % COD || md1.length % MD1 || cod.length / COD !== md1.length / MD1)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
      throw broken(`里 ${stem} 的条数对不上`)
    const codView = new DataView(cod.buffer, cod.byteOffset, cod.byteLength)
    const md1View = new DataView(md1.buffer, md1.byteOffset, md1.byteLength)
    for (let offset = 0; offset < cod.length; offset += COD) {
      if (offset % (COD * STEP_ROWS) === 0) yield
      const code = String.fromCharCode(...cod.subarray(offset, offset + 6))
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
      if (!/^\d{6}$/.test(code)) throw broken(`里出现不是 6 位数字的代码`)
      const block = codView.getUint16(offset + 32, true) * MD1
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
      if (block + MD1 > md1.length) throw broken(`里 ${venue} ${code} 的行情块越界`)
      const at = (field: number) => md1View.getFloat64(block + field, true)
      const close = at(36)
      if (!Number.isFinite(close) || close <= 0) continue
      const raw = cod.subarray(offset + 40, offset + 72)
      const end = raw.indexOf(0)
      let name: string
      try {
        name = gbk.decode(end < 0 ? raw : raw.subarray(0, end)).trim()
      } catch {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
        throw broken(`里 ${venue} ${code} 的名称不是 GBK`)
      }
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
      if (!name) throw broken(`里 ${venue} ${code} 有价格却没有名称`)
      rows.push({
        venue,
        code,
        name,
        prevClose: at(4),
        open: at(12),
        high: at(20),
        low: at(28),
        close,
        volume: Number(md1View.getBigUint64(block + 56, true)),
        amount: at(72),
      })
    }
  }
  return rows
}
