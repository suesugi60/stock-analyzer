"""財務諸表の読み取り: データ提供元が行名を変えたり行を落としたりしても、売上高・EPS・EBITDA を取りこぼさない。"""
import unittest

import pandas as pd

from stock_analyzer.analysis import build_financial_table
from stock_analyzer.fetchers import _INCOME_ROWS, _extract_rows
from stock_analyzer.tests.fixtures import M, amiya_statements


def _income_frame(rows_by_period: dict[str, dict[str, float]]) -> pd.DataFrame:
    """yfinance の財務諸表と同じ形(行=項目名、列=決算期末のTimestamp)の表を作る。"""
    return pd.DataFrame({pd.Timestamp(period): values for period, values in rows_by_period.items()})


class ExtractRowsTest(unittest.TestCase):
    def test_revenue_comes_from_operating_revenue_when_total_revenue_row_is_gone(self):
        frame = _income_frame(
            {
                "2025-12-31": {"Operating Revenue": 5936.4 * M, "Operating Income": 1051.6 * M},
                "2024-12-31": {"Operating Revenue": 4767.5 * M, "Operating Income": 526.4 * M},
            }
        )
        out = _extract_rows(frame, _INCOME_ROWS, ["2024-12-31", "2025-12-31"])
        self.assertEqual(out["revenue"], [4767.5 * M, 5936.4 * M])

    def test_primary_row_wins_and_fallback_fills_only_the_periods_it_lacks(self):
        frame = _income_frame(
            {
                "2025-12-31": {"Total Revenue": 100.0, "Operating Revenue": 90.0},
                "2024-12-31": {"Total Revenue": float("nan"), "Operating Revenue": 80.0},
            }
        )
        out = _extract_rows(frame, _INCOME_ROWS, ["2024-12-31", "2025-12-31"])
        self.assertEqual(out["revenue"], [80.0, 100.0])


class BuildFinancialTableTest(unittest.TestCase):
    def test_revenue_is_gross_profit_plus_cost_of_revenue_when_no_revenue_row_exists(self):
        statements = amiya_statements()
        statements["income"]["revenue"] = [None] * 5
        latest = build_financial_table(statements)[-1]
        self.assertIsNotNone(latest["revenue"])
        self.assertAlmostEqual(latest["revenue"] / M, 5936.4, places=1)  # 2842.4 + 3094.0

    def test_revenue_is_operating_income_plus_total_expenses_as_a_last_resort(self):
        statements = amiya_statements()
        for key in ("revenue", "gross_profit", "cost_of_revenue"):
            statements["income"][key] = [None] * 5
        latest = build_financial_table(statements)[-1]
        self.assertIsNotNone(latest["revenue"])
        self.assertAlmostEqual(latest["revenue"] / M, 5936.4, places=1)  # 1051.6 + 4884.8

    def test_eps_is_net_income_per_share_when_eps_rows_are_gone(self):
        latest = build_financial_table(amiya_statements())[-1]
        self.assertIsNotNone(latest["eps"])
        self.assertAlmostEqual(latest["eps"], 88.29, places=2)  # 751,700,000 ÷ 8,513,804
        self.assertIs(latest.get("eps_derived"), True)

    def test_reported_eps_is_used_as_is_when_present(self):
        statements = amiya_statements()
        statements["income"]["eps_diluted"] = [None, 29.0, 39.5, 46.5, 90.0]
        latest = build_financial_table(statements)[-1]
        self.assertEqual(latest["eps"], 90.0)
        self.assertIs(latest.get("eps_derived"), False)

    def test_ebitda_is_ebit_plus_depreciation_when_ebitda_row_is_gone(self):
        latest = build_financial_table(amiya_statements())[-1]
        self.assertIsNotNone(latest["ebitda"])
        self.assertAlmostEqual(latest["ebitda"] / M, 1140.4, places=1)  # 1038.8 + 101.6

    def test_operating_margin_follows_the_recovered_revenue(self):
        statements = amiya_statements()
        statements["income"]["revenue"] = [None] * 5
        latest = build_financial_table(statements)[-1]
        self.assertIsNotNone(latest["op_margin"])
        self.assertAlmostEqual(latest["op_margin"], 0.1771, places=4)  # 1051.6 ÷ 5936.4


if __name__ == "__main__":
    unittest.main()
