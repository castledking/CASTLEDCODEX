import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const workflow = readFileSync(join(root, '.github/workflows/plugin-release.yml'), 'utf8');
const build = workflow.split(/^      - name: /m).find(step => step.startsWith('Build release artifacts\n'))
  .split(/^        run: \|\n/m)[1].replace(/^          /gm, '');
const version = '20.0.0';
const paper = 'GriefPrevention3D.jar';
const manifest = 'GriefPrevention3D-20.0.0.json';
const file = platform => 'GriefPrevention3D-' + platform + '-' + version + '.jar';
const jars = ['Bukkit', 'Fabric', 'NeoForge', 'Babric', 'LegacyFabric', 'Quilt', 'Forge-1.7.10', 'Ornithe',
  'OrnitheGen1-b1.7.3', 'OrnitheGen2-b1.7.3', 'OrnitheGen1-1.7.10', 'OrnitheGen2-1.7.10'].map(file).sort();

// Run the actual build step with recording doubles for Gradle, gh and the
// manifest preflight. Every JAR is a real ZIP containing a loader descriptor.
function setup(t, release = version) {
  const dir = mkdtempSync(join(tmpdir(), 'gp3d split '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'build/release-assets');
  const makeAssets = spawnSync('python3', ['-c', String.raw`
import json, pathlib, sys, zipfile
dest = pathlib.Path(sys.argv[1])
dest.mkdir(parents=True)
def jar(name, entry, data):
    with zipfile.ZipFile(dest / name, "w") as archive:
        archive.writestr(entry, data)
def bukkit(name, omit=None):
    with zipfile.ZipFile(dest / name, 'w') as archive:
        main = 'me.ryanhamshire.GriefPrevention.GriefPrevention'
        archive.writestr('plugin.yml', f'name: GriefPrevention3D\nversion: "20.0.0"\nmain: {main}\n')
        archive.writestr(main.replace('.', '/') + '.class', b'plugin')
        for runtime in ['BetaRuntime', 'ClassicRuntime', 'EarlyBukkit', 'ClassicProtection', 'ClassicEntityProtection', 'BetaProtection']:
            if runtime != omit:
                archive.writestr(f'com/griefprevention/poseidon/{runtime}.class', b'adapter')
        for resource in ['beta-config.yml', 'gp3d-legacy.properties', 'legacy-messages.yml', 'com/griefprevention/legacy/LegacyClaims.class']:
            if resource != omit:
                archive.writestr(resource, b'legacy')
bukkit('GriefPrevention3D-Bukkit-20.0.0.jar')
bukkit('no-beta.jar', 'BetaRuntime')
bukkit('no-classic.jar', 'ClassicRuntime')
bukkit('no-protection.jar', 'ClassicProtection')
bukkit('no-entity-protection.jar', 'ClassicEntityProtection')
bukkit('no-messages.jar', 'legacy-messages.yml')
jar('old.jar', 'plugin.yml', 'name: GriefPrevention3D\nversion: "19.3.9"\n')
jar('GriefPrevention3D-NeoForge-20.0.0.jar', 'META-INF/neoforge.mods.toml',
    '[[mods]]\nmodId="griefprevention3d"\nversion="20.0.0"\n')
with zipfile.ZipFile(dest / 'GriefPrevention3D-Forge-1.7.10-20.0.0.jar', 'w') as archive:
    archive.writestr('META-INF/MANIFEST.MF', 'FMLCorePlugin: com.griefprevention.forge.bootstrap.ProtectionPlugin\nFMLCorePluginContainsFMLMod: true\n')
    for entry in ['BlockGuards', 'MachineHooks', 'ForgeProtection', 'Version']:
        archive.writestr('com/griefprevention/forge/runtime/' + entry + '.class', '20.0.0')
legacy_versions = ['1.7.6', '1.7.7', '1.7.8', '1.7.9', '1.7.10']
with zipfile.ZipFile(dest / 'GriefPrevention3D-Ornithe-20.0.0.jar', 'w') as archive:
    adapters = ['beta1', 'beta2', 'release1', 'release2']
    archive.writestr('fabric.mod.json', json.dumps({
        'id': 'griefprevention3d', 'version': '20.0.0', 'environment': 'server',
        'depends': {'minecraft':['1.0.0-beta.7', '1.0.0-beta.7.2', '1.0.0-beta.7.3', *legacy_versions]},
        'mixins': [f'gp3d.ornithe.{a}.mixins.json' for a in adapters]}))
    archive.writestr('com/griefprevention/ornithe/AdapterGate.class', 'selector')
    for a in adapters:
        prefix = f'com.griefprevention.ornithe.{a}.mixin'
        target = 'C_2128050' if a.endswith('1') else 'C_14230742'
        archive.writestr(f'gp3d.ornithe.{a}.mixins.json', json.dumps({'package': prefix, 'plugin': 'com.griefprevention.ornithe.AdapterGate'}))
        archive.writestr(prefix.replace('.', '/') + '/MiningMixin.class', f'Lnet/minecraft/unmapped/{target};')
for name, game in [('Fabric', ['1.14']), ('Quilt', ['1.14.4']), ('Babric', '1.0.0-beta.7.3'), ('LegacyFabric', legacy_versions)]:
    loader = 'quilt_loader' if name == 'Quilt' else 'fabricloader'
    jar(f'GriefPrevention3D-{name}-20.0.0.jar', 'fabric.mod.json', json.dumps({
        'id': 'griefprevention3d', 'name': name, 'version': '20.0.0', 'environment': 'server',
        'depends': {'minecraft':game, loader:'*'},
    }))
for generation, target in [('Gen1', 'C_2128050'), ('Gen2', 'C_14230742')]:
    for game, minecraft in [('b1.7.3', '1.0.0-beta.7.3'), ('1.7.10', '1.7.10')]:
        with zipfile.ZipFile(dest / f'GriefPrevention3D-Ornithe{generation}-{game}-20.0.0.jar', 'w') as archive:
            archive.writestr('fabric.mod.json', json.dumps({
                'id': 'griefprevention3d', 'name': 'Ornithe', 'version': '20.0.0', 'environment': 'server',
                'depends': {'minecraft': minecraft, 'fabricloader': '*'},
            }))
            archive.writestr('com/griefprevention/historical/mixin/MiningMixin.class', f'Lnet/minecraft/unmapped/{target};')
with zipfile.ZipFile(dest / "v19.jar", "w") as archive:
    archive.writestr("plugin.yml", 'version: "19.3.9"')
    archive.writestr("fabric.mod.json", '{"version": "19.3.9"}')
    archive.writestr("META-INF/neoforge.mods.toml", 'version="19.3.9"')
`, source], { encoding: 'utf8' });
  assert.equal(makeAssets.status, 0, makeAssets.stderr);
  writeFileSync(join(source, manifest), '{}');
  writeFileSync(join(dir, 'gradle.properties'), 'version=20.0.0\n');
  writeFileSync(join(dir, 'gradlew'), '#!/bin/bash\necho "$*" > gradle.args\n');
  writeFileSync(join(dir, 'gh'), `#!/bin/bash
set -eu
test "$1 $2 $3" = "release download v$VERSION"
shift 3
while [ "$#" -gt 0 ]; do
  case "$1" in
    --pattern) echo "$2" >> files;;
    --dir) dest=$2;;
    --repo) test "$2" = "castledking/GriefPrevention3D";;
    *) exit 9;;
  esac
  shift 2
done
while read -r f; do cp "build/release-assets/$f" "$dest/"; done < files
`, { mode: 0o755 });
  writeFileSync(join(dir, 'node'), '#!/bin/bash\nprintf "%s\\n" "$@" > preflight.args\nexit "$PREFLIGHT_STATUS"\n',
    { mode: 0o755 });
  const output = join(dir, 'output');
  function run(retry, status = 0) {
    return spawnSync('bash', ['-c', build], {
      cwd: dir, encoding: 'utf8',
      env: {
        PATH: dir + ':' + process.env.PATH, RUNNER_TEMP: dir, VERSION: release,
        REPO_NAME: 'GriefPrevention3D', REPO_OWNER: 'castledking', RELEASE_TAG: 'v' + release,
        GITHUB_OUTPUT: output, GITHUB_WORKSPACE: root, PREFLIGHT_STATUS: String(status),
        REUSE_GP3D_RELEASE_JAR: String(retry), COMPANION: 'false',
      },
    });
  }
  return { dir, source, output, run };
}

for (const retry of [false, true]) {
  test('GP3D 20 ' + (retry ? 'retry' : 'build') + ' stages descriptive GitHub JARs and a standalone Bukkit copy for single-JAR sites', t => {
    const { dir, output, run } = setup(t);
    if (retry) {
      rmSync(join(dir, 'gradlew'));
      writeFileSync(join(dir, 'gradle.properties'), 'version=21.0.0\n');
    }
    const result = run(retry);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const values = Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map(line => line.split('=')));
    assert.equal(basename(values.primary_jar), paper);
    assert.deepEqual(readFileSync(values.primary_jar), readFileSync(join(dir, 'build/release-assets', file('Bukkit'))));
    assert.deepEqual(values.jar_paths.split(',').map(path => basename(path)).sort(), jars);
    assert.deepEqual(readFileSync(values.artifacts_file, 'utf8').trim().split('\n').map(path => basename(path)).sort(),
      [...jars, manifest].sort());
    assert.equal(values.gp3d_manifest, join(dir, 'release-assets', manifest));
    assert.deepEqual(readFileSync(join(dir, 'preflight.args'), 'utf8').trim().split('\n'),
      [join(root, '.release-automation/src/gp3d-release.js'), values.gp3d_manifest, version]);
    if (!retry) assert.match(readFileSync(join(dir, 'gradle.args'), 'utf8'),
      /clean check checkAddonCompatibility -PlegacyPlatforms=true stageReleaseAssets --no-daemon/);
  });
}

test('GP3D 19.x retries still use only the version-checked universal JAR', t => {
  const { source, output, run } = setup(t, '19.3.9');
  copyFileSync(join(source, 'v19.jar'), join(source, paper));
  const result = run(true);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const values = Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map(line => line.split('=')));
  assert.equal(values.gp3d_manifest, undefined);
  assert.equal(values.jar_paths, values.primary_jar);
  assert.equal(basename(values.primary_jar), paper);
});

test('GP3D 20 rejects stale versions, mismatched loaders and failed manifest preflight', t => {
  const { source, run } = setup(t);
  assert.equal(run(false, 9).status, 9);
  copyFileSync(join(source, file('Fabric')), join(source, file('Babric')));
  assert.match(run(true).stderr, /expected Babric/);
  copyFileSync(join(source, 'old.jar'), join(source, file('Bukkit')));
  assert.match(run(true).stderr, /expected plugin version 20\.0\.0/);
});

test('GP3D 20 requires both historical runtimes, protections and resources in the single Bukkit download', t => {
  const { source, run } = setup(t);
  copyFileSync(join(source, 'no-beta.jar'), join(source, file('Bukkit')));
  assert.match(run(false).stderr, /missing BetaRuntime/);
  copyFileSync(join(source, 'no-classic.jar'), join(source, file('Bukkit')));
  assert.match(run(true).stderr, /missing ClassicRuntime/);
  copyFileSync(join(source, 'no-protection.jar'), join(source, file('Bukkit')));
  assert.match(run(false).stderr, /missing ClassicProtection/);
  copyFileSync(join(source, 'no-entity-protection.jar'), join(source, file('Bukkit')));
  assert.match(run(true).stderr, /missing ClassicEntityProtection/);
  copyFileSync(join(source, 'no-messages.jar'), join(source, file('Bukkit')));
  assert.match(run(true).stderr, /missing legacy-messages\.yml/);
});

for (const [target, missing, error] of [
  ['LegacyFabric', '1.7.8', /expected LegacyFabric/],
  ['Ornithe', '1.0.0-beta.7.2', /expected ranged Ornithe/],
]) {
  test('GP3D rejects a ' + target + ' descriptor missing an intermediate Minecraft version', t => {
    const { source, run } = setup(t);
    const result = spawnSync('python3', ['-c', String.raw`
import json, sys, zipfile
path, missing = sys.argv[1:]
with zipfile.ZipFile(path) as archive:
    entries = {name: archive.read(name) for name in archive.namelist()}
mod = json.loads(entries['fabric.mod.json'])
mod['depends']['minecraft'].remove(missing)
entries['fabric.mod.json'] = json.dumps(mod)
with zipfile.ZipFile(path, 'w') as archive:
    for name, data in entries.items():
        archive.writestr(name, data)
`, join(source, file(target)), missing], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(run(false).stderr, error);
    assert.match(run(true).stderr, error);
  });
}

test('GP3D 20 checks the actual Ornithe game and remapped class on build and retry', t => {
  const { source, run } = setup(t);
  const beta = join(source, file('OrnitheGen1-b1.7.3'));
  copyFileSync(join(source, file('OrnitheGen2-b1.7.3')), beta);
  assert.match(run(false).stderr, /expected OrnitheGen1 mappings/);
  copyFileSync(join(source, file('OrnitheGen1-1.7.10')), beta);
  assert.match(run(true).stderr, /expected Ornithe for b1\.7\.3/);
});

for (const [target, replacement, expected] of [
  ['Forge-1.7.10', 'Fabric', /expected native 1.7.10 Forge mod|MANIFEST.MF/],
  ['LegacyFabric', 'Babric', /expected LegacyFabric/],
  ['Ornithe', 'OrnitheGen1-b1.7.3', /expected ranged Ornithe/],
]) {
  test('GP3D rejects a mislabeled ' + target + ' download', t => {
    const { source, run } = setup(t);
    copyFileSync(join(source, file(replacement)), join(source, file(target)));
    assert.match(run(true).stderr, expected);
  });
}

test('GP3D Bedrock stays on GitHub with the installable wheel filename', () => {
  const github = workflow.split(/^      - name: /m).find(part => part.startsWith('Create or update public GitHub release'));
  assert.match(workflow, /CREATE_GITHUB_RELEASE: .*inputs.create_github_release/);
  assert.match(build, /if .*CREATE_GITHUB_RELEASE.* = true .*then\n *bash .*stage-gp3d-bedrock.sh/);
  assert.match(github, /endstone_griefprevention3d-.*-py3-none-any\.whl/);
  assert.match(github, /assets\[i\]\+="#\$\{VERSION\}\+bedrock"/);
});

test('GP3D split Modrinth dry runs have a manifest and no publishing credentials', () => {
  const step = workflow.split(/^      - name: /m).find(part => part.startsWith('Publish to Modrinth\n'));
  assert.match(step, /!inputs\.dry_run \|\| steps\.build\.outputs\.gp3d_manifest != ''/);
  assert.match(step, /GP3D_RELEASE_MANIFEST: .*steps\.build\.outputs\.gp3d_manifest/);
  assert.match(step, /MODRINTH_API_KEY: .*!inputs\.dry_run &&/);
  assert.match(step, /DRY_RUN: .*inputs\.dry_run/);
});

test('GP3D verifies the full manifest for CurseForge and sends only Bukkit to Hangar', () => {
  const step = name => workflow.split(/^      - name: /m).find(part => part.startsWith('Publish to ' + name + '\n'));
  assert.match(step('CurseForge'), /GP3D_RELEASE_MANIFEST: .*steps\.build\.outputs\.gp3d_manifest/);
  assert.match(step('CurseForge'), /GP3D_CURSEFORGE_BUKKIT_ONLY: .*inputs\.gp3d_curseforge_bukkit_only/);
  assert.match(step('CurseForge'), /JAR_PATHS: \$\{\{ steps\.build\.outputs\.jar_paths \}\}/);
  assert.match(step('Hangar'), /JAR_PATHS: .*steps\.build\.outputs\.gp3d_manifest && steps\.build\.outputs\.primary_jar \|\| steps\.build\.outputs\.jar_paths/);
});

test('Hangar trims pasted whitespace and stops on a permanent key rejection', () => {
  const mock = `
    globalThis.fetch = async url => {
      if (new URL(url).searchParams.get('apiKey') !== 'fixture') throw new Error('wrong value');
      console.log('AUTH_REQUEST');
      return new Response('private response', {status: 400});
    };
  `;
  const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(mock),
    join(root, '.release-automation/src/hangar-release.js')], {
    env: { REPO_NAME: 'GriefPrevention3D', VERSION: version, HANGAR_API_KEY: '  fixture\r\n',
      JAR_PATH: fileURLToPath(import.meta.url) },
    timeout: 3000, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout.match(/AUTH_REQUEST/g)?.length, 1);
  assert.match(result.stderr, /HTTP 400/);
  assert.doesNotMatch(result.stderr, /fixture|private response/);
});
