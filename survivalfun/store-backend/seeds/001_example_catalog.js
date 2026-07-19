/**
 * Example catalog seed. Every command below is a PLACEHOLDER EXAMPLE —
 * replace with your real console commands in the admin panel before going live.
 * The seed is idempotent: it only inserts when the tables are empty.
 */
const ts = () => new Date().toISOString();

export async function seed(knex) {
  const existing = await knex('package_categories').count({ c: '*' }).first();
  if (Number(existing.c) > 0) return;

  const t = ts();
  const categories = [
    { name: 'Ranks', slug: 'ranks', description: 'Permanent ranks and rank upgrades', sort_order: 1 },
    { name: 'Claim Blocks', slug: 'claim-blocks', description: 'Expand your protected land', sort_order: 2 },
    { name: 'Currency & Tokens', slug: 'currency-tokens', description: 'In-game money and tokens', sort_order: 3 },
    { name: 'Boosters', slug: 'boosters', description: 'Temporary server-wide boosters', sort_order: 4 },
    { name: 'Cosmetics', slug: 'cosmetics', description: 'Crate keys and cosmetic perks', sort_order: 5 },
  ];
  const ids = {};
  for (const c of categories) {
    const [row] = await knex('package_categories')
      .insert({ ...c, active: true, created_at: t, updated_at: t })
      .returning('id');
    ids[c.slug] = typeof row === 'object' ? row.id : row;
  }

  const packages = [
    {
      slug: 'rank-hero', name: 'Hero Rank', category_id: ids['ranks'],
      short_description: 'Permanent Hero rank with kit, homes, and cosmetic perks.',
      full_description: 'EXAMPLE PACKAGE — permanent Hero rank. Edit this description in the admin panel.',
      price_cents: 999, original_price_cents: null, featured: true, sort_order: 1,
      purchase_type: 'one_time', player_requirement: 'OFFLINE_ALLOWED', max_quantity: 1,
      commands: ['lp user {player} parent add hero # EXAMPLE-COMMAND'],
      reversal_commands: ['lp user {player} parent remove hero # EXAMPLE-COMMAND'],
      benefits: ['Hero prefix in chat', '3 extra /sethome slots', 'Hero kit every 24h'],
    },
    {
      slug: 'rank-upgrade-hero-legend', name: 'Hero → Legend Upgrade', category_id: ids['ranks'],
      short_description: 'Upgrade your existing Hero rank to Legend.',
      full_description: 'EXAMPLE PACKAGE — rank upgrade. Requires Hero rank.',
      price_cents: 1499, original_price_cents: 1999, featured: false, sort_order: 2,
      purchase_type: 'one_time', player_requirement: 'OFFLINE_ALLOWED', max_quantity: 1,
      commands: [
        'lp user {player} parent remove hero # EXAMPLE-COMMAND',
        'lp user {player} parent add legend # EXAMPLE-COMMAND',
      ],
      reversal_commands: [
        'lp user {player} parent remove legend # EXAMPLE-COMMAND',
        'lp user {player} parent add hero # EXAMPLE-COMMAND',
      ],
      benefits: ['Legend prefix', 'Fly in claims', '5 extra /sethome slots'],
    },
    {
      slug: 'claim-blocks-1000', name: '1,000 Claim Blocks', category_id: ids['claim-blocks'],
      short_description: 'Adds 1,000 bonus claim blocks to your account.',
      full_description: 'EXAMPLE PACKAGE — claim blocks are delivered even while you are offline.',
      price_cents: 299, featured: false, sort_order: 1,
      purchase_type: 'one_time', player_requirement: 'OFFLINE_ALLOWED', max_quantity: 10,
      commands: ['acb {player} 1000 # EXAMPLE-COMMAND'],
      reversal_commands: [],
      benefits: ['1,000 bonus claim blocks', 'Stacks with quantity'],
    },
    {
      slug: 'coins-10000', name: '10,000 Coins', category_id: ids['currency-tokens'],
      short_description: '10,000 in-game coins delivered instantly.',
      full_description: 'EXAMPLE PACKAGE — in-game currency.',
      price_cents: 499, featured: false, sort_order: 1,
      purchase_type: 'one_time', player_requirement: 'OFFLINE_ALLOWED', max_quantity: 10,
      commands: ['eco give {player} 10000 # EXAMPLE-COMMAND'],
      reversal_commands: ['eco take {player} 10000 # EXAMPLE-COMMAND'],
      benefits: ['10,000 coins added to your balance'],
    },
    {
      slug: 'tokens-100', name: '100 Tokens', category_id: ids['currency-tokens'],
      short_description: '100 premium tokens for the token shop.',
      full_description: 'EXAMPLE PACKAGE — token currency.',
      price_cents: 399, featured: false, sort_order: 2,
      purchase_type: 'one_time', player_requirement: 'OFFLINE_ALLOWED', max_quantity: 10,
      commands: ['atoken add {player} 100 # EXAMPLE-COMMAND'],
      reversal_commands: [],
      benefits: ['100 tokens for the token shop'],
    },
    {
      slug: 'booster-xp-weekend', name: 'XP Booster (48h)', category_id: ids['boosters'],
      short_description: 'Server-wide 2x XP booster for 48 hours.',
      full_description: 'EXAMPLE PACKAGE — temporary booster. The player must be online to activate.',
      price_cents: 799, featured: false, sort_order: 1,
      purchase_type: 'one_time', duration_days: 2, player_requirement: 'ONLINE_REQUIRED', max_quantity: 1,
      commands: ['booster activate xp 2x 48h {player} # EXAMPLE-COMMAND'],
      reversal_commands: [],
      benefits: ['2x XP for everyone online, 48 hours', 'Your name announced in chat'],
    },
    {
      slug: 'crate-keys-5', name: '5 Mythic Crate Keys', category_id: ids['cosmetics'],
      short_description: 'Five keys for the Mythic crate.',
      full_description: 'EXAMPLE PACKAGE — cosmetic crate keys.',
      price_cents: 599, featured: true, sort_order: 1,
      purchase_type: 'one_time', player_requirement: 'OFFLINE_ALLOWED', max_quantity: 10,
      commands: ['excellentcrates key give {player} mythic 5 # EXAMPLE-COMMAND'],
      reversal_commands: [],
      benefits: ['5 Mythic crate keys', 'Delivered even while offline'],
    },
  ];

  for (const p of packages) {
    await knex('packages').insert({
      slug: p.slug,
      name: p.name,
      short_description: p.short_description,
      full_description: p.full_description,
      category_id: p.category_id,
      price_cents: p.price_cents,
      currency: 'USD',
      original_price_cents: p.original_price_cents ?? null,
      active: true,
      featured: p.featured,
      image: null,
      sort_order: p.sort_order,
      purchase_type: p.purchase_type,
      duration_days: p.duration_days ?? null,
      player_requirement: p.player_requirement,
      max_quantity: p.max_quantity,
      commands: JSON.stringify(p.commands),
      reversal_commands: JSON.stringify(p.reversal_commands || []),
      benefits: JSON.stringify(p.benefits || []),
      metadata: JSON.stringify({ seeded: true, note: 'EXAMPLE — edit before going live' }),
      created_at: t,
      updated_at: t,
    });
  }
}
