"""Stage an already signed offline Mac package. Only the public key is required."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

SCRIPTS = Path(__file__).resolve().parent
PACKAGE = "Libravion.app.tar.gz"


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def publish(source, inbox, pin, retain):
    require(inbox.is_absolute() and inbox == inbox.resolve() and inbox.parent.is_dir(), "Use a canonical inbox")
    key = os.environ.get("LIBRAVION_PERSONAL_PUBKEY", "").strip()
    require(key and hashlib.sha256(key.encode("ascii")).hexdigest() == pin, "Wrong Personal public key")
    inbox.mkdir(mode=0o700, exist_ok=True)
    require(inbox.stat().st_uid == os.getuid() and not inbox.stat().st_mode & 0o022, "Unsafe inbox")
    with tempfile.TemporaryDirectory(dir=inbox, prefix=".incoming-") as temp:
        work = Path(temp)
        for name in (PACKAGE, PACKAGE + ".sig", "version", "build", "sha256", "commit", "public.sha256"):
            path = source / name
            require(path.is_file() and not path.is_symlink(), "Missing file " + name)
            shutil.copyfile(path, work / name)
        def value(name):
            return (work / name).read_text(encoding="ascii").strip()
        number = value("build")
        version = value("version")
        require(value("public.sha256") == pin and re.fullmatch("[1-9][0-9]{0,9}", number)
                and re.fullmatch(r"[0-9]+[.][0-9]+[.][0-9]+-personal[.]" + number, version)
                and re.fullmatch("[0-9a-f]{40}", value("commit")), "Invalid identity")
        archive = work / PACKAGE
        require(hashlib.sha256(archive.read_bytes()).hexdigest() == value("sha256"), "Digest mismatch")
        env = dict(os.environ, LIBRAVION_UPDATER_PUBKEY=key, VERSION=version, SOURCE=value("commit"),
                   MAC_BUILD=number, CARGO_NET_OFFLINE="true")
        subprocess.run(["/bin/bash", SCRIPTS / "verify-mac-update.sh", archive, version], env=env, check=True)
        subprocess.run(["cargo", "run", "--locked", "--offline", "--release", "--manifest-path",
                        SCRIPTS / "verify-mac-bundle/Cargo.toml", "--", archive], env=env, check=True)
        destination = inbox / number
        require(not os.path.lexists(destination), "Build already staged. Refusing to replace it.")
        work.rename(destination)
        if not retain:
            with tempfile.NamedTemporaryFile(mode="w", dir=inbox, delete=False) as pointer:
                pointer.write(number + "\n")
                pointer.flush()
                os.fsync(pointer.fileno())
            os.replace(pointer.name, inbox / "latest")
        print(version, value_from(destination, "sha256"), "retained" if retain else "ready")


def value_from(directory, name):
    return (directory / name).read_text(encoding="ascii").strip()


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("source", type=Path)
    cli.add_argument("inbox", type=Path)
    cli.add_argument("--pin", required=True)
    cli.add_argument("--retain", action="store_true", help="Keep a rollback package without advancing latest")
    args = cli.parse_args()
    publish(args.source, args.inbox, args.pin, args.retain)
