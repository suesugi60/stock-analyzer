"""データ提供元(Yahoo Finance)が、採点に必要な項目を今も返しているかの点検(ネットワーク接続が必要)。

通常のテスト実行では走らない。提供元の仕様変更を疑うとき、または定期点検で次のように実行する:

    STOCK_ANALYZER_LIVE_TESTS=1 python -m unittest stock_analyzer.tests.test_live_data_contract -v

2026年後半に "Total Revenue" "Diluted EPS" "EBITDA" の行が返らなくなり、売上成長・過去PER・負債の重さが
全銘柄で採点できないまま点数が低く出ていた。同じことが起きたらここで気づけるようにする。
"""
import os
import unittest

from stock_analyzer import fetchers
from stock_analyzer.analysis import analyze_stock, build_financial_table

CORE_FIELDS = ("revenue", "operating_income", "net_income", "eps", "ebitda", "equity", "total_assets", "ocf")


@unittest.skipUnless(os.environ.get("STOCK_ANALYZER_LIVE_TESTS") == "1", "実データの点検は STOCK_ANALYZER_LIVE_TESTS=1 のときだけ実行")
class LiveDataContractTest(unittest.TestCase):
    def test_core_fields_are_available_for_reference_stocks(self):
        for ticker in ("7203.T", "AAPL"):
            with self.subTest(ticker=ticker):
                statements = fetchers.get_stock_statements.__wrapped__(ticker)  # キャッシュを通さず取りに行く
                recent = build_financial_table(statements)[-3:]
                self.assertEqual(len(recent), 3, f"{ticker}: 年次決算が3期分取れていない")
                for key in CORE_FIELDS:
                    self.assertTrue(all(row.get(key) is not None for row in recent), f"{ticker}: {key} が直近3期のどこかで欠けている")
                self.assertIsNotNone(statements.get("balance_latest"), f"{ticker}: 四半期の貸借対照表が取れていない")

    def test_reference_stock_is_scored_on_nearly_complete_data(self):
        result = analyze_stock("7203.T")
        self.assertIsNotNone(result)
        self.assertGreaterEqual(result["fundamental_score"]["coverage"], 0.9, f"欠損: {result['fundamental_score']['missing']}")


if __name__ == "__main__":
    unittest.main()
