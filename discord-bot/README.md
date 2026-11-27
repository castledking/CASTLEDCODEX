# Release notifications

The shared updates message shows one download picker with each project's icon, name and latest
announced version. A `**Latest release:** [icon] <project> <version>` line shows the newest announcement by publication
time. Selecting a project returns a private Download button. Discord select options cannot
open URLs directly, so the button is required. The Subscribe button manages DM subscriptions separately.

Downloads prefer Modrinth's **Versions** tab, skipping the project description and documentation. Axion
uses its own downloads page. CMB Paperized uses GitHub releases because its configured Modrinth project
currently returns 404. Spigot links are excluded. Unannounced projects show **No release yet**.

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
