#!/usr/bin/env node
// Fail if a README states a piece, item or recipe count the committed pack disagrees with.
//
// These numbers are read by hand, then drift: the pack gains pieces and recipes while
// the prose keeps saying what it said last release. Three rounds of correcting the CMB
// counts by hand were needed before the real cause was found - both the block tree and
// the furniture tree were counted, and 268 doubled slabs appeared in both. A check that
// re-derives the numbers is cheaper than a fourth round.
//
// Counts are taken from the pack the release ships, which is the same directory the
// plugin installs from. Run with no arguments to check every project that has a front:
//
//     node scripts/check-counts.mjs
//     node scripts/check-counts.mjs CMB/pack

import { readFileSync, readdirSync, existsSync, statSync } from "node:fs"
import { join, resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "..")

/** Every .yml under `dir`, recursively. Furniture lives one level down in a subdir. */
function walk(dir, visit) {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir)) {
        const path = join(dir, entry)
        if (statSync(path).isDirectory()) walk(path, visit)
        else if (path.endsWith(".yml")) visit(path)
    }
}

/** Counts a CraftEngine pack's configuration directory. */
function countPack(packDir) {
    const config = join(packDir, "configuration")
    const read = name => {
        const path = join(config, name)
        return existsSync(path) ? readFileSync(path, "utf8") : ""
    }

    // A top-level entry is two spaces then an id, optionally quoted. Four things the
    // pattern has to allow, each of which silently undercounts without them:
    // digits (`warped_nether_wart__stage0`), doubled underscores, slashes, and a second colon -
    // generated stonecutter ids read `<piece>_from_<source>_stonecutting`, where the
    // source is itself a namespaced id.
    const ID = /^ {2}"?([a-z]+:[a-z_0-9:/]+)"?:$/gm
    const countEntries = text => (text.match(ID) || []).length

    // The glow outline is a tool of /cmb glow, not content: an invisible cube whose glow
    // is the outline itself. It lives in items.yml because that is where its model lives,
    // but counting it would make this check disagree with the plugin's own
    // `verifyPackCounts` Gradle task, which excludes it for the same reason.
    const NOT_CONTENT = new Set(["cinchsmissingblocks:glow_outline"])

    const items = [...read("items.yml").matchAll(ID)]
        .map(m => m[1])
        .filter(id => !NOT_CONTENT.has(id)).length

    const recipes = countEntries(read("recipes.yml"))

    // Pieces: a block is in blocks/, a furniture piece in furniture/. Doubled slabs are
    // in both, deliberately - one piece, two representations - so counting both trees
    // and subtracting the overlap is the only way to get the distinct number.
    const blockIds = new Set()
    walk(join(config, "blocks"), file => {
        for (const m of readFileSync(file, "utf8").matchAll(ID)) blockIds.add(m[1])
    })
    const furnitureIds = new Set()
    walk(join(config, "furniture"), file => {
        for (const m of readFileSync(file, "utf8").matchAll(ID)) furnitureIds.add(m[1])
    })

    const overlap = [...furnitureIds].filter(id => blockIds.has(id)).length
    const blocks = blockIds.size
    const furniture = furnitureIds.size - overlap

    return { pieces: blocks + furniture, blocks, furniture, overlap, items, recipes }
}

/** The pairs of label -> number a README is expected to state. */
function claims(counts) {
    const out = {
        pieces: counts.pieces,
        blocks: counts.blocks,
        furniture: counts.furniture,
        items: counts.items,
        recipes: counts.recipes,
    }
    // Thousands separators, because that is how the READMEs write them.
    for (const key of Object.keys(out)) out[key] = out[key].toLocaleString("en-US")
    return out
}

function checkProject(name, packDir) {
    if (!existsSync(packDir)) return null
    const counts = countPack(packDir)
    const expected = claims(counts)

    const fronts = join(ROOT, "docs", name, "front")
    if (!existsSync(fronts)) return null

    const failures = []
    for (const site of readdirSync(fronts)) {
        for (const file of readdirSync(join(fronts, site))) {
            const path = join(fronts, site, file)
            const text = readFileSync(path, "utf8")

            // Look for the document *claiming* a count, then check that claim. Matching
            // on the label rather than the number is the point: a doc that says
            // "1,127 recipes" when the pack has 1,479 never mentions 1,479, so a check
            // that searches for the right number would find nothing and pass.
            for (const [key, correct] of Object.entries(expected)) {
                // The number immediately before the label, allowing markdown emphasis and a
                // few intervening words: `**342 blocks**`, `996 pieces`,
                // `1,264 pieces across every family`, `1,822** items`. Anchoring on the
                // number *after* the label instead reads the next figure in the sentence
                // ("342 blocks and 654 furniture" would claim blocks = 654).
                const claimRe = new RegExp(
                    `\\b(\\d[\\d,]*)\\*{0,2}\\s+(?:\\w+\\s+){0,2}` +
                    `(?:\\*\\*)?${key}(?:\\*\\*)?\\b`, "gi")

                for (const m of text.matchAll(claimRe)) {
                    if (m[1] !== correct) {
                        failures.push(
                            `${name}/front/${site}/${file}: says ${key} = ${m[1]}, ` +
                            `the pack has ${correct}`)
                    }
                }
            }
        }
    }

    console.log(`${name}: ${counts.pieces} pieces (${counts.blocks} blocks, ` +
        `${counts.furniture} furniture), ${counts.items} items, ${counts.recipes} recipes` +
        (counts.overlap ? `  [${counts.overlap} ids in both trees, counted once]` : ""))

    for (const failure of failures) console.error(`  FAIL ${failure}`)
    return failures.length
}

// Where each project's committed pack lives. The docs are here; the packs are in the
// plugin repositories, so this reads across into them.
//
// Locally that is a sibling checkout. In CI there is no sibling, so CMB_PACK_DIR names
// where the pack was cloned to. Both paths are overridable because a CI runner's layout is
// not a developer's layout.
const PACKS = {
    CMB: process.env.CMB_PACK_DIR ||
         join(resolve(ROOT, ".."), "Cinchs_Missing_Blocks_Paperized", "cmb", "pack"),
}

const target = process.argv[2]
let bad = 0
let checked = 0

if (target) {
    if (!PACKS[target]) {
        console.error(`unknown project ${target}; known: ${Object.keys(PACKS).join(", ")}`)
        process.exit(2)
    }
    bad = checkProject(target, PACKS[target]) ?? 0
    checked = bad === null ? 0 : 1
} else {
    for (const [name, packDir] of Object.entries(PACKS)) {
        const result = checkProject(name, packDir)
        if (result === null) {
            console.warn(`skipping ${name}: no pack at ${packDir}`)
            continue
        }
        bad += result
        checked++
    }
}

// A silent pass is the failure mode this script exists to prevent: if no pack was found,
// the counts were never checked and saying "all agree" would be a lie.
if (!checked) {
    console.error("no packs found - nothing was checked")
    process.exit(2)
}

if (bad) {
    console.error(`\n${bad} count mismatch(es). Re-derive from the pack, then update the prose.`)
    process.exit(1)
}
console.log("\nall counts agree with the committed packs")
