# Release Automation

This directory contains the controller-side release tooling used by
`.github/workflows/plugin-release.yml` for:

- Allium
- Axion
- CrowBar
- GPExpansion
- GriefPrevention3D
- Chess

Run the workflow manually from GitHub Actions, choose a repository and version,
and optionally select a source ref. The workflow checks out the public repository,
builds its release artifacts, reads the controller-owned release notes, and creates
or updates the public GitHub release.

## Axion

Axion is a GitHub-release-only target. Its release job:

1. verifies that `gradle.properties` matches the requested version;
2. runs `./build-axion.sh all` in the Axion repository;
3. requires all seven supported Fabric jars and all seven matching Paper jars;
4. publishes those 14 jars to `castledking/Axion` under `v<version>`.

The Modrinth, SpigotMC, CurseForge, and Hangar publishing steps are
skipped for Axion regardless of their workflow input defaults.

## GriefPrevention3D

GriefPrevention3D releases run the full Gradle checks and select
`build/libs/GriefPrevention3D-Universal-<version>.jar` explicitly. The controller verifies
both `plugin.yml` and `fabric.mod.json`, then stages that artifact as
`GriefPrevention3D.jar`. GitHub, CurseForge, Hangar, and the normal Modrinth Bukkit listing
consume that canonical staged file. The SpigotMC listing keeps its existing external
download link to the Modrinth project.

CurseForge version resolution is restricted to the configured Bukkit game-version type
IDs. This avoids selecting identically named Minecraft versions from incompatible project
types and repeatedly uploading the JAR while probing alternate IDs.

When `publish_modrinth` is selected, the same Modrinth project receives two versions:

- `<version>` is the normal release for the existing Bukkit-family loaders and complete
  supported Minecraft version range.
- `<version>-fabric-1.21.11` is an alpha, server-only Fabric release advertised only for
  Minecraft 1.21.11. It contains the same universal runtime plus a harmless metadata marker
  so Modrinth sees a distinct file hash. Its downloaded filename remains
  `GriefPrevention3D.jar`.

The two versions may publish **separate changelogs**. The Fabric listing sets `notes_suffix` in
`src/spigot-resource-ids.json` and prefers `docs/GP3D/v<version>-fabric.md`; everything else reads
`docs/GP3D/v<version>.md`. When the optional Fabric-specific file is absent, the Fabric listing
uses the base changelog instead. An explicit loader-specific file still takes precedence.

Select `experimental_fabric_only` to build GP3D and publish only the second Modrinth
version. This is intended for backfilling or retrying the experimental listing after the
normal release already exists; it overrides the GitHub, Bukkit Modrinth, SpigotMC,
CurseForge, Hangar, and Discord selections for that workflow run.

## Chess

Chess releases use Java 21 and Gradle 9.5.1. The chess engine is vendored into the Chess
repository under `codes.castled.chess.engine`, so there is no external engine to check out or
install; the controller patches `build.gradle.kts` to the requested release version and builds
`build/libs/Chess.jar`. Before publishing, it verifies the generated `plugin.yml` version and the
embedded `resourcepack.zip`, then stages the artifact as `Chess.jar`.

Chess publishes to GitHub, Modrinth project `sAaLzYDy`, Hangar project `Chess`, and SpigotMC.
CurseForge remains disabled because its publishing step is restricted to GriefPrevention3D.
Modrinth advertises Folia, Paper, and Purpur for Minecraft 1.21.6-1.21.11, 26.1-26.1.2, and
26.2, with ResourcePackManager (`jmQaa0X3`) recorded as an optional dependency.

## Release Notes

Release notes live in this controller repository at:

```text
docs/<project>/v<version>.md
docs/<project>/v<version>-<loader>.md   # optional, per-listing
```

For example, Axion `0.2.9` reads `docs/Axion/v0.2.9.md`. Axion and Chess releases fail when their
matching notes file is missing; other projects retain the existing fallback note behavior.

The first line is the release title. Every publisher strips it from the changelog body, so the
heading is not duplicated on GitHub, Modrinth, SpigotMC, or Hangar.

The workflow stages `v<version>.md` plus every `v<version>-*.md` variant it finds, so a
marketplace listing configured with `notes_suffix` can publish its own changelog. The GitHub
release, SpigotMC, CurseForge, Hangar, and Discord notification always use `v<version>.md`.

## Required Secrets

- `RELEASE_GITHUB_TOKEN`: fine-grained token with contents write access to the
  public repositories.
- `MODRINTH_API_KEY` or `MODRINTH_TOKEN`: Modrinth publishing token for projects
  that still publish there.
- `SPIGOT_USERNAME`, `SPIGOT_PASSWORD`, `SPIGOT_COOKIES`: SpigotMC publishing
  credentials. `SPIGOT_RESOURCE_IDS` is optional because resource IDs are stored
  in `src/spigot-resource-ids.json`.
- `CURSEFORGE_API_TOKEN`: only needed for GriefPrevention3D CurseForge releases.
- `RELEASE_BOT_URL` and `RELEASE_BOT_SECRET`: URL and HMAC secret for the
  Discord release notification bot (runs in Docker, see `discord-bot/`).

## Versioning

Enter versions without the `v` prefix. The workflow creates public GitHub
releases with the tag `v<version>`, while marketplace version numbers remain
unprefixed.
