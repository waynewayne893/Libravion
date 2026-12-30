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
        self.assertIn('Copyright (c) 2009-2010 Design Science, Inc.', ofl)
        self.assertIn('Copyright (c) 2009-2010, Design Science, Inc. (<www.mathjax.org>)', ofl)
        self.assertIn('Copyright (c) 2014-2018 Khan Academy (<www.khanacademy.org>)', ofl)
        self.assertIn('with Reserved Font Name', ofl)
        for family in (
            'KaTeX_AMS', 'KaTeX_Caligraphic', 'KaTeX_Fraktur', 'KaTeX_Main',
            'KaTeX_Math', 'KaTeX_SansSerif', 'KaTeX_Script', 'KaTeX_Size1',
            'KaTeX_Size2', 'KaTeX_Size3', 'KaTeX_Size4', 'KaTeX_Typewriter',
        ):
            self.assertIn(f'`{family}`', ofl)
        for font_file in (
            'KaTeX_AMS-Regular.woff2',
            'KaTeX_Caligraphic-Bold.woff2',
            'KaTeX_Caligraphic-Regular.woff2',
            'KaTeX_Fraktur-Bold.woff2',
            'KaTeX_Fraktur-Regular.woff2',
            'KaTeX_Main-Bold.woff2',
            'KaTeX_Main-BoldItalic.woff2',
            'KaTeX_Main-Italic.woff2',
            'KaTeX_Main-Regular.woff2',
            'KaTeX_Math-BoldItalic.woff2',
            'KaTeX_Math-Italic.woff2',
            'KaTeX_SansSerif-Bold.woff2',
            'KaTeX_SansSerif-Italic.woff2',
            'KaTeX_SansSerif-Regular.woff2',
            'KaTeX_Script-Regular.woff2',
            'KaTeX_Size1-Regular.woff2',
            'KaTeX_Size2-Regular.woff2',
            'KaTeX_Size3-Regular.woff2',
            'KaTeX_Size4-Regular.woff2',
            'KaTeX_Typewriter-Regular.woff2',
        ):
            self.assertIn(font_file, ofl)

        runtime = (repo / 'licenses/RUNTIME-FRONTEND-LICENSES.txt').read_text(encoding='utf-8')
        for marker in (
            'react@19.3.1',
            'react-dom@19.3.1',
            'lucide-react@0.552.0',
            '@tauri-apps/api@2.13.0',
            'lowlight@3.3.0',
            'highlight.js@11.13.0',
            'diff2html@3.8.34',
            '@xyflow/react@13.1.0',
            '@dagrejs/dagre@3.1.5',
            'minisearch@7.3.0',
            'Paul Henschel',
            'Mike Bostock',
        ):
            self.assertIn(marker, runtime)
        self.assertNotIn('evaluation-only', runtime)
        self.assertNotIn('not shipped in apps/desktop/dist', runtime)

        import hashlib
        root_license = (repo / 'LICENSE').read_bytes().replace(b'\r\n', b'\n')
        self.assertEqual(
            hashlib.sha256(root_license).hexdigest(),
            'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
        )
        root_notice = (repo / 'NOTICE').read_text(encoding='utf-8')
        self.assertIn('Copyright 2026 Brant Wayne', root_notice)
        platform_lic = (repo / 'licenses/PLATFORM-BINDINGS-LICENSES.txt').read_text(encoding='utf-8')
        for marker in (
            'objc2-app-kit',
            'objc2-foundation',
            'webview2-com',
            '7b1abfd750a2cacaea71d6a56ecfb83cb7de560b',
            'edc2caf886175ccaebe86078c9cfe1ae2a187328',
            'Mads Marquart',
            'Bill Avery',
            'minisign-verify',
            'Frank Denis',
            'Graydon Hoare',
            'Mozilla Foundation',
            'tracing-core',
            'Tokio Contributors',
        ):
            self.assertIn(marker, platform_lic)

        required_names = (
            'LICENSE',
            'NOTICE',
            'THIRD_PARTY_NOTICES.md',
            'ACKNOWLEDGEMENTS.md',
            'KATEX-MIT-LICENSE.txt',
            'KATEX-FONTS-SIL-OFL-1.1.txt',
            'RUNTIME-FRONTEND-LICENSES.txt',
            'PLATFORM-BINDINGS-LICENSES.txt',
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
