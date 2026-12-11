"""タイミング判定: 25日線からの離れ具合(その銘柄自身の過去と比べた珍しさ、値動きの大きさ比)を過熱度に織り込む。"""
import unittest

import pandas as pd

from stock_analyzer.analysis import DEFAULTS, classify_timing, compute_technicals


def technicals_for(closes: list[float]) -> dict:
    """終値だけが動く(高値=安値=終値)日足から compute_technicals の結果を作る。"""
    dates = pd.bdate_range("2023-01-02", periods=len(closes)).strftime("%Y-%m-%d").tolist()
    ohlcv = {"dates": dates, "open": closes, "high": closes, "low": closes, "close": closes, "volume": [1000.0] * len(closes)}
    return compute_technicals(ohlcv, None, dict(DEFAULTS))


def state(rsi, pct_b, dev_percentile, dev_atr, *, trend="レンジ・転換期", price=1000.0, ma25=1000.0, ma75=1000.0) -> dict:
    """classify_timing が読む項目だけを持つテクニカル指標(値は手で指定)。"""
    return {
        "price": price,
        "trend_label": trend,
        "ma": {"5": price, "25": ma25, "75": ma75, "200": ma75},
        "ma_dist_pct": {"25": (price / ma25 - 1) * 100},
        "rsi14": rsi,
        "bb": {"pct_b": pct_b},
        "dev25_percentile": dev_percentile,
        "dev25_atr": dev_atr,
        "dev25_revert_pct": (ma25 / price - 1) * 100,
    }


class DeviationFromAverageTest(unittest.TestCase):
    def test_a_jump_far_above_a_flat_average_is_the_most_stretched_day_on_record(self):
        tech = technicals_for([100.0] * 299 + [110.0])
        # 25日線 = (24×100 + 110) ÷ 25 = 100.4、ATR = 10 ÷ 14 = 0.714
        self.assertEqual(tech.get("dev25_percentile"), 100.0)
        self.assertIsNotNone(tech.get("dev25_atr"))
        self.assertAlmostEqual(tech["dev25_atr"], 13.44, places=2)  # (110 − 100.4) ÷ 0.714
        self.assertAlmostEqual(tech["dev25_revert_pct"], -8.727, places=3)  # 100.4 ÷ 110 − 1

    def test_percentile_counts_how_many_past_days_were_at_most_this_stretched(self):
        # 280日横ばい → 1日だけ120へ急騰 → 38日横ばい → 最終日105。最終日より離れていたのは急騰日の1日だけ
        closes = [100.0] * 280 + [120.0] + [100.0] * 38 + [105.0]
        tech = technicals_for(closes)
        self.assertIsNotNone(tech.get("dev25_percentile"))
        self.assertAlmostEqual(tech["dev25_percentile"], 295 / 296 * 100, places=3)

    def test_percentile_is_not_reported_without_enough_history(self):
        tech = technicals_for([100.0] * 99 + [110.0])
        self.assertIsNone(tech.get("dev25_percentile", "キーがない"))


class ClassifyTimingTest(unittest.TestCase):
    def assertHeat(self, timing: dict, expected: float) -> None:
        self.assertIsNotNone(timing.get("heat"), "過熱度(heat)が返っていない")
        self.assertAlmostEqual(timing["heat"], expected, places=1)

    def test_price_far_above_its_average_is_flagged_even_when_rsi_and_bands_look_calm(self):
        # 網屋 2026-12-11: RSI 67.8(<70)・%B 0.84(<1) だが、25日線から+26.8%(自己ヒストリー上位1.8%、ATRの3.23倍)
        timing = classify_timing(state(67.8, 0.84, 98.2, 3.23, price=7710.0, ma25=6082.4, ma75=5683.5))
        self.assertEqual(timing["label"], "やや過熱")
        self.assertHeat(timing, 85.1)  # (67.8 + 84 + 98.2 + 90.375) ÷ 4

    def test_extreme_readings_on_every_measure_are_overheated(self):
        timing = classify_timing(state(82.0, 1.1, 99.5, 4.5))
        self.assertEqual(timing["label"], "過熱")  # (82 + 100 + 99.5 + 100) ÷ 4 = 95.4

    def test_extreme_low_readings_are_oversold(self):
        timing = classify_timing(state(22.0, -0.1, 1.0, -4.0))
        self.assertEqual(timing["label"], "売られすぎ")  # (22 + 0 + 1 + 0) ÷ 4 = 5.8

    def test_moderately_low_readings_are_mildly_oversold(self):
        timing = classify_timing(state(35.0, 0.1, 12.0, -1.5))
        self.assertEqual(timing["label"], "やや売られすぎ")  # (35 + 10 + 12 + 31.25) ÷ 4 = 22.1

    def test_mid_range_readings_are_neutral(self):
        timing = classify_timing(state(50.0, 0.5, 50.0, 0.0))
        self.assertEqual(timing["label"], "中立")
        self.assertHeat(timing, 50.0)

    def test_uptrend_dip_between_the_25_and_75_day_averages_is_a_pullback(self):
        timing = classify_timing(state(45.0, 0.3, 30.0, -0.8, trend="上昇トレンド", price=950.0, ma25=1000.0, ma75=900.0))
        self.assertEqual(timing["label"], "押し目")
        self.assertHeat(timing, 36.2)  # (45 + 30 + 30 + 40) ÷ 4

    def test_missing_history_percentile_is_left_out_of_the_average(self):
        timing = classify_timing(state(82.0, 1.1, None, 4.5))
        self.assertHeat(timing, 94.0)  # (82 + 100 + 100) ÷ 3
        self.assertEqual(timing["label"], "過熱")


if __name__ == "__main__":
    unittest.main()
