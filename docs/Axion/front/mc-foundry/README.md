[![Axion](https://castled.codes/assets/axion-banner.png)](https://codeberg.org/castledking/Axion/releases)

<h2 style="text-align: center;">A Minecraft building toolkit for Fabric and NeoForge</h2>

<p style="text-align: center;">
  <a href="https://castled.codes/sugarcane/"><img alt="Try Sugarcane" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/sugarcane.png"></a>
  <a href="https://codeberg.org/castledking/Axion/wiki"><img alt="Read the Wiki" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/wiki.png"></a>
  <a href="https://discord.gg/D6CeVTtJpF"><img alt="Chat with us on Discord" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/discord.png"></a>
  <br>
  <a href="https://codeberg.org/castledking/Axion/releases">Downloads</a> · <a href="https://codeberg.org/castledking/Axion">Source code</a> · <a href="https://codeberg.org/castledking/Axion/issues">Report an issue</a>
</p>

**Axion** is an open-source building mod for Minecraft. Preview a new roofline, move a tower or carve a hillside, then adjust the result before you commit. In Survival, follow a blueprint one layer at a time using blocks from your own hotbar.

***

## What you can build

- **Hotbar tools.** Press **G** in Creative to select the Axion slot. Hold **Alt** to choose Move, Clone, Stack, Smear, Erase or Extrude. Use symmetry to repeat a detail across an axis.
- **Building helpers.** Switch between saved hotbars, swap blocks with Replace Mode or start a floating build with Angel Placement. No Updates lets you place blocks without triggering their neighbors.
- **World editor.** Press **Right Shift** in Creative. Select a region, paint a gradient, smooth terrain or weld two surfaces together. Middle-click to sample a block, right-drag to preview and press **Enter** to apply. Undo with **Ctrl+Z** and redo with **Ctrl+Y**.
- **Block lettering.** Open **Text** to turn a font into a sign, a mural or a landmark. Set the material, depth and facing, then preview the letters against your build.
- **Blueprint library.** Press **B** outside the editor. Search your folders, star favorites and position a cyan guide. Check missing materials, spot conflicts in pink and isolate a floor before you start building.

The editor, Text and Blueprints run on **all supported Fabric versions** and **NeoForge 26.x**. NeoForge 1.21.x includes the hotbar tools and live previews.

## Bring a blueprint into your world

Put a file in `axion/blueprints/` or `schematics/` in your game folder. Axion reads `.litematic`, `.schem`, `.schematic`, `.bp`, `.nbt`, `.structure` and `.mcstructure` files. Save a selection or guide as `.schem`. Files carry block states only.

**In Creative**, paste a whole build or a single layer. Turn on **Keep existing** to leave occupied positions alone. Server edits require a compatible server and permission.

**In Survival**, use the guide without a server plugin or Axion permissions. With **Easy Place** on, right-click a support face within reach. Axion selects the matching hotbar item for one placement per click. Normal server rules and item costs apply.

## Install Axion 0.3.0

[Download Axion](https://codeberg.org/castledking/Axion/releases) and put **one** client jar in `mods/`. Remove older Axion jars first. Each client jar covers its loader's entire row.

| Client | Minecraft versions | Requirements |
| --- | --- | --- |
| **Fabric** | 1.21–1.21.11, 26.1–26.1.2, 26.2.x, 26.3.x, 26.4.1 | Fabric API and Fabric Language Kotlin |
| **NeoForge** | 1.21.6–1.21.11, 26.1–26.1.2, 26.2.x, 26.3.x, 26.4.1 | Kotlin included |

Use **Java 21** for Minecraft 1.21.x and **Java 25** for 26.x. Singleplayer needs only the client setup above.

**Running a Paper server?** Put [`AxionPaper-v0.3.0.jar`](https://mc-foundry.com/p/axion-paper) in `plugins/`, restart the server and grant builders the permissions they need. One plugin jar covers Paper 1.21–1.21.11, 26.1–26.1.2, 26.2.x, 26.3.x and 26.4.x. Keep the plugin and clients on the same Axion release. Fabric dedicated servers are supported on 1.21.11 only.

[Controls and server setup](https://codeberg.org/castledking/Axion/wiki) · [What's new in 0.3.0](https://codeberg.org/castledking/Axion/releases/tag/v0.3.0) · [GPL-3.0 license](https://www.gnu.org/licenses/gpl-3.0.html)
