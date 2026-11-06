// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { parquetWriteBuffer } from 'hyparquet-writer'
import type { Series, Warehouse } from './warehouse.ts'

// Parquet 导出（#1623 已定的第 1 条：Parquet 只做导出，不做存储格式；依据 #1621：Parquet 不能追加、读写比 DBN 慢 1.7 倍以上）。
// 给 pandas、DuckDB、Arrow 这些外部分析工具用：把仓库里一个序列的一段时间导成一个 .parquet 文件，只读仓库、不动仓库。
// 列与 DBN 的记录一一对应，且无损：ts_event 是纳秒（INT64），open / high / low / close 是 1e-9 定点整数（INT64，同 DBN 的 fixed_price，除以 1e9 得价格），
// volume 是落盘时的整数（INT64），qty_decimals 是它缩放的小数位数（volume ÷ 10^qty_decimals 得数量）。不换成浮点，免得分析时悄悄丢精度。
// 库：hyparquet-writer 0.18.0（MIT，纯 JS，不带原生模块与 wasm；2026-11-06 npm 上读到的版本与许可证）。写到临时文件再 rename，不留半截文件。

const INT64_MAX = 2n ** 63n - 1n

export type ParquetExport = { rows: number; bytes: number }

export async function exportParquet(
  warehouse: Warehouse,
  series: Series,
  range: { start: bigint; end: bigint },
  path: string,
): Promise<ParquetExport> {
  const columns = await warehouse.readColumns({ ...series, ...range })
  if (columns.volume.some((value) => value > INT64_MAX)) throw new RangeError('volume does not fit INT64')
  const buffer = parquetWriteBuffer({
    columnData: [
      { name: 'ts_event', data: columns.ts, type: 'INT64' },
      { name: 'open', data: columns.open, type: 'INT64' },
      { name: 'high', data: columns.high, type: 'INT64' },
      { name: 'low', data: columns.low, type: 'INT64' },
      { name: 'close', data: columns.close, type: 'INT64' },
      {
        name: 'volume',
        data: new BigInt64Array(columns.volume.buffer, columns.volume.byteOffset, columns.rows),
        type: 'INT64',
      },
      { name: 'qty_decimals', data: Int32Array.from(columns.qtyDecimals), type: 'INT32' },
    ],
  })
  const temporary = `${path}.${randomBytes(4).toString('hex')}.tmp`
  try {
    await writeFile(temporary, new Uint8Array(buffer))
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
  return { rows: columns.rows, bytes: buffer.byteLength }
}
