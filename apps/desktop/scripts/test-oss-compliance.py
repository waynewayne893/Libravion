"""Unit tests for the automated open-source compliance gate."""
import importlib.util
from pathlib import Path
import unittest

SCRIPT = Path(__file__).resolve().parent / "oss-compliance-check.py"
SPEC = importlib.util.spec_from_file_location("oss_compliance_check", SCRIPT)
assert SPEC and SPEC.loader
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)


class OssComplianceTests(unittest.TestCase):
    def test_license_policy_allows_permissive_and_blocks_copyleft_sole_licenses(self):
        for ok in (
            "MIT",
            "Apache-2.0",
            "ISC",
            "BSD-3-Clause",
            "Unlicense OR MIT",
            "MIT OR Apache-2.0 OR LGPL-2.1-or-later",
            "Zlib OR Apache-2.0 OR MIT",
            "Unicode-3.0",
        ):
            self.assertTrue(MOD.is_allowed_license(ok, allow_mpl=False), ok)

        for bad in ("", "GPL-3.0-only", "AGPL-3.0-only", "SSPL-1.0", "PROPRIETARY"):
            self.assertFalse(MOD.is_allowed_license(bad, allow_mpl=False), bad)

        self.assertFalse(MOD.is_allowed_license("MPL-2.0", allow_mpl=False))
        self.assertTrue(MOD.is_allowed_license("MPL-2.0", allow_mpl=True))

    def test_live_repository_passes_full_compliance_gate(self):
        errors = MOD.run_checks()
        self.assertEqual(errors, [], f"compliance errors: {errors}")


if __name__ == "__main__":
    unittest.main()
