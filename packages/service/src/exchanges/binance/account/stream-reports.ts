// SPDX-License-Identifier: AGPL-3.0-only
import type { AccountFill, AccountOrder } from '@katanaview/market/wire/account'
import { averageOf, fillOf, orderOf, type AlgoRaw } from './mapping.ts'

export type SpotReport = {
  s: string
  c: string
  C: string
  S: string
  o: string
  f: string
  q: string
  p: string
  X: string
  x: string
  i: number
  l: string
  z: string
  Z: string
  L: string
  n: string | null
  N: string | null
  T: number
  t: number
  m: boolean
  O: number
}
export type PerpReport = {
  s: string
  c: string
  S: string
  o: string
  f: string
  q: string
  p: string
  ap: string
  x: string
  X: string
  i: number
  l: string
  z: string
  L: string
  n?: string
  N?: string
  T: number
  t: number
  m: boolean
  R: boolean
  ot: string
  ps: string
  cp?: boolean
}
export type AlgoReport = {
  caid: string
  aid: number
  s: string
  o: string
  S: string
  ps: string
  q: string
  X: string
  ai?: string
}

export const spotOrderOf = (raw: SpotReport, base: string): AccountOrder =>
  orderOf({
    product: 'spot',
    symbol: raw.s,
    id: raw.i,
    clientId: base,
    side: raw.S,
    type: raw.o,
    tif: raw.f,
    status: raw.X,
    price: raw.p,
    qty: raw.q,
    filled: raw.z,
    avgPrice: averageOf(raw.Z, raw.z),
    createdAt: raw.O,
    updatedAt: raw.T,
  })

export const spotFillOf = (raw: SpotReport, clientId: string, external: boolean): AccountFill =>
  fillOf({
    product: 'spot',
    symbol: raw.s,
    id: raw.t,
    orderId: raw.i,
    clientId,
    side: raw.S,
    price: raw.L,
    qty: raw.l,
    commission: raw.n,
    commissionAsset: raw.N,
    maker: raw.m,
    external,
    time: raw.T,
  })

export const perpOrderOf = (raw: PerpReport, base: string): AccountOrder =>
  orderOf({
    product: 'perp',
    symbol: raw.s,
    id: raw.i,
    clientId: base,
    side: raw.S,
    type: raw.o,
    tif: raw.f,
    status: raw.X,
    price: raw.p,
    qty: raw.q,
    filled: raw.z,
    avgPrice: Number(raw.ap) > 0 ? Number(raw.ap) : null,
    reduceOnly: raw.R || raw.cp === true,
    createdAt: raw.T,
    updatedAt: raw.T,
  })

export const perpFillOf = (raw: PerpReport, base: string, external: boolean): AccountFill =>
  fillOf({
    product: 'perp',
    symbol: raw.s,
    id: raw.t,
    orderId: raw.i,
    clientId: base,
    side: raw.S,
    price: raw.L,
    qty: raw.l,
    commission: raw.n ?? null,
    commissionAsset: raw.N ?? null,
    maker: raw.m,
    external,
    time: raw.T,
  })

export const algoRowOf = (raw: AlgoReport, at: number): AlgoRaw => ({
  algoId: raw.aid,
  clientAlgoId: raw.caid,
  orderType: raw.o,
  symbol: raw.s,
  side: raw.S,
  positionSide: raw.ps,
  quantity: raw.q,
  algoStatus: raw.X,
  createTime: at,
  updateTime: at,
  ...(raw.ai ? { actualOrderId: raw.ai } : {}),
})
