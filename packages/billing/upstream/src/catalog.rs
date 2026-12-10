use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::money::bucket_cost;
use crate::{Error, Usage};

/// 单价上限，保证 1.6 倍后仍放得进 i64。
pub const MAX_PRICE: i64 = i64::MAX / 2;

/// 每百万 token 多少微美元；begin 时按这个快照结算。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Price {
    pub input: i64,
    pub output: i64,
    pub cache_read: i64,
    pub cache_write: i64,
    pub cache_write_1h: i64,
}

impl Price {
    pub fn cost(&self, usage: &Usage) -> Result<i64, Error> {
        [
            bucket_cost(usage.input, self.input)?,
            bucket_cost(usage.output, self.output)?,
            bucket_cost(usage.cache_read, self.cache_read)?,
            bucket_cost(usage.cache_write, self.cache_write)?,
            bucket_cost(usage.cache_write_1h, self.cache_write_1h)?,
        ]
        .into_iter()
        .try_fold(0i64, |sum, part| sum.checked_add(part).ok_or(Error::Overflow))
    }

    /// 输入桶合计不超过 input_bound、输出不超过 max_output 时，实际费用的上界。
    pub fn upper_bound(&self, input_bound: i64, max_output: i64) -> Result<i64, Error> {
        let input_prices = [self.input, self.cache_read, self.cache_write, self.cache_write_1h];
        let highest = input_prices.into_iter().max().unwrap_or(0);
        let priced = input_prices.into_iter().filter(|price| *price > 0).count() as i64;
        // 每个有 token 的输入桶各自向上取整，合起来最多比整体取整多出（桶数 - 1）微美元。
        let rounding = priced.min(input_bound).max(1) - 1;
        let input_part = bucket_cost(input_bound, highest)?;
        let output_part = bucket_cost(max_output, self.output)?;
        input_part.checked_add(rounding).and_then(|sum| sum.checked_add(output_part)).ok_or(Error::Overflow)
    }
}

/// 缺的单价不是 0：见 `price`。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModelEntry {
    pub input: Option<i64>,
    pub output: Option<i64>,
    pub cache_read: Option<i64>,
    pub cache_write: Option<i64>,
    pub cache_write_1h: Option<i64>,
    pub max_output: i64,
}

impl ModelEntry {
    /// 输入、输出单价缺一个就是 None（begin 会拒绝）。缓存单价缺了按各家都不会超过的上界补：
    /// 缓存读取 ≤ 输入价；5 分钟写 ≤ 1.25 倍输入价、1 小时写 = 1.6 倍 5 分钟写（Anthropic 的 2x / 1.25x，别家没有写入加价）。
    pub fn price(&self) -> Option<Price> {
        let (input, output) = (self.input?, self.output?);
        let scaled = |base: i64, numerator: i128, denominator: i128| {
            i64::try_from((i128::from(base) * numerator + denominator - 1) / denominator).unwrap_or(i64::MAX)
        };
        let cache_write = self.cache_write.unwrap_or_else(|| scaled(input, 5, 4));
        Some(Price {
            input,
            output,
            cache_read: self.cache_read.unwrap_or(input),
            cache_write,
            cache_write_1h: self.cache_write_1h.unwrap_or_else(|| scaled(cache_write, 8, 5)),
        })
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Catalog {
    pub revision: u64,
    pub models: BTreeMap<String, ModelEntry>,
}

impl Catalog {
    pub fn validate(&self) -> Result<(), Error> {
        for (id, entry) in &self.models {
            let prices = [entry.input, entry.output, entry.cache_read, entry.cache_write, entry.cache_write_1h];
            if id.is_empty() {
                return Err(Error::Catalog("empty model id".into()));
            }
            if prices.into_iter().flatten().any(|price| !(0..=MAX_PRICE).contains(&price)) {
                return Err(Error::Catalog(format!("{id}: price outside 0..={MAX_PRICE}")));
            }
            if entry.max_output <= 0 {
                return Err(Error::Catalog(format!("{id}: max_output must be positive")));
            }
        }
        Ok(())
    }
}
