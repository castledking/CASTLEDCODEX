# Release notifications

The shared updates message shows one download picker with each project's icon, name and latest
announced version. A `**Latest release:** [icon] <project> <version>` line shows the newest announcement by publication
time. Selecting a project returns a private Download button. Discord select options cannot
open URLs directly, so the button is required. The Subscribe button manages DM subscriptions separately.

The download picker sends Axion users to the combined Codeberg release and CMB users to
MC Foundry. The `!axion` command includes separate MC Foundry links for the clients and Paper,
and `!cmb` includes Hangar. Other projects with Modrinth listings link to the **Versions** tab.
Spigot links are excluded. Unannounced projects show **No release yet**.

Project configuration lives in `projects.json`. Icons are application-owned Discord emojis, so they don't
need guild emoji slots or the Use External Emojis permission. Shared custom emoji ID tags are stored as
convenient placeholders in `src/emoji-placeholders.js` (e.g. `:cmb:`, `:github:`) and are resolved to
real `<:name:id>` tags when building the updates pinned channel embed.

A project numbered by build rather than by version sets `version_format`, for example
`"Build {version}"` for Sugarcane; everywhere else versions show as `v<version>`.

To create or recover icon IDs, run from this directory with the bot's existing `.env`:

```sh
npm run sync-icons
```

The script reuses existing emoji names and saves their IDs to `projects.json`. `emoji_image_url` can
provide a smaller published icon when the avatar exceeds Discord's 256 KiB limit. A Unicode `emoji`
without an ID stays a Unicode icon. Commit updated IDs and redeploy the service.

```sh
npm test
docker compose up -d --build
```

Startup refreshes the existing shared message without pinging its role. Pinning requires the bot's
**Pin Messages** permission in the updates channel. Message refreshes do not create release events or DMs.

After changing slash command definitions, run `docker compose exec -T release-bot npm run setup`.
Members can use `/xp`, `/follow`, and `/ticket` in the server or in a DM with the bot. In DMs, the bot
uses `GUILD_ID` to verify membership and find the member's server progress, Updates role, or tickets.
Use `/follow project:<project>` to get release DMs for that project.

`/subs` and `/prunetickets` run in server channels and are hidden from regular members by default. In **Server Settings →
Integrations → CASTLED CODEX**, allow `🌿 Admin` on those two commands to show them to that role.
The bot checks `ADMIN_ROLE_ID` or Discord’s **Administrator** permission when the commands run.

## Ticket system

A ticket panel embed is posted (and kept up to date) on startup in the panel channel
(`TICKET_PANEL_CHANNEL_ID`, default `1577266733822115840`): a **blue** embed titled **Create a ticket!**
with `assets/logo.png` as a thumbnail, the explanation copy, and a **📩 Open Ticket** button. `logo.png` is
attached to the message and referenced as `attachment://logo.png`.

Flow when a member clicks **Open Ticket** (all dialog steps are ephemeral):

1. **Pick from one dropdown** — a single select menu listing every project in `projects.json`, plus
   **New Project** and **Other** entries in the same list (no separate buttons, no repeated per-option
   text).
2. **Brief details** — choosing anything opens a modal with a **paragraph** (big text box) input and the
   prompt **"Briefly explain your bug, feature suggestion, question or other inquiry"**; **Submit** and
   **Cancel** (left). There's no separate bug/feature/support picker.

A **private** text channel `ticket-<discordname>` (sanitized; numbered if a name is taken) is created in
category `TICKET_CATEGORY_ID` (default `1577264674347687936`, `🎫 Tickets`): `@everyone` can't see it; the member and
the support team role can. The bot pings **`@support`** (`TICKET_SUPPORT_ROLE_ID`, default
`1399830979266351145`) once in the new channel (no extra label text) and posts a blue embed with **Member, Project, and
Brief details**. The bot needs **Manage Channels** in the category. Tickets are persisted in SQLite
(`tickets` table).

Slash commands:

- **`/ticket`** — any member, in a server channel or bot DM: opens the **"What project is this ticket about?"**
  dropdown and modal. The bot returns a link to the private ticket channel.
- **`/prunetickets`** — **admins only**: first shows an
  ephemeral **confirmation** (**Confirm Prune** / **Cancel**); on confirm it **deletes channels inside the
  archive category** `TICKET_ARCHIVE_CATEGORY_ID` (`1577285091959373895`, `archive-tickets`) **that are
  actual tickets** (recorded in the `tickets` table), **not** the category itself and **not** unrelated
  channels someone moved in; reports deleted/failed counts; re-checks admin access on confirm. Requires the bot's
  **Manage Channels** in those channels. Registered via `npm run setup`.

Ticket buttons:

- **Close** and **Close With Reason** — for **staff and members alike**. Close asks for a confirmation
  (**Close Ticket** / **Cancel**); Close With Reason opens a modal for a required **Reason** first, then
  the same confirmation. **Close With Reason**'s reason is saved and shown on the transcript.
- **Claim** — **support team only** (`TICKET_SUPPORT_ROLE_ID`); others get an ephemeral error. Claiming
  marks the ticket **Claimed by …** on the embed.

On close:

- Ticket buttons are removed from the ticket message; status is recorded.
- The channel is **not deleted**; it's moved to the **archive** category `TICKET_ARCHIVE_CATEGORY_ID`
  (default `1577285091959373895`, `archive-tickets`); other permissions kept, but the **member's access is
  removed** (`ViewChannel`/`SendMessages` denied for the ticket member; support team keeps access).
- After creating, the member gets an ephemeral `Your ticket was created: <#…>` (channel mentioned once).
- The **transcript embed** has emoji field names.
- A **transcript embed** (ticket details only — project, member, brief details, claimed by, times,
  closed by, close reason; **not message history**) is posted in the transcripts channel
  (`TICKET_TRANSCRIPTS_CHANNEL_ID`, default `1577269701124300870`) with **no buttons and no mentions**
  (the support team is never pinged).
- The same transcript is **DM'd** to the member who closed it and the member who opened the ticket, or
  just the member if they closed it themselves; the support team isn't pinged. The DM has a **Dismiss**
  button (DM only; it removes the DM). There is **no View Online Transcript button, no Edit Reason, and
  no button on the transcripts-channel message**.

## Server age roles

`server-age-roles.md` configures a server-age automatic role manager. Each line maps a Discord role
ID to the time a member must have been in the server to earn it:

```
1399831733146489103 - Seed, new member
1577204778423947436 - Sprout, 1 week
1577204932006641734 - Sapling, 1 month
1577205042463776878 - Clover, 3 months
1577205137330675803 - Blossom, 6 months
1577205225675296859 - Sunflower, 1 year
1577205306050617344 - Evergreen, 2 years
```

Durations understand `new member`, `N day(s)`, `N week(s)`, `N month(s)`, `N year(s)` (months and
years are calendar-aware; boundaries are inclusive). Headings, blank lines, comments and junk lines
are ignored. The bot re-reads the file on every sweep, so edits take effect without restarting.

On startup — including after a rebuild/redeploy (`docker compose up -d --build`) — the bot fetches
**every member** and reconciles their roles against `joinedAt`: each member gets the single highest
appropriate role, stale roles from the same list are removed, and roles not listed are never touched.
Bots are skipped. New members are reconciled on join, and a periodic re-sweep promotes members as
they age. `SERVER_AGE_ROLES_SWEEP_INTERVAL_MS` sets the re-sweep interval (default 1 hour; `0`
disables). `GUILD_ID` scopes sweeps to one guild; otherwise every guild the bot is in is swept.
`SERVER_AGE_ROLES_PATH` overrides the config file location.

The bot needs **Manage Roles**, its own role must sit **above** the server-age roles, and the
**Server Members** intent must be enabled (it already is). Per-member failures are logged and never
abort the sweep, and stale roles are only removed after the appropriate role is in place.

Manual one-shot reconciliation (same logic, exits when done):

```sh
npm run sync-server-age-roles
```

## Activity XP + roles

`activity-roles.md` configures an **XP system where members earn roles for chatting**, and feeds the
`/xp` command. Fifteen activity roles (`<roleId> - <name>`) are paired in order with an XP-threshold
table (emoji, required XP, ~messages); roles are assigned **highest earned tier only** (stale
activity roles from the list are removed, other roles untouched).

**Earning XP** (rules from `activity-roles.md`): random **15–25 XP per eligible message**; **60s
cooldown** per member; **minimum 5 characters**; **no XP for duplicate messages, bot commands
(`/…`, `!…`), bots/webhooks, DMs, or bot/spam channels** (`XP_EXCLUDED_CHANNELS`, comma-separated);
**no XP decay**. Optional staff-awarded bonus XP is not implemented. XP is persisted in SQLite
(`xp_users`, per guild + user). Recommended curve `XP(L)=50L²+100L` is exposed as
`xpForLevel`/`levelFromXp`. `XP_MIN_PER_MESSAGE` / `XP_MAX_PER_MESSAGE` / `XP_COOLDOWN_MS` /
`XP_MIN_MESSAGE_LENGTH` env knobs; `ACTIVITY_ROLES_PATH` overrides the config location.

On chat, XP is awarded and the member's activity role is reconciled; **on join, a new member is
immediately given the baseline `New member` activity role `1577209429517013062`** (0 XP → first tier; rejoining
members are synced to stored XP); on startup/rebuild, activity
roles are reconciled from stored XP. The bot needs **Manage Roles** with its role above the
activity roles.

The bot privately DMs members when their chat XP earns a higher activity role. Activity and seniority
promotions are recorded in the ticket transcript channel (`TICKET_TRANSCRIPTS_CHANNEL_ID`). Initial
baseline roles do not count as promotions.

### `/xp` command

Anyone can run `/xp` to see their own progress or `/xp user:<member>` to look up another member.
Replies are private. Output is a **green Discord embed** (author + avatar, total-XP/level footer)
with a green **`🟩`/`⬜` progress bar**. Structure:

```
Community Seniority
<emoji> <CurrentTier> 🟩🟩🟩⬜⬜… <emoji> <NextTier>
<amount> more days to reach the next level

Community Activity
<emoji> 🟩🟩🟩⬜⬜… <emoji>
<amount> more xp to reach the next level
```

- **Community Seniority** = server age. Current + next `server-age-roles.md` tier, next-tier emoji,
  days until next tier; bar shows progress within the tier; no emoji/rank repeated on the second
  line. Age emojis (`SERVER_AGE_EMOJIS`):
  🌰 New Member · 🌱 1 Week · 🌿 1 Month · ☘️ 3 Months · 🌷 6 Months · 🌻 1 Year · 🌳 2 Years ·
  🪷 3 Years · 🍁 4 Years · 🌸 5 Years · 🍄 6 Years · 🌲 7 Years · 🌟 8 Years (paired by order;
  tier names come from `server-age-roles.md`, e.g. Seed/Sprout/…).
- **Community Activity** = XP. Current + next activity emoji, XP until the next level; activity
  roles have no rank name. Activity emojis: 🌑 🌒 🌓 🌔 🌕 ☄️ 🌙 ⭐ 🪐 ☀️ 💫 🌠 🌌 ✨ 🔮.

Plain-text variants are still available via `buildXpMessage`. `activity-roles.md` is shipped in the Docker image.
