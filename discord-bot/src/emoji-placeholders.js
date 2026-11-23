export const EMOJI_TAGS = {
  github: '<:github:1568679971482771466>',
  hangar: '<:hangar:1568678319212335236>',
  spigotmc: '<:spigotmc:1568677811290640464>',
  modrinth: '<:modrinth:1568677210536288429>',
  curseforge: '<:curseforge:1568679069745418381>',
  castledcodex: '<:castledcodex:1568677373455634612>',
  allium: '<:allium:1574127971718140014>',
  curios: '<:curios:1571138018776195092>',
  crops: '<:crops:1571137791323283486>',
  spawnercraft: '<:spawnercraft:1571137937616142416>',
  partybar: '<:partybar:1571137906691674172>',
  GP3D: '<:GP3D:1571137189134475434>',
  GPX: '<:GPX:1571137224643321997>',
  crowbar: '<:crowbar:1571137082389303346>',
  karasu: '<:karasu:1571137329668694058>',
  axion: '<:axion:1571138751546138654>',
  paperized: '<:paperized:1571137429002260582>',
  tissues: '<:tissues:1571137660397813884>',
  pandora: '<:pandora:1571137391966560419>',
  sugarcane: '<:sugarcane:1571137624821731409>',
  fawe: '<:fawe:1571137135828934716>',
  stall: '<:stall:1571137548699304038>',
  starward: '<:starward:1571137590306934904>',
  cmb: '<:cmb:1571137050743283813>',
  kitchen: '<:kitchen:1571137837716344903>',
  ores: '<:ores:1571137870872182934>',
  rift: '<:rift:1571137471100756079>',
  chess: '<:chess:1571136959949049946>',
  arboretum: '<:arboretum:1571136839610273884>',
};

const PLACEHOLDER_RE = /<a?:[A-Za-z0-9_]+:\d+>|:([A-Za-z0-9_]+):/g;

export function emojiTag(key) {
  return Object.hasOwn(EMOJI_TAGS, key) ? EMOJI_TAGS[key] : null;
}

export function formatProjectEmoji(emoji) {
  if (!emoji) return '';
  if (typeof emoji === 'string') return emoji;
  if (emoji.id && emoji.name) return `<:${emoji.name}:${emoji.id}>`;
  if (emoji.name) return emoji.name;
  return '';
}

/** Resolve :placeholder: tokens to custom emoji tags in embed/message text. */
export function resolveEmojiPlaceholders(text) {
  if (typeof text !== 'string') return text;
  return text.replace(PLACEHOLDER_RE, (match, key) => (
    key && Object.hasOwn(EMOJI_TAGS, key) ? EMOJI_TAGS[key] : match
  ));
}
