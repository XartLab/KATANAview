// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源能映射到的标准表格数据集（#2258）：market wire 里全部有定义的（cn.*、crypto.*、us.*、macro.*）。
// 新加一个标准数据集，在 wire 里定义以后把它列进这里一项。

import { CN_DATASETS } from '@katanaview/market/wire/cn/datasets'
import { CRYPTO_FUNDING, CRYPTO_OPEN_INTEREST, CRYPTO_TICKERS } from '@katanaview/market/wire/crypto'
import { MACRO_DATASETS } from '@katanaview/market/wire/macro'
import { US_SESSIONS } from '@katanaview/market/wire/us'
import { type DatasetDefinition } from '@katanaview/market/wire/dataset'

export const STANDARD_DATASETS: readonly DatasetDefinition[] = [
  ...CN_DATASETS,
  CRYPTO_TICKERS,
  CRYPTO_FUNDING,
  CRYPTO_OPEN_INTEREST,
  US_SESSIONS,
  ...MACRO_DATASETS,
]

export const definitionOf = (id: string): DatasetDefinition | undefined =>
  STANDARD_DATASETS.find((item) => item.id === id)

/** 编号是 cn. 开头的数据集在沪、深、北三家供数；别的数据集的场所由配置里的 venue 定。 */
export const isCnDataset = (id: string): boolean => id.startsWith('cn.')
