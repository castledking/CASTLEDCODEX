![Stall](https://castled.codes/assets/stall-banner.png)

# Physical player shops for Spigot and Paper, with no client mod

[![Stall](https://img.shields.io/badge/Discord-Community-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.com/invite/pCKdCX6nYr)[![Stall](https://img.shields.io/badge/GitHub-Repository-181717?style=for-the-badge&logo=github)](https://github.com/castledking/Stall)[![Stall](https://img.shields.io/badge/GitHub-Issues-181717?style=for-the-badge&logo=github)](https://github.com/castledking/Stall/issues)[![Stall](https://img.shields.io/badge/GitHub-Wiki-181717?style=for-the-badge&logo=github)](https://github.com/castledking/Stall/wiki)

**Stall** is a player shop system for Minecraft servers. Players turn an ordinary barrel or chest into a shop, stock it with items, and set up trades that other players buy with a click.

Stall shops are real blocks with real stock. There is no client mod or resource pack: stock lives in the shop container, with large barrels’ extra slots saved on the block itself, and players on an unmodified client can use every part of it.

**Stall supports Spigot, Paper, Purpur and Folia on Minecraft 26.3. All four use the same plugin jar.** It also runs as a Fabric mod on dedicated servers.

---

## How it works

1. **Get a Stall token** with `/stall token`.
2. **Use the token on a barrel or chest** you're allowed to open. It becomes your shop, and whatever is inside is your stock.
3. **Set up offers.** Sneak and right-click your shop with empty hands, then click items from your inventory into an offer: up to two items the buyer pays, and up to three they get. Your items stay with you; the menu only holds copies.
4. **Players buy with a click.** Anyone else who right-clicks your shop sees your offers and can buy any offer the shop has stock for.
5. **Move it whenever you like.** Break your shop or use `/stall remove`, and the token comes back to you.

## Key Features

- **Physical shops**: a shop is a vanilla barrel, chest or trapped chest, and its contents are the shop's stock. Payments go into the same container.
- **Two-for-three trades**: every offer has two payment slots and three reward slots, each up to one stack of its item. For example, *1 emerald → 16 cobblestone + 4 coal*, or *1 diamond + 2 gold ingots → 8 iron ingots*.
- **Large barrels:** grant `stall.barrel.large` for 54 stock slots. Existing barrel shops expand when their owner next opens them and keep their size if the permission is removed. Extra slots are saved with the block, not in a separate file.
- **Up to six offers per shop**, one row each, all on one page.
- **Clear availability**: each offer shows whether it's in stock, whether you can afford it, and whether the shop has room for your payment, and lists what's missing.
- **All-or-nothing trades**: every trade is checked in full before anything moves. No partial trades and no lost items when an inventory is almost full.
- **Exact item matching**: enchantments, names, durability and potion types all count, so a renamed or damaged item is never mistaken for the one an offer asks for.
- **Shop limits by permission**: tiers such as `stall.limit.5`, with LuckPerms or any permissions plugin.
- **Claim friendly**: shops only go where their owner could open the container anyway, so GriefPrevention and other protection plugins decide where shops can go. Buyers can still use shops inside claims they aren't trusted in.
- **Protected stock**: other players can't break or open a shop, and hoppers can't drain it.
- **Saved with the world**: shops are kept in the world's own folder, so a world backup includes them.

Explosions leave shop containers and their stock intact. Missing containers are cleaned up automatically, with tokens waiting for `/stall reclaim`. Double chests are one shop covering both halves, with 54 slots of stock. Copper chests are excluded because copper golems can remove their contents.

## Commands

- `/stall` — Show how shops work and these commands.
- `/stall token [amount]` — Get Stall tokens.
- `/stall list` — List your shops and your shop limit.
- `/stall list <player>` — List another player's shops. Needs `stall.admin`.
- `/stall info` — Show the owner and offers of the shop you're looking at.
- `/stall remove` — Remove the shop you're looking at and give its token back to its owner.
- `/stall reclaim` — Collect tokens from shops removed while you were offline.
- `/stall preview` — See your own shops the way buyers do, to test them.
- `/stall admin give <player> [amount]` — Give a player Stall tokens.

## Permissions

- `stall.use` (everyone) — Open shops and buy from them.
- `stall.create` (everyone) — Turn a barrel or chest into a shop with a token.
- `stall.token` (everyone) — Use `/stall token`.
- `stall.limit.<n>` (none) — Own up to *n* shops, from 0 to 100. The highest tier you have wins.
- `stall.limit.unlimited` (op) — Own any number of shops.
- `stall.admin` (op) — Edit and remove any shop, list anyone's shops, and use `/stall admin`.

- `stall.barrel.large` (none) — Barrel shops have 54 stock slots instead of 27.

Players without a `stall.limit` tier can own 3 shops.

## Supported Platforms: Spigot, Paper, Purpur and Folia 26.3, and Fabric dedicated servers.
**Java 25. Folia uses the same plugin jar.**

## Download
**[⬇ Download Stall on Modrinth.](https://modrinth.com/mod/Stall)** Pick `Stall-Paper-<version>.jar` for a Spigot, Paper, Purpur or Folia server.

For token rewards to stay scarce, deny `stall.token` to ordinary players and let your playtime reward script run `stall admin give <player> <amount>` from the console.

## Documentation
For setup and usage, see the [Stall Wiki](https://github.com/castledking/Stall/wiki).

## Support
- [Documentation](https://github.com/castledking/Stall/wiki) - How Stall works, with answers to most questions.
- [Issue Tracker](https://github.com/castledking/Stall/issues) - Report problems or bugs. Check if someone else reported your issue before posting.
- [Discord Community](https://discord.com/invite/pCKdCX6nYr) - Community discussion, bugs and sneak peeks.

Large barrels use one vanilla 54-slot menu: 27 ordinary slots and 27 attached slots. Hoppers and comparators see only the ordinary slots. Empty the extra slots before `/stall remove`, uninstalling Stall, or moving a world between Fabric and Spigot/Paper; breaking the barrel drops its extra items.
