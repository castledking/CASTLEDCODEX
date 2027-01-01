[![AxionPaper](https://castled.codes/assets/axion-plugin-banner.png)](https://codeberg.org/castledking/Axion/releases)

<p align="center">
  <a href="https://castled.codes/sugarcane/"><img alt="Try Sugarcane" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/sugarcane@2x.png" width="176" height="48"></a>
  <a href="https://codeberg.org/castledking/Axion/wiki"><img alt="Read the Wiki" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/wiki@2x.png" width="176" height="48"></a>
  <a href="https://discord.gg/D6CeVTtJpF"><img alt="Chat with us on Discord" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/discord@2x.png" width="252" height="48"></a>
  <br>
  <a href="https://codeberg.org/castledking/Axion/releases">Downloads</a> · <a href="https://codeberg.org/castledking/Axion">Source code</a> · <a href="https://codeberg.org/castledking/Axion/issues">Report an issue</a>
</p>

**AxionPaper** lets builders preview an edit with Axion on Fabric or NeoForge, then apply it to a shared Paper world. A builder can move a tower, paint a hillside or paste a blueprint. The server checks the request, applies the changes and keeps a separate undo history for each builder.

**One plugin jar** covers Paper 1.21–1.21.11, 26.1–26.1.2, 26.2.x, 26.3.x and 26.4.x. Use Java 21 for 1.21.x and Java 25 for 26.x. Only builders who use Axion need the client mod.

## Get started

1. Stop Paper. Put `AxionPaper-v0.3.0.jar` in `plugins/`. Remove any older AxionPaper jar and keep the `plugins/Axion/` folder.
2. Start the server. Look for **Axion Paper plugin enabled** in the console. Check which protection integrations loaded.
3. Have builders install [Axion 0.3.0](https://mc-foundry.com/p/axion) in their client’s `mods/` folder. Fabric needs Fabric API and Fabric Language Kotlin. NeoForge includes Kotlin.
4. Grant `axion.use` and `axion.undo` for editor work. Add specific tools as needed, such as `axion.tool.clone` for Clone. Test a small edit and undo it in a build world.

The editor, Text and Blueprints run on supported Fabric clients and NeoForge 26.x. NeoForge 1.21.x supports the hotbar tools and previews. The 26.4 client release targets Minecraft **26.4.1**.

## What the server handles

- **Edits and undo.** Apply hotbar operations, brush strokes, block lettering and blueprint pastes. The client sees a changed-block count or the reason an edit was refused.
- **Large builds.** Paper reuses parsed block states and keeps undo data on the server. A successful paste gets a short confirmation, even when it changes hundreds of thousands of blocks.
- **World rules.** Disable editing in the lobby, restrict a build area or cap the size of an edit with `plugins/Axion/config.yml`.
- **Protection and logging.** Use WorldGuard or GriefPrevention to check protected areas. CoreProtect can record Axion changes. All three integrations are optional.

## Running a build server

Before raising limits, run `/axion timing summary` and check the server log. The `axion.admin.timing` permission covers timing commands. `axion.largeedits` enables higher configured limits and defaults to off. It does not change the **256 MiB** network limit. For a large blueprint, try pasting a single layer.

Players who just want a **Survival guide** can use [Blueprints and Easy Place](https://codeberg.org/castledking/Axion/wiki/Blueprints) without the plugin or Axion edit permissions. Each click uses an item from the player's hotbar under the server's normal placement rules.

[Paper setup](https://codeberg.org/castledking/Axion/wiki/Paper-Plugin) · [Permissions and commands](https://codeberg.org/castledking/Axion/wiki/Permissions) · [Configuration](https://codeberg.org/castledking/Axion/wiki/Configuration) · [Troubleshooting](https://codeberg.org/castledking/Axion/wiki/Troubleshooting) · [GPL-3.0 license](https://www.gnu.org/licenses/gpl-3.0.html)
