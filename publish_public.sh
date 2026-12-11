#!/bin/bash
# 公開リポジトリ suesugi60/stock-analyzer(Streamlit Community Cloud が読む)に、このフォルダ(株・ファンド分析)の
# ファイルだけを同期して commit & push する。
#   bash publish_public.sh ["コミットメッセージ"]
#
# 公開リポジトリには配信アプリ(bingo / chinchiro / roulette / sugoroku など)や docs も同居していて、それらは
# GitHub 側でしか作っていない。そのためこのスクリプトは「自分が置いたファイル」にしか触らない:
#   - コピーするのは、このフォルダにあるファイルだけ(下の除外を除く)
#   - 消すのは、前回このスクリプトが置いたファイル(.stock_analyzer_files に記録)のうち、このフォルダから無くなったものだけ
#   - コミットに入れるのも、その一覧のファイルだけ
# 以前は rsync --delete で丸ごと同期していたが、その方式は公開リポジトリにしか無いフォルダを消してしまう。
#
# 公開リポジトリのローカルクローンは Dropbox の外(~/stock-analyzer-public)に置く。
# テスト用の差し替え: STOCK_ANALYZER_SRC(同期元) / STOCK_ANALYZER_PUBLIC_DIR(同期先) / STOCK_ANALYZER_PUBLISH_PUSH=0(fetch・pushをしない)
set -euo pipefail

SRC="${STOCK_ANALYZER_SRC:-$(cd "$(dirname "$0")" && pwd)}"
DEST="${STOCK_ANALYZER_PUBLIC_DIR:-$HOME/stock-analyzer-public}"
PUSH="${STOCK_ANALYZER_PUBLISH_PUSH:-1}"
MANIFEST=".stock_analyzer_files"
MESSAGE="${1:-sync from buzzraseya-brain: $(date '+%Y-%m-%d %H:%M')}"

if [ ! -d "$DEST/.git" ]; then
  gh repo clone suesugi60/stock-analyzer "$DEST" || git clone "git@github.com:suesugi60/stock-analyzer.git" "$DEST"
fi
cd "$DEST"

# 公開用フォルダに作業中の変更が残っていたら、巻き込まないよう何もせず止める
if [ -n "$(git status --porcelain)" ]; then
  echo "中止: $DEST にコミットされていない変更があります。内容を確認してから実行し直してください。" >&2
  exit 1
fi

# 他のアプリの更新を取り込んでから作業する(食い違っている場合は上書きせずに止める)
if [ "$PUSH" = "1" ]; then
  git fetch -q origin main
  if ! git merge -q --ff-only origin/main; then
    echo "中止: $DEST の履歴が GitHub の main と食い違っています。手動で確認してください(強制pushはしません)。" >&2
    exit 1
  fi
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

# 1) 公開するファイルを一時フォルダに集め、その一覧を作る
rsync -a \
  --exclude '.git' --exclude '__pycache__' --exclude '*.pyc' --exclude 'data/' --exclude '.DS_Store' \
  --exclude '.dashboard.*.log' --exclude 'install/' --exclude 'kabu' --exclude '.streamlit/secrets.toml' \
  --exclude "$MANIFEST" \
  "$SRC/" "$STAGE/files/"
(cd "$STAGE/files" && find . -type f | sed 's|^\./||' | LC_ALL=C sort) > "$STAGE/new.txt"
if [ ! -s "$STAGE/new.txt" ]; then
  echo "中止: 同期元 $SRC に公開するファイルが見つかりません。" >&2
  exit 1
fi

# 2) 前回置いたファイルのうち、同期元から無くなったものだけを消す
if [ -f "$MANIFEST" ]; then
  LC_ALL=C sort "$MANIFEST" > "$STAGE/old.txt"
else
  : > "$STAGE/old.txt"
fi
LC_ALL=C comm -23 "$STAGE/old.txt" "$STAGE/new.txt" | while IFS= read -r path; do
  case "$path" in
    ""|/*|*..*) continue ;;  # 念のため: フォルダの外を指す行は無視する
  esac
  rm -f -- "$path"
  git rm -q --cached --ignore-unmatch -- "$path"
  rmdir -p -- "$(dirname "$path")" 2>/dev/null || true
done

# 3) 自分のファイルだけをコピーして、一覧を更新する
#    (--checksum: 更新日時と大きさがたまたま同じでも、中身が違えば必ずコピーする)
rsync -a --checksum "$STAGE/files/" "$DEST/"
cp "$STAGE/new.txt" "$MANIFEST"

# 4) 一覧にあるファイルだけをコミットする
{ cat "$STAGE/new.txt"; echo "$MANIFEST"; } > "$STAGE/add.txt"
GIT_LITERAL_PATHSPECS=1 git add --pathspec-from-file="$STAGE/add.txt"
if git diff --cached --quiet; then
  echo "変更なし"
  exit 0
fi
git commit -q -m "$MESSAGE"
if [ "$PUSH" = "1" ]; then
  git push -q origin HEAD:main
  echo "公開リポジトリに push しました: https://github.com/suesugi60/stock-analyzer"
else
  echo "コミットしました(push はしていません)"
fi
