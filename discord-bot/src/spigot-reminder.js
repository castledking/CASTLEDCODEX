import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { stmts } from './db.js';
import { canUseAdminCommands } from './admin-access.js';

const channelId = '1583151460999237773';
const key = 'spigot-cookie-reminder';
const recipient = '200786246816104448';
const pingKey = key + ':notification';
const period = 29 * 86400;
const now = () => Math.floor(Date.now() / 1000);
const read = () => JSON.parse(stmts.getConfig.get(key)?.value ?? 'null');
const save = state => stmts.setConfig.run(key, JSON.stringify(state));

function panel(deadline, due) {
  const embed = new EmbedBuilder()
    .setColor(due ? 0xe74c3c : 0x3498db)
    .setTitle(due ? 'SpigotMC cookies need refreshing' : 'SpigotMC cookie reminder')
    .setDescription(due
      ? 'Update `SPIGOT_COOKIES` in CASTLEDCODEX Actions secrets, then restart the timer below.'
      : `Refresh \`SPIGOT_COOKIES\` <t:${deadline}:R>.`)
    .addFields({ name: 'Refresh date', value: `<t:${deadline}:F>` });
  const components = due ? [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${key}:${deadline}`).setStyle(ButtonStyle.Primary)
      .setLabel('Restart 29-day timer')
  )] : [];
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

async function removePing(channel, ping) {
  try {
    await channel.messages.delete(ping.messageId);
  } catch (err) {
    if (err.code !== 10008) throw err; // Already deleted.
  }
  stmts.setConfig.run(pingKey, JSON.stringify({ deadline: ping.deadline }));
}

export async function syncSpigotReminder(client, time = now(), force = false) {
  const state = read();
  const deadline = state?.deadline ?? time + period;
  const due = time >= deadline;
  if (!state) save({ deadline });
  const previous = JSON.parse(stmts.getConfig.get(pingKey)?.value ?? 'null');
  const notify = due && previous?.deadline !== deadline;
  const render = force || !state?.messageId || state.due !== due;
  if (!render && !notify && !previous?.messageId) return;
  const channel = await client.channels.fetch(channelId);
  if (previous?.messageId) await removePing(channel, previous);
  if (read().deadline !== deadline) return;
  if (!state?.messageId) {
    const message = await channel.send({ ...panel(deadline, due), nonce: channelId, enforceNonce: true });
    save({ messageId: message.id, deadline, due });
    console.log('[SpigotReminder] Created', message.id, 'deadline', deadline);
  } else if (render) {
    // Never send a replacement on a fetch/edit failure. Retry the same message.
    await channel.messages.edit(state.messageId, panel(deadline, due));
    if (read().deadline === deadline) save({ ...state, due });
  }
  if (notify && read().deadline === deadline) {
    const message = await channel.send({
      content: `<@${recipient}> SpigotMC cookies are due for refresh.`,
      allowedMentions: { parse: [], users: [recipient] },
      nonce: `spigot-${deadline}`,
      enforceNonce: true,
    });
    // Keep cleanup independent of timer resets and retry deletion after a restart.
    const ping = { deadline, messageId: message.id };
    stmts.setConfig.run(pingKey, JSON.stringify(ping));
    await removePing(channel, ping);
  }
}

export function startSpigotReminder(client) {
  let busy = false;
  async function refresh(force) {
    if (busy) return;
    busy = true;
    try {
      await syncSpigotReminder(client, now(), force);
    } catch (err) {
      console.error('[SpigotReminder]', err.message);
    } finally {
      busy = false;
    }
  }
  void refresh(true);
  setInterval(() => void refresh(false), 60_000).unref();
}

export async function handleSpigotReminder(interaction, time = now()) {
  if (!interaction.isButton() || !interaction.customId.startsWith(key + ':')) return false;
  const state = read();
  if (!state || interaction.channelId !== channelId || interaction.message.id !== state.messageId ||
      interaction.customId !== `${key}:${state.deadline}` || time < state.deadline ||
      (interaction.user?.id !== recipient && !canUseAdminCommands(interaction))) {
    await interaction.deferUpdate();
    return true;
  }
  // Reserve the next deadline synchronously so a second click cannot extend it.
  const next = { ...state, deadline: time + period, due: true };
  save(next);
  await interaction.update(panel(next.deadline, false));
  save({ ...next, due: false });
  return true;
}
