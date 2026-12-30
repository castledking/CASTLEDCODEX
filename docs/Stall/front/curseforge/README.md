![Stall](https://repository-images.githubusercontent.com/1432633879/bbf4e67b-8a41-4572-9fb6-e09fcdba33fb)

## <p style="text-align: center;">Physical player shops for Minecraft servers, with no client mod</p>

<p style="text-align: center;">
  <a href="https://castled.codes/sugarcane/"><img alt="Try Sugarcane" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/sugarcane.png"></a>
  <a href="https://github.com/castledking/Stall/wiki"><img alt="Read the Wiki" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/wiki.png"></a>
  <a href="https://discord.gg/D6CeVTtJpF"><img alt="Chat with us on Discord" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/discord.png"></a>
  <br>
  <a href="https://github.com/castledking/Stall">Source code</a> · <a href="https://github.com/castledking/Stall/issues">Report an issue</a>
</p>

Stall is a player shop system for Fabric dedicated servers on Minecraft 26.1.2, 26.2, 26.3, 26.4 and 26.4.1. Players turn an ordinary barrel, chest or shulker box into a shop, stock it with items, and set up trades that other players buy with a click. Shops are real blocks with real stock, and players on a vanilla client need nothing installed: Stall runs entirely on the server.

Running Spigot, Paper or Folia instead? The plugin is on [Modrinth](https://modrinth.com/plugin/stall) and the [GitHub releases](https://github.com/castledking/Stall/releases), and it reads the same shop files.

***

## How It Works

1.  **Get a Stall token** with `/stall token`.
2.  **Use the token on a barrel, chest, shulker box or custom block** you're allowed to open. It becomes your shop, and whatever is inside is your stock.
3.  **Set up offers.** Sneak and right-click your shop with empty hands, then click items from your inventory into an offer. Your items stay with you; the menu only holds copies.
4.  **Players buy with a click.** Anyone else who right-clicks your shop sees your offers and buys any offer the shop has stock for.
5.  **Move it whenever you like.** Break your shop or use `/stall remove`, and the token comes back to you.

## Key Features

*   **Physical Shops** A shop is a vanilla barrel, chest, trapped chest or shulker box, and its contents are the shop's stock. Payments go into the same container.

*   **Custom Models & Tokens** Supports custom furniture and block models from CraftEngine, Nexo, and Oraxen, plus configurable token items, custom model data and skull textures.

*   **Two-for-Three Trades** Every offer asks for up to two items and gives up to three items, each up to one stack. For example, *1 diamond + 2 gold ingots → 8 iron ingots*.

*   **Large Containers** Grant `stall.barrel.large` or `stall.shulker.large` for 54 stock slots. Breaking a shulker shop drops stock safely and returns the token.

*   **Up to Six Offers** One row per offer, all on one page.

*   **Clear Availability** Each offer shows whether it's in stock, whether you can afford it, and whether the shop has room for your payment, and lists what's missing.

*   **All-or-Nothing Trades** Every trade is checked in full before anything moves. No partial trades and no lost items.

*   **Exact Item Matching** Enchantments, names, durability and potion types all count.

*   **Shop Limits & Overrides** Tiers such as `stall.limit.5`, checked through Fabric API's permission API, plus `/stall admin max` override commands.

*   **Claim Friendly** Shops only go where their owner could open the container anyway, so protection mods decide where shops can go.

*   **Protected Stock** Other players can't break or open a shop, and hoppers can't drain it.

*   **Quiet When You Want It** Each player can turn off purchase confirmations, sale messages or both with `/stall messages`, and the choice is kept across restarts.

*   **Token Hints** Using a token on air or on a block that can't become a shop tells the player what it's for, with a message you set in `lang.yml`.

*   **Saved With the World** Shops are kept in the world's own folder, so a world backup includes them.

Explosions leave shop containers and their stock intact. Missing containers are cleaned up automatically, with tokens waiting for `/stall reclaim`. Double chests are one shop covering both halves, with 54 slots of stock. Copper chests are excluded because copper golems can remove their contents.

## Requirements

*   Minecraft 26.1.2–26.4.1, Java 25
*   Fabric Loader 0.19.3 or newer (0.20.1 recommended for 26.4.x)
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
| `stall.limit.<n>` | none | Own up to `n` shops, from 0 to 100. |
| `stall.limit.unlimited` | op | Own any number of shops. |
| `stall.offers.<n>` | none | Have up to `n` offers per shop (1 to 6). |
| `stall.barrel.large` | none | Barrel shops have 54 stock slots instead of 27. |
| `stall.shulker.large` | none | Shulker box shops have 54 stock slots instead of 27. |
| `stall.admin` | op | Edit and remove any shop, and use `/stall admin`. |

Players without a `stall.limit` tier can own 3 shops.

## Links

*   [Documentation](https://github.com/castledking/Stall/wiki)
*   [Source and full README](https://github.com/castledking/Stall)
*   [Issue Tracker](https://github.com/castledking/Stall/issues)
*   [Discord](https://discord.gg/D6CeVTtJpF)
*   [castled.codes](https://castled.codes)

Large barrels use one vanilla 54-slot menu: 27 ordinary slots and 27 attached slots. Hoppers and comparators see only the ordinary slots. Empty the extra slots before `/stall remove`, uninstalling Stall, or moving a world between Fabric and Spigot/Paper; breaking the barrel drops its extra items.
