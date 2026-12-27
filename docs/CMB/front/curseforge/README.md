![CMB Paperized](https://castled.codes/assets/cmb-banner.png)

## <p style="text-align: center;">1,098 building pieces for Paper servers — join with a vanilla client</p>

<p style="text-align: center;">
  <a href="https://castled.codes/sugarcane/"><img alt="Try Sugarcane" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/sugarcane.png"></a>
  <a href="https://github.com/castledking/Cinchs_Missing_Blocks_Paperized/wiki"><img alt="Read the Wiki" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/wiki.png"></a>
  <a href="https://discord.gg/D6CeVTtJpF"><img alt="Chat with us on Discord" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/discord.png"></a>
  <br>
  <a href="https://github.com/castledking/Cinchs_Missing_Blocks_Paperized">Source code</a> · <a href="https://github.com/castledking/Cinchs_Missing_Blocks_Paperized/issues">Report an issue</a>
</p>

**Cinch's Missing Blocks — Paperized** ports the [*Cinch's Missing Blocks*](https://modrinth.com/mod/cinchs-missing-blocks) mod to Paper servers. It ships as a **CraftEngine** pack plus a small companion plugin, so players join with a **completely vanilla client** — no mod, no loader, no side-loader. The server sends the resource pack and that's the whole install.

***

## What you get

**1,098 pieces** across every family the mod has — **394 blocks** and **704 furniture** — all of them placeable, alongside **2,036 items** and **1,688 recipes**. Of the mod's **439 registered types**, **437 are served**; the polished deepslate button and pressure plate remain unavailable.

These are the bundle's counts; the installed set follows the config. Vertical slabs,
horizontal stairs and all warped wart generation default to off. Terracotta and
concrete variants and furniture fallback default to on.
`cheaper-nether-brick-recipe` defaults to `true` for four coloured brick items per
craft; set it to `false` for two. Existing configs are preserved on upgrade.

### Blocks — real CraftEngine blocks with vanilla collision

| | |
|---|---|
| 185 | vertical slab doubles — two vertical slabs stacked make the full block |
| 105 | slab doubles |
| 19 | pillars, rotating on all three axes |
| 74 | full blocks, including soul sandstone, plain glazed terracotta, cinnabar and sulfur variants |
| 5 | nether brick fences — drawn over vanilla's nether brick fence |
| 6 | nether brick fence gates — with native hand and redstone behavior |

These **394** are the ids in the pack's block tree. Every doubled slab also appears in the furniture tree, so 290 of them are counted once — see the note below.

### Furniture — every material, spending no vanilla states

**704 furniture** — every material, spending no vanilla states:

| | |
|---|---|
| 185 | horizontal stairs — a stair on its side, the corner piece for vertical slab walls |
| 185 | vertical slabs — a slab stood on edge, for CMB **and** all vanilla materials |
| 119 | walls, with proper posts and connection behaviour |
| 108 | stairs |
| 105 | slabs |
| 1 | tinted glass pane |
| 1 | warped nether wart crop, this port's own addition |

The nether brick fences and gates are served as **blocks**, with native collision and connection behavior.

## Recipes and discovery

Recipes follow the mod's own data, including its vanilla overrides and moss-carpet
alternatives. Obtaining the prerequisite items unlocks recipes during normal play;
`/advancement grant <player> everything` and `/recipe give <player> *` work too.
Nether brick fence recipes share one recipe-book group.

On servers and clients from **1.21.2** onward, the crafting and furnace books'
craftable-only filter checks the actual custom items and full ingredient quantities.
The furnace book includes input already in the furnace and updates when it is consumed.
Stonecutters show only results that accept their input, and swapping inputs immediately
updates the choices and clears the previous output.

## Mining feedback

Furniture-backed shapes use the player's tool speed, Efficiency, effects and mining
penalties to track progress. Crack overlays follow the actual slab, stair or wall
geometry, including connected wall arms, on servers and clients from **1.21.4** onward.

**Furniture-backed pieces require repeated clicks.** Vanilla clients do not send
held-button mining or release packets for entity hitboxes. Real blocks, nether brick
fences and fence gates retain native held-button mining.

***

## Key Features

*   **Vanilla blocks keep their appearance.** CMB uses block states freed by CraftEngine and preserves matching appearances for real vanilla blocks. Nether brick fences and fence gates keep their vanilla backing models, with the CMB models rendered through displays.

*   **Collision that follows the shape.** Walls, stairs, slabs, panes and the optional vertical slabs and horizontal stairs use **CraftEngine furniture**. Display entities provide the models, and invisible, scaled shulker hitboxes supply collision. You can stand on the pieces, build against them and mine them with the click-based progress described above.

*   **Connection-aware walls and fences.** The shape changes based on which sides have neighbours, so posts appear at the ends and sides join in the middle — exactly like vanilla.

*   **Vertical slabs for every material, vanilla included.** `oak_vertical`, `acacia_vertical`, and so on — a slab stood on edge, for CMB *and* all vanilla materials. Place them on the **ground** or against a **wall**; the collision matches the placement either way.

```
  features:
    vertical-slabs:
      cmb: true
      vanilla: true
```

*   **Horizontal stairs — the corner piece.** A stair laid on its side: an L that fills three quarters of the cell and stands full height. It's the piece that joins **two vertical slab walls** together, closing the corner between them. Place a vertical slab, another opposite it, and a horizontal stair between them for a corner that walks and builds like a real one.

*   **Double slabs merge.** Stacking two matching slabs merges them into a full block, and breaking that piece drops **2 slabs** back. Works for both horizontal and vertical, across CMB and vanilla materials. A doubled slab is *one piece, not two*. The bundle includes real-block and furniture representations, and each server selects which form to use.

```
  features:
    vertical-slabs:
      doubles: furniture
```

Accepts `block` for native block mining and piston behavior, or `furniture` for tool-sensitive mining progress and repeated clicks. The default is `furniture`. Both representations are bundled, and the piece counts include each doubled slab once.

*   **Generated from the mod's own data.** Drops, loot tables, mining tags and creative categories all come from Cinch's Missing Blocks itself, so the pack matches the mod rather than approximating it.

*   **The build refuses what it can't prove.** Walls are the clearest case: every vanilla wall blockstate is *multipart*, and overwriting one strips the multipart rules, leaving thousands of real wall states with no model at all. So walls aren't drawn on borrowed states — they're built as furniture instead. Where a safe state doesn't exist, the pack doesn't borrow one.

### Trade-offs worth knowing

Furniture pieces use entities and do not provide vanilla block redstone behavior.
CMB maintains their supported connections and shapes as neighbouring pieces change.
Furniture fallback stays on to supply the mod's normal shaped blocks:

```
  features:
    furniture-fallback: true
```

Set to `false` to omit the furniture fallback families. Extra vertical slabs and horizontal stairs have their own switches and default to off.

***

## Requirements

*   Paper **1.21.1 – 26.3**
*   Java **21** or newer (Paper 26.x itself needs Java 25)
*   **CraftEngine** 26.9 or newer

One jar covers the whole range, and CI boots it on 1.21.1, 1.21.11 and 26.3 on every push.
Pieces requiring vanilla materials unavailable on the server are left out automatically.
The recipe-book synchronization and crack overlays have the version requirements above.

Paper **1.20.x and older are unsupported**. The companion plugin is checked against
Paper 1.21.1 as its oldest supported API, and furniture collision relies on
CraftEngine's scaled hitboxes.

## Resource packs and older clients

The installed pack omits CMB models that the enabled content and pack assets do not
use, while retaining required parent models and legacy overrides. Crack models are
shared between materials to limit pack overhead.

For older clients joining through **ViaBackwards**, the pack includes newer vanilla
textures and model parents used by CMB pieces, including cinnabar, sulfur, poplar,
pale oak and resin. This supplies the assets those clients lack when joining a server
that has the corresponding materials.

### Multiple resource packs on one server?

Configure `resource-pack.delivery` in **`plugins/CMB/config.yml`**:

- If ResourcePackManager already imports CraftEngine's generated ZIP through
  `compatible_plugins/craftengine.yml`, keep `craftengine`. Disable
  `resource-pack.delivery.send-on-join` in `plugins/CraftEngine/config.yml` and let
  RSPM merge and deliver the pack. CMB does not start another copy or RSPM reload in this mode.
- Otherwise, choose `rspm` to have CMB hand its pack to ResourcePackManager. CMB
  disables CraftEngine's own join delivery; restart so CraftEngine reads that change.
- Without RSPM, keep the default `craftengine` mode for CraftEngine to send the pack.

After updating CMB, restart and run `/cmb reload all` to rebuild the pack, then
reconnect and accept the refreshed pack. Until that reload, CMB reminds the console,
and players with `cmb.admin` as they join. Existing configuration is preserved.

***

## Download

### [⬇ Download the CMB Paperized jar here.](https://github.com/castledking/Cinchs_Missing_Blocks_Paperized/releases)

## Known limitations

-   Jade identifies CMB item displays and items as **Cinch's Missing Blocks**. Tools inspecting a vanilla carrier block may still report the carrier.

## Documentation

For usage instructions, see the official [CMB Paperized Documentation](https://github.com/castledking/Cinchs_Missing_Blocks_Paperized/wiki).

## Support

*   [📖 Documentation](https://github.com/castledking/Cinchs_Missing_Blocks_Paperized/wiki) — Learn how CMB Paperized works. Contains answers to most questions.
*   [Issue Tracker](https://github.com/castledking/Cinchs_Missing_Blocks_Paperized/issues) — Report problems or bugs. Check if someone else reported your issue before posting.
*   [Discord Community](https://discord.gg/D6CeVTtJpF)

## Upstream Mod

**Cinch's Missing Blocks** is by [Cinchtail](https://github.com/cinchtail). This port
follows the upstream **5.0.0 development snapshot** on `Multi-Loader-26.2`, including
the soul sandstone family, plain glazed terracotta, cinnabar and sulfur variants,
updated nether brick and sandstone pillar textures, and mossy and cracked resin bricks.

Licensed ARR
This is a derivative work of:
Cinch's Missing Blocks 
This is a server-side port of Cinch's Missing Blocks' 5.0.0 development snapshot to Paper, shipped as a CraftEngine pack plus a small companion plugin. It reuses the original mod's models, textures and data, but contains none of its Java code: the pack is generated from the mod's own assets and data into CraftEngine configuration at build time, so players join with a completely vanilla client and no client mod is required.

Differences from the original:

- Targets Minecraft 1.21.1 - 26.3 and runs on Paper rather than Fabric/NeoForge.
- Drops, recipes, loot tables, mining tags and creative categories are emitted as native CraftEngine config instead of a bundled data pack.
- Walls, stairs, slabs and panes, plus the optional vertical slabs and horizontal stairs, are served as CraftEngine furniture with shaped collision.
- Nether brick fences and fence gates are real CraftEngine blocks with native collision and connection behavior, rendered using display models.
- No real vanilla block ever changes appearance: every state used is one CraftEngine has already freed.
- Adds one piece not in the original, a warped nether wart crop, which is this port's own addition.

Original work by cinchtail, All Rights Reserved: https://modrinth.com/mod/cinchs-missing-blocks
***
