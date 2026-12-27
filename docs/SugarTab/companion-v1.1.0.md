SugarTab companion 1.1.0

**For server owners.** Put `sugartab-1.1.0+bukkit.jar` in the server's `plugins` folder and restart with Java 8 or newer. This one jar works on the listed CraftBukkit, Spigot and Paper versions. Players use [SugarTab 1.0.1](https://github.com/castledking/SugarTab/releases/tag/v1.0.1) for their loader.

- **1.3.2 through 1.12.2** now send descriptions, usage hints and permission updates. Players can open the list with `/`. The plugin uses the server's own Tab answers and respects commands hidden by plugins. Operators can check the connection with `/stsync`.
- **Beta 1.7.3 through 1.2.5** can share command names. Type `/stsync 1` to request them once, or `/stsync 2` to follow permission changes for a minute. The list can include built-in commands such as `/give` when the server registers their permissions.
- **Modern clients** can use both modes through ViaFabricPlus or ViaNeoForgePlus. Players without SugarTab can join as usual.

Upgrading from 1.0.x? Remove the old jar first. The plugin copies `plugins/SugarTabBeta/commands.txt` to `plugins/SugarTab/commands.txt` on first use on early servers. Review commands without registered permissions before making them public.

Early CraftBukkit 1.3.1 lacks plugin completion. Use 1.3.2 for those clients. From 1.13 on, Minecraft supplies its own command list.

[Setup guide](https://github.com/castledking/SugarTab/tree/main/beta-server) · [Tested servers](https://github.com/castledking/SugarTab/blob/main/docs/compatibility.md#the-companion-plugin)
