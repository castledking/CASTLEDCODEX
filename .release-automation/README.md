# Release Automation

The manual [release workflow](../.github/workflows/plugin-release.yml) supports these projects.

- Allium
- Axion and AxionPaper, together or separately
- Cinch's Missing Blocks Paperized (CMB)
- CrowBar
- GPExpansion
- GriefPrevention3D
- Chess
- Stall
- SugarTab, and separately its companion plugin
- PandoraLauncher-Enhanced
- Sugarcane

Choose a repository and enter the version without a leading `v`. The workflow
uses this repository’s release notes and sends files to the destinations
configured for that project.

## MC Foundry

| Selection | Files | Destinations |
| --- | --- | --- |
| Axion | `Axion-Fabric-<version>.jar` and `Axion-NeoForge-<version>.jar` | [Axion](https://mc-foundry.com/p/axion) |
| AxionPaper | `AxionPaper-v<version>.jar` | [Axion Paper](https://mc-foundry.com/p/axion-paper) |
| Cinchs_Missing_Blocks_Paperized | `cmb-<version>.jar` | [MC Foundry](https://mc-foundry.com/p/cinchs-missing-blocks-paperized) and [Hangar](https://hangar.papermc.io/Towkio/CinchsMissingBlocksPaperized) |

For Axion, publish a stable [Codeberg release](https://codeberg.org/castledking/Axion/releases)
tagged `v<version>`. Attach the three universal jars and include the output of
`sha256sum *.jar` in the release body. Leave the workflow’s source ref blank or
enter that exact tag. **Axion + AxionPaper** handles the Paper plugin first,
then submits both clients as one version with Fabric as the default download.
The individual selections let you retry one listing. The workflow reads the
public release directly, so it needs no Codeberg runner or write token.

For CMB, the workflow checks the version in `gradle.properties` and runs
`./gradlew :build` on the selected GitHub ref. Both destinations receive the
same plugin jar. Toggle **publish_foundry** and **publish_hangar** independently.
The GitHub release, Modrinth, CurseForge and SpigotMC switches have no effect on
these three projects.

Add notes for each selection under `docs/Axion`, `docs/AxionPaper` or
`docs/CMB` as `v<version>.md`. Use **dry_run** to check the files and notes
without uploading. The [publisher](src/foundry-release.js) verifies jar metadata,
the expected Codeberg downloads and any supplied SHA-256 checksums. It checks
the target project before sending a live upload. If the
[MC Foundry API](https://mc-foundry.com/dev-docs) reports `version_exists`,
the workflow preserves the existing files. Other failures stop the job.

## Allium

The SpigotMC publisher attaches the core `Allium.jar` to the new version. The
workflow mounts the staged core artifact read-only under that filename. A dry
run checks the file and upload form without sending the jar or submitting the
release.

## CrowBar

CrowBar 3.0.0 and later publish one `CrowBar.jar` on GitHub, Modrinth and CurseForge.
Fabric API is required only on Fabric clients. The shared marketplace file lists it as optional.

To retry a marketplace upload, select the same release tag as the source ref, disable
GitHub release creation and enter the published file's 64-character SHA-256 in
`crowbar_release_sha256`. The workflow checks the digest and all three platform versions
before reusing the public release asset. Leave this field empty for a normal build.

## GriefPrevention3D

GP3D uses a temporary Gradle home for each release. The Fabric and NeoForge
startup checks install several gigabytes of test servers there. Keep the
`setup-java` cache disabled for GP3D so the runner never has to hold both the
archive and the extracted servers. The workflow removes the temporary directory
after Gradle finishes, before building the SpigotMC publisher image.

### 20.0.0 and later

Select **GriefPrevention3D** and enter `20.0.0` without a suffix. Set the workflow ref to the GP3D commit containing the adapters and stager. During development select **dry run**. Each marketplace reuses the release notes in `docs/GP3D/v20.0.0.md`.

The workflow runs Gradle checks and `-PlegacyPlatforms=true stageReleaseAssets`.
[Staging](src/stage-gp3d.sh) collects twelve distinct Java JARs for GitHub and the
`GriefPrevention3D-<version>.json` manifest. The [controller](src/gp3d-release.js)
checks every SHA-256, byte count, loader, game version, environment and download name.
The limit is 5,000,000 bytes per JAR. A local manifest always has `publish: false`.
Each JAR must pass descriptor checks on both a fresh build and a GitHub retry.

Modrinth gets eight Release versions. Both display name and version number are
`<version>+<tag>`. Every upload targets dedicated servers only and has exactly
one file called `GriefPrevention3D.jar`. GitHub keeps descriptive filenames.

| Tag | Server | Dependency metadata |
| --- | --- | --- |
| `bukkit` | One JAR for 98 game versions from Beta 1.7.3 to 26.4.1, including CraftBukkit, Poseidon, UberBukkit, Spigot, Paper, Purpur and Folia where available | Optional VaultUnlocked, PlaceholderAPI and QuickShop-Hikari |
| `fabric` | Fabric, 1.14–26.4.1 | Required Fabric API, optional EconomyCraft |
| `neoforge` | NeoForge, 20 exact versions through 26.3 | None |
| `forge` | Native Forge 1.7.10 | None |
| `babric` | Babric Beta 1.7.3 | None |
| `legacy-fabric` | Legacy Fabric 1.7.6–1.7.10 | None |
| `quilt` | Quilt, 14 exact versions through 26.4.1 | None. The setup notes explain the Fabric API requirement through 26.3. |
| `ornithe` | Ornithe Gen1 and Gen2 on Beta 1.7, 1.7.2 and 1.7.3 and releases 1.7.6–1.7.10 | None |

Both the GitHub and Modrinth Bukkit downloads include the Beta and early release
adapters. The controller checks both adapters and the main plugin class before
publishing. The combined Ornithe build selects a remap before loading the game.
GitHub also has Gen1 and Gen2 builds pinned to Beta 1.7.3 or release 1.7.10. On Beta, Quilt with Gen2 still requires
the dedicated server mappings overlay.

With GitHub releases enabled, the [Bedrock step](src/stage-gp3d-bedrock.sh) tests and
stages the Endstone wheel under the GitHub asset label `<version>+bedrock`. Keep the
Python wheel filename intact. This file stays out of all marketplace upload lists.
SpigotMC requires the [external Modrinth download](https://modrinth.com/plugin/griefprevention-3d#download).
Hangar links directly to the published Modrinth `+bukkit` JAR and filters its
version list against the Paper catalog. The publisher checks the public file's
SHA-512 against the staged Bukkit JAR and sends only metadata to Hangar. If the
Modrinth build is missing or differs, the Hangar step stops. For a Hangar-only
retry, select `reuse_gp3d_release_jar` and `publish_hangar`, set `ref` to the
released commit and disable GitHub publication, the other marketplaces and Discord.

**20.0.0 skips CurseForge.** Keep `publish_curseforge` off on retries of this version.
For releases that opt in, CurseForge project 1552252 is a Bukkit Plugins listing. It receives `+bukkit`
with the matching type-1 catalog labels, excluding snapshots and Minecraft 1.5.0.
For 20.0.1 select `gp3d_curseforge_bukkit_only` to publish the verified
`20.0.1+bukkit` JAR alone. Leave the parent ID and skip list empty.
With that option off, the seven mod downloads use the same display names and bytes as Modrinth under
Additional Files. CurseForge takes a parent file ID instead of separate game
and loader tags for these files. Their descriptions list the exact versions.
If a run stops after the main file uploads, set `gp3d_curseforge_parent_id` to
that version's Bukkit file ID and `curseforge_skip_assets` to the comma-separated
filenames of the additional JARs already uploaded.

To publish tested binaries, stage a GitHub draft at the full GP3D commit with
the twelve JARs, manifest and labeled wheel. Set that commit as `ref` and select
`reuse_gp3d_release_jar` and `create_github_release`. The controller checks the
draft target, file count and digests before publishing the existing draft.

To preview a staged release from the GP3D checkout with CASTLEDCODEX alongside it, run

```sh
./gradlew -PlegacyPlatforms=true :stageReleaseAssets
assets="$PWD/build/release-assets"
export VERSION=20.0.0 REPO_NAME=GriefPrevention3D
export GP3D_RELEASE_MANIFEST="$assets/GriefPrevention3D-${VERSION}.json"
export JAR_PATHS="$(printf '%s\n' "$assets"/*.jar | paste -sd, -)"
DRY_RUN=true RELEASE_NOTES_DIR=../CASTLEDCODEX/docs/GP3D \
  node ../CASTLEDCODEX/.release-automation/src/modrinth-release.js
```

This preview reads only local files and needs no token. The workflow dry run produces
the same preview when Modrinth is selected. For a retry, `reuse_gp3d_release_jar`
downloads the complete set from the existing GitHub tag and repeats preflight.
A different name, file, loader, game version, dependency or environment on an existing listing stops reuse.

### Earlier releases

19.x keeps the single Universal JAR and original Modrinth settings for retries.
The publisher creates that combined Fabric and Bukkit listing with the Fabric-compatible
versions first, then applies the configured older Bukkit tags. The separate 20.x listings
use their final tag sets on the initial upload. CurseForge resolves only Bukkit version IDs.

## Chess

Chess releases use Java 21 and Gradle 9.5.1. The chess engine is vendored into the Chess
repository under `codes.castled.chess.engine`, so there is no external engine to check out or
install; the controller patches `build.gradle.kts` to the requested release version and builds
`build/libs/Chess.jar`. Before publishing, it verifies the generated `plugin.yml` version and the
embedded `resourcepack.zip`, then stages the artifact as `Chess.jar`.

Chess publishes to GitHub, Modrinth project `sAaLzYDy`, Hangar project `Chess`, and SpigotMC.
CurseForge remains disabled because its publishing step is restricted to GriefPrevention3D.
Modrinth advertises Folia, Paper, and Purpur for Minecraft 1.21.6-1.21.11, 26.1-26.1.2, and
26.2-26.3, with ResourcePackManager (`jmQaa0X3`) recorded as an optional dependency.

## Stall

Stall releases use Java 25 and the repository's Gradle wrapper. The controller runs `./gradlew clean build` and checks the version and platform metadata for all four JARs. Each platform's base JAR stays primary, with its matching Stall-Banking addon as a supplementary file. The Paper addon needs conventional Paper and the native Allium economy.

| Target | Jar | Config |
| --- | --- | --- |
| GitHub | Both bases and both addons | |
| Modrinth | `<version>+paper` pairs Stall-Paper with Stall-Banking-Paper. `<version>+fabric` pairs Stall-Fabric with Stall-Banking-Fabric. | `modrinth` entries with project ID `W95YYJyW` and slug `stall` |
| Hangar | Paper | `hangar.project_id` `Stall`. The build sets `primary_jar` to the Paper jar, because sorted order would pick the Fabric one |
| CurseForge | Fabric, as a Mods project | `curseforge.project_id` `1762648` |
| SpigotMC | External download at `https://modrinth.com/plugin/stall` | Resource `139940` uses `spigot_download_url`. The version form must select that exact URL with no attached JAR. |

Stall supports Spigot, Paper, Purpur and Folia; its loaders are `spigot`, `paper`, `purpur` and
`folia`. The Hangar publisher adds `SUPPORTS_FOLIA` for this plugin.

Stall is configured for every release destination. The existing Discord service maintains the pinned
`#updates` message and delivers queued DMs. `discord-bot/projects.json` sets `global_send_version` to
`1.0.1`: that version reaches all updates subscribers once, and later versions use only Stall
subscriptions. A project without that setting does the same with the first release the bot records for
it, so a new project needs no configuration. That DM reads "New project: **Name** has released!", and
later ones "**Name** has updated to". No subscription selections are backfilled. Release insertion and audience enqueueing
share one SQLite transaction; duplicate events and duplicate project/version pairs are ignored.

Stall omits the environment field for Bukkit-only listings. GP3D 20 sets
`dedicated_server_only` for every listing, including both Bukkit versions.

On a retry, the publisher looks up the configured project/version with authentication. A matching
upload is reused only when its file names, SHA-512 hashes, primary file and release metadata match.
Different files or a failed lookup stop the upload rather than creating a duplicate. This allows a
partial two-platform release to resume after one platform succeeds.

Store-page sources live in `docs/Stall/front/<platform>/README.md`. The SpigotMC folder also
has `DOCS.md` and ready-to-paste `README.bbcode` and `DOCS.bbcode` versions.

## SugarTab

SugarTab releases use Java 25 and the repository's Gradle wrapper. The controller checks the
version in `SugarTab.java` and runs `./gradlew build`. It publishes only the seven jars listed
in `build/release.json` with `SHA256SUMS.txt`. On Modrinth, Ornithe, Quilt and Babric use
`client_only_server_optional`. Fabric, NeoForge, Forge and Legacy Fabric use `client_only`.

| Jar | GitHub | Modrinth `PNXpecx6` | CurseForge `1907543` |
| --- | --- | --- | --- |
| `sugartab-<version>+ornithe.jar` | yes | `ornithe` | Fabric |
| `sugartab-<version>+quilt.jar` | yes | `quilt` | Quilt |
| `sugartab-<version>+legacy-fabric.jar` | yes | `legacy-fabric` | Fabric |
| `sugartab-<version>+forge.jar` | yes | `forge` | Forge |
| `sugartab-<version>+babric.jar` | yes | `babric` | Fabric |
| `sugartab-<version>+fabric.jar` | yes | `fabric` | Fabric |
| `sugartab-<version>+neoforge.jar` | yes | `neoforge` | NeoForge |

For new clients joining servers before 1.13, the Fabric release requires Fabric API and
ViaFabricPlus on Modrinth. The NeoForge release requires ViaNeoForgePlus.

The version is called `<version>+<loader>` on both pages. The build writes `build/release.json` with
the Minecraft versions of each jar, and the release stops if the `modrinth` entries differ from it.
CurseForge has no tags for Ornithe, Legacy Fabric and Babric, and none for most Betas. Its publisher
refuses unknown names, so its entries only list the versions it has.

The companion has a separate version in `beta-server/build.gradle`. Select **SugarTab companion**
to run the core and plugin tests and build the Java 8 server jar against the Paper 1.15.2 API.
The workflow publishes one `sugartab-<version>+bukkit.jar` with the Bukkit, Spigot and Paper
loader tags on Modrinth. The plugin upload omits `environment`. The version list keeps 26 legacy
targets and includes every stable release from 1.13 through 26.4.1. The notes are in
`docs/SugarTab/companion-v<version>.md`. Its GitHub tag is `companion-v<version>` and the
latest release stays on the mods.

On CurseForge the companion is an **Additional File** under SugarTab 1.0.1 Ornithe (file
`10646841`, project `1907543`). The companion entry's `parent_file_id` identifies the client
release. Update it when changing the parent. The [upload API](https://support.curseforge.com/support/solutions/articles/9000197321)
takes `parentFileID` for these files and excludes game version selectors, including loaders
and environments. Only the matching Bukkit jar is uploaded.

SugarTab has no SpigotMC or Hangar page; `spigot` is `null` and the workflow skips both. The page
texts are in `docs/SugarTab/front/<platform>/README.md`.

## PandoraLauncher-Enhanced

PandoraLauncher-Enhanced is a GitHub-release-only target. Its signed Linux, Windows, and macOS
artifacts and update manifests are built by `castledking/PandoraLauncher-Enhanced`'s own `cd.yml`
workflow on tag push. The controller release job:

1. verifies that `Cargo.toml` matches the requested version;
2. requires `docs/PE/v<version>.md`;
3. pushes tag `v<version>` if it does not exist yet and waits for `cd.yml` to publish the release;
4. attaches the full `docs/PE/v<version>.md` notes to the GitHub release;
5. sends the Discord notification under project ID `pandora` (`Pandora Enhanced`), using blue
   (`#3B82F6`) release DM embeds and `global_send_version: "4.1.0"` for its inaugural announcement.

The Modrinth, SpigotMC, CurseForge, and Hangar publishing steps are skipped for
PandoraLauncher-Enhanced.

Keep `notify_discord` enabled for Pandora Enhanced releases. It defaults to `true`
and controls announcements independently of the publishing options.

## Sugarcane

Sugarcane is a Paper fork with one jar per Minecraft version, and it is released from its own
repository. Pushing the `build-<N>` tag in `castledking/Sugarcane` runs its `release-build.yml`, which
creates the GitHub release with the main version's jar; the other versions' jars are built and attached
from the build machine, and the same jars go to `castled.codes/sugarcane/dl`. Run this workflow once
the release has every jar. Enter the build number on its own (`12`, not `v12`). The release job:

1. verifies that `build.number` on `main` (or the selected ref) matches the requested build;
2. requires `docs/Sugarcane/v<build>.md`;
3. requires the `build-<build>` release to exist with at least one `sugarcane-<version>-<build>.jar`;
4. retitles it `Build #<build>` and replaces its notes with the docs file, minus the title line;
5. sends the Discord notification under project ID `sugarcane`, with event ID `Sugarcane-build-<build>`,
   linking downloads to `https://castled.codes/sugarcane/downloads`.

Nothing is built, and the Modrinth, SpigotMC, CurseForge, and Hangar steps are skipped. The bot labels
Sugarcane releases `Build <N>` instead of `v<N>`, and `global_send_version: "12"` sends its inaugural
announcement to every updates subscriber.

For the main version, mirror the published GitHub asset. A local Paperclip rebuild can contain
different API and server patches under the same filename. Check the downloaded file against
the release asset's digest and size, then set the matching `builds.json` row's `sha256` and
rounded size from those bytes. Set `"source": "github"` to link both pickers directly to the
tagged asset when replacing an already cached mirror. Other rows keep their site URLs.

## Release Notes

The workflow reads `docs/<project>/v<version>.md`. For example, a combined
Axion 0.3.0 release requires both `docs/Axion/v0.3.0.md` and
`docs/AxionPaper/v0.3.0.md`. CMB 1.0.6 uses `docs/CMB/v1.0.6.md`.

The first line supplies the release title. Publishers use the remaining lines
as the changelog body.

## Required Secrets

Store the per-project MC Foundry tokens as `AXION_FOUNDRY_TOKEN`,
`AXIONPAPER_FOUNDRY_TOKEN` and `CMB_FOUNDRY_TOKEN`. Each job receives
only its own token during the upload step. CMB uses `HANGAR_API_KEY` for
Hangar. The [project configuration](src/spigot-resource-ids.json) holds
public project IDs and filenames.

- `RELEASE_GITHUB_TOKEN`: fine-grained token with contents write access to the
  public repositories.
- `MODRINTH_API_KEY` or `MODRINTH_TOKEN`: Modrinth publishing token for projects
  that still publish there. The token needs the `VERSION_WRITE` scope, which
  GriefPrevention3D uses to widen a new version to its full Minecraft range after
  upload.
- `SPIGOT_USERNAME`, `SPIGOT_PASSWORD`, `SPIGOT_COOKIES`: SpigotMC publishing
  credentials. `SPIGOT_RESOURCE_IDS` is optional because resource IDs are stored
  in `src/spigot-resource-ids.json`.
- `CURSEFORGE_API_TOKEN`: needed for GriefPrevention3D, CrowBar, Stall, Allium, and SugarTab
  CurseForge releases.
- `RELEASE_BOT_URL` and `RELEASE_BOT_SECRET`: URL and HMAC secret for the
  Discord release notification bot (runs in Docker, see `discord-bot/`).

## Versioning

Enter versions without the `v` prefix. For projects that use GitHub releases,
the standard tag is `v<version>`. Marketplace version numbers stay unprefixed.
