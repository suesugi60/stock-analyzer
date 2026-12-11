"""総合所見: 過熱しているときは、ファンダメンタルの点数にかかわらず「中立」「有望」とは言わない。"""
import unittest

from stock_analyzer.analysis import combine_verdict

TECH = {"price": 7710.0, "atr14": 504.1, "ma": {"25": 6082.4, "75": 5683.5}, "support": 5600.0, "resistance": None,
        "dev25_revert_pct": -21.1}


def verdict(fundamental: int, trend: int, timing_label: str) -> dict:
    timing = {"label": timing_label, "level": "neutral", "reason": "理由", "heat": 50.0, "components": []}
    return combine_verdict({"total": fundamental}, {"total": trend}, timing, TECH)


class VerdictTest(unittest.TestCase):
    def test_strong_trend_with_middling_fundamentals_is_not_neutral_when_stretched(self):
        result = verdict(62, 90, "やや過熱")
        self.assertNotIn("中立", result["label"])
        self.assertIn("過熱", result["label"])

    def test_only_the_rarest_stretch_is_marked_down(self):
        # 検証で「その後が平常より弱い」傾向が出たのは「過熱」(上位約5%)だけ。「やや過熱」は位置の説明にとどめ、格下げ(△)しない
        self.assertTrue(verdict(62, 90, "過熱")["label"].startswith("△"))
        self.assertTrue(verdict(62, 90, "やや過熱")["label"].startswith("○"))
        self.assertTrue(verdict(75, 80, "過熱")["label"].startswith("△"))
        self.assertTrue(verdict(75, 80, "やや過熱")["label"].startswith("○"))

    def test_good_company_in_uptrend_is_not_called_promising_while_stretched(self):
        self.assertNotIn("有望", verdict(75, 80, "やや過熱")["label"])
        self.assertNotIn("有望", verdict(75, 80, "過熱")["label"])

    def test_good_company_in_uptrend_is_promising_when_not_stretched(self):
        self.assertIn("有望", verdict(75, 80, "中立")["label"])
        self.assertIn("有望", verdict(75, 80, "押し目")["label"])

    def test_decent_company_that_is_mildly_oversold_is_a_rebound_candidate(self):
        self.assertIn("反発", verdict(60, 30, "やや売られすぎ")["label"])

    def test_stock_without_any_fundamental_data_is_judged_on_technicals_only(self):
        timing = {"label": "中立", "level": "neutral", "reason": "理由", "heat": 50.0, "components": []}
        try:
            result = combine_verdict({"total": None}, {"total": 80}, timing, TECH)
        except TypeError as exc:  # 点数が無いことを想定していないと None と数値の比較で落ちる
            self.fail(f"ファンダメンタルの点数が無い銘柄を扱えない: {exc}")
        self.assertIn("テクニカルのみ", result["label"])

    def test_fundamental_score_resting_on_little_data_is_not_used_for_the_verdict(self):
        timing = {"label": "中立", "level": "neutral", "reason": "理由", "heat": 50.0, "components": []}
        result = combine_verdict({"total": 0, "coverage": 0.2}, {"total": 80}, timing, TECH)
        # データの8割が欠けた「0点」を根拠に「業績が伴わない」とは言わない
        self.assertIn("テクニカルのみ", result["label"])


if __name__ == "__main__":
    unittest.main()
