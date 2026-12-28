#!/usr/bin/env bash
# Called from the GP3D checkout. Only GitHub receives this installable Endstone wheel.
set -euo pipefail
assets_dir=${1:?Expected the release staging directory}
wheel="endstone_griefprevention3d-${VERSION}-py3-none-any.whl"
work=$(mktemp -d "$RUNNER_TEMP/gp3d-bedrock.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT

if [[ "$REUSE_GP3D_RELEASE_JAR" == true ]]; then
  gh release download "$RELEASE_TAG" --repo "$REPO_OWNER/$REPO_NAME" --pattern "$wheel" --dir "$work"
  source_dir=$work
else
  if ! grep -Fxq "version=$VERSION" gradle.properties; then
    echo "::error::Expected GP3D checkout for $VERSION" >&2
    exit 1
  fi
  python3.11 -m venv "$work/venv"
  python="$work/venv/bin/python"
  "$python" -m pip install -r platforms/endstone/requirements-dev.txt
  # Limit cleaning to Endstone so the Java Edition release files survive.
  ./gradlew -Pjitpack=true -Pendstone=true "-PendstonePython=$python" :endstone:clean :endstone:check --no-daemon
  source_dir=platforms/endstone/build/dist
fi

# Check the downloaded wheel just as strictly as a fresh build. Never import its code on a retry.
python3 - "$source_dir/$wheel" "$VERSION" <<'PY'
from configparser import ConfigParser
from email.parser import BytesParser
from io import BytesIO
from zipfile import ZipFile
import sys

path, version = sys.argv[1:]
package = "endstone_griefprevention3d"
info = f"{package}-{version}.dist-info"

def check(ok, reason):
    if not ok:
        sys.exit(f"::error::Invalid Endstone wheel for {version}. {reason}")

with ZipFile(path) as wheel:
    files = wheel.namelist()
    check(len(files) == len(set(files)) and wheel.testzip() is None, "Duplicate or damaged files")
    check([f for f in files if f.endswith(".dist-info/METADATA")] == [f"{info}/METADATA"], "Wrong distribution")
    metadata = BytesParser().parsebytes(wheel.read(f"{info}/METADATA"))
    check(metadata["Name"] == "endstone-griefprevention3d" and metadata["Version"] == version, "Wrong project or version")
    check(b"Tag: py3-none-any" in wheel.read(f"{info}/WHEEL").splitlines() and f"{info}/RECORD" in files, "Expected a Python 3 wheel")
    entries = ConfigParser()
    entries.read_string(wheel.read(f"{info}/entry_points.txt").decode())
    check(entries.get("endstone", "griefprevention3d", fallback="") == f"{package}.plugin:GriefPrevention3D",
          "Wrong plugin entry point")
    for file in ("plugin.py", "engine.py", "protection.py", "claims.jar"):
        check(f"{package}/{file}" in files, f"Missing {file}")
    with ZipFile(BytesIO(wheel.read(f"{package}/claims.jar"))) as jar:
        main = "com.griefprevention.endstone.BedrockClaims"
        check(jar.testzip() is None and f"Main-Class: {main}".encode() in jar.read("META-INF/MANIFEST.MF").splitlines()
              and main.replace(".", "/") + ".class" in jar.namelist(), "Wrong or damaged claim engine")
PY
cp "$source_dir/$wheel" "$assets_dir/"
