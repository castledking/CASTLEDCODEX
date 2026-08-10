# Release Automation

This directory contains the controller-side release tooling used by
`.github/workflows/plugin-release.yml` for:

- Allium
- Axion
- CrowBar
- GPExpansion
- GriefPrevention3D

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

Select `experimental_fabric_only` to build GP3D and publish only the second Modrinth
version. This is intended for backfilling or retrying the experimental listing after the
normal release already exists; it overrides the GitHub, Bukkit Modrinth, SpigotMC,
CurseForge, Hangar, and Discord selections for that workflow run.

## Release Notes

Release notes live in this controller repository at:

```text
docs/<project>/v<version>.md
```

For example, Axion `0.2.9` reads `docs/Axion/v0.2.9.md`. Axion releases fail
when their matching notes file is missing; other projects retain the existing
fallback note behavior.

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
