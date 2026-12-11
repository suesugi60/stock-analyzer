"""stock_analyzer のテスト。

実行(オーナー環境):  cd ~/Dropbox/buzzraseya/scripts && ~/.buzzraseya-stock-analyzer-venv/bin/python3 -m unittest discover -s stock_analyzer/tests -t .
実行(公開リポジトリ): リポジトリ直下で  python -m unittest discover -s tests -t .
"""
import sys
import types
from pathlib import Path

# app.py / cli.py と同じ要領で、フォルダ名に関係なく "stock_analyzer" として import できるようにする
_PKG_DIR = Path(__file__).resolve().parents[1]
if _PKG_DIR.name == "stock_analyzer":
    if str(_PKG_DIR.parent) not in sys.path:
        sys.path.insert(0, str(_PKG_DIR.parent))
elif "stock_analyzer" not in sys.modules:
    _pkg = types.ModuleType("stock_analyzer")
    _pkg.__path__ = [str(_PKG_DIR)]  # type: ignore[attr-defined]
    sys.modules["stock_analyzer"] = _pkg
