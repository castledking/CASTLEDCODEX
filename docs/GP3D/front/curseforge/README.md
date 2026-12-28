![GriefPrevention3D](https://repository-images.githubusercontent.com/1022939485/9479cc6a-2fd9-43b4-80bb-f5cc3984e0a4)

<p style="text-align: center;">
  <a href="https://castled.codes/sugarcane/"><img alt="Try Sugarcane" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/sugarcane.png"></a>
  <a href="https://github.com/castledking/GriefPrevention3D/wiki"><img alt="Read the Wiki" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/wiki.png"></a>
  <a href="https://discord.gg/D6CeVTtJpF"><img alt="Chat with us on Discord" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/discord.png"></a>
  <br>
  <a href="https://modrinth.com/plugin/griefprevention-3d#download">Java Edition downloads</a> · <a href="https://github.com/GriefPrevention/GriefPrevention/discussions/categories/addons">Browse addons</a>
</p>

Stop _responding_ to grief and prevent it instead. GriefPrevention stops grief before it starts automatically without any effort from administrators, and with very little (self service) effort from players.

**GriefPrevention3D** is a fork of the popular **GriefPrevention** plugin that adds full 3D subdivision support to land claims. Players can now create subdivisions with precise height boundaries for more complex builds.

##### [Watch this video](https://www.youtube.com/watch?v=hKrA6NXn7Sc) to learn more how GriefPrevention works in-game.

[![GriefPrevention Youtube Tutorial](https://img.youtube.com/vi/hKrA6NXn7Sc/0.jpg)](https://www.youtube.com/watch?v=hKrA6NXn7Sc)

***

## Key Features

*   **3D Subdivisions** Create subdivisions with exact Y-level boundaries.

```
  /3dsubdivideclaims
```

Use this command to switch to 3D subdivision mode.

*   **3D Admin Claims** Create free, height-bounded administrative claims with exact Y coordinates.

```
  /3dadminclaims
```

Use this command or `/aclaim mode admin3d` to switch to 3D admin claim mode. Requires the `griefprevention.adminclaims` permission.

*   **Shaped Claims / SubClaims**

```
  AllowShapedClaims: false
  AllowShapedSubClaims: false
```

Set to **true** to enable non-rectangular claims & subdivisions. `/shapedclaims` `/shapedsubdivideclaims` Use this command to switch to the shaped claims mode.

*   **Merge Claims** Merge two of your claims into a single larger claim.

```
  /mergeclaims
```

Stand in the first claim and run `/mergeclaims`, then go to the second claim and run `/mergeclaims` again or right-click with your golden shovel. Both claims and the area between them become one claim. Can also be done with `/shapedclaims` — shape a path that overlaps another claim you own and they merge automatically.

*   **Nested Subclaims**

```
  AllowNestedSubClaims: false
```

Set to **true** to allow subdivisions inside other subdivisions.

*   **Visualization Glow**

```
  VisualizationGlow: false
```

Set to **true** to enable glowing claim boundary visualization. (Requires 1.19.4+)

*   **Unified Command Handler** In **GriefPreventionData/alias.yml**:

```
  enabled: true
```

Provides unified commands like: `/claim create` `/claim trust` `/claim abandon` [View Docs](https://github.com/castledking/GriefPrevention3D/blob/master/src/main/resources/alias.yml)

*   **Neighbor Trust & Minimum Distance**

```
  GriefPrevention:
    Claims:
      MinimumDistance: 0
```

Enforce a minimum distance between top-level claims to prevent claim spam and overcrowding. When set, players cannot create claims within the configured distance of another player's claim.

*   `/claim trust <player> neighbor` — Grant a player neighbor trust so they can bypass minimum distance checks for your claims.
*   `/neighbortrust <player>` (alias: `/distancetrust <player>`) — Standalone command for the same purpose.
*   `/claim distance check` — Show the configured minimum distance and list nearby claims.
*   `/claim distance toggle` — While standing in your own claim, toggle whether ALL players can bypass minimum distance for that claim.
*   Existing nearby claims auto-grant neighbor trust to each other, cleaned up automatically when claims are abandoned.
*   **Scroll Resize** `/scrollresize` Resize a claim or subdivision with your mouse wheel while holding the claim tool, with a live preview of the new boundary. Scrolling up pushes the side you are facing away from you, scrolling down pulls it toward you. Right-click applies the resize; left-click, drop, or swapping hands cancels it. Works on 3D subdivisions and shaped claims, down to a single block.
*   **Wither Explosion Toggle** `/witherexplosions` Use this command to toggle wither explosions inside your claim.
*   **Server-side installation** Choose a separate build for your server platform. Players can join without installing GP3D. See the [project README](https://github.com/castledking/GriefPrevention3D/blob/master/README.md#server-downloads-for-2000) for the download list.

### Subtle Changes

*   **Per-Player Locale**: Enabled by default. Players receive messages in their client language when a translation is available, falling back to English. See [Supported Languages](#supported-languages) for the full list. Disable with `PerPlayerLocale: false` in config.yml.
*   **Action Bar Messages**: You can now define a list of message keys that should be chosen to be shown in the action bar instead of chat.
*   **Rate Limited Messages**: Denials that repeat on their own — an arrow bouncing off a claimed decorated pot, a swing at a claimed animal, a piston placed outside a claim — are sent at most once per 10 seconds, counted separately for each message so one denial never hides another.
*   Resizing a claim now selects it and is accessible using common commands like `/claim abandon` or `/claim trust` during that resize session
*   `/restrictsubclaim` while standing in main claims now instantly restricts all subdivisions inside
*   `/trustlist` now shows inherited permissions
*   Manage trust uses `/managetrust` and `griefprevention.managetrust`. Permission-node trust uses `/permissiontrust <permission> <access|container|build|manage>` or `/aclaim trust permission <permission> <type>`. It requires `griefprevention.permissiontrust`, inherited by `griefprevention.adminclaims`; bare dotted nodes and bracketed `[permission.node]` targets are accepted.
*   Split the `griefprevention.eavesdrop` permission to `griefprevention.eavesdrop.pm` & `griefprevention.eavesdrop.softmute` for more granular permission control
*   Soft-muted players' messages are now blocked on DiscordSRV's side too, so they no longer leak into Discord chat
*   Various bug fixes and quality-of-life improvements
*   On older servers, a stick shows private claim boundaries with glowstone corners and gold block markers.

## Supported Languages

GriefPrevention3D ships with translations for every language below. Set one for the whole server with `Locale:` in `config.yml`, or leave `PerPlayerLocale: true` and each player is served their own client language, falling back to English.

| Code               | Language                      |
| ------------------ | ----------------------------- |
| <code>en</code>    | English                       |
| <code>cs_CZ</code> | Czech                         |
| <code>de_DE</code> | German                        |
| <code>es</code>    | Spanish                       |
| <code>fr_FR</code> | French                        |
| <code>id_ID</code> | Indonesian (Bahasa Indonesia) |
| <code>ja_JP</code> | Japanese                      |
| <code>ms_MY</code> | Malay                         |
| <code>pl_PL</code> | Polish                        |
| <code>pt_BR</code> | Portuguese (Brazil)           |
| <code>ru_RU</code> | Russian                       |
| <code>tr_TR</code> | Turkish                       |
| <code>uk_UA</code> | Ukrainian                     |
| <code>zh_CN</code> | Chinese (Simplified)          |
| <code>en_PT</code> | Pirate Speak                  |

See the [Locale guide](https://github.com/castledking/GriefPrevention3D/wiki/Locale) for how to customise messages or add a language of your own.

## Server downloads for 20.0.0

Select your loader and Minecraft version on [Modrinth](https://modrinth.com/plugin/griefprevention-3d#download). All eight Java Edition downloads there are named <code>GriefPrevention3D.jar</code>. [GitHub releases](https://github.com/castledking/GriefPrevention3D/releases) include the platform in each filename.

Stop the server, back up your claims and remove the previous GP3D JAR. Install only one build. Put <code>+bukkit</code> in <code>plugins/</code>. For a mod loader, open the release’s Additional Files, choose the matching build and put it in <code>mods/</code>.

*   **+bukkit** — Bukkit, Spigot, Paper, Purpur and Folia from 1.7.10 through 26.4.1 where available. Use this same file for CraftBukkit, Project Poseidon and UberBukkit on the older versions listed below.
*   **+fabric** — Fabric 1.14–26.4.1 with matching Fabric API. EconomyCraft is optional.
*   **+neoforge** — NeoForge 1.20.2–1.21.11, 26.1.2, 26.2 and 26.3.
*   **+quilt** — Quilt 1.14.4, 1.15.2, 1.16.5, 1.17.1, 1.18.2, 1.19.4, 1.20.1, 1.21.1, 1.21.11, 26.1, 26.2 and 26.3 require matching Fabric API. For 26.4 and 26.4.1, use Java 25 and Quilt Loader 0.31.0-beta.9 without Fabric API.
*   **+babric** — Beta 1.7.3 with Babric mappings.
*   **+legacy-fabric** — Legacy Fabric 1.7.6–1.7.10.
*   **+ornithe** — Beta 1.7, Beta 1.7.2, Beta 1.7.3 and releases 1.7.6–1.7.10 on Fabric or Quilt with Ornithe mappings. One JAR selects Gen1 or Gen2. Beta Gen2 on Quilt requires a [server mappings overlay](https://github.com/castledking/GriefPrevention3D/blob/master/platforms/historical-fabric/README.md#ornithe-gen2-beta-on-quilt).
*   **+forge** — Native Forge 1.7.10. Use a matching Forge client.

**Earlier Bukkit versions** — Beta 1.7.3, Beta 1.8.1 and releases 1.0, 1.1, 1.2.2–1.2.5, 1.3.2, 1.4.2, 1.4.5–1.4.7, 1.5.1, 1.5.2, 1.6.2, 1.6.4, 1.7.2, 1.7.5 and 1.7.9.

The historical and Quilt builds are experimental. Check [tested servers and known limits](https://github.com/castledking/GriefPrevention3D/blob/master/platforms/LEGACY-PLATFORMS.md#packaging-and-release-policy) before upgrading. Forge/Bukkit hybrids are outside this release.

**Bedrock Edition** · The experimental <code>+bedrock</code> wheel for Endstone 0.11.18 and Bedrock Dedicated Server 1.26.71.1 on Linux is available only on [GitHub](https://github.com/castledking/GriefPrevention3D/releases).

## Documentation

For usage instructions, see the official [GriefPrevention3D Documentation](https://github.com/castledking/GriefPrevention3D/wiki).

## Addons

### [Addons](https://r.griefprevention.com/addons) provide additional features to GriefPrevention. Some of these addons are listed in [GitHub Discussions](https://r.griefprevention.com/addons)

## Support

*   [📖 Documentation](https://github.com/castledking/GriefPrevention3D/wiki) - Learn how GriefPrevention3D works. Contains answers to most questions.
*   [Issue Tracker](https://github.com/castledking/GriefPrevention3D/issues) - Report problems or bugs on the issue tracker. Check if someone else reported your issue before posting.
*   [GitHub Discussions](https://github.com/castledking/GriefPrevention3D/discussions) - New ideas, feature requests, or other general discussions.
*   [Discord Community](https://discord.gg/D6CeVTtJpF)

## Original Plugin

This is a fork of [GriefPrevention](https://www.spigotmc.org/resources/griefprevention.1884/) by RoboMWM.

***

[![Servers & Players](https://faststats.dev/embed/default:da2345e0-f65f-4b05-966b-bf2c730baeee:servers-and-players.svg?w=960&h=340&theme=dark)](https://faststats.dev/project/griefprevention3d/dashboards/minecraft-plugin)
