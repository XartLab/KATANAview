// SPDX-License-Identifier: AGPL-3.0-only
// 数量一律是最小单位的整数；step、min 来自品种规格
//@ requires step > 0 && min > 0 && balance >= 0
//@ ensures \result >= 0 && \result <= balance
//@ ensures balance < min ==> \result === balance
export function oddLot(balance: number, step: number, min: number): number {
  if (balance < min) return balance
  return min === step ? balance % step : 0
}

//@ requires step > 0 && min > 0 && want >= 0 && balance >= 0
//@ ensures \result <= want
//@ ensures want === balance ==> \result === balance
//@ ensures want <= balance ==> \result <= balance
export function floorSell(want: number, step: number, min: number, balance: number): number {
  const whole = want < min ? 0 : Math.floor((want - min) / step) * step + min
  if (balance === 0) return whole
  if (want === balance || (want < min && want >= balance)) return balance
  const odd = oddLot(balance, step, min)
  if (odd === 0 || want < odd) return whole
  const withOdd = Math.floor((want - odd) / step) * step + odd
  return withOdd > whole ? withOdd : whole
}
