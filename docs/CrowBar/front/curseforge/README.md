![CrowBar](https://repository-images.githubusercontent.com/1249648986/542059ea-789c-4ee7-a7b5-349840df05ee)

## <p style="text-align: center;">Readable player locator bar for Minecraft — Fabric and NeoForge</p>

<p style="text-align: center;">
  <a href="https://castled.codes/sugarcane/"><img alt="Try Sugarcane" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/sugarcane.png"></a>
  <a href="https://github.com/castledking/CrowBar/wiki"><img alt="Read the Wiki" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/wiki.png"></a>
  <a href="https://discord.gg/D6CeVTtJpF"><img alt="Chat with us on Discord" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/discord.png"></a>
  <br>
  <a href="https://github.com/castledking/CrowBar">Source code</a> · <a href="https://github.com/castledking/CrowBar/issues">Report an issue</a>
</p>

CrowBar extends the vanilla locator bar with readable player name tags, skin markers, distance text, team-colored dots, and a self-view capture mode. On Minecraft 1.21–1.21.5, which have no locator bar, it draws the same markers over the experience bar. CrowBar runs on your client; other players do not need the mod. An optional server plugin or Allium can share player positions beyond the server's tracking range, especially on 1.21–1.21.5.

***

## Key Features

*   **Player Name Tags** Render readable player names above locator bar markers.

*   **Skin Faces** Replace locator dots with player skin faces for quick identification.

*   **Distance Text** Show optional distance text next to player names.

*   **Team Colors** Preserve team colors when a team color is available, or pick per-player or single colors.

*   **Self-View Mode** Toggle a clean self-view mode for locator bar screenshots, with your own dot color. Hides hearts, hunger, armor, and the vanilla locator bar while active.

*   **Minecraft 1.21–1.21.5** Markers drawn over the experience bar on versions before the locator bar, with the same names, faces and settings. On these versions, far-away players require Allium or the optional CrowBar server plugin.

*   **Settings Screen** Open it with `\`, from Mod Menu on Fabric, or from the mod list on NeoForge. Appearance options are off by default, except Dim other labels, which stays on.

*   **Appearance Options** Dark label backgrounds, a HUD that smoothly lifts hearts, hunger, the experience level and chat above labels, overlap hiding, team-colored skin frames, configurable dot colors, and distance fading. You can also change your own dot color in view-self mode.

*   **Hold or Toggle Keys** Each feature key can toggle, or show the feature only while held.

*   **Claim Waypoints** Claim names and bowtie markers for claims you own or are trusted on, from the CrowBar server plugin or [GPExpansion](https://github.com/castledking/GPExpansion).

### Keybinds

*   `N` Toggle locator name tags
*   `B` Toggle locator skins
*   `Z` Toggle claim waypoints
*   `X` Show distance
*   `\` Open CrowBar settings

Keybinds can be changed from Minecraft's controls menu under the CrowBar category.

***

## Server Plugin

Put `CrowBar.jar` in the `plugins` folder on Paper, Spigot, Purpur or Folia to use the optional server plugin. It sends CrowBar players everyone's position, far beyond the server's tracking range, with Player Locator Plus style settings for hiding players, precision and colors. With GriefPrevention installed it adds bowtie claim markers, which players without CrowBar also see on Paper 1.21.6 and newer. It steps aside for Allium Essentials and GPExpansion when they are installed. See the [README](https://github.com/castledking/CrowBar#server-plugin) for its settings, permissions and commands.

***

## Supported Platforms

Download **CrowBar.jar** for Minecraft **1.21–1.21.11** (Java 21) or **26.1–26.4.1** (Java 25). Remove older CrowBar JARs before installing.

*   **Fabric** — Put the file in `mods/` with **Fabric API** for your Minecraft version. On 26.4 and 26.4.1, use Fabric Loader 0.20.1+ and Fabric API 0.169.3+.
*   **NeoForge** — Put the same file in `mods/` with NeoForge for your Minecraft version. For 1.21.2 clients, use Fabric.
*   **Paper, Spigot, Purpur and Folia** — Put the file in `plugins/` and restart the server.

Only Fabric clients require Fabric API. The download lists it as optional because all platforms share one file.

## Download

### [Download CrowBar from GitHub Releases](https://github.com/castledking/CrowBar/releases)

## Documentation

For usage instructions, see the official [CrowBar Wiki](https://github.com/castledking/CrowBar/wiki).

## Support

*   [📖 Documentation](https://github.com/castledking/CrowBar/wiki) — Learn how CrowBar works. Contains answers to most questions.
*   [Issue Tracker](https://github.com/castledking/CrowBar/issues) — Report problems or bugs. Check if someone else reported your issue before posting.
*   [Discord Community](https://discord.gg/D6CeVTtJpF)

## Allium Essentials

Allium Essentials is an optional Paper server plugin that can send CrowBar a dedicated locator payload. When Allium is installed, CrowBar does not have to rely on vanilla locator waypoints: the server can send the player UUID, position, team color, and visibility state needed for the custom locator bar.

That lets CrowBar keep rendering players who are hidden, sneaking, invisible, or otherwise missing from vanilla waypoint data. Without Allium or the CrowBar server plugin, CrowBar falls back to normal client-visible players, including LAN and integrated-server sessions.

### [Download Allium on Modrinth](https://modrinth.com/plugin/allium-essentials#download)

***

## Upstream Inspiration

*   [Head Locator Bar](https://github.com/MCRcortex/headlocatorbar) — the original concept that inspired CrowBar.
*   [Player Locator Plus](https://github.com/timas130/PlayerLocatorPlus) — inspired the experience bar markers, label plates, HUD lift, distance fading and the server plugin's settings.
