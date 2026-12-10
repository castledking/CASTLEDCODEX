import assert from 'node:assert/strict';
import test from 'node:test';
import { Colors } from 'discord.js';
import { projects } from '../src/config.js';

process.env.DATABASE_PATH = ':memory:';
const { stmts, db } = await import('../src/db.js');
const {
  TICKET_PANEL_CHANNEL_ID,
  TICKET_CATEGORY_ID,
  TICKET_SUPPORT_ROLE_ID,
  TICKET_TRANSCRIPTS_CHANNEL_ID,
  LOGO_NAME,
  buildTicketPanel,
  buildProjectMessage,
  buildTicketEmbed,
  buildTicketComponents,
  buildTranscriptEmbed,
  sanitizeChannelName,
  resolveProject,
  handleTicketInteraction,
} = await import('../src/tickets.js');

// --- Constants match the requested community IDs ---

test('ticket channel, category, support role and transcripts IDs match the request', () => {
  assert.equal(TICKET_PANEL_CHANNEL_ID, '1577266733822115840');
  assert.equal(TICKET_CATEGORY_ID, '1577264674347687936');
  assert.equal(TICKET_SUPPORT_ROLE_ID, '1399830979266351145');
  assert.equal(TICKET_TRANSCRIPTS_CHANNEL_ID, '1577269701124300870');
});

// --- Panel ---

test('panel embed: title, description, blue color, logo.png attachment, Open Ticket button', () => {
  const panel = buildTicketPanel(true);
  const embed = panel.embeds[0].toJSON();

  assert.equal(embed.title, 'Create a ticket!');
  assert.match(embed.description, /You can pick a specific project to report a bug, ask for support or suggest a feature or a new project idea\./);
  assert.match(embed.description, /Click the button below to create a private ticket/);
  assert.equal(embed.color, Colors.Blue);
  assert.equal(embed.thumbnail.url, `attachment://${LOGO_NAME}`);

  const button = panel.components[0].toJSON().components[0];
  assert.equal(button.label, 'Open Ticket');
  assert.equal(button.custom_id, 'ticket:open');
  assert.equal(button.style, 1); // Primary

  assert.equal(panel.files.length, 1);
  assert.equal(panel.files[0].name, 'logo.png');
});

test('panel still builds without a logo file', () => {
  const panel = buildTicketPanel(false);
  const embed = panel.embeds[0].toJSON();
  assert.equal(embed.thumbnail, undefined);
  assert.equal(panel.files, undefined);
});

// --- Creation dialog ---

test('single dropdown lists every project plus New Project and Other; no extra buttons; no repeated per-option text', () => {
  const message = buildProjectMessage();
  // Only one row, containing only the select menu.
  assert.equal(message.components.length, 1);
  const menu = message.components[0].toJSON().components[0];

  assert.equal(menu.custom_id, 'ticket:project');
  assert.equal(menu.options.length, Object.keys(projects).length + 2);

  const projectOptions = menu.options.slice(0, Object.keys(projects).length);
  const labels = projectOptions.map(o => o.label).sort();
  assert.deepEqual(labels, Object.values(projects).map(p => p.name).sort());

  // New Project + Other are in the dropdown itself.
  assert.deepEqual(menu.options.slice(-2).map(o => o.label), ['New Project', 'Other']);
  assert.deepEqual(menu.options.slice(-2).map(o => o.value), ['new-project', 'other']);

  // No per-option description repeating "report a bug / ask for support / suggest a feature".
  for (const option of menu.options) {
    assert.equal(option.description, undefined);
  }
});

test('no bug/feature/support type buttons', () => {
  const json = JSON.stringify(buildProjectMessage());
  assert.equal(json.includes('Report a Bug'), false);
  assert.equal(json.includes('Suggest a Feature'), false);
  assert.equal(json.includes('Need Support'), false);
});

test('resolveProject handles projects, New Project and Other', () => {
  assert.deepEqual(resolveProject('allium'), { id: 'allium', label: 'Allium' });
  assert.deepEqual(resolveProject('new-project'), { id: 'new-project', label: 'New Project' });
  assert.deepEqual(resolveProject('other'), { id: 'other', label: 'Other' });
  assert.equal(resolveProject('nope'), null);
});

// --- Channel names ---

test('ticket channel name is ticket-<discordname>, sanitized', () => {
  assert.equal(sanitizeChannelName('Castled'), 'castled');
  assert.equal(sanitizeChannelName('some.user_name'), 'some-user_name');
  assert.equal(sanitizeChannelName('weird name!@#'), 'weird-name');
  assert.equal(sanitizeChannelName(''), 'user');
  assert.ok(`ticket-${sanitizeChannelName('PlayerOne')}` === 'ticket-playerone');
});

// --- Ticket embed / buttons ---

function sampleTicket(overrides = {}) {
  return {
    channel_id: 'c1',
    channel_name: 'ticket-playerone',
    guild_id: 'g1',
    message_id: 'm1',
    user_id: 'u1',
    username: 'playerone',
    project: 'allium',
    project_label: 'Allium',
    type: 'Bug',
    type_label: 'Report a Bug',
    details: 'Crash when joining with a null item in my inventory.',
    status: 'open',
    claimed_by: null,
    claimed_by_name: null,
    created_at: new Date().toISOString(),
    closed_at: null,
    closed_by: null,
    closed_by_name: null,
    close_reason: null,
    ...overrides,
  };
}

test('ticket message shows the details the user put in', () => {
  const embed = buildTicketEmbed(sampleTicket()).toJSON();
  const fields = Object.fromEntries(embed.fields.map(f => [f.name, f.value]));

  assert.match(fields.Member, /<@u1>/);
  assert.equal(fields.Project, 'Allium');
  assert.equal(fields.Type, undefined);
  assert.equal(fields['Brief details'], 'Crash when joining with a null item in my inventory.');
  assert.equal(embed.color, Colors.Blue);
});

test('ticket buttons: Close + Close With Reason for everyone, Claim renders; removed when closed', () => {
  const open = buildTicketComponents(sampleTicket())[0].toJSON().components;
  assert.deepEqual(open.map(b => b.label), ['Close', 'Close With Reason', 'Claim']);
  assert.deepEqual(open.map(b => b.custom_id), ['ticket:close', 'ticket:close-reason', 'ticket:claim']);

  assert.deepEqual(buildTicketComponents(sampleTicket({ status: 'closed' })), []);
});

test('claimed ticket shows who claimed it', () => {
  const embed = buildTicketEmbed(sampleTicket({ claimed_by: 's1', claimed_by_name: 'staff' })).toJSON();
  const fields = Object.fromEntries(embed.fields.map(f => [f.name, f.value]));
  assert.match(fields['Claimed by'], /staff/);
});

// --- Transcript ---

test('transcript embed carries details, not message history', () => {
  const embed = buildTranscriptEmbed(sampleTicket({
    status: 'closed',
    closed_at: new Date().toISOString(),
    closed_by: 's1',
    closed_by_name: 'staff',
    close_reason: 'fixed in next build',
  })).toJSON();
  const fields = Object.fromEntries(embed.fields.map(f => [f.name, f.value]));

  assert.match(embed.title, /Ticket Transcript/);
  // Emojis on field names:
  assert.equal(fields['#️⃣ Channel'], '#ticket-playerone');
  assert.equal(fields['🆔 Ticket ID'], 'c1');
  assert.match(fields['👤 Member'], /playerone/);
  assert.equal(fields['📁 Project'], 'Allium');
  assert.equal(fields.Type, undefined);
  assert.equal(fields['📝 Brief details'], 'Crash when joining with a null item in my inventory.');
  assert.match(fields['🛠️ Closed by'], /staff/);
  assert.equal(fields['📋 Close reason'], 'fixed in next build');
  // some emoji present somewhere:
  assert.ok(embed.title.startsWith('📄') || Object.keys(fields).some(k => /\p{Emoji}/u.test(k)));
  // No message history attached.
  assert.equal(embed.fields.some(f => /history/i.test(f.name)), false);
});

// --- Claim permission ---

function claimInteraction({ hasRole, edited = {} }) {
  return {
    customId: 'ticket:claim',
    user: { id: 's1', username: 'staff' },
    member: { roles: { cache: new Map(hasRole ? [[TICKET_SUPPORT_ROLE_ID, {}]] : []) } },
    guild: { id: 'g1', members: { fetch: async () => null } },
    channelId: 'c1',
    isButton: () => true,
    isStringSelectMenu: () => false,
    isModalSubmit: () => false,
    message: { edit: async payload => { edited.payload = payload; } },
    reply: async () => {},
    followUp: async () => {},
  };
}

test('claim requires the support team role', async () => {
  db.exec('DELETE FROM tickets');
  stmts.insertTicket.run({
    channel_id: 'c1', channel_name: 'ticket-playerone', guild_id: 'g1',
    user_id: 'u1', username: 'playerone', project: 'allium', project_label: 'Allium',
    type: 'Bug', type_label: 'Report a Bug', details: 'x', created_at: new Date().toISOString(),
  });

  // Non-staff cannot claim.
  const replies = [];
  const rejected = claimInteraction({ hasRole: false });
  rejected.reply = async payload => { replies.push(payload); };
  await handleTicketInteraction(rejected);
  assert.equal(stmts.getTicket.get('c1').claimed_by, null);
  assert.ok(replies.some(r => /only the support team/i.test(r.content)));

  // Support team member can claim.
  const edited = {};
  const accepted = claimInteraction({ hasRole: true, edited });
  await handleTicketInteraction(accepted);
  const ticket = stmts.getTicket.get('c1');
  assert.equal(ticket.claimed_by, 's1');
  assert.equal(ticket.claimed_by_name, 'staff');
  assert.ok(edited.payload, 'ticket message updated');
});

test('close works for both staff and players (no role gate on close)', async () => {
  db.exec('DELETE FROM tickets');
  stmts.insertTicket.run({
    channel_id: 'c1', channel_name: 'ticket-playerone', guild_id: 'g1',
    user_id: 'u1', username: 'playerone', project: 'allium', project_label: 'Allium',
    type: 'Support', type_label: 'Need Support', details: 'x', created_at: new Date().toISOString(),
  });

  const replies = [];
  await handleTicketInteraction({
    customId: 'ticket:close',
    user: { id: 'u1', username: 'playerone' }, // plain member, no support role
    member: { roles: { cache: new Map() } },
    guild: { id: 'g1', members: { fetch: async () => null } },
    channelId: 'c1',
    isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false,
    reply: async payload => { replies.push(payload); },
    followUp: async () => {},
  });

  assert.equal(replies.length, 1);
  assert.match(replies[0].content, /Are you sure you want to close this ticket\?/);
  const confirm = replies[0].components[0].toJSON().components;
  assert.deepEqual(confirm.map(b => b.label), ['Close Ticket', 'Cancel']);
  assert.deepEqual(confirm.map(b => b.custom_id), ['ticket:close-confirm', 'ticket:close-cancel']);
});

// --- Closing ---

test('closeTicket marks closed, posts transcript once, DMs closer + member, no support ping', async () => {
  db.exec('DELETE FROM tickets');
  stmts.insertTicket.run({
    channel_id: 'c1', channel_name: 'ticket-playerone', guild_id: 'g1',
    user_id: 'u1', username: 'playerone', project: 'allium', project_label: 'Allium',
    type: 'Bug', type_label: 'Report a Bug', details: 'details', created_at: new Date().toISOString(),
  });
  stmts.setTicketMessage.run('m1', 'c1');

  const sentChannels = [];
  const dms = [];
  const edited = [];

  const transcriptsChannel = { isTextBased: () => true, send: async p => { sentChannels.push(p); } };
  const ticketChannel = {
    isTextBased: () => true,
    messages: { fetch: async () => ({ edit: async p => { edited.push(p); } }) },
  };
  const client = {
    channels: { fetch: async id => (id === TICKET_TRANSCRIPTS_CHANNEL_ID ? transcriptsChannel : ticketChannel) },
    users: { fetch: async id => ({ id, send: async p => { dms.push({ id, p }); } }) },
  };

  const { closeTicket } = await import('../src/tickets.js');
  const ticket = stmts.getTicket.get('c1');
  await closeTicket(client, ticket, { id: 's1', username: 'staff' }, 'fixed in next build');

  const stored = stmts.getTicket.get('c1');
  assert.equal(stored.status, 'closed');
  assert.equal(stored.closed_by, 's1');
  assert.equal(stored.closed_by_name, 'staff');
  assert.equal(stored.close_reason, 'fixed in next build');
  assert.ok(stored.closed_at);

  // Ticket message closed + buttons removed.
  assert.equal(edited.length, 1);
  assert.deepEqual(edited[0].components, []);

  // Transcript in transcripts channel: no components, no mentions at all.
  assert.equal(sentChannels.length, 1);
  assert.equal(sentChannels[0].components, undefined);
  assert.deepEqual(sentChannels[0].allowedMentions, { parse: [] });

  // DM staff member who closed + member; no support-role ping; Dismiss only on DMs.
  assert.deepEqual(dms.map(d => d.id).sort(), ['s1', 'u1']);
  for (const dm of dms) {
    assert.deepEqual(dm.p.allowedMentions, { parse: [] });
    const buttons = dm.p.components[0].toJSON().components;
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0].label, 'Dismiss');
    assert.equal(buttons[0].custom_id, 'ticket:dismiss');
    // No support team ping anywhere in the DM.
    assert.equal(JSON.stringify(dm.p).includes(TICKET_SUPPORT_ROLE_ID), false);
  }
  // No support team ping in transcript either.
  assert.equal(JSON.stringify(sentChannels[0]).includes(TICKET_SUPPORT_ROLE_ID), false);
});

test('member who closed their own ticket is DMed once', async () => {
  db.exec('DELETE FROM tickets');
  stmts.insertTicket.run({
    channel_id: 'c1', channel_name: 'ticket-playerone', guild_id: 'g1',
    user_id: 'u1', username: 'playerone', project: 'allium', project_label: 'Allium',
    type: 'Support', type_label: 'Need Support', details: 'x', created_at: new Date().toISOString(),
  });

  const dms = [];
  const client = {
    channels: { fetch: async () => ({ isTextBased: () => true, send: async () => {}, messages: { fetch: async () => null } }) },
    users: { fetch: async id => ({ id, send: async p => { dms.push({ id, p }); } }) },
  };

  const { closeTicket } = await import('../src/tickets.js');
  await closeTicket(client, stmts.getTicket.get('c1'), { id: 'u1', username: 'playerone' }, null);
  assert.deepEqual(dms.map(d => d.id), ['u1']);
});

test('dismiss button only dismisses DMs', async () => {
  const deleted = [];
  await handleTicketInteraction({
    customId: 'ticket:dismiss',
    user: { id: 'u1' }, guild: null, channelId: 'dm1',
    isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false,
    deferUpdate: async () => {},
    message: { delete: async () => { deleted.push(true); } },
    reply: async () => {},
    followUp: async () => {},
  });
  assert.equal(deleted.length, 1);
});

test('selecting a project opens the details modal directly (no type step)', async () => {
  let modal;
  await handleTicketInteraction({
    customId: 'ticket:project',
    user: { id: 'u1', username: 'playerone' },
    values: ['allium'],
    isButton: () => false, isStringSelectMenu: () => true, isModalSubmit: () => false,
    showModal: async (m) => { modal = m; },
    update: () => { throw new Error('should not update channel message'); },
    reply: async () => {}, followUp: async () => {},
  });

  const json = modal.toJSON();
  assert.equal(json.custom_id, 'ticket:create');
  assert.equal(json.components.length, 1); // one action row

  const input = json.components[0].components[0];
  assert.equal(input.type, 4); // text input
  assert.equal(input.style, 2); // Paragraph -> big text box
  assert.equal(input.custom_id, 'details');
  assert.equal(input.required, true);
  assert.ok(input.label.length <= 45); // Discord label cap
  // Exact prompt text:
  assert.equal(input.description, 'Briefly explain your bug, feature suggestion, question or other inquiry');

  // No "what kind of ticket" / bug-vs-feature-vs-support step remains.
  const serialized = JSON.stringify(json);
  assert.equal(serialized.includes('Report a Bug'), false);
  assert.equal(serialized.includes('Suggest a Feature'), false);
  assert.equal(serialized.includes('Need Support'), false);
  assert.equal(serialized.includes('ticket:type'), false);
});

test('New Project and Other dropdown entries open the modal too', async () => {
  for (const value of ['new-project', 'other']) {
    let modal;
    await handleTicketInteraction({
      customId: 'ticket:project',
      user: { id: 'u1', username: 'playerone' },
      values: [value],
      isButton: () => false, isStringSelectMenu: () => true, isModalSubmit: () => false,
      showModal: async (m) => { modal = m; },
      reply: async () => {}, followUp: async () => {},
    });
    assert.ok(modal, `${value} opened modal`);
    assert.equal(modal.toJSON().custom_id, 'ticket:create');
  }
});

test('resolveTicketCategory uses TICKET_CATEGORY_ID only if it is a real category in this guild', async () => {
  const { resolveTicketCategory, TICKET_CATEGORY_ID } = await import('../src/tickets.js');

  // Valid category in this guild -> used.
  const validGuild = {
    id: 'g1',
    channels: {
      fetch: async () => null,
      cache: new Map([[TICKET_CATEGORY_ID, { id: TICKET_CATEGORY_ID, type: 4, guildId: 'g1' }]]),
    },
  };
  assert.equal(await resolveTicketCategory(validGuild), TICKET_CATEGORY_ID);

  // Unknown / inaccessible category id -> null (caller creates channel without a parent).
  const missingGuild = { id: 'g1', channels: { fetch: async () => null, cache: new Map() } };
  assert.equal(await resolveTicketCategory(missingGuild), null);

  // Present in cache but not a category -> null.
  const notCategory = { id: 'g1', channels: { fetch: async () => null, cache: new Map([[TICKET_CATEGORY_ID, { id: TICKET_CATEGORY_ID, type: 0, guildId: 'g1' }]]) } };
  assert.equal(await resolveTicketCategory(notCategory), null);

  // Category in a different guild -> null.
  const otherGuild = { id: 'g1', channels: { fetch: async () => null, cache: new Map([[TICKET_CATEGORY_ID, { id: TICKET_CATEGORY_ID, type: 4, guildId: 'OTHER' }]]) } };
  assert.equal(await resolveTicketCategory(otherGuild), null);

  // Not cached but a direct fetch finds a category in this guild -> used.
  const fetchOnly = { id: 'g1', channels: { cache: new Map(), fetch: async (id) => (id === TICKET_CATEGORY_ID ? { id: TICKET_CATEGORY_ID, type: 4, guildId: 'g1' } : null) } };
  assert.equal(await resolveTicketCategory(fetchOnly), TICKET_CATEGORY_ID);

  // Direct fetch rejects (403/unknown) -> null, never throws.
  const rejectFetch = { id: 'g1', channels: { cache: new Map(), fetch: async (id) => { if (id === undefined) return null; throw new Error('Missing Access'); } } };
  assert.equal(await resolveTicketCategory(rejectFetch), null);
});

test('Open Ticket button has a 📩 emoji', () => {
  const panel = buildTicketPanel(false);
  const button = panel.components[0].toJSON().components[0];
  assert.equal(button.label, 'Open Ticket');
  assert.equal(button.emoji.name, '📩');
  assert.equal(button.emoji.animated, false);
});

test('ticket-created confirmation mentions the channel once (no duplicate raw link)', async () => {
  db.exec('DELETE FROM tickets');
  const channel = { id: 'c1', name: 'ticket-playerone', isTextBased: () => true, send: async () => ({ id: 'm1' }) };
  const guild = {
    id: 'g1', roles: { everyone: { id: 'g1' } },
    members: { me: { id: 'bot1' }, fetch: async () => null },
    channels: { fetch: async () => null, cache: new Map(), some: () => false, create: async () => channel },
  };
  // real Map-based cache for resolveCategory:
  guild.channels.cache = new Map();
  guild.channels.some = undefined;

  const replies = [];
  await handleTicketInteraction({
    customId: 'ticket:create', user: { id: 'u1', username: 'playerone' }, guild, client: { guilds: { fetch: async () => guild } },
    fields: { getTextInputValue: () => 'details' },
    isButton: () => false, isStringSelectMenu: () => false, isModalSubmit: () => true,
    deferReply: async () => {}, editReply: async (p) => { replies.push(p); }, reply: async () => {}, followUp: async () => {},
  });

  assert.equal(replies.length, 1);
  assert.equal(replies[0].content, 'Your ticket was created: <#c1>');
  // exactly one channel mention, no raw discord.com link
  assert.equal((replies[0].content.match(/<#c1>/g) || []).length, 1);
  assert.equal(replies[0].content.includes('discord.com'), false);
});

test('closing a ticket does NOT delete it; moves it to the archive category', async () => {
  db.exec('DELETE FROM tickets');
  const { TICKET_ARCHIVE_CATEGORY_ID } = await import('../src/tickets.js');
  assert.equal(TICKET_ARCHIVE_CATEGORY_ID, '1577285091959373895');

  stmts.insertTicket.run({
    channel_id: 'c1', channel_name: 'ticket-playerone', guild_id: 'g1',
    user_id: 'u1', username: 'playerone', project: 'allium', project_label: 'Allium',
    type: 'inquiry', type_label: '', details: 'x', created_at: new Date().toISOString(),
  });

  let deleted = false;
  const parentCalls = [];
  const ticketChannel = {
    id: 'c1', parentId: '1577264674347687936',
    guild: {
      id: 'g1',
      channels: { fetch: async () => null, cache: new Map([['1577285091959373895', { id: '1577285091959373895', type: 4, guildId: 'g1' }]]) },
    },
    isTextBased: () => true,
    messages: { fetch: async () => null },
    setParent: async (id, opts) => { parentCalls.push({ id, opts }); },
    delete: async () => { deleted = true; },
  };
  const client = {
    channels: { fetch: async (id) => (id === TICKET_TRANSCRIPTS_CHANNEL_ID ? { isTextBased: () => true, send: async () => {} } : ticketChannel) },
    users: { fetch: async () => null },
  };

  const { closeTicket } = await import('../src/tickets.js');
  await closeTicket(client, stmts.getTicket.get('c1'), { id: 's1', username: 'staff' }, null);

  assert.equal(deleted, false, 'channel not deleted');
  assert.equal(parentCalls.length, 1);
  assert.equal(parentCalls[0].id, TICKET_ARCHIVE_CATEGORY_ID);
  assert.deepEqual(parentCalls[0].opts, { lockPermissions: false });
});

// --- Slash commands ---

test('command definitions include /ticket for members and /prunetickets for admins', async () => {
  const { commands } = await import('../src/command-definitions.js');
  const ticket = commands.find(c => c.name === 'ticket');
  const prune = commands.find(c => c.name === 'prunetickets');
  assert.ok(ticket); assert.deepEqual(ticket.contexts, [0, 1]);
  assert.ok(prune); assert.deepEqual(prune.contexts, [0]);
  assert.equal(prune.default_member_permissions, '0');
});

test('/ticket opens the project dialog for any member in any channel', async () => {
  const { handleTicketCommand } = await import('../src/tickets.js');
  const replies = [];
  const ok = await handleTicketCommand({
    isChatInputCommand: () => true, commandName: 'ticket',
    user: { id: 'u1', username: 'playerone' }, guild: { id: 'g1' }, channelId: 'any-channel',
    reply: async (p) => { replies.push(p); },
  });
  assert.equal(ok, true);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].content, 'What project is this ticket about?');
  assert.equal(replies[0].components.length, 1); // the dropdown
  assert.equal(replies[0].components[0].toJSON().components[0].custom_id, 'ticket:project');
  assert.equal(replies[0].flags, 64); // ephemeral
});

test('/prunetickets requires admin access', async () => {
  const { handleTicketCommand, TICKET_SUPPORT_ROLE_ID } = await import('../src/tickets.js');
  const { ADMIN_ROLE_ID } = await import('../src/admin-access.js');

  const replies = [];
  const denied = await handleTicketCommand({
    isChatInputCommand: () => true, commandName: 'prunetickets',
    user: { id: 's1' }, member: { roles: { cache: new Map([[TICKET_SUPPORT_ROLE_ID, {}]]) }, permissions: { has: () => false } },
    guild: { id: 'g1', members: { fetch: async () => null } }, client: {},
    reply: async (p) => { replies.push(p); },
  });
  assert.equal(denied, true);
  assert.match(replies[0].content, /Only administrators/);

  const adminReplies = [];
  await handleTicketCommand({
    isChatInputCommand: () => true, commandName: 'prunetickets',
    user: { id: 'a1' }, member: { roles: { cache: new Map([[ADMIN_ROLE_ID, {}]]) }, permissions: { has: () => false } },
    guild: { id: 'g1', members: { fetch: async () => null }, channels: { fetch: async () => null, cache: new Map() } }, client: {},
    reply: async (p) => { adminReplies.push(p); },
  });
  assert.equal(adminReplies.length, 1);
  assert.match(adminReplies[0].content, /Nothing to prune/);
});

test('/prunetickets asks for confirmation and deletes only actual tickets inside the archive category', async () => {
  const { handleTicketCommand, handleTicketInteraction, TICKET_ARCHIVE_CATEGORY_ID } = await import('../src/tickets.js');
  const { ADMIN_ROLE_ID } = await import('../src/admin-access.js');

  db.exec('DELETE FROM tickets');
  const insert = (channel_id) => stmts.insertTicket.run({
    channel_id, channel_name: channel_id, guild_id: 'g1', user_id: 'u1', username: 'playerone',
    project: 'allium', project_label: 'Allium', type: 'inquiry', type_label: '', details: 'x', created_at: new Date().toISOString(),
  });
  insert('c1'); insert('c2'); // actual tickets

  const deleted = [];
  const chan = (id, parentId) => ({ id, parentId, name: id, type: 0, delete: async () => { deleted.push(id); } });
  const cache = new Map([
    [TICKET_ARCHIVE_CATEGORY_ID, { id: TICKET_ARCHIVE_CATEGORY_ID, parentId: null, type: 4, name: 'archive-tickets', delete: async () => { deleted.push('CATEGORY'); } }],
    ['c1', chan('c1', TICKET_ARCHIVE_CATEGORY_ID)],                       // actual ticket in archive
    ['c2', chan('c2', TICKET_ARCHIVE_CATEGORY_ID)],                       // actual ticket in archive
    ['c3', chan('c3', TICKET_ARCHIVE_CATEGORY_ID)],                       // in archive but NOT a known ticket
    ['c4', chan('c4', '1577264674347687936')],                            // ticket-category-less, not in archive
  ]);
  const guild = { id: 'g1', members: { fetch: async () => null }, channels: { fetch: async () => null, cache } };
  const admin = { roles: { cache: new Map([[ADMIN_ROLE_ID, {}]]) }, permissions: { has: () => false } };

  // Step 1: /prunetickets -> ephemeral confirmation, nothing deleted yet.
  const confirmReplies = [];
  await handleTicketCommand({
    isChatInputCommand: () => true, commandName: 'prunetickets',
    user: { id: 'a1' }, member: admin, guild, client: {},
    reply: async (p) => { confirmReplies.push(p); },
  });
  assert.equal(deleted.length, 0, 'nothing deleted before confirmation');
  assert.match(confirmReplies[0].content, /\*\*2\*\*/); // 2 actual tickets
  const buttons = confirmReplies[0].components[0].toJSON().components;
  assert.deepEqual(buttons.map(b => b.label), ['Confirm Prune', 'Cancel']);
  assert.deepEqual(buttons.map(b => b.custom_id), ['ticket:prunetickets-confirm', 'ticket:prunetickets-cancel']);

  // Step 2: confirm -> delete only actual tickets in archive.
  const editReplies = [];
  await handleTicketInteraction({
    customId: 'ticket:prunetickets-confirm',
    user: { id: 'a1' }, member: admin, guild, client: {},
    isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false,
    deferUpdate: async () => {}, editReply: async (p) => { editReplies.push(p); }, reply: async () => {}, followUp: async () => {},
  });

  assert.deepEqual(deleted.sort(), ['c1', 'c2'], 'only actual tickets in archive deleted');
  assert.ok(!deleted.includes('CATEGORY'), 'category itself not deleted');
  assert.ok(!deleted.includes('c3'), 'non-ticket channel in archive not deleted');
  assert.ok(!deleted.includes('c4'), 'channel outside archive not deleted');
  assert.match(editReplies[0].content, /\*\*2\*\* deleted/);
  assert.deepEqual(editReplies[0].components, []);
});

test('closing removes the member\'s access to the channel', async () => {
  db.exec('DELETE FROM tickets');
  const { closeTicket, TICKET_ARCHIVE_CATEGORY_ID, TICKET_SUPPORT_ROLE_ID } = await import('../src/tickets.js');

  stmts.insertTicket.run({
    channel_id: 'c1', channel_name: 'ticket-playerone', guild_id: 'g1',
    user_id: 'u1', username: 'playerone', project: 'allium', project_label: 'Allium',
    type: 'inquiry', type_label: '', details: 'x', created_at: new Date().toISOString(),
  });

  const edits = [];
  const parentCalls = [];
  const ticketChannel = {
    id: 'c1', parentId: '1577264674347687936',
    guild: { id: 'g1', channels: { fetch: async () => null, cache: new Map([[TICKET_ARCHIVE_CATEGORY_ID, { id: TICKET_ARCHIVE_CATEGORY_ID, type: 4, guildId: 'g1' }]]) } },
    isTextBased: () => true,
    messages: { fetch: async () => null },
    permissionOverwrites: { edit: async (id, opts) => { edits.push({ id, opts }); } },
    setParent: async (id, opts) => { parentCalls.push({ id, opts }); },
  };
  const client = {
    channels: { fetch: async (id) => (id === TICKET_TRANSCRIPTS_CHANNEL_ID ? { isTextBased: () => true, send: async () => {} } : ticketChannel) },
    users: { fetch: async () => null },
  };

  await closeTicket(client, stmts.getTicket.get('c1'), { id: 's1', username: 'staff' }, null);

  // member 'u1' can no longer see/send; nothing removed from staff; still moved to archive; not deleted.
  const memberEdit = edits.find(e => e.id === 'u1');
  assert.ok(memberEdit, 'member overwrite edited');
  assert.equal(memberEdit.opts.ViewChannel, false);
  assert.equal(memberEdit.opts.SendMessages, false);
  assert.ok(!edits.some(e => e.id === TICKET_SUPPORT_ROLE_ID), 'support team access untouched');
  assert.equal(parentCalls[0].id, TICKET_ARCHIVE_CATEGORY_ID);
});
