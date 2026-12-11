"""ファンダメンタルスコア: データが無い項目を「0点」にせず採点対象から外し、残りの項目で満点換算する。"""
import unittest

from stock_analyzer.analysis import build_financial_table, score_fundamentals


def rows_from(revenue: list, operating_income: list) -> list[dict]:
    """売上高・営業利益だけを持つ3期分の財務テーブル。"""
    return build_financial_table(
        {
            "periods": ["2023-03-31", "2024-03-31", "2025-03-31"],
            "income": {"revenue": revenue, "operating_income": operating_income},
            "balance": {},
            "cashflow": {},
        }
    )


GROWING = rows_from([100.0, 130.0, 170.0], [10.0, 13.0, 17.0])  # 売上・営業利益とも年率+30.4%


def good_ratios(**overrides) -> dict:
    """どのカテゴリも満点になる会社の指標。テストごとに必要な項目だけ上書きする。"""
    ratios = {
        "eps": 100.0, "bps": 1000.0, "per": 9.0, "forward_per": None, "pbr": 0.9, "psr": 1.0, "ev_ebitda": 5.0,
        "roe": 0.25, "roa": 0.10, "op_margin": 0.25, "net_margin": 0.15,
        "equity_ratio": 0.65, "net_cash": 50.0, "ebitda": 30.0, "net_debt_to_ebitda": 0.0, "current_ratio": 2.0,
        "ocf": 100.0, "fcf": 10.0, "net_income": 80.0,
        "dps_ttm": 40.0, "dividend_yield": 0.045, "payout_ratio": 0.4, "dps_streak_years": 3,
        "per_hist": [12.0, 14.0, 16.0], "pbr_hist": [1.0, 1.2, 1.4], "per_percentile": 0.0, "pbr_percentile": 0.0,
        "beta": 1.0, "market_cap": 1e10, "insiders_pct": 0.1, "institutions_pct": 0.3,
        "target_mean_price": None, "analyst_count": None,
    }
    ratios.update(overrides)
    return ratios


def category(score: dict, name: str) -> dict:
    return next(c for c in score["categories"] if c["name"] == name)


def item(score: dict, category_name: str, prefix: str) -> dict:
    return next(i for i in category(score, category_name)["items"] if i["item"].startswith(prefix))


class MissingDataIsNotZeroTest(unittest.TestCase):
    def test_growth_without_any_revenue_data_is_scored_on_operating_income_alone(self):
        rows = rows_from([None, None, None], [10.0, 13.0, 17.0])
        score = score_fundamentals(rows, good_ratios())
        growth = category(score, "成長性")
        self.assertEqual(growth["points"], 20)  # 営業利益CAGR 8/8 + 営業増益 2/2 = 10/10 → 20点換算
        self.assertIs(item(score, "成長性", "売上高CAGR").get("available"), False)
        self.assertAlmostEqual(growth["coverage"], 0.5)
        self.assertIn("成長性: 売上高CAGR", " / ".join(score["missing"]))

    def test_a_category_with_no_data_at_all_is_left_out_of_the_total(self):
        ratios = good_ratios(
            equity_ratio=None, net_cash=None, ebitda=None, net_debt_to_ebitda=None, current_ratio=None, fcf=None,
            dps_ttm=0.0, dividend_yield=0.0, payout_ratio=0.0, dps_streak_years=0,
        )
        score = score_fundamentals(GROWING, ratios)
        self.assertIsNone(category(score, "財務健全性")["points"])
        self.assertEqual(score["total"], 75)  # (成長20 + 収益20 + 割安20 + 還元0) ÷ 80 × 100
        self.assertAlmostEqual(score["coverage"], 0.8)

    def test_partial_category_is_rounded_to_the_nearest_point(self):
        ratios = good_ratios(net_cash=-100.0, ebitda=None, net_debt_to_ebitda=None, fcf=-5.0)
        score = score_fundamentals(GROWING, ratios)
        # 自己資本比率 8/8 + 流動比率 3/3 + FCF 0/3 = 11/14 → 15.7 → 16点
        self.assertEqual(category(score, "財務健全性")["points"], 16)

    def test_total_is_rounded_half_up_when_a_category_is_left_out(self):
        ratios = good_ratios(
            equity_ratio=None, net_cash=None, ebitda=None, net_debt_to_ebitda=None, current_ratio=None, fcf=None,
            per=18.0, per_percentile=60.0,  # 割安度: PER 4点 + PBR 6点 + 過去比 0点 = 10点
            dps_ttm=0.0, dividend_yield=0.0, payout_ratio=0.0, dps_streak_years=0,
        )
        score = score_fundamentals(GROWING, ratios)
        self.assertEqual(score["total"], 63)  # (20 + 20 + 10 + 0) ÷ 80 × 100 = 62.5 → 63

    def test_fully_available_perfect_company_scores_100_with_full_coverage(self):
        score = score_fundamentals(GROWING, good_ratios())
        self.assertEqual(score["total"], 100)
        self.assertEqual(score.get("coverage"), 1.0)
        self.assertEqual(score.get("missing"), [])


class DebtBurdenTest(unittest.TestCase):
    def test_net_debt_with_unknown_ebitda_is_unavailable_rather_than_zero(self):
        score = score_fundamentals(GROWING, good_ratios(net_cash=-100.0, ebitda=None, net_debt_to_ebitda=None))
        debt = item(score, "財務健全性", "有利子負債")
        self.assertIs(debt.get("available"), False)
        self.assertEqual(category(score, "財務健全性")["points"], 20)  # 残り 8+3+3 = 14/14

    def test_net_debt_with_negative_ebitda_is_a_real_zero(self):
        score = score_fundamentals(GROWING, good_ratios(net_cash=-100.0, ebitda=-5.0, net_debt_to_ebitda=None))
        debt = item(score, "財務健全性", "有利子負債")
        self.assertIs(debt.get("available"), True)
        self.assertEqual(debt["points"], 0)


class ValuationTest(unittest.TestCase):
    def test_negative_book_value_earns_no_pbr_points(self):
        score = score_fundamentals(GROWING, good_ratios(pbr=-2.0))
        self.assertEqual(item(score, "割安度", "PBR")["points"], 0)

    def test_loss_making_company_gets_zero_for_per_but_is_not_penalised_twice(self):
        score = score_fundamentals(GROWING, good_ratios(eps=-10.0, per=None, per_percentile=None))
        per = item(score, "割安度", "PER")
        self.assertIs(per.get("available"), True)
        self.assertEqual(per["points"], 0)
        self.assertIs(item(score, "割安度", "過去PER").get("available"), False)

    def test_per_is_unavailable_when_there_is_no_eps_data(self):
        score = score_fundamentals(GROWING, good_ratios(eps=None, per=None, per_percentile=None))
        self.assertIs(item(score, "割安度", "PER").get("available"), False)


class OperatingProfitGrowthTest(unittest.TestCase):
    def test_turnaround_from_loss_to_profit_is_not_scored_as_zero_growth(self):
        rows = rows_from([100.0, 130.0, 170.0], [-10.0, 5.0, 20.0])
        score = score_fundamentals(rows, good_ratios())
        self.assertIs(item(score, "成長性", "営業利益CAGR").get("available"), False)
        self.assertEqual(category(score, "成長性")["points"], 20)  # 売上CAGR 8 + 増収 2 + 増益 2 = 12/12

    def test_ending_in_an_operating_loss_is_a_real_zero(self):
        rows = rows_from([100.0, 130.0, 170.0], [10.0, 5.0, -3.0])
        score = score_fundamentals(rows, good_ratios())
        cagr = item(score, "成長性", "営業利益CAGR")
        self.assertIs(cagr.get("available"), True)
        self.assertEqual(cagr["points"], 0)
        self.assertEqual(category(score, "成長性")["points"], 10)  # 売上CAGR 8 + 増収 2 + 営業利益CAGR 0 + 増益 0 = 10/20


if __name__ == "__main__":
    unittest.main()
