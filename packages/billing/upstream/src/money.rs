use crate::Error;

const MEGA: i128 = 1_000_000;

/// 一桶的费用（微美元）：ceil(tokens × 每百万 token 单价 / 1_000_000)，中间值用 i128。
pub fn bucket_cost(tokens: i64, price_per_mtok: i64) -> Result<i64, Error> {
    if tokens < 0 || price_per_mtok < 0 {
        return Err(Error::Negative);
    }
    let product = i128::from(tokens) * i128::from(price_per_mtok);
    i64::try_from((product + MEGA - 1) / MEGA).map_err(|_| Error::Overflow)
}
