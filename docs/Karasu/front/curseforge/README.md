![Karasu](https://repository-images.githubusercontent.com/1365630070/a55aec66-ac3b-40f5-acf2-496150f7af8f)

## <p style="text-align: center;">Turns you into a crow — inspired by Itachi</p>

<p style="text-align: center;">
  <a href="https://castled.codes/sugarcane/"><img alt="Try Sugarcane" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/sugarcane.png"></a>
  <a href="https://github.com/castledking/Karasu#commands"><img alt="Read the Wiki" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/wiki.png"></a>
  <a href="https://discord.gg/D6CeVTtJpF"><img alt="Chat with us on Discord" src="https://raw.githubusercontent.com/castledking/CASTLEDCODEX/main/docs/assets/buttons/discord.png"></a>
  <br>
  <a href="https://github.com/castledking/Karasu">Source code</a> · <a href="https://github.com/castledking/Karasu/issues">Report an issue</a>
</p>

Walk, sprint, sneak and fly as a crow. Every time you teleport, the crowd that scatters arrives as crows instead of a puff of particles.

Works on Paper, Spigot, Purpur, Folia and Bukkit.

***

## Key Features

*   **Full crow morph** with walking, sprinting, sneaking and flying states.
*   **Teleport swarms** of crows on every teleport, flying a curved path out of the arrival point so it reads as a flock rather than a spray.
*   **Self view** to see your own crow in third person, with your real body hidden so only the crow shows.
*   **Hide your own gear** while morphed, so held items and armour do not float around the crow in third person. Needs packetevents; the items themselves are untouched.
*   **Tune the swarm** — crow count, how far it scatters, and a minimum teleport distance so stepping across a chunk border stays quiet.
*   **Per-player commands** under `/karasu`, including `/karasu reload` and `/karasu debug` for checking which model engine is active.

## Model engines

Karasu draws the crow through whichever model engine you have. All of them are optional.

*   **BetterModel** is used automatically when installed, and is the recommended option. It is the engine that currently targets the newest Minecraft versions.
*   **ModelEngine** is the fallback for older setups.
*   **Vanilla** needs no model plugin at all. The crow becomes a bat, with no resource pack involved. With [LibsDisguises](https://www.curseforge.com/minecraft/bukkit-plugins/libsdisguises) installed it is a real client-side disguise, so damage, targeting and the tab list all behave normally. Without it, Karasu spawns a real bat and hides you: cosmetic only, and that bat can be attacked separately from you, so Karasu warns you at startup.

Set the engine with `model-engine` in `config.yml`. The default, `auto`, prefers BetterModel and falls back to ModelEngine.

## Crow models

BetterModel loads models from its own directory, so the models ship as a separate archive rather than inside the plugin jar.

1. Download `Karasu-models-<version>.zip` from the [GitHub releases](https://github.com/castledking/Karasu/releases) or from [castled.codes](https://castled.codes/karasu/dl/).
2. Unpack it into `plugins/BetterModel/models/`.

Both a perched and a flying crow are included. Restart the server, or reload BetterModel, afterwards.

## Requirements

*   Minecraft 1.21.4 or newer. 1.21.9 or newer for the departure mannequin, which is a 1.21.9 entity; below that the crows burst immediately instead of pausing first, and nothing else changes.
*   Java 25.
*   A model engine, if you want the authored crow. Otherwise set `model-engine: vanilla`.

## Support

*   [GitHub Issues](https://github.com/castledking/Karasu/issues) - Report problems and bugs here. Check if someone else reported yours first.
*   [Discord Community](https://discord.gg/D6CeVTtJpF) - Questions and support.
