<p align="center">
  <img alt="SugarTab" width=100% src="https://castled.codes/assets/sugartab-banner.png?v=1">
</p>

<p align="center">
  <a href="https://discord.com/invite/pCKdCX6nYr"><img alt="Discord" src="https://img.shields.io/badge/Discord-Community-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  <a href="https://castled.codes"><img alt="CASTLED CODEX" src="https://castled.codes/assets/logo-banner.png" width="140" height="35"></a>
</p>

SugarTab brings the command completion of modern Minecraft to old versions. Type `/` and a list opens, the way it has since 1.13, on clients from Beta 1.0 to 1.12.2. New Fabric and NeoForge clients get it too, when they join a server from before 1.13.

> Looking for the Axion Paper plugin? It used to be on this page and is now at [castled.codes/axion](https://castled.codes/axion).

![Typing a command on Minecraft 1.8.9 and picking from the list](https://cdn.modrinth.com/data/PNXpecx6/images/90dc3e1f8dd17d05fb0adaa233b019d27b5f699f.gif)

## What it does

- Open a list of commands and arguments while you type.
- Show the rest of the selected suggestion behind the cursor.
- Pick with Tab and Shift+Tab, the arrow keys, or the mouse and its wheel.
- Color commands and arguments.
- Complete player names, in commands and in normal chat.
- Show tooltips, what a command still needs, and where it is wrong, on servers that send this.
- Leave the chat exactly as it was when you turn it off.

Lines, colors, delay and every single feature can be changed in the game. `/sugartab` opens the settings with a preview, and so do Mod Menu and the Config button of Forge and NeoForge.

## Works on any server

| Server | What you get |
| --- | --- |
| Any server | Player names, and the commands you already used. |
| Beta 1.7.3 servers with the [companion plugin](https://modrinth.com/mod/sugartab/versions?l=bukkit) | The names of plugin commands too. |
| Servers for 1.3 and newer | The server's own Tab answers, shown as a list. The server needs nothing for this. |
| [Sugarcane](https://github.com/castledking/Sugarcane) | Everything: argument types, colors, tooltips, errors, and updates when your permissions change. |

SugarTab asks first. A server that does not know it never gets confused, and a player without SugarTab never gets anything unusual.

Servers only suggest what you are allowed to use.

## Which file do I need?

**There is one for each loader, and it covers every version in its row.** Put it in the `mods` folder of your game. Servers need nothing.

| Loader | Minecraft |
| --- | --- |
| [Ornithe](https://ornithemc.net) | Every release from Beta 1.0 to 1.12.2 |
| [Quilt](https://ornithemc.net), installed with Ornithe's installer | Every release from 1.3.1 to 1.12.2 |
| [Legacy Fabric](https://legacyfabric.net) | 1.3.1 to 1.8.9 except 1.7.9, and 1.9.4, 1.10.2, 1.11.2, 1.12.2 |
| [Forge](https://files.minecraftforge.net) | 1.1, 1.2.3–1.2.5, 1.3.2, 1.4.2, 1.4.4–1.4.7, 1.5.1, 1.5.2, 1.6.1, 1.6.2, 1.6.4, 1.7.2, 1.7.10, 1.8, 1.8.8, 1.8.9, 1.9, 1.9.4, 1.10, 1.10.2, 1.11, 1.11.2, 1.12–1.12.2 |
| [Babric](https://babric.github.io) | Beta 1.7.3 |
| [Fabric](https://fabricmc.net) | Every release from 1.19.3 to 26.4.1 |
| [NeoForge](https://neoforged.net) | 26.1.2, 26.2, 26.3, 26.4.1 |

**Fabric and NeoForge are for new clients on old servers.** They need [ViaFabricPlus](https://modrinth.com/mod/viafabricplus) or [ViaNeoForgePlus](https://modrinth.com/mod/vianeoforgeplus), which let you join servers before 1.13. The game has its own list on newer servers, and SugarTab leaves it alone. ViaNeoForgePlus [doesn't start with every build of NeoForge](https://github.com/castledking/SugarTab/blob/main/docs/compatibility.md#neoforge).

Every version was played in the real game before it was listed here. See [what was tested](https://github.com/castledking/SugarTab/blob/main/docs/compatibility.md), and [what old Forge needs](https://github.com/castledking/SugarTab/blob/main/docs/compatibility.md#old-forge) on 1.1–1.2.4, 1.6.4 and 1.7.2.

## For owners of Beta 1.7.3 servers

These servers can't tell the game which commands they have. The [companion plugin](https://modrinth.com/mod/sugartab/versions?l=bukkit) does that for players with SugarTab. **It goes in the `plugins` folder of the server, players don't need it.** It was tested on Project Poseidon, UberBukkit and CraftBukkit b1092.

1. Start the server once with the plugin. Commands that have a permission are listed right away, for the players who have it.
2. Most old plugins check permissions themselves. Their commands are in `plugins/SugarTabBeta/commands.txt`. Remove the `#` in front of the ones players may see, and restart.
3. Players type `/stsync 1` to get the list once, or `/stsync 2` to keep it up to date for a minute.

## Questions

Ask in [Discord](https://discord.com/invite/pCKdCX6nYr).
