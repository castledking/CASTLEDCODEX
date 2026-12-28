SugarTab companion 1.2.0

**For server owners.** Use one `sugartab-1.2.0+bukkit.jar` on Bukkit, Spigot or Paper. Replace the previous companion in `plugins` and restart the server. Use Java 8 or the newer Java version your server requires. Players keep [SugarTab 1.0.1](https://modrinth.com/mod/sugartab/versions) for their loader.

- **Minecraft 1.13–26.4.1** now supports older SugarTab clients joining through a translator such as ViaVersion with ViaBackwards. The companion sends the commands visible to each player, including aliases, descriptions and usage hints when available. The list updates when permissions change. Modern clients keep Minecraft’s own menu.
- **Minecraft 1.3.2–1.12.2** keeps automatic completion. Operators can check enhanced connections with `/stsync` on these and newer servers.
- **Beta 1.7.3–1.2.5** keeps `/stsync 1` and `/stsync 2`. Existing command lists still work. Early CraftBukkit 1.3.1 lacks plugin Tab support. Use 1.3.2 for those clients.

The translator must forward `sugartab:v1`. For example, connect a 1.12.2 client to Paper 26.4.1 with ViaVersion and ViaBackwards. For 1.8.9, add ViaRewind. Sugarcane builds with native SugarTab support already handle these messages.

[Server setup](https://github.com/castledking/SugarTab/wiki/Server-Plugin) · [Compatibility and tests](https://github.com/castledking/SugarTab/blob/main/docs/compatibility.md#the-companion-plugin)
