"""analyze_stock の通し: 取得したデータ(ここでは固定値に差し替え)が、スコア・データ品質・レポートまで正しく届く。

差し替えるのは外部サービス(Yahoo Finance)から取ってくる3関数だけで、分析ロジックはすべて本物を通す。
"""
import unittest
from unittest import mock

import pandas as pd

from stock_analyzer import fetchers
from stock_analyzer.analysis import analyze_stock
from stock_analyzer.report import build_stock_report_markdown
from stock_analyzer.tests.fixtures import M, PERIODS, amiya_statements
from stock_analyzer.tests.test_current_ratios import JUNE_2026


def rising_prices(ticker: str, period: str) -> dict:
    """2021-06-01〜2026-12-11 の営業日に、500円から毎日5円ずつ上がる日足。"""
    dates = pd.bdate_range("2021-06-01", "2026-12-11")
    closes = [500.0 + 5.0 * i for i in range(len(dates))]
    return {
        "dates": [d.strftime("%Y-%m-%d") for d in dates],
        "open": closes,
        "high": [c * 1.01 for c in closes],
        "low": [c * 0.99 for c in closes],
        "close": closes,
        "volume": [200000.0] * len(dates),
    }


def profile(**overrides) -> dict:
    """get_stock_profile と同じキーを全部持つ(値は基本 None。Yahooが何も返さない小型株を想定)。"""
    data = {key: None for key in fetchers._PROFILE_KEYS}
    data.update({"longName": "Amiya", "currency": "JPY", "exchange": "JPX", "quoteType": "EQUITY"})
    data.update(overrides)
    return data


def empty_statements() -> dict:
    """決算期の枠だけあって、中身が何も取れなかった場合の財務データ。"""
    full = amiya_statements()
    blank = {section: {key: [None] * len(PERIODS) for key in full[section]} for section in ("income", "balance", "cashflow")}
    return {"periods": list(PERIODS), **blank, "dividends": [], "balance_latest": None}


def analyze(statements: dict, **profile_overrides) -> dict:
    with (
        mock.patch.object(fetchers, "get_yf_ohlcv", side_effect=rising_prices),
        mock.patch.object(fetchers, "get_stock_profile", return_value=profile(**profile_overrides)),
        mock.patch.object(fetchers, "get_stock_statements", return_value=statements),
    ):
        return analyze_stock("4258.T", settings={})


def item(result: dict, category_name: str, prefix: str) -> dict:
    cat = next(c for c in result["fundamental_score"]["categories"] if c["name"] == category_name)
    return next(i for i in cat["items"] if i["item"].startswith(prefix))


class AnalyzeStockTest(unittest.TestCase):
    def test_latest_quarter_balance_sheet_reaches_the_health_score(self):
        result = analyze(dict(amiya_statements(), balance_latest=JUNE_2026))
        self.assertEqual(result["ratios"].get("balance_as_of"), "2026-06-30")
        # 自己資本比率は年次(40.8%→6点)ではなく2026年6月末(26.3%→4点)で採点される
        self.assertEqual(item(result, "財務健全性", "自己資本比率")["points"], 4)

    def test_data_quality_tells_where_the_numbers_came_from(self):
        result = analyze(dict(amiya_statements(), balance_latest=JUNE_2026))
        quality = result.get("data_quality") or {}
        self.assertIs(quality.get("eps_derived"), True)  # EPSの行が無く、純利益÷株式数で求めている
        self.assertEqual(quality.get("balance_as_of"), "2026-06-30")
        self.assertEqual(quality.get("financials_as_of"), "2025-12-31")
        self.assertIs(quality.get("low_coverage"), False)

    def test_score_built_on_almost_no_data_is_flagged_and_not_used_for_the_verdict(self):
        result = analyze(empty_statements())
        quality = result.get("data_quality") or {}
        self.assertIs(quality.get("low_coverage"), True)
        self.assertAlmostEqual(result["fundamental_score"].get("coverage"), 0.2)  # 無配と分かる株主還元の20点分だけ
        self.assertIn("テクニカルのみ", result["verdict"]["label"])

    def test_report_renders_when_whole_categories_are_missing(self):
        report = build_stock_report_markdown(analyze(empty_statements()))
        self.assertIn("データ充足率 20%", report)


if __name__ == "__main__":
    unittest.main()
