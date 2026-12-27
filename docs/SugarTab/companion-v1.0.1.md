SugarTab companion 1.0.1

**This is a plugin for Beta 1.7.3 servers. Players don't need it.** They need the file for their loader, from version 1.0.0.

It tells players with SugarTab which commands your plugins have. Put it in the `plugins` folder of a server with Project Poseidon, UberBukkit or CraftBukkit b1092 and start the server. Players type `/stsync 1` to get the list once, or `/stsync 2` to keep it up to date for a minute.

- Commands with a permission of their own are now listed right away, for the players who have that permission. Before, you had to turn this on with `auto`.
- Most plugins of that time check their permissions themselves and tell the server nothing about it. The first start now writes a line for each of their commands into `plugins/SugarTabBeta/commands.txt`. Remove the `#` in front of the ones that players may see, and restart.
- Servers with many commands get their whole list, up to 256 names. It used to stop after 16 lines of chat, which left out commands late in the alphabet, such as `/warp`.

If you had 1.0.0, your `commands.txt` stays as it is. To get the new one, delete it and restart. To only turn on the first point, change `# auto` to `auto`.
