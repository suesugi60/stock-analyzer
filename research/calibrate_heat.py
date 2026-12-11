"""過熱度のしきい値の根拠を再現する検証スクリプト(アプリ本体からは使わない)。

やること:
  日米の銘柄の過去10年の日足から、毎営業日の「過熱度」(analysis.classify_timing と同じ定義)を計算し、
  (1) 過熱度の分布(しきい値 88 / 80 / 24 / 15 がそれぞれ全体の何%にあたるか)
  (2) 各区分のあと20営業日の値動き(リターンの中央値、値動き幅ATRの3倍以上の下落が起きた割合)
  を日本株・米国株に分けて表示する。

実行:  cd ~/Dropbox/buzzraseya/scripts && ~/.buzzraseya-stock-analyzer-venv/bin/python3 -m stock_analyzer.research.calibrate_heat

2026-12 時点の結果(57銘柄・123,124営業日)。左から 全体に占める割合 / 20日後リターン中央値と3ATR以上の下落が起きた割合:
  全期間             100.0% | 全体 +1.3% / 24.8% | 日本 +1.2% / 25.6% | 米国 +1.5% / 23.7%
  過熱(88以上)         5.4% | 全体 +0.7% / 28.1% | 日本 +0.2% / 30.4% | 米国 +1.5% / 24.5%
  やや過熱(80-88)      9.0% | 全体 +1.1% / 25.3% | 日本 +1.0% / 26.2% | 米国 +1.3% / 24.0%
  中立                70.9% | 全体 +1.3% / 25.1% | 日本 +1.1% / 25.7% | 米国 +1.5% / 24.1%
  やや売られすぎ        9.3% | 全体 +1.6% / 22.1% | 日本 +1.5% / 23.1% | 米国 +1.9% / 20.3%
  売られすぎ(15以下)    5.3% | 全体 +2.1% / 22.6% | 日本 +2.3% / 22.4% | 米国 +1.6% / 22.9%
読み方: 「過熱」は下落の予告ではない。日本株では過熱後の1ヶ月リターンが平常より低い傾向があるが、米国株では差がない。
「やや過熱」は平常と区別がつかない。売られすぎ側は、その後のリターンが平常よりやや高い傾向。

注意: 指標の計算は全営業日分を一度に出すためここで書き直している(analysis.compute_technicals は最終日だけを返す)。
定義を変えるときは両方を合わせること。
"""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd

from stock_analyzer import fetchers
from stock_analyzer.analysis import HEAT_COLD, HEAT_COOL, HEAT_HOT, HEAT_WARM

warnings.filterwarnings("ignore")

TICKERS = [
    "7203.T", "6758.T", "9984.T", "8306.T", "6861.T", "9983.T", "4063.T", "6501.T", "7974.T", "8035.T", "4307.T", "7059.T",
    "2334.T", "4258.T", "3697.T", "4480.T", "9166.T", "5253.T", "3994.T", "6920.T", "4385.T", "2413.T", "6098.T", "4689.T",
    "6367.T", "4519.T", "8058.T", "9432.T", "7741.T", "6594.T", "4661.T", "3038.T", "2127.T", "6532.T", "3923.T", "4443.T", "4478.T",
    "AAPL", "MSFT", "NVDA", "TSLA", "MSTR", "AMZN", "GOOGL", "KO", "JPM", "PLTR", "META", "AMD", "NFLX", "COST", "XOM", "UNH", "WMT", "DIS", "INTC", "BA",
]
HORIZON = 20  # 何営業日先までを見るか


def daily_heat(ohlcv: dict) -> pd.DataFrame:
    df = pd.DataFrame({k: pd.to_numeric(pd.Series(ohlcv[k]), errors="coerce") for k in ("high", "low", "close")})
    df = df.dropna(subset=["close"]).reset_index(drop=True)
    df["high"] = df["high"].fillna(df["close"])
    df["low"] = df["low"].fillna(df["close"])
    close = df["close"]
    delta = close.diff()
    gain = delta.clip(lower=0).ewm(alpha=1 / 14, min_periods=14, adjust=False).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1 / 14, min_periods=14, adjust=False).mean()
    rsi = (100 - 100 / (1 + gain / loss.replace(0, np.nan))).where(loss != 0, 100.0)
    mid, std = close.rolling(20).mean(), close.rolling(20).std(ddof=0)
    pct_b = (close - (mid - 2 * std)) / (4 * std)
    ma25 = close.rolling(25).mean()
    deviation = (close / ma25 - 1) * 100
    prev = close.shift(1)
    true_range = pd.concat([df["high"] - df["low"], (df["high"] - prev).abs(), (df["low"] - prev).abs()], axis=1).max(axis=1)
    atr = true_range.ewm(alpha=1 / 14, adjust=False).mean()
    percentile = deviation.rolling(500, min_periods=120).apply(lambda w: (w <= w[-1]).mean() * 100, raw=True)  # 先読みなし
    parts = pd.concat([rsi, (pct_b * 100).clip(0, 100), percentile, (50 + 12.5 * (close - ma25) / atr).clip(0, 100)], axis=1)
    out = pd.DataFrame({"heat": parts.mean(axis=1, skipna=False)})
    atr_pct = atr / close * 100
    out["fwd_pct"] = (close.shift(-HORIZON) / close - 1) * 100
    forward_low = close[::-1].rolling(HORIZON, min_periods=HORIZON).min()[::-1].shift(-1)
    out["drawdown_atr"] = (forward_low / close - 1) * 100 / atr_pct
    return out


def main() -> None:
    frames = []
    for ticker in TICKERS:
        ohlcv = fetchers.get_yf_ohlcv(ticker, "10y")
        if not ohlcv:
            print("取得できず:", ticker)
            continue
        frame = daily_heat(ohlcv)
        frame["jp"] = ticker.endswith(".T")
        frames.append(frame)
    data = pd.concat(frames, ignore_index=True).dropna()
    print(f"銘柄数 {len(frames)} / 観測数 {len(data):,}")
    bands = (
        ("全期間", data.heat == data.heat),
        (f"過熱({HEAT_HOT:.0f}以上)", data.heat >= HEAT_HOT),
        (f"やや過熱({HEAT_WARM:.0f}-{HEAT_HOT:.0f})", (data.heat >= HEAT_WARM) & (data.heat < HEAT_HOT)),
        ("中立", (data.heat > HEAT_COOL) & (data.heat < HEAT_WARM)),
        (f"やや売られすぎ({HEAT_COLD:.0f}-{HEAT_COOL:.0f})", (data.heat > HEAT_COLD) & (data.heat <= HEAT_COOL)),
        (f"売られすぎ({HEAT_COLD:.0f}以下)", data.heat <= HEAT_COLD),
    )
    for name, mask in bands:
        cells = []
        for label, sub in (("全体", data[mask]), ("日本", data[mask & data.jp]), ("米国", data[mask & ~data.jp])):
            cells.append(f"{label} {sub.fwd_pct.median():+.1f}% / 3ATR下落 {100 * (sub.drawdown_atr <= -3).mean():.1f}%")
        print(f"{name:20s} {100 * mask.mean():5.1f}% | " + " | ".join(cells))


if __name__ == "__main__":
    main()
