![Stall](https://castled.codes/assets/stall-banner.png)

## <p style="text-align: center;">Physical player shops for Minecraft servers, with no client mod</p>

[![Discord](https://img.shields.io/badge/Discord-Community-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.com/invite/pCKdCX6nYr) [![GitHub Repository](https://img.shields.io/badge/GitHub-Repository-181717?style=for-the-badge&logo=github)](https://github.com/castledking/Stall) [![GitHub Issues](https://img.shields.io/badge/GitHub-Issues-181717?style=for-the-badge&logo=github)](https://github.com/castledking/Stall/issues) [![GitHub Wiki](https://img.shields.io/badge/GitHub-Wiki-181717?style=for-the-badge&logo=github)](https://github.com/castledking/Stall/wiki)

Stall is a player shop system for Fabric dedicated servers on Minecraft 26.3. Players turn an ordinary barrel or chest into a shop, stock it with items, and set up trades that other players buy with a click. Shops are real blocks with real stock, and players on a vanilla client need nothing installed: Stall runs entirely on the server.

Running Spigot or Paper instead? The plugin is on [Modrinth](https://modrinth.com/mod/Stall) and the [GitHub releases](https://github.com/castledking/Stall/releases), and it reads the same shop files.

***

## How It Works

1.  **Get a Stall token** with `/stall token`.
2.  **Use the token on a barrel or chest** you're allowed to open. It becomes your shop, and whatever is inside is your stock.
3.  **Set up offers.** Sneak and right-click your shop with empty hands, then click items from your inventory into an offer. Your items stay with you; the menu only holds copies.
4.  **Players buy with a click.** Anyone else who right-clicks your shop sees your offers and buys any offer the shop has stock for.
5.  **Move it whenever you like.** Break your shop or use `/stall remove`, and the token comes back to you.

## Key Features

*   **Physical Shops** A shop is a vanilla barrel, chest or trapped chest, and its contents are the shop's stock. Payments go into the same container.

*   **Two-for-Three Trades** Every offer asks for up to two items and gives up to three items, each up to one stack. For example, *1 diamond + 2 gold ingots → 8 iron ingots*.

*   **Large Barrels** Grant `stall.barrel.large` for 54 stock slots, including existing barrel shops the next time their owner opens them. Removing the permission does not shrink them.

*   **Up to Six Offers** One row per offer, all on one page.

*   **Clear Availability** Each offer shows whether it's in stock, whether you can afford it, and whether the shop has room for your payment, and lists what's missing.

*   **All-or-Nothing Trades** Every trade is checked in full before anything moves. No partial trades and no lost items.

*   **Exact Item Matching** Enchantments, names, durability and potion types all count.

*   **Shop Limits by Permission** Tiers such as `stall.limit.5`, checked through Fabric API's permission API, so LuckPerms works out of the box.

*   **Claim Friendly** Shops only go where their owner could open the container anyway, so protection mods decide where shops can go.

*   **Protected Stock** Other players can't break or open a shop, and hoppers can't drain it.

*   **Saved With the World** Shops are kept in the world's own folder, so a world backup includes them.

Explosions leave shop containers and their stock intact. Missing containers are cleaned up automatically, with tokens waiting for `/stall reclaim`. Double chests are one shop covering both halves, with 54 slots of stock. Copper chests are excluded because copper golems can remove their contents.

## Requirements

*   Minecraft 26.3, Java 25
*   Fabric Loader 0.19.3 or newer
*   [Fabric API](https://www.curseforge.com/minecraft/mc-mods/fabric-api)
*   LuckPerms is optional

## Commands

| Command | |
| --- | --- |
| `/stall` | Show how shops work and the commands below. |
| `/stall token [amount]` | Get Stall tokens. |
| `/stall list` | List your shops and your shop limit. |
| `/stall info` | Show the owner and offers of the shop you're looking at. |
| `/stall remove` | Remove the shop you're looking at and give its token back to its owner. |
| `/stall reclaim` | Collect tokens from shops removed while you were offline. |
| `/stall preview` | See your own shops the way buyers do. |
| `/stall admin give <player> [amount]` | Give a player Stall tokens. |

## Permissions

| Permission | Default | |
| --- | --- | --- |
| `stall.use` | everyone | Open shops and buy from them. |
| `stall.create` | everyone | Turn a barrel or chest into a shop with a token. |
| `stall.token` | everyone | Use `/stall token`. |
| `stall.limit.<n>` | none | Own up to `n` shops, from 0 to 100. |
| `stall.limit.unlimited` | op | Own any number of shops. |
| `stall.barrel.large` | none | Barrel shops have 54 stock slots instead of 27. |
| `stall.admin` | op | Edit and remove any shop, and use `/stall admin`. |

Players without a `stall.limit` tier can own 3 shops.

## Links

*   [Documentation](https://github.com/castledking/Stall/wiki)
*   [Source and full README](https://github.com/castledking/Stall)
*   [Issue Tracker](https://github.com/castledking/Stall/issues)
*   [Discord](https://discord.com/invite/pCKdCX6nYr)
*   [castled.codes](https://castled.codes)

Large barrels use one vanilla 54-slot menu: 27 ordinary slots and 27 attached slots. Hoppers and comparators see only the ordinary slots. Empty the extra slots before `/stall remove`, uninstalling Stall, or moving a world between Fabric and Spigot/Paper; breaking the barrel drops its extra items.
