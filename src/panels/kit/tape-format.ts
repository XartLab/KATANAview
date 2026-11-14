// SPDX-License-Identifier: AGPL-3.0-only
import { AUTO_SIZE, formatQuantity, type QuantityUnits, type SizeFormat } from '@katana-ui/react/quant/format'
import { quantityOf, type TapeRow } from './tape-model'

// 成交带数量的写法。单独一个文件：tape-model（还有经它的 tl-model）要能被 e2e 在 Node 里载入，
// 而 @katana-ui/react 是 node_modules 里的 .ts 源码，Node 不转译，运行时代码不能放在 tape-model 里。

/** 数量：按单位取币量或美元金额，再按写法缩写、留小数（@katana-ui/react/quant/format）。 */
export const formatSize = (row: TapeRow, units: QuantityUnits, format: SizeFormat = AUTO_SIZE) =>
  formatQuantity(quantityOf(row, units), units, format)

/** 平均量（ATAS 的 Avg.Vol.）：合成的这一笔里每一笔平均多少。 */
export const formatAverage = (row: TapeRow, units: QuantityUnits, format: SizeFormat = AUTO_SIZE) =>
  formatQuantity(quantityOf(row, units) / row.prints, units, format)
