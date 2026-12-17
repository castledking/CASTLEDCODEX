[![Stall](https://repository-images.githubusercontent.com/1432633879/bbf4e67b-8a41-4572-9fb6-e09fcdba33fb)](https://github.com/castledking/Stall)

<p align="center">
  <a href="https://discord.com/invite/pCKdCX6nYr"><img alt="Discord" src="https://img.shields.io/badge/Discord-Community-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  <a href="https://github.com/castledking/Stall"><img alt="GitHub Repository" src="https://img.shields.io/badge/GitHub-Repository-181717?style=for-the-badge&logo=github"></a>
  <a href="https://github.com/castledking/Stall/issues"><img alt="GitHub Issues" src="https://img.shields.io/badge/GitHub-Issues-181717?style=for-the-badge&logo=github"></a>
  <a href="https://github.com/castledking/Stall/wiki"><img alt="Wiki" src="https://img.shields.io/badge/GitHub-Wiki-181717?style=for-the-badge&logo=github"></a>
  <a href="https://castled.codes"><img alt="CASTLED CODEX" src="https://castled.codes/assets/logo-banner.png" width="140" height="35"></a>
</p>

**Stall** is a player shop system for Minecraft 26.1.2, 26.2, 26.3, 26.4 and 26.4.1 servers. It runs as a plugin on Spigot, Paper, Purpur and Folia, and as a Fabric mod on dedicated servers. Players turn an ordinary barrel, chest or shulker box into a shop, stock it with items, and set up trades that other players buy with a click.

Stall shops are real blocks with real stock. There is no client mod or resource pack: stock lives in the shop container, with large containers’ extra slots saved on the block itself, and players on an unmodified client can use every part of it.

## How it works

1. **Get a Stall token** with `/stall token`.
2. **Use the token on a barrel, chest, shulker box or custom block** you're allowed to open. It becomes your shop, and whatever is inside is your stock.
3. **Set up offers.** Sneak and right-click your shop with empty hands, then click items from your inventory into an offer: up to two items the buyer pays, and up to three they get. Your items stay with you; the menu only holds copies.
4. **Players buy with a click.** Anyone else who right-clicks your shop sees your offers and can buy any offer the shop has stock for.
5. **Move it whenever you like.** Break your shop or use `/stall remove`, and the token comes back to you.

## Features

- **Physical shops:** a shop is a vanilla barrel, chest, trapped chest or shulker box, and its contents are the shop's stock. Payments go into the same container.
- **Custom furniture & block models:** supports custom blocks from **CraftEngine**, **Nexo**, and **Oraxen** as shop containers with configurable sizes (9 to 54 slots) and titles.
- **Configurable tokens:** customize the token item (e.g. `paper` or `player_head`), set custom model data, or apply Base64/minecraft-heads textures.
- **Two-for-three trades:** every offer has two payment slots and three reward slots, each up to one stack of its item. For example, *1 emerald → 16 cobblestone + 4 coal*, or *1 diamond + 2 gold ingots → 8 iron ingots*.
- **Large containers:** grant `stall.barrel.large` or `stall.shulker.large` for 54 stock slots. Breaking a shulker shop safely drops all stock and returns the token and an empty shulker box.
- **Up to six offers per shop,** one row each, all on one page.
- **Clear availability:** each offer shows whether it's in stock, whether you can afford it, and whether the shop has room for your payment, and lists what's missing.
- **All-or-nothing trades:** every trade is checked in full before anything moves. No partial trades and no lost items when an inventory is almost full.
- **Exact item matching:** enchantments, names, durability and potion types all count, so a renamed or damaged item is never mistaken for the one an offer asks for.
- **Shop limits & overrides:** permission tiers (`stall.limit.<n>`) and admin override commands (`/stall admin max`) with Vault synchronization.
- **Claim friendly:** shops can only go where their owner could open the container anyway, so GriefPrevention and other protection plugins and mods decide where shops can go. Buyers can still use shops inside claims they aren't trusted in.
- **Protected stock:** other players can't break or open a shop, and hoppers can't drain it.
- **Quiet when you want it:** each player can turn off purchase confirmations, sale messages or both with `/stall messages`, and the choice is kept across restarts.
- **Token hints:** using a token on air or on a block that can't become a shop tells the player what it's for, with a message you set in `lang.yml`.
- **Vanilla clients:** nothing to install on the client, on either platform.
- **One data format:** Paper and Fabric servers read and write the same shop files, kept in the world's own folder.

Explosions leave shop containers and their stock intact. Missing containers are cleaned up automatically, with tokens waiting for `/stall reclaim`. Double chests are one shop covering both halves, with 54 slots of stock. Copper chests are excluded because copper golems can remove their contents.

## Downloads

Every Stall release has one jar per platform. Pick the one for your server:

| File | Server | Requirements |
| --- | --- | --- |
| `Stall-Paper-<version>.jar` | Spigot, Paper, Purpur or Folia 26.1–26.4.1 | Java 25 |
| `Stall-Fabric-<version>.jar` | Fabric dedicated server, 26.1.2–26.4.1 | Java 25, Fabric Loader 0.19.3+ (0.20.1 recommended for 26.4.x), [Fabric API](https://modrinth.com/mod/fabric-api) |

The same plugin jar works on Spigot, Paper, Purpur and Folia. Folia uses the same plugin jar. [LuckPerms](https://modrinth.com/plugin/luckperms) is optional on both platforms.

## Commands

| Command | |
| --- | --- |
| `/stall` | Show how shops work and the commands below. |
| `/stall token [amount]` | Get Stall tokens. |
| `/stall list` | List your shops and your shop limit. |
| `/stall list <player>` | List another player's shops. Needs `stall.admin`. |
| `/stall info` | Show the owner and offers of the shop you're looking at. |
| `/stall remove` | Remove the shop you're looking at and give its token back to its owner. |
| `/stall reclaim` | Collect tokens from shops removed while you were offline. |
| `/stall preview` | See your own shops the way buyers do, to test them. |
| `/stall messages [purchases\|sales]` | Turn your purchase confirmations, sale messages, or both off or back on. |
| `/stall admin give <player> [amount]` | Give a player Stall tokens. |
| `/stall admin max <limit\|offers> <set\|add\|take> <player> <amount>` | Set, add, or take from a player's shop limit or max offers override. |
| `/stall admin max <limit\|offers> reset <player>` | Reset a player's shop limit or max offers override. |
| `/stall admin reload` | Reload `config.yml` and `lang.yml`. |

## Permissions

| Permission | Default | |
| --- | --- | --- |
| `stall.use` | everyone | Open shops and buy from them. |
| `stall.create` | everyone | Turn a barrel, chest or shulker box into a shop with a token. |
| `stall.token` | everyone | Use `/stall token`. |
| `stall.limit.<n>` | none | Own up to `n` shops, from 0 to 100. The highest tier you have wins. |
| `stall.limit.unlimited` | op | Own any number of shops. |
| `stall.offers.<n>` | none | Have up to `n` offers per shop (1 to 6). |
| `stall.barrel.large` | none | Barrel shops have 54 stock slots instead of 27. |
| `stall.shulker.large` | none | Shulker box shops have 54 stock slots instead of 27. |
| `stall.admin` | op | Edit and remove any shop, list anyone's shops, and use `/stall admin`. |

Players without a `stall.limit` tier can own 3 shops.

## Links

- Documentation: [Stall Wiki](https://github.com/castledking/Stall/wiki)
- Source and full README: [GitHub](https://github.com/castledking/Stall)
- Issues: [GitHub Issues](https://github.com/castledking/Stall/issues)
- Website: [castled.codes](https://castled.codes)

Large barrels use one vanilla 54-slot menu: 27 ordinary slots and 27 attached slots. Hoppers and comparators see only the ordinary slots. Empty the extra slots before `/stall remove`, uninstalling Stall, or moving a world between Fabric and Spigot/Paper; breaking the barrel drops its extra items.
