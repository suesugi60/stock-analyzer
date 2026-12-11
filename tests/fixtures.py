"""テスト用の入力データ(手で書いた固定値)。

amiya_statements() は 2026-12 時点で Yahoo Finance が網屋(4258.T)について返していた年次データを
fetchers.get_stock_statements() の戻り値の形に写したもの。この時点の Yahoo は
「Total Revenue」「Diluted EPS」「Basic EPS」「EBITDA」の行を返さなくなっており、
売上高・EPS・EBITDA は他の行から求める必要がある(= eps_diluted / eps_basic / ebitda は全期 None)。
"""
from __future__ import annotations

M = 1e6
PERIODS = ["2021-12-31", "2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"]


def amiya_statements() -> dict:
    none5 = [None] * 5
    return {
        "periods": list(PERIODS),
        "income": {
            "revenue": [None, 2986.1 * M, 3559.2 * M, 4767.5 * M, 5936.4 * M],
            "gross_profit": [None, 1555.0 * M, 1715.7 * M, 1962.1 * M, 2842.4 * M],
            "cost_of_revenue": [None, 1431.1 * M, 1843.5 * M, 2805.4 * M, 3094.0 * M],
            "total_expenses": [None, 2722.5 * M, 3195.7 * M, 4241.1 * M, 4884.8 * M],
            "operating_income": [None, 263.7 * M, 363.6 * M, 526.4 * M, 1051.6 * M],
            "pretax_income": [None, 301.3 * M, 425.1 * M, 541.4 * M, 1027.4 * M],
            "net_income": [None, 229.6 * M, 325.7 * M, 384.9 * M, 751.7 * M],
            "eps_diluted": list(none5),
            "eps_basic": list(none5),
            "ebitda": list(none5),
            "ebit": [None, 302.1 * M, 425.8 * M, 548.8 * M, 1038.8 * M],
            "depreciation": [None, 78.4 * M, 112.8 * M, 124.5 * M, 101.6 * M],
            "normalized_ebitda": [None, 376.1 * M, 481.6 * M, 658.3 * M, 1160.4 * M],
            "interest_expense": [None, 0.8 * M, 0.7 * M, 7.4 * M, 11.4 * M],
            "unusual_items": [None, 4.3 * M, 57.0 * M, 15.0 * M, -20.0 * M],
            "shares_diluted": list(none5),
        },
        "balance": {
            "total_assets": [None, 2797.0 * M, 3776.0 * M, 5411.0 * M, 6940.6 * M],
            "equity": [None, 1420.942 * M, 1786.236 * M, 2132.065 * M, 2829.173 * M],
            "total_debt": [None, 100.0 * M, 400.0 * M, 900.0 * M, 932.0 * M],
            "cash": [None, 1500.0 * M, 2200.0 * M, 3600.0 * M, 4561.9 * M],
            "cash_and_st_investments": [None, 1500.0 * M, 2200.0 * M, 3600.0 * M, 4561.9 * M],
            "current_assets": [None, 2200.0 * M, 3000.0 * M, 4500.0 * M, 5800.0 * M],
            "current_liabilities": [None, 1200.0 * M, 1700.0 * M, 2900.0 * M, 3900.0 * M],
            "retained_earnings": [None, 700.0 * M, 1000.0 * M, 1400.0 * M, 2100.0 * M],
            "shares_outstanding": [None, 7928000.0, 8256450.0, 8277978.0, 8513804.0],
            "goodwill_and_intangibles": [None, 100.0 * M, 150.0 * M, 400.0 * M, 380.0 * M],
            "net_debt": list(none5),
        },
        "cashflow": {
            "operating_cf": [None, -111.0 * M, 529.0 * M, 1176.0 * M, 1302.0 * M],
            "investing_cf": [None, -90.0 * M, -210.0 * M, -400.0 * M, -100.0 * M],
            "financing_cf": [None, 50.0 * M, 380.0 * M, 620.0 * M, -240.0 * M],
            "free_cf": [None, -195.0 * M, 326.0 * M, 1121.0 * M, 1257.0 * M],
            "capex": [None, -84.0 * M, -203.0 * M, -55.0 * M, -45.0 * M],
            "dividends_paid": list(none5),
            "buybacks": [None, None, -100.0 * M, -150.0 * M, -200.0 * M],
            "depreciation": [None, 78.4 * M, 112.8 * M, 124.5 * M, 101.6 * M],
        },
        "dividends": [{"date": "2025-12-29", "amount": 15.73}],
    }
