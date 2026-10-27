![CMB Paperized](https://castled.codes/assets/cmb-banner.png)

## <p style="text-align: center;">All 1,098 pieces from ChinChy's Missing Blocks — for Paper servers, with a vanilla client</p>

[![Discord](https://img.shields.io/badge/Discord-Community-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.com/invite/pCKdCX6nYr) [![GitHub Repository](https://img.shields.io/badge/GitHub-Repository-181717?style=for-the-badge&logo=github)](https://github.com/castledking/Cinchs_Missing_Blocks_Paperized) [![GitHub Issues](https://img.shields.io/badge/GitHub-Issues-181717?style=for-the-badge&logo=github)](https://github.com/castledking/Cinchs_Missing_Blocks_Paperized/issues) [![GitHub Wiki](https://img.shields.io/badge/GitHub-Wiki-181717?style=for-the-badge&logo=github)](https://github.com/castledking/Cinchs_Missing_Blocks_Paperized/wiki)

**Cinch's Missing Blocks — Paperized** ports the [*Cinch's Missing Blocks*](https://modrinth.com/mod/cinchs-missing-blocks) mod to Paper servers. It ships as a **CraftEngine** pack plus a small companion plugin, so players join with a **completely vanilla client** — no mod, no loader, no side-loader. The server sends the resource pack and that's the whole install.

***

## What you get

**1,098 pieces** across every family the mod has — **394 blocks** and **704 furniture** — all of them placeable, alongside **2,036 items** and **1,688 recipes**. Of the mod's **439 registered types**, **437 are served**; the polished deepslate button and pressure plate remain unavailable.

These are the bundle's counts; the installed set follows the config. Vertical slabs,
horizontal stairs and all warped wart generation default to off. Terracotta and
concrete variants and furniture fallback default to on. Recipe discovery follows
the mod's prerequisite items and works with vanilla advancement and recipe grants.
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

***

## Key Features

*   **Nothing vanilla changes.** Most CraftEngine packs borrow block states that real blocks also use, which is why a barrel can suddenly look like something else. **This pack never does.** Every state a block uses is one CraftEngine has already freed from vanilla, so a real block in that state is always drawn as an identical-looking twin. No barrel, crafter or barrel in your world ever changes appearance.

*   **Real collision on every piece.** Walls, horizontal stairs and vertical slabs are **CraftEngine furniture** — a display entity for the model, plus CraftEngine's built-in **scaled shulker hitbox** for collision. That hitbox is an invisible, AI-less, client-side-only entity, so players never see or interact with it as an entity, while the collision is a real server-side box. It's *scaled*, so a hitbox can be shaped rather than being a fixed cube, which is how a 2-block-tall wall gets correct collision on every face. You can walk into them, stand on them, build against them and break them like any other block.

*   **Connection-aware walls and fences.** The shape changes based on which sides have neighbours, so posts appear at the ends and sides join in the middle — exactly like vanilla.

*   **Vertical slabs for every material, vanilla included.** `oak_vertical`, `acacia_vertical`, and so on — a slab stood on edge, for CMB *and* all vanilla materials. Place them on the **ground** or against a **wall**; the collision matches the placement either way.

```
  features:
    vertical-slabs:
      cmb: true
      vanilla: true
```

*   **Horizontal stairs — the corner piece.** A stair laid on its side: an L that fills three quarters of the cell and stands full height. It's the piece that joins **two vertical slab walls** together, closing the corner between them. Place a vertical slab, another opposite it, and a horizontal stair between them for a corner that walks and builds like a real one.

*   **Double slabs merge.** Stacking two matching slabs merges them into a full block, and breaking that block drops **2 slabs** back. Works for both horizontal and vertical, across CMB and vanilla materials. A doubled slab is *one piece, not two*: it is a real block with its own hardness, mining tags, sounds and loot. The pack also ships a furniture representation of the same doubled slab, so a server can pick the form that suits it.

```
  features:
    vertical-slabs:
      doubles: furniture
```

Accepts `block` (a real block — mining time, cracks, pistons) or `furniture` (the default). Both representations are bundled, and each server selects one.

*   **Generated from the mod's own data.** Drops, loot tables, mining tags and creative categories all come from ChinChy's Missing Blocks itself, so the pack matches the mod rather than approximating it.

*   **The build refuses what it can't prove.** Walls are the clearest case: every vanilla wall blockstate is *multipart*, and overwriting one strips the multipart rules, leaving thousands of real wall states with no model at all. So walls aren't drawn on borrowed states — they're built as furniture instead. Where a safe state doesn't exist, the pack doesn't borrow one.

### Trade-offs worth knowing

Furniture has no redstone or neighbour updates, and each piece is an entity. Furniture fallback stays on to supply the mod's normal shaped blocks:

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

One jar covers the whole range, and CI boots it on 1.21.1, 1.21.11 and 26.3 on every push. On a server older than 26.x, the vertical slabs and horizontal stairs of vanilla materials it doesn't have (cinnabar, sulfur and poplar; before 1.21.4 also pale oak and resin bricks) are left out automatically, instead of showing with the missing texture.

**1.20.x and older, 1.8 included, are not supported, and can't be.** CMB is a CraftEngine pack, and CraftEngine's oldest supported version is 1.20.1. Below that there is nothing for CMB to run on. Every CMB furniture piece also collides through a scaled shulker hitbox, and CraftEngine applies hitbox scale only from 1.20.5 — below that, every wall, fence, stair and vertical slab would collide as a full block. CMB itself starts at 1.21.1, the version the mod it ports is written for.

### Multiple resource packs on one server?

Set `resource-pack.delivery: rspm` in your server's `paper-global.yml` so packs **merge** instead of competing. CMB's first-join setup message reminds you of this.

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
*   [Discord Community](https://discord.com/invite/pCKdCX6nYr)

## Upstream Mod

**Cinch's Missing Blocks** is by [ChinChy](https://modrinth.com/mod/cinchs-missing-blocks). This is a Paper-side port of that mod — the original is a client-side Forge/Fabric mod, and CMB Paperized serves its content on a vanilla client instead.

Licensed ARR
This is a derivative work of:
Cinch's Missing Blocks 
This is a server-side port of Cinch's Missing Blocks 4.4.0 to Paper, shipped as a CraftEngine pack plus a small companion plugin. It reuses the original mod's models, textures and data, but contains none of its Java code: the pack is generated from the mod's own assets and data into CraftEngine configuration at build time, so players join with a completely vanilla client and no client mod is required.

Differences from the original:

- Targets Minecraft 1.21.1 - 26.3 and runs on Paper rather than Fabric/NeoForge.
- Drops, recipes, loot tables, mining tags and creative categories are emitted as native CraftEngine config instead of a bundled data pack.
- Walls, fences and panes, plus vertical slabs and horizontal stairs, are served as CraftEngine furniture with real collision rather than as blocks — every vanilla wall and fence blockstate is multipart, so borrowing one would strip the multipart rules from thousands of real block states.
- No real vanilla block ever changes appearance: every state used is one CraftEngine has already freed.
- Adds one piece not in the original, a warped nether wart crop, which is this port's own addition.

Original work by cinchtail, All Rights Reserved: https://modrinth.com/mod/cinchs-missing-blocks
***
