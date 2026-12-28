#!/usr/bin/env bash
# GP3D 20+ only. Run from the target checkout with the workflow's empty staging directory.
set -euo pipefail

assets_dir=${1:?Expected the release staging directory}
manifest="GriefPrevention3D-${VERSION}.json"
files=("$manifest")
platforms=(Bukkit Fabric NeoForge Quilt Babric LegacyFabric Forge-1.7.10 Ornithe OrnitheGen{1,2}-{b1.7.3,1.7.10})
for platform in "${platforms[@]}"; do
  files+=("GriefPrevention3D-${platform}-${VERSION}.jar")
done

if [ "$REUSE_GP3D_RELEASE_JAR" = true ]; then
  # A retry must work even if the default branch has since moved on.
  patterns=()
  for file in "${files[@]}"; do
    patterns+=(--pattern "$file")
  done
  gh release download "$RELEASE_TAG" --repo "$REPO_OWNER/$REPO_NAME" "${patterns[@]}" --dir "$assets_dir"
else
  declared_version=$(awk -F= '$1 == "version" {print $2}' gradle.properties)
  if [ "$declared_version" != "$VERSION" ]; then
    echo "::error::GriefPrevention3D declares v${declared_version}, but v${VERSION} was requested"
    exit 1
  fi

  chmod +x gradlew
  gp3d_home=$(mktemp -d "$RUNNER_TEMP/gp3d-gradle.XXXXXXXX")
  trap 'rm -rf -- "$gp3d_home"' EXIT
  GRADLE_USER_HOME="$gp3d_home" ./gradlew clean check checkAddonCompatibility \
    -PlegacyPlatforms=true stageReleaseAssets --no-daemon
  for file in "${files[@]}"; do
    cp "build/release-assets/$file" "$assets_dir/"
  done
fi

# Validate the exact release set, game/loader metadata and hashes before GitHub or any marketplace.
node "$(dirname "$0")/gp3d-release.js" "$assets_dir/$manifest" "$VERSION"

# Inspect descriptors on both paths, including the mapped classes for Ornithe.
python3 - "$assets_dir" "$VERSION" "${platforms[@]}" <<'PY'
import json
from pathlib import Path
import sys
import tomllib
from zipfile import ZipFile

folder, version = Path(sys.argv[1]), sys.argv[2]
legacy_fabric = ["1.7.6", "1.7.7", "1.7.8", "1.7.9", "1.7.10"]
ornithe = ["1.0.0-beta.7", "1.0.0-beta.7.2", "1.0.0-beta.7.3", *legacy_fabric]
descriptors = {"plugin.yml", "fabric.mod.json", "quilt.mod.json", "META-INF/neoforge.mods.toml"}

def check(ok, reason):
    if not ok:
        sys.exit(f"::error::{path.name} {reason}")

def check_mapping(jar, mixin_path, generation):
    target = {"Gen1": "C_2128050", "Gen2": "C_14230742"}[generation]
    check(mixin_path in jar.namelist() and f"Lnet/minecraft/unmapped/{target};".encode() in jar.read(mixin_path),
          f"expected Ornithe{generation} mappings in {mixin_path}")

for platform in sys.argv[3:]:
    path = folder / f"GriefPrevention3D-{platform}-{version}.jar"
    with ZipFile(path) as jar:
        check(jar.testzip() is None, "failed ZIP verification")
        entries = [name for name in jar.namelist() if name in descriptors]
        if platform == "Forge-1.7.10":
            runtime = "com/griefprevention/forge/runtime/"
            manifest = jar.read("META-INF/MANIFEST.MF").decode().replace("\r\n ", "")
            check(not entries and "FMLCorePlugin: com.griefprevention.forge.bootstrap.ProtectionPlugin" in manifest
                  and "FMLCorePluginContainsFMLMod: true" in manifest
                  and all(runtime + c + ".class" in jar.namelist() for c in ("ForgeProtection", "MachineHooks", "BlockGuards"))
                  and runtime + "CrucibleBridge.class" not in jar.namelist()
                  and version.encode() in jar.read(runtime + "Version.class"), "expected native 1.7.10 Forge mod")
            continue
        check(len(entries) == 1, "must contain exactly one loader descriptor")
        entry, = entries
        data = jar.read(entry).decode()
        if platform == "Bukkit":
            lines = data.splitlines()
            check(entry == "plugin.yml" and "name: GriefPrevention3D" in lines, "expected Bukkit plugin.yml")
            check(f'version: "{version}"' in lines, f"expected plugin version {version}")
            main = "me.ryanhamshire.GriefPrevention.GriefPrevention"
            check(f"main: {main}" in lines and main.replace(".", "/") + ".class" in jar.namelist(),
                  "missing Bukkit plugin entry point")
            for adapter in ("BetaRuntime", "ClassicRuntime", "EarlyBukkit", "ClassicProtection",
                            "ClassicEntityProtection", "BetaProtection"):
                check(f"com/griefprevention/poseidon/{adapter}.class" in jar.namelist(), f"missing {adapter}")
            for resource in ("beta-config.yml", "gp3d-legacy.properties", "legacy-messages.yml",
                             "com/griefprevention/legacy/LegacyClaims.class"):
                check(resource in jar.namelist(), f"missing {resource}")
        elif platform == "NeoForge":
            check(entry == "META-INF/neoforge.mods.toml", "expected NeoForge descriptor")
            mods = tomllib.loads(data)["mods"]
            check(any(m["modId"] == "griefprevention3d" and m["version"] == version for m in mods),
                  f"expected GP3D mod version {version}")
        else:
            check(entry == "fabric.mod.json", f"expected {platform} loader descriptor")
            mod = json.loads(data)
            check(mod["id"] == "griefprevention3d" and mod["version"] == version, f"expected GP3D mod version {version}")
            if platform in ("Babric", "LegacyFabric"):
                game = "1.0.0-beta.7.3" if platform == "Babric" else legacy_fabric
                check(mod.get("environment") == "server" and mod["depends"]["minecraft"] == game
                      and platform in mod["name"], f"expected {platform} for {game}")
            if platform == "Ornithe":
                adapters = ["beta1", "beta2", "release1", "release2"]
                check(mod.get("environment") == "server"
                      and mod["depends"]["minecraft"] == ornithe
                      and sorted(mod["mixins"]) == [f"gp3d.ornithe.{a}.mixins.json" for a in adapters]
                      and "com/griefprevention/ornithe/AdapterGate.class" in jar.namelist(), "expected ranged Ornithe")
                for adapter in adapters:
                    cfg = json.loads(jar.read(f"gp3d.ornithe.{adapter}.mixins.json"))
                    prefix = f"com.griefprevention.ornithe.{adapter}.mixin"
                    check(cfg["package"] == prefix and cfg["plugin"] == "com.griefprevention.ornithe.AdapterGate",
                          f"wrong {adapter} selector")
                    check_mapping(jar, prefix.replace(".", "/") + "/MiningMixin.class", "Gen" + adapter[-1])
            elif platform.startswith("OrnitheGen"):
                generation, game = platform.split("-")
                minecraft = "1.0.0-beta.7.3" if game == "b1.7.3" else game
                check(mod.get("environment") == "server" and mod["depends"]["minecraft"] == minecraft
                      and "Ornithe" in mod["name"], f"expected Ornithe for {game}")
                check_mapping(jar, "com/griefprevention/historical/mixin/MiningMixin.class",
                              generation.removeprefix("Ornithe"))
            if platform == "Fabric":
                check("fabricloader" in mod["depends"] and isinstance(mod["depends"]["minecraft"], list),
                      "expected ranged Fabric descriptor")
            if platform == "Quilt":
                check("quilt_loader" in mod["depends"], "expected a Quilt loader dependency")
PY
