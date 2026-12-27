<p align="center">
  <img src="https://repository-images.githubusercontent.com/1332391210/63ae6fff-c4b6-4558-b6dd-9b0272c500ad" alt="Chess" width="637">
</p>

<h3 align="center">Complete timed chess matches in Minecraft's native Paper dialog UI</h3>

<p align="center">
  <a href="https://castled.codes/sugarcane/"><img alt="Try Sugarcane" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/sugarcane@2x.png" width="176" height="48"></a>
  <a href="https://github.com/castledking/Chess#installation"><img alt="Read the Wiki" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/wiki@2x.png" width="176" height="48"></a>
  <a href="https://discord.gg/D6CeVTtJpF"><img alt="Chat with us on Discord" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/discord@2x.png" width="252" height="48"></a>
  <br>
  <a href="https://github.com/castledking/Chess">Source code</a> · <a href="https://github.com/castledking/Chess/issues">Report an issue</a>
</p>

Chess turns Paper's native dialog system into a live, clickable 8x8 board. Challenge another
player, choose a clock, and play a complete match without chest menus or a physical board.

## Highlights

- **Native dialog board:** 64 individually clickable squares in a clean, live interface.
- **Complete move handling:** castling, en passant, promotion, check, checkmate, and stalemate.
- **Timed games:** 17 presets from one-minute bullet to five-hour games, with increment options.
- **Useful board feedback:** legal moves, selection, last move, check, captures, coordinates, and
  both clocks can be displayed directly in the dialog.
- **Player-friendly controls:** flip the board, offer or accept a draw, resign safely, close the
  dialog, and reopen an active game at any time.
- **Resource-pack aware:** the textured board is bundled, can register itself with
  ResourcePackManager, and has an optional Unicode fallback.
- **Folia ready:** game mutations, clocks, commands, dialog sends, and pack delivery use
  Folia-safe scheduling.
- **Configurable:** tune sounds, expiry timers, board behavior, labels, and messages.

## See it in game

<p align="center">
  <img src="https://castled.codes/assets/chess-dialog.png" alt="A timed Chess match in Minecraft's native dialog UI" width="353">
</p>

## Requirements

- **Java:** 21
- **Server:** Paper 1.21.11 or Folia based on the same API
- **Optional:** ResourcePackManager

This plugin requires Paper's native Dialog API and does not run on a standard Spigot server. The
chess engine and the board pack are included in `Chess.jar`; ResourcePackManager is not required.

## Getting started

1. Put `Chess.jar` in the server's `plugins` folder and restart.
2. With ResourcePackManager installed, Chess registers its pack automatically.
3. Without ResourcePackManager, host `plugins/Chess/resourcepack.zip` and set the public URL at
   `resource-pack.url` in `plugins/Chess/settings.yml`.
4. Have one player run `/chess duel <player> <time>` and the other run
   `/chess accept <player>`.

Set `ui.dialog.use-glyphs: false` for standard Unicode pieces without the custom textures. Set
`resource-pack.use-resourcepack: false` when another system will merge or distribute the pack.

## Commands

| Command | What it does |
| --- | --- |
| `/chess duel <player> <time>` | Send a timed duel request. |
| `/chess accept <player>` | Accept a request from that player. |
| `/chess decline <player>` | Decline a request from that player. |
| `/chess open` | Reopen your active board. |
| `/chess help` | Show command help. |

Time modes: `1`, `1|1`, `2|1`, `3`, `3|2`, `5`, `5|2`, `5|5`, `10`, `10|5`, `15|10`, `30`,
`60`, `120`, `180`, `240`, and `300`. In increment modes, `5|2` means five minutes plus two
seconds after each move.

All players can use Chess; version 1.0.0 has no permission nodes.

## Support

- [GitHub repository](https://github.com/castledking/Chess)
- [Issue tracker](https://github.com/castledking/Chess/issues)
- [Discord community](https://discord.gg/D6CeVTtJpF)
