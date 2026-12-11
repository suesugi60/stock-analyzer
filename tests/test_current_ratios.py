"""現在の財務指標: 年次決算より新しい四半期の貸借対照表があれば、自己資本比率・ネットキャッシュはそちらで見る。"""
import unittest

import pandas as pd

from stock_analyzer import fetchers
from stock_analyzer.analysis import build_current_ratios, build_financial_table
from stock_analyzer.tests.fixtures import M, amiya_statements

# 網屋の2026年6月末(年次の2025年12月期より後)。自社株買いと借入で、半年で自己資本比率が40.8%→26.3%に下がっている
JUNE_2026 = {
    "as_of": "2026-06-30",
    "total_assets": 8919.4 * M,
    "equity": 2345.1 * M,
    "total_debt": 2597.2 * M,
    "cash": 4953.6 * M,
    "cash_and_st_investments": 4953.6 * M,
    "current_assets": 6500.0 * M,
    "current_liabilities": 5000.0 * M,
    "shares_outstanding": 8233658.0,
}


class LatestBalanceSheetTest(unittest.TestCase):
    def setUp(self):
        self.rows = build_financial_table(amiya_statements())

    def test_newer_quarterly_balance_sheet_replaces_the_annual_one(self):
        ratios = build_current_ratios({}, self.rows, 7710.0, 15.73, balance_latest=JUNE_2026)
        self.assertAlmostEqual(ratios["equity_ratio"], 0.2629, places=4)  # 2345.1 ÷ 8919.4
        self.assertAlmostEqual(ratios["net_cash"] / M, 2356.4, places=1)  # 4953.6 − 2597.2
        self.assertEqual(ratios.get("balance_as_of"), "2026-06-30")

    def test_annual_balance_sheet_is_kept_when_the_quarterly_one_is_not_newer(self):
        stale = dict(JUNE_2026, as_of="2025-09-30")
        ratios = build_current_ratios({}, self.rows, 7710.0, 15.73, balance_latest=stale)
        self.assertAlmostEqual(ratios["equity_ratio"], 0.4076, places=4)  # 2829.173 ÷ 6940.6
        self.assertEqual(ratios.get("balance_as_of"), "2025-12-31")

    def test_net_debt_is_measured_against_the_latest_annual_ebitda(self):
        indebted = dict(JUNE_2026, cash=1000.0 * M, cash_and_st_investments=1000.0 * M, total_debt=3280.8 * M)
        ratios = build_current_ratios({}, self.rows, 7710.0, 15.73, balance_latest=indebted)
        self.assertIsNotNone(ratios.get("ebitda"))
        self.assertAlmostEqual(ratios["ebitda"] / M, 1140.4, places=1)
        self.assertAlmostEqual(ratios["net_debt_to_ebitda"], 2.0, places=2)  # (3280.8 − 1000.0) ÷ 1140.4


class LatestSnapshotExtractionTest(unittest.TestCase):
    def test_most_recent_column_that_actually_has_data_is_used(self):
        # Yahooの四半期データは、最新の列が空(NaN)のまま返ることがある
        frame = pd.DataFrame(
            {
                pd.Timestamp("2026-09-30"): {"Total Assets": float("nan"), "Stockholders Equity": float("nan")},
                pd.Timestamp("2026-06-30"): {"Total Assets": 8919.4 * M, "Stockholders Equity": 2345.1 * M},
                pd.Timestamp("2026-03-31"): {"Total Assets": 7197.8 * M, "Stockholders Equity": 2005.2 * M},
            }
        )
        snapshot = fetchers.latest_balance_snapshot(frame)
        self.assertIsNotNone(snapshot)
        self.assertEqual(snapshot["as_of"], "2026-06-30")
        self.assertEqual(snapshot["equity"], 2345.1 * M)

    def test_no_snapshot_when_the_table_is_empty(self):
        self.assertIsNone(fetchers.latest_balance_snapshot(pd.DataFrame()))


if __name__ == "__main__":
    unittest.main()
