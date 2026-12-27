<p align="center">
  <a href="https://castled.codes"><img alt="CASTLED CODEX" src="https://castled.codes/assets/cmb-banner.png" width="754" height="354"></a>
</p>

<p align="center">
  <a href="https://castled.codes/sugarcane/"><img alt="Try Sugarcane" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/sugarcane@2x.png" width="176" height="48"></a>
  <a href="https://github.com/castledking/Cinchs_Missing_Blocks_Paperized/wiki"><img alt="Read the Wiki" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/wiki@2x.png" width="176" height="48"></a>
  <a href="https://discord.gg/D6CeVTtJpF"><img alt="Chat with us on Discord" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/discord@2x.png" width="252" height="48"></a>
  <br>
  <a href="https://github.com/castledking/Cinchs_Missing_Blocks_Paperized/issues">Report an issue</a> · <a href="https://castled.codes">CASTLED CODEX</a>
</p>

**Cinch's Missing Blocks — Paperized** brings the building blocks from the [*Cinch's Missing Blocks*](https://modrinth.com/mod/cinchs-missing-blocks) mod to Paper servers. It runs as a **CraftEngine** pack plus a small companion plugin, and players join with a **vanilla client**. The server sends the resource pack, and that's all they need.

***

## What you get

**1,098 pieces** across every family the mod has — **394 blocks** and **704 furniture** — all of them placeable. Every number here is read out of the pack that ships in this release, not typed by hand.

**Blocks** — real CraftEngine blocks on a borrowed vanilla state, with vanilla collision:

| | |
|---|---|
| 185 | vertical slab doubles — two vertical slabs stacked make the full block |
| 105 | slab doubles |
| 19 | pillars, rotating on all three axes |
| 74 | full blocks, including soul sandstone, plain glazed terracotta, cinnabar and sulfur variants |
| 5 | nether brick fences — drawn over vanilla's nether brick fence |
| 6 | nether brick fence gates — with native hand and redstone behavior |

These **394** are the ids in the pack's block tree. Every doubled slab also appears in the furniture tree, so 290 of them are counted once — see the note below.

**Furniture** — every material, spending no vanilla states:

| | |
|---|---|
| 185 | horizontal stairs — a stair on its side, the corner piece for vertical slab walls |
| 185 | vertical slabs — a slab stood on edge, for CMB **and** all vanilla materials |
| 119 | walls, with proper posts and connection behaviour |
| 108 | stairs |
| 105 | horizontal slabs |
| 1 | tinted glass pane |
| 1 | warped nether wart crop, this port's own addition |

A doubled slab is **one piece, not two**. The bundle includes both a real-block and a furniture representation; `features.vertical-slabs.doubles` selects which form the server uses and defaults to `furniture`. The block form has native block mining and piston behavior. The furniture form uses tool-sensitive mining progress and repeated clicks. The counts above include each doubled slab once.

Of the mod's **439 registered types**, **437 are served**. The polished deepslate button and pressure plate remain unavailable. Alongside the building pieces come **2,036 items** and **1,688 recipes**, with drops, loot tables, mining tags and creative categories generated from the mod's own data.

These are the bundle's counts; the installed set follows the config. Vertical slabs,
horizontal stairs and all warped wart generation default to off. Terracotta and
concrete variants and furniture fallback default to on.
`cheaper-nether-brick-recipe` defaults to `true` for four coloured brick items per
craft; set it to `false` for two. Existing configs are preserved on upgrade.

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

## Vanilla blocks keep their appearance

CMB uses block states freed by CraftEngine and preserves matching appearances for
real vanilla blocks. Nether brick fences and fence gates keep their vanilla backing
models, with the CMB models rendered through displays.

Where a safe state doesn't exist, the pack doesn't borrow one. Walls are the clearest example: every vanilla wall blockstate is *multipart*, and overwriting one strips the multipart rules, leaving thousands of real wall states with no model at all. So walls aren't drawn on borrowed states — they're built as furniture instead. Fences take a third way, the one CraftEngine's own default fences use: each is a real block that *shares* the vanilla nether brick fence's states without changing its model, and the CMB fence is drawn over it by an entity renderer. A real nether brick fence still looks like itself. The build refuses anything it can't prove safe.

## Built on CraftEngine furniture and scaled shulker hitboxes

Walls, stairs, slabs, panes and the optional vertical slabs and horizontal stairs use
**CraftEngine furniture**: display entities provide the models, and scaled shulker
hitboxes supply collision. The hitboxes are invisible and follow each piece's shape.
You can stand on these pieces, build against them and mine them with the click-based
progress described above. Nether brick fences and fence gates use real CraftEngine blocks.

Walls use **connection-aware variants** — the shape changes based on which sides have neighbours, so posts appear at the ends and sides join in the middle exactly like vanilla.

Vertical slabs are one per material, for CMB *and* vanilla (`oak_vertical`, `acacia_vertical`, and so on). Place them on the **ground** or against a **wall** — the collision matches the placement either way.

### Horizontal stairs

A **horizontal stair** is a stair laid on its side: an L that fills three quarters of the cell and stands full height. It's the piece that joins **two vertical slab walls** together, closing the corner between them.

They work the same way the vertical slabs do — furniture, with the same material list (CMB and vanilla), the same ground/wall/ceiling placements and real collision. Place a vertical slab, another opposite it, and a horizontal stair between them to get a corner that walks and builds like a real one.

## Double slabs

Stacking two matching slabs merges them into a full block, and breaking that block drops **2 slabs** back. Works for both horizontal and vertical, across CMB and vanilla materials.

## Trade-offs worth knowing

Furniture pieces use entities and do not provide vanilla block redstone behavior.
CMB maintains their supported connections and shapes as neighbouring pieces change.
`features.furniture-fallback` stays on to supply the mod's stairs, slabs, walls and
panes. Extra vertical slabs and horizontal stairs are opt-in through
`features.vertical-slabs` and `features.horizontal-stairs`.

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

## Upstream mod

**Cinch's Missing Blocks** is by [Cinchtail](https://github.com/cinchtail). This port
follows the upstream **5.0.0 development snapshot** on `Multi-Loader-26.2`, including
the soul sandstone family, plain glazed terracotta, cinnabar and sulfur variants,
updated nether brick and sandstone pillar textures, and mossy and cracked resin bricks.
The polished deepslate button and pressure plate remain unavailable in this port.
