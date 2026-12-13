import { Colors, EmbedBuilder } from 'discord.js';
import { RESTRICTED_VIOLATIONS_CHANNEL_ID } from './constants.js';

export { RESTRICTED_VIOLATIONS_CHANNEL_ID };

const MAX_FIELD_LENGTH = 1024;
const DEFAULT_REASON = 'Missing VIP role in a restricted channel';

function truncate(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function formatTimestamp(value) {
  if (value == null) return 'unknown';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'unknown' : value.toISOString();
  if (typeof value === 'number') return new Date(value).toISOString();
  return String(value);
}

function toDate(value) {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function chunkText(text, size = MAX_FIELD_LENGTH) {
  const value = String(text ?? '');
  if (!value) return ['(no text content)'];
  const chunks = [];
  for (let i = 0; i < value.length; i += size) {
    chunks.push(value.slice(i, i + size));
  }
  return chunks.length > 0 ? chunks : ['(no text content)'];
}

function collectionValues(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (typeof collection.values === 'function') return [...collection.values()];
  if (typeof collection[Symbol.iterator] === 'function') return [...collection];
  return [];
}

function formatAttachment(attachment) {
  if (typeof attachment === 'string') return attachment;
  const name = attachment?.name;
  const url = attachment?.url;
  if (name && url) return `${name} — ${url}`;
  return String(url ?? name ?? '');
}

// Capture everything worth reporting *before* the message is deleted, as a
// plain object so the embed builder (and its tests) don't need a real Message.
export function snapshotRestrictedViolation(message, { reason, removedBy } = {}) {
  const channel = message.channel ?? null;
  return {
    userId: message.author?.id ?? null,
    username: message.author?.username ?? message.author?.tag ?? null,
    channelId: message.channelId ?? channel?.id ?? null,
    channelName: channel?.name ?? null,
    messageId: message.id ?? null,
    content: message.content ?? '',
    attachments: collectionValues(message.attachments)
      .map(a => ({ name: a?.name ?? null, url: a?.url ?? null }))
      .filter(a => a.name || a.url),
    embedCount: message.embeds?.length ?? 0,
    stickerNames: collectionValues(message.stickers)
      .map(s => s?.name ?? (s?.id != null ? String(s.id) : null))
      .filter(Boolean),
    createdAt: message.createdAt ?? (message.createdTimestamp != null ? new Date(message.createdTimestamp) : null),
    removedAt: new Date(),
    reason: reason ?? DEFAULT_REASON,
    removedBy: removedBy ?? null,
  };
}

// Same emoji/colour style as the ticket transcript embed (buildTranscriptEmbed).
export function buildRestrictedViolationEmbed(violation) {
  const v = violation ?? {};
  const channelLabel = v.channelId
    ? `<#${v.channelId}>${v.channelName ? ` (#${v.channelName})` : ''}`
    : (v.channelName ? `#${v.channelName}` : 'unknown');
  const memberLabel = v.username && v.userId && String(v.username) !== String(v.userId)
    ? `${v.username} (${v.userId})`
    : (v.username ?? v.userId ?? 'unknown');
  const removedByLabel = !v.removedBy
    ? null
    : (typeof v.removedBy === 'string'
      ? v.removedBy
      : `${v.removedBy.username ?? 'unknown'} (${v.removedBy.id ?? 'unknown'})`);

  const embed = new EmbedBuilder()
    .setTitle(truncate(`🚫 Restricted Channel Violation · ${v.channelName ? `#${v.channelName}` : (v.channelId ?? 'unknown channel')}`, 256))
    .setColor(Colors.Blue)
    .addFields(
      { name: '#️⃣ Channel', value: truncate(channelLabel, MAX_FIELD_LENGTH), inline: true },
      { name: '👤 Member', value: truncate(memberLabel, MAX_FIELD_LENGTH), inline: true },
    );

  if (v.messageId != null) {
    embed.addFields({ name: '🆔 Message ID', value: String(v.messageId), inline: true });
  }

  chunkText(v.content).forEach((chunk, i) => {
    embed.addFields({
      name: i === 0 ? '📝 Message' : `📝 Message (cont. ${i + 1})`,
      value: truncate(chunk, MAX_FIELD_LENGTH),
    });
  });

  const attachments = (v.attachments ?? []).map(formatAttachment).filter(Boolean);
  if (attachments.length > 0) {
    embed.addFields({
      name: '📎 Attachments',
      value: truncate(attachments.map(a => `- ${a}`).join('\n'), MAX_FIELD_LENGTH),
    });
  }

  if (v.stickerNames?.length > 0) {
    embed.addFields({
      name: '🏷️ Stickers',
      value: truncate(v.stickerNames.join(', '), MAX_FIELD_LENGTH),
    });
  }

  if (v.embedCount > 0) {
    embed.addFields({
      name: '🖼️ Embeds',
      value: truncate(String(v.embedCount), MAX_FIELD_LENGTH),
      inline: true,
    });
  }

  embed.addFields(
    { name: '🕐 Sent', value: formatTimestamp(v.createdAt), inline: true },
    { name: '🕑 Removed', value: formatTimestamp(v.removedAt ?? v.createdAt), inline: true },
    { name: '📋 Reason', value: truncate(v.reason || DEFAULT_REASON, MAX_FIELD_LENGTH) },
  );

  if (removedByLabel) {
    embed.addFields({
      name: '🛠️ Removed by',
      value: truncate(removedByLabel, MAX_FIELD_LENGTH),
      inline: true,
    });
  }

  const timestamp = toDate(v.removedAt ?? v.createdAt);
  if (timestamp) embed.setTimestamp(timestamp);

  return embed;
}

// Post the violation to the log channel. Never throws: a logging failure must
// not break (or undo) the message removal, so callers can fire-and-forget.
export async function reportRestrictedViolation(client, violation) {
  try {
    const channel = await client.channels.fetch(RESTRICTED_VIOLATIONS_CHANNEL_ID).catch(() => null);
    if (!channel?.isTextBased?.()) {
      console.error(`[ChatFilter] Restricted violations channel ${RESTRICTED_VIOLATIONS_CHANNEL_ID} not found or not text-based`);
      return false;
    }
    // No mentions at all — in particular, never ping the member or anyone
    // @-mentioned in the removed message.
    await channel.send({
      embeds: [buildRestrictedViolationEmbed(violation)],
      allowedMentions: { parse: [] },
    });
    return true;
  } catch (err) {
    console.error(`[ChatFilter] Failed to report restricted-channel violation in channel ${RESTRICTED_VIOLATIONS_CHANNEL_ID}:`, err.message);
    return false;
  }
}
