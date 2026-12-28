<p align="center">
  <img alt="SugarTab" width=100% src="https://castled.codes/assets/sugartab-banner.png?v=1">
</p>

<p align="center">
  <a href="https://castled.codes/sugarcane/"><img alt="Try Sugarcane" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/sugarcane@2x.png" width="176" height="48"></a>
  <a href="https://github.com/castledking/SugarTab/wiki"><img alt="Read the Wiki" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/wiki@2x.png" width="176" height="48"></a>
  <a href="https://discord.gg/D6CeVTtJpF"><img alt="Chat with us on Discord" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/discord@2x.png" width="252" height="48"></a>
  <br>
  <a href="https://castled.codes">CASTLED CODEX</a>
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
| Beta 1.7.3–1.2.5 with the [companion](https://modrinth.com/mod/sugartab/versions?l=bukkit) | Command names after `/stsync 1` or `/stsync 2`. |
| 1.3.1–1.12.2 | The server's own Tab answers while you type. |
| 1.3.2–1.12.2 with the companion | Descriptions, usage hints and updates when permissions change. |
| [Sugarcane](https://github.com/castledking/Sugarcane) with an older client | Argument types, colors, tooltips, errors and permission updates. |
| 1.13–26.4.1 with the companion and an older client | Command descriptions, hints and live permission updates through Via. |
| 1.13 and newer with a modern client | Minecraft's built-in command menu. |

Automatic suggestions can send the text up to your cursor to the server before you press Enter. Turn off both `askServer` and `enhanced` to use local suggestions only.

## Which file do I need?

**There is one for each loader, and it covers every version in its row.** Put it in the `mods` folder of your game. The server plugin is optional.

| Loader | Minecraft |
| --- | --- |
| [Ornithe](https://ornithemc.net) | Every release from Beta 1.0 to 1.12.2 |
| [Quilt](https://ornithemc.net), installed with Ornithe's installer | Every release from 1.3.1 to 1.12.2 |
| [Legacy Fabric](https://legacyfabric.net) | 1.3.1 to 1.8.9 except 1.7.9, and 1.9.4, 1.10.2, 1.11.2, 1.12.2 |
| [Forge](https://files.minecraftforge.net) | 1.1, 1.2.3–1.2.5, 1.3.2, 1.4.2, 1.4.4–1.4.7, 1.5.1, 1.5.2, 1.6.1, 1.6.2, 1.6.4, 1.7.2, 1.7.10, 1.8, 1.8.8, 1.8.9, 1.9, 1.9.4, 1.10, 1.10.2, 1.11, 1.11.2, 1.12–1.12.2 |
| [Babric](https://babric.github.io) | Beta 1.7.3 |
| [Fabric](https://fabricmc.net) | Every release from 1.19.3 to 26.4.1 |
| [NeoForge](https://neoforged.net) | 26.1.2, 26.2, 26.3, 26.4.1 |

**Fabric and NeoForge are for new clients on old servers.** On Fabric, install [Fabric API](https://modrinth.com/mod/fabric-api) and [ViaFabricPlus](https://modrinth.com/mod/viafabricplus). On NeoForge, install [ViaNeoForgePlus](https://modrinth.com/mod/vianeoforgeplus). The game has its own list on newer servers, and SugarTab leaves it alone. ViaNeoForgePlus [doesn't start with every build of NeoForge](https://github.com/castledking/SugarTab/blob/main/docs/compatibility.md#neoforge).

The client releases were tested in the game. See [what was tested](https://github.com/castledking/SugarTab/blob/main/docs/compatibility.md), and [what old Forge needs](https://github.com/castledking/SugarTab/blob/main/docs/compatibility.md#old-forge) on 1.1–1.2.4, 1.6.4 and 1.7.2.

## For Bukkit, Spigot and Paper server owners

Install [the companion plugin 1.2.0](https://modrinth.com/mod/sugartab/versions?l=bukkit) in the server's `plugins` folder and restart with Java 8 or newer. Players keep SugarTab 1.0.1 for their loader.

- **1.13–26.4.1** sends the player’s filtered commands to older clients through a translator that forwards `sugartab:v1`. For 1.12.2 on Paper 26.4.1, install ViaVersion and ViaBackwards. For 1.8.9, add ViaRewind. Modern clients keep the built-in menu.
- **1.3.2–1.12.2** sends descriptions and usage hints automatically. Server operators can check the connection with `/stsync`.
- **Beta 1.7.3–1.2.5** can send command names. Players type `/stsync 1` to get the list once, or `/stsync 2` to keep it up to date for a minute. Commands with registered permissions appear for players who have them. Review `plugins/SugarTab/commands.txt` before enabling commands without permissions.

[Setup, upgrades and tested versions](https://github.com/castledking/SugarTab/tree/main/beta-server)

## Questions

Ask in [Discord](https://discord.gg/D6CeVTtJpF).
