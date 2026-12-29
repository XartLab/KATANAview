include "../src/lot.dfy"
// 合规的卖出数量：深交所 3.3.8 与科创板投教。k 是手数。
ghost predicate Legal(q: int, step: int, min: int, b: int)
  requires step > 0 && min > 0 && b >= 0
{
  0 <= q <= b && (q == 0 || q == b
    || (min == step && exists k: int :: k >= 0 && (q == k * step || (b >= min && q == k * step + oddLot(b, step, min))))
    || (min != step && b >= min && exists k: int :: k >= 0 && q == min + k * step))
}
lemma Mul(a: int, b: int, s: int) requires s > 0 ensures a <= b ==> a * s <= b * s ensures a * s < b * s ==> a < b {
  if a <= b { calc { b * s - a * s; (b - a) * s; } assert (b - a) * s >= 0; } else { assert (a - b) * s > 0; assert a * s - b * s == (a - b) * s; }
}
lemma Div(a: int, s: int) requires s > 0 && a >= 0 ensures JSFloorDiv(a, s) >= 0 && JSFloorDiv(a, s) * s <= a < JSFloorDiv(a, s) * s + s {
  assert a == a / s * s + a % s;
}
lemma FloorSellLegal(want: int, step: int, min: int, b: int)
  requires step > 0 && min > 0 && 0 < b && 0 <= want <= b
  ensures Legal(floorSell(want, step, min, b), step, min, b)
{
  var r := floorSell(want, step, min, b); var odd := oddLot(b, step, min); oddLot_ensures(b, step, min);
  if want >= min { Div(want - min, step); var k := JSFloorDiv(want - min, step); assert min == step ==> k * step + min == (k + 1) * step; assert min == step ==> k + 1 >= 0; }
  if want >= odd { Div(want - odd, step); }
}
lemma FloorSellMax(want: int, step: int, min: int, b: int, q: int)
  requires step > 0 && min > 0 && 0 < b && 0 <= want <= b && Legal(q, step, min, b) && q <= want
  ensures q <= floorSell(want, step, min, b)
{
  var odd := oddLot(b, step, min); oddLot_ensures(b, step, min);
  if want >= min { Div(want - min, step); } if want >= odd { Div(want - odd, step); }
  if q == 0 || q == b { if want >= min { assert JSFloorDiv(want - min, step) * step + min > 0; } }
  else if min != step {
    var k: int :| k >= 0 && q == min + k * step; var m := JSFloorDiv(want - min, step);
    if k > m { Mul(m + 1, k, step); assert (m + 1) * step == m * step + step; } Mul(k, m, step);
  } else {
    var k: int :| k >= 0 && (q == k * step || (b >= min && q == k * step + odd));
    if q == k * step { assert k >= 1; Mul(1, k, step); var m := JSFloorDiv(want - min, step);
      if k > m + 1 { Mul(m + 2, k, step); assert (m + 2) * step == m * step + 2 * step; } Mul(k, m + 1, step); assert (m + 1) * step == m * step + step;
    } else { var m := JSFloorDiv(want - odd, step); if k > m { Mul(m + 1, k, step); assert (m + 1) * step == m * step + step; } Mul(k, m, step); }
  }
}
