"""コードを更新した後の読み込み直し: 分析エンジンが、古いままのデータ取得モジュールを使い続けない。

Streamlit はファイルが変わると、該当モジュールを sys.modules から消して読み込み直す。このとき親パッケージには
古い子モジュールが属性として残るため、`from stock_analyzer import fetchers` と書いていると古い方が返ってくる。
公開版(Streamlit Community Cloud)で実際に、新しい analysis.py が古い fetchers.py と組み合わさって動き、
売上高と四半期の貸借対照表を読めないままになった。
"""
import importlib
import sys
import unittest

import stock_analyzer
import stock_analyzer.analysis
import stock_analyzer.fetchers


class ModuleReloadTest(unittest.TestCase):
    def setUp(self):
        self._saved = {name: sys.modules[name] for name in ("stock_analyzer.analysis", "stock_analyzer.fetchers")}
        self._saved_attrs = {attr: getattr(stock_analyzer, attr) for attr in ("analysis", "fetchers")}

    def tearDown(self):
        sys.modules.update(self._saved)
        for attr, module in self._saved_attrs.items():
            setattr(stock_analyzer, attr, module)

    def test_reimported_engine_uses_the_reimported_data_module(self):
        stale = sys.modules["stock_analyzer.fetchers"]
        # Streamlit がファイル変更を検知したときと同じ状態を作る(sys.modules からは消えるが、親パッケージの属性は残る)
        del sys.modules["stock_analyzer.analysis"]
        del sys.modules["stock_analyzer.fetchers"]
        fresh_engine = importlib.import_module("stock_analyzer.analysis")
        self.assertIsNot(fresh_engine.fetchers, stale, "読み込み直した分析エンジンが、古いデータ取得モジュールをつかんでいる")
        self.assertIs(fresh_engine.fetchers, sys.modules.get("stock_analyzer.fetchers"))


if __name__ == "__main__":
    unittest.main()
