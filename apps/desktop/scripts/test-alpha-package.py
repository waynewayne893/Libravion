"""Portable packaging configuration checks; no actual AppKit launch."""
import runpy
from pathlib import Path
import unittest

SCRIPTS = Path(__file__).resolve().parent

class PackageConfig(unittest.TestCase):
    def test_mac_icon_uses_native_bundle_configuration(self):
        packaging = runpy.run_path(str(SCRIPTS / 'build-macos-release.py'))
        self.assertEqual(packaging['mac_icon_source']().name, 'icon-macos.png')
        self.assertTrue(packaging['mac_icon_source']().is_file())

    def test_full_third_party_licenses_exist_and_are_wired_into_all_packagers(self):
        repo = SCRIPTS.parents[2]
        katex_mit = (repo / 'licenses/KATEX-MIT-LICENSE.txt').read_text(encoding='utf-8')
        self.assertIn('The MIT License (MIT)', katex_mit)
        self.assertIn('Khan Academy', katex_mit)

        ofl = (repo / 'licenses/KATEX-FONTS-SIL-OFL-1.1.txt').read_text(encoding='utf-8')
        self.assertIn('SIL OPEN FONT LICENSE Version 1.1', ofl)
        self.assertIn('KaTeX_Main-Regular.woff2', ofl)

        runtime = (repo / 'licenses/RUNTIME-FRONTEND-LICENSES.txt').read_text(encoding='utf-8')
        for marker in ('react@19.3.1', 'react-dom@19.3.1', 'lucide-react@0.552.0', '@tauri-apps/api@2.13.0'):
            self.assertIn(marker, runtime)

        required_names = (
            'THIRD_PARTY_NOTICES.md',
            'ACKNOWLEDGEMENTS.md',
            'KATEX-MIT-LICENSE.txt',
            'KATEX-FONTS-SIL-OFL-1.1.txt',
            'RUNTIME-FRONTEND-LICENSES.txt',
        )
        for script_name in (
            'build-macos-release.py',
            'package-alpha-app-only.py',
            'verify-macos-dmg.py',
            'package-windows-portable.ps1',
        ):
            text = (SCRIPTS / script_name).read_text(encoding='utf-8')
            for name in required_names:
                self.assertIn(name, text, f'{script_name} missing {name}')

if __name__ == '__main__':
    unittest.main()
