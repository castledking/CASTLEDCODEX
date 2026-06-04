# Release Automation

This directory holds the private controller-side release automation for:

- Allium
- CrowBar
- GPExpansion
- GriefPrevention3D

Run `.github/workflows/plugin-release.yml` manually from GitHub Actions. The
workflow checks out the selected public repo, builds the release artifact, creates
or updates the public GitHub release, and publishes to the configured release
channels.

## Required Secrets

- `RELEASE_GITHUB_TOKEN`: fine-grained token with contents write access to the
  public repos.
- `MODRINTH_API_KEY` or `MODRINTH_TOKEN`: Modrinth publishing token.
- `SPIGOT_USERNAME`, `SPIGOT_PASSWORD`, `SPIGOT_COOKIES`: SpigotMC publishing
  credentials. `SPIGOT_RESOURCE_IDS` is optional because the resource IDs are in
  `src/spigot-resource-ids.json`.
- `CURSEFORGE_API_TOKEN`: only needed for GriefPrevention3D CurseForge releases.
- `DISCORD_WEBHOOK_URL`: Discord release notification webhook.

## Versioning

Enter versions without the `v` prefix. The workflow creates public GitHub
releases with the tag `v<version>`, while marketplace version numbers remain
unprefixed.

Release notes are read from the public repo at:

```text
.release/latest/v<version>.md
```

If that file is missing, the workflow creates a small fallback release note.
