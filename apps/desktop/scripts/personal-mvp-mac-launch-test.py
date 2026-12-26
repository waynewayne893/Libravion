"""Exercise the Mac launcher against a stub. Never start Libravion or Codex."""
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import unittest


class LauncherTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir="/private/tmp", prefix="libravion-personal-mvp-test-")
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        desktop = self.base / "apps/desktop"
        self.launcher = desktop / "scripts/personal-mvp-mac-launch.sh"
        self.launcher.parent.mkdir(parents=True)
        shutil.copyfile(Path(__file__).with_name(self.launcher.name), self.launcher)
        stub = desktop / "src-tauri/target/debug/Libravion"
        stub.parent.mkdir(parents=True)
        stub.write_text(
            '#!/bin/bash\necho "stub:$LIBRAVION_DATA_ROOT:$LIBRAVION_GUI_NO_PROVIDER:'
            '$LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1"\n'
        )
        stub.chmod(0o700)
        self.root = self.base.with_name(self.base.name + "-fresh")
        self.assertFalse(os.path.lexists(self.root))

    def launch(self, *args, reject=False, **env):
        result = subprocess.run(
            ["/bin/bash", self.launcher, *args], text=True, capture_output=True,
            env={"PATH": os.environ["PATH"], "HOME": str(self.base), **env},
        )
        self.assertEqual(result.returncode, int(reject), result.stderr)
        if reject:
            self.assertNotIn("stub:", result.stdout)
        return result.stdout

    def test_fresh_offline_then_b1_reuse(self):
        output = self.launch(f"--data-root={self.root}", LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1="1")
        self.assertEqual(self.root.resolve(), self.root)
        self.assertEqual(self.root.stat().st_uid, os.geteuid())
        self.addCleanup(shutil.rmtree, self.root)
        self.assertEqual(stat.S_IMODE(self.root.stat().st_mode), 0o700)
        self.assertIn(f"stub:{self.root}:1:\n", output)
        saved = self.root / "history"
        saved.write_text("fixture")
        output = self.launch("--b1-chat", LIBRAVION_DATA_ROOT=str(self.root))
        self.assertIn(f"stub:{self.root}::1\n", output)
        self.assertEqual(saved.read_text(), "fixture")
        (self.root / "workspace-v1").symlink_to(self.base)
        self.launch(f"--data-root={self.root}", reject=True)

    def test_never_adopt_or_chmod_existing_directories(self):
        for mode in (0o700, 0o755):
            self.base.chmod(mode)
            before = list(self.base.iterdir())
            self.launch(reject=True, LIBRAVION_DATA_ROOT=str(self.base))
            self.assertEqual(stat.S_IMODE(self.base.stat().st_mode), mode)
            self.assertEqual(list(self.base.iterdir()), before)

    def test_invalid_paths_links_and_no_provider_veto(self):
        for path in ("", "relative", "/private/tmp", "/private/tmp/other",
                     "/private/tmp/libravion-personal-mvp-x/../y", str(self.base / ".codex"),
                     "/Library/Application Support/Libravion"):
            self.launch(f"--data-root={path}", reject=True)
        self.launch("--b1-chat", LIBRAVION_GUI_NO_PROVIDER="1",
                    LIBRAVION_DATA_ROOT=str(self.root), reject=True)
        self.assertFalse(self.root.exists())
        self.root.symlink_to(self.base)
        self.addCleanup(self.root.unlink)
        self.launch(f"--data-root={self.root}", reject=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
