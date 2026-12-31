#!/usr/bin/env python3
"""Build and verify an app-only ARM64 Alpha preview. Never install or publish.

The existing local Codex dependency package path is deliberately separate:
this image does not redistribute vendor binaries or enable an installer pin.
"""
import argparse
import os
from pathlib import Path
import platform
import plistlib
import re
import runpy
import shutil
import subprocess
import tempfile
import tarfile
import hashlib
from types import SimpleNamespace

SCRIPTS = Path(__file__).resolve().parent
build = runpy.run_path(str(SCRIPTS / 'build-macos-release.py'))
verify = runpy.run_path(str(SCRIPTS / 'verify-macos-dmg.py'))
require, sha = build['require'], build['sha']


def package(destination, *, update_only=False, with_archive=False, personal_pin=None):
    require((platform.system(), platform.machine()) == ('Darwin', 'arm64'), 'Apple Silicon required')
    require(os.getuid() != 0, 'Normal user required')
    require(build['REPO'] not in (destination.resolve(), *destination.resolve().parents), 'Choose a new folder outside the checkout')
    commit = build['sources']()
    require(build['output']('git', 'rev-parse', '--is-shallow-repository') == 'false', 'Full history needed')
    number = build['output']('git', 'rev-list', '--count', commit)
    require(re.fullmatch(r'[1-9][0-9]{0,9}', number), 'Invalid build number')
    personal = None
    if personal_pin is not None:
        import base64
        key = os.environ.get('LIBRAVION_PERSONAL_PUBKEY', '').strip()
        public = base64.b64decode(key, validate=True).decode('ascii').splitlines()
        require(len(public) == 2 and public[0].startswith('untrusted comment: ')
                and len(base64.b64decode(public[1], validate=True)) == 42
                and hashlib.sha256(key.encode()).hexdigest() == personal_pin
                and personal_pin != '30f25f24992516dcdd8e6ba9f488820b811a9a9467bd91263547f41ccd59bd90'
                and not os.environ.get('LIBRAVION_UPDATER_PUBKEY'), 'Require a separate pinned Personal public key')
        conf = build['json'].loads((build['HOST'] / 'tauri.conf.json').read_text())
        require(re.fullmatch(r'[0-9]+[.][0-9]+[.][0-9]+', conf['version']), 'Use a stable numeric base')
        personal = dict(public=key, version=conf['version'] + '-personal.' + number)
        with_archive = True
    destination.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(prefix='libravion-alpha-', dir='/private/tmp') as temp:
        scratch = Path(temp)
        volume = scratch / 'volume'
        volume.mkdir()
        # Empty installer digest means the existing runtime installer verifier has no pin.
        exe = build['build_binary'](commit, '', number, personal=personal)
        build['bundle'](volume, scratch, exe, commit, number, personal=personal)
        app = volume / 'Libravion.app'
        binary = app / 'Contents/MacOS/Libravion'
        digest = sha(binary)
        if update_only or with_archive:
            key = (personal['public'] if personal else os.environ.get('LIBRAVION_UPDATER_PUBKEY', '')).strip().encode('ascii')
            require(hashlib.sha256(key).hexdigest() == (personal_pin or '30f25f24992516dcdd8e6ba9f488820b811a9a9467bd91263547f41ccd59bd90')
                    and key in binary.read_bytes(), 'Missing trusted updater key')
            def normalize(entry):
                require(entry.isfile() or entry.isdir(), 'Unexpected archive entry')
                entry.uid = entry.gid = 0
                entry.uname = entry.gname = ''
                entry.mtime = int(entry.mtime)
                return entry
            archive = destination / 'Libravion.app.tar.gz'
            with tarfile.open(archive, 'x:gz', format=tarfile.USTAR_FORMAT) as out:
                out.add(app, arcname=app.name, filter=normalize)
            print(f'ARCHIVE_SHA256={sha(archive)} BUILD={number} COMMIT={commit}', flush=True)
            if personal:
                for name, value in [('commit', commit), ('sha256', sha(archive)), ('version', personal['version']),
                                    ('build', number), ('public.sha256', personal_pin)]:
                    (destination / name).write_text(value + '\n', encoding='ascii')
            if update_only:
                return
        (volume / 'Applications').symlink_to('/Applications', target_is_directory=True)
        version = plistlib.loads((app / 'Contents/Info.plist').read_bytes())['LibravionVersion']
        notes = f'''# Libravion · macOS ARM64 本地预览

{version} · Build {number} · 源码 {commit}

在只读磁盘映像中打开应用可进行离线预览。预览使用临时数据，退出后清理。请先保存需要的记录。
如 Gatekeeper 拦截，请停止并保留系统提示。无需关闭系统保护或更改安全设置。
此副本使用本机临时签名校验完整性，尚无 Apple Developer ID 签名或公证。

已有安装的用户请保留原应用。日常升级请等待可信预览渠道发布后使用「软件更新 → 检查更新」。
更换应用或恢复数据前，请先退出应用并独立备份原应用及整个 Library/Application Support/com.libravion.desktop.personal。
数据根含设备和目录身份信息。恢复时需核对原目录，请勿用较早的程序打开升级后的数据库。

本映像不附带第三方运行时或安装器。登录、计费和实际工程执行需要单独确认。
AUTH-B3 REJECTED · AUTH-B4-T1A HOLD。应用与映像的 Notices 目录均随附 Apache-2.0 LICENSE、NOTICE 及完整第三方许可声明。
'''
        (volume / 'RELEASE-NOTES.md').write_text(notes, encoding='utf-8')
        notices = volume / 'Notices'
        notices.mkdir()
        for name in (
            'LICENSE',
            'NOTICE',
            'ACKNOWLEDGEMENTS.md',
            'THIRD_PARTY_NOTICES.md',
            'docs/architecture/technology-provenance.md',
            'licenses/KATEX-MIT-LICENSE.txt',
            'licenses/KATEX-FONTS-SIL-OFL-1.1.txt',
            'licenses/RUNTIME-FRONTEND-LICENSES.txt',
            'licenses/PLATFORM-BINDINGS-LICENSES.txt',
        ):
            source = build['REPO'] / name
            require(source.is_file() and not source.is_symlink(), f'Missing notice file: {name}')
            shutil.copyfile(source, notices / source.name)
        image = destination / 'Libravion-macOS-arm64.dmg'
        subprocess.run(['/usr/bin/hdiutil', 'create', '-fs', 'HFS+', '-volname', 'Libravion', '-srcfolder', volume, '-format', 'UDZO', image], check=True)
        subprocess.run(['/usr/bin/hdiutil', 'verify', image], check=True)
        mount = scratch / 'mount'
        mount.mkdir()
        subprocess.run(['/usr/bin/hdiutil', 'attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount, image], check=True)
        try:
            require(os.statvfs(mount).f_flag & os.ST_RDONLY, 'Expected read-only mount')
            require(os.readlink(mount / 'Applications') == '/Applications', 'Unexpected destination')
            require(not os.path.lexists(mount / 'Codex'), 'Unexpected vendor payload')
            verify['check_app'](mount / 'Libravion.app', SimpleNamespace(commit=commit, executable_sha256=digest))
            print(f'ARM64=true APP_SEAL=true VENDOR_PACKAGE=false COMMIT={commit} EXECUTABLE_SHA256={digest}', flush=True)
            # This uses a fresh synthetic workspace and disables provider operations.
            # Failure is recorded; an image may be delivered, but never called native-smoke PASS.
            with (destination / 'native-smoke.log').open('w') as log:
                result = subprocess.run(['/usr/bin/swift', str(SCRIPTS / 'check-macos-launch.swift'), str(mount / 'Libravion.app'), commit, 'image', digest], stdout=log, stderr=subprocess.STDOUT, timeout=240)
            (destination / 'native-smoke-status.txt').write_text(f'exit={result.returncode}\n')
            print(f'NATIVE_MOUNTED_PREVIEW_SMOKE_EXIT={result.returncode}', flush=True)
        finally:
            subprocess.run(['/usr/bin/hdiutil', 'detach', mount], check=True)
        (destination / 'RELEASE-NOTES.md').write_text(notes, encoding='utf-8')
        outputs = [image, destination / 'RELEASE-NOTES.md']
        if with_archive:
            outputs.append(archive)
        (destination / 'SHA256SUMS.txt').write_text(
            ''.join(f'{sha(path)}  {path.name}\n' for path in outputs), encoding='ascii')
        if with_archive:
            require(result.returncode == 0, 'Mounted preview launch failed. See native smoke status.')
        print(f'DMG_SHA256={sha(image)} BUILD={number} COMMIT={commit}', flush=True)
    require(build['sources']() == commit, 'Source moved during packaging')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('destination', type=Path)
    parser.add_argument('--update-only', action='store_true')
    parser.add_argument('--both', action='store_true')
    parser.add_argument('--personal-key-sha256', help='Mac Personal only. Pin the independent base64 public key.')
    args = parser.parse_args()
    package(args.destination.absolute(), update_only=args.update_only, with_archive=args.both, personal_pin=args.personal_key_sha256)
