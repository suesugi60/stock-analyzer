"""公開用スクリプト(publish_public.sh): 公開リポジトリに同居している他のアプリには一切触らない。

公開リポジトリ suesugi60/stock-analyzer には配信アプリ(bingo / chinchiro / roulette / sugoroku など)も入っていて、
それらは GitHub 側でしか作っていない。以前のスクリプトは rsync --delete で丸ごと同期していたため、
手元のフォルダに無いものを消してしまう作りだった。ここでは一時フォルダの中だけで実際にスクリプトを動かして確かめる。
"""
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "publish_public.sh"
MANIFEST = ".stock_analyzer_files"


def git(cwd: Path, *args: str) -> str:
    env = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com",
           "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.com"}
    return subprocess.run(["git", *args], cwd=cwd, env=env, check=True, capture_output=True, text=True).stdout


@unittest.skipUnless(shutil.which("bash") and shutil.which("git") and shutil.which("rsync"), "bash / git / rsync が必要")
class PublishScriptTest(unittest.TestCase):
    def setUp(self):
        self.assertIn(
            "STOCK_ANALYZER_PUBLIC_DIR", SCRIPT.read_text(encoding="utf-8"),
            "同期先を差し替えられないスクリプトを実行すると本物の公開用フォルダを触ってしまうため、実行しない",
        )
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        root = Path(self._tmp.name)
        # 手元の分析フォルダ(同期元)
        self.src = root / "src"
        (self.src / "tests").mkdir(parents=True)
        (self.src / "install").mkdir()
        (self.src / "__pycache__").mkdir()
        (self.src / "app.py").write_text("new app\n")
        (self.src / "tests" / "test_x.py").write_text("test\n")
        (self.src / "install" / "install.sh").write_text("local only\n")
        (self.src / "kabu").write_text("local only\n")
        (self.src / "__pycache__" / "app.pyc").write_bytes(b"\x00")
        shutil.copy(SCRIPT, self.src / "publish_public.sh")
        # 公開リポジトリ(同期先): 以前この仕組みで置いたファイルと、他のアプリが同居している
        self.dest = root / "dest"
        (self.dest / "newgame").mkdir(parents=True)
        (self.dest / "app.py").write_text("old app\n")
        (self.dest / "removed.py").write_text("手元からは消したファイル\n")
        (self.dest / MANIFEST).write_text("app.py\nremoved.py\n")
        (self.dest / "newgame" / "index.html").write_text("別のアプリ\n")
        (self.dest / "OTHER.md").write_text("別のアプリの説明\n")
        git(self.dest, "init", "-q", "-b", "main")
        git(self.dest, "add", "-A")
        git(self.dest, "commit", "-q", "-m", "initial")

    def publish(self) -> subprocess.CompletedProcess:
        env = {**os.environ, "STOCK_ANALYZER_SRC": str(self.src), "STOCK_ANALYZER_PUBLIC_DIR": str(self.dest),
               "STOCK_ANALYZER_PUBLISH_PUSH": "0", "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com",
               "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.com"}
        return subprocess.run(["bash", str(self.src / "publish_public.sh"), "テスト用の同期"], env=env, capture_output=True, text=True)

    def test_files_of_other_apps_survive(self):
        result = self.publish()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.dest / "newgame" / "index.html").read_text(), "別のアプリ\n")
        self.assertEqual((self.dest / "OTHER.md").read_text(), "別のアプリの説明\n")

    def test_own_files_are_updated_added_and_removed(self):
        result = self.publish()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.dest / "app.py").read_text(), "new app\n")
        self.assertTrue((self.dest / "tests" / "test_x.py").exists())
        self.assertFalse((self.dest / "removed.py").exists(), "以前置いて、手元から消したファイルは公開側からも消す")

    def test_local_only_files_are_not_published(self):
        self.publish()
        for name in ("install", "kabu", "__pycache__"):
            self.assertFalse((self.dest / name).exists(), f"{name} は公開しない")

    def test_commit_contains_only_this_tools_files(self):
        self.publish()
        changed = set(git(self.dest, "show", "--name-only", "--format=", "HEAD").split())
        self.assertEqual(changed, {"app.py", "removed.py", "tests/test_x.py", "publish_public.sh", MANIFEST})
        self.assertEqual(git(self.dest, "status", "--porcelain"), "")

    def test_refuses_to_run_over_uncommitted_work_in_the_public_folder(self):
        (self.dest / "newgame" / "index.html").write_text("作業中の変更\n")
        before = git(self.dest, "rev-parse", "HEAD")
        result = self.publish()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(git(self.dest, "rev-parse", "HEAD"), before)
        self.assertEqual((self.dest / "app.py").read_text(), "old app\n")


if __name__ == "__main__":
    unittest.main()
