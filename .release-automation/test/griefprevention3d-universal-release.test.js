import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  filterJarPaths,
  planGameVersions,
  readChangelogBody,
  resolveProjectReleaseMetadata,
} from '../src/modrinth-release.js';

const config = JSON.parse(readFileSync(new URL('../src/spigot-resource-ids.json', import.meta.url)));
const workflow = readFileSync(
  new URL('../../.github/workflows/plugin-release.yml', import.meta.url),
  'utf8',
);
const changelogScript = readFileSync(new URL('../src/modrinth-release.js', import.meta.url), 'utf8');

test('GriefPrevention3D publishes one release for Bukkit-family loaders, Fabric, and NeoForge', () => {
  const projects = config.GriefPrevention3D.modrinth_releases;

  assert.ok(Array.isArray(projects));
  assert.equal(projects.length, 1);

  const [universal] = projects;
  assert.equal(universal.project_id, 'pqVXF7b5');
  assert.equal(universal.game_versions.length, config.GriefPrevention3D.game_versions.length);
  assert.equal(universal.game_versions[0], '1.8.8');
  assert.ok(universal.game_versions.includes('1.21.1'));
  assert.equal(universal.game_versions.at(-1), '26.4.1');
  assert.deepEqual(universal.loaders, ['bukkit', 'folia', 'paper', 'purpur', 'spigot', 'fabric', 'neoforge']);
  assert.equal(universal.version_type, 'release');
  assert.equal(universal.version_number, '{version}');
  assert.equal(universal.asset_pattern, '*/release-assets/GriefPrevention3D.jar');
  assert.equal(universal.environment, 'dedicated_server_only');
  assert.ok(universal.dependencies.some((dependency) =>
    dependency.project_id === 'P7dR8mSH' && dependency.dependency_type === 'required'));
});

test('GP3D keeps test servers out of the setup-java cache and frees them before publishing', () => {
  const [config, build] = [...workflow.matchAll(/^            GriefPrevention3D\)\n([\s\S]*?)^              ;;/gm)]
    .map(match => match[1]);

  assert.match(config, /echo "cache=" >> "\$GITHUB_OUTPUT"/);
  assert.match(build, /gp3d_home=\$\(mktemp -d "\$RUNNER_TEMP\/gp3d-gradle\.X+"\)/);
  assert.match(build, /trap 'rm -rf -- "\$gp3d_home"[^']*' EXIT/);
  assert.match(build, /GRADLE_USER_HOME="\$gp3d_home" \.\/gradlew clean check checkAddonCompatibility universalJar --no-daemon/);
});

test('a GP3D retry can reuse the published jar, still checking its version', () => {
  const build = [...workflow.matchAll(/^            GriefPrevention3D\)\n([\s\S]*?)^              ;;/gm)][1][1];
  const [reuse, rest] = build.split(/^              else\n/m);
  const checks = rest.split(/^              fi\n/m).slice(1).join('');

  assert.match(workflow, /reuse_gp3d_release_jar:\n(?:.*\n){2}        default: false\n/);
  assert.match(workflow, /REUSE_GP3D_RELEASE_JAR: \$\{\{ inputs\.reuse_gp3d_release_jar \}\}/);
  assert.match(reuse, /if \[ "\$REUSE_GP3D_RELEASE_JAR" = "true" \]; then/);
  assert.match(reuse, /gh release download "\$RELEASE_TAG"[\s\S]*--pattern 'GriefPrevention3D\.jar'/);
  assert.doesNotMatch(reuse, /gradlew/);
  for (const file of ['plugin.yml', 'fabric.mod.json', 'META-INF/neoforge.mods.toml']) {
    assert.ok(checks.includes(`$jar ${file} does not declare v`), `${file} is checked for both paths`);
  }
});

test('the build script stays free of expressions, which cap it at 21,000 characters', () => {
  const step = workflow.split(/^      - name: /m).find(part => part.startsWith('Build release artifacts\n'));
  const [env, script] = step.split(/^        run: \|\n/m);

  assert.doesNotMatch(script, /\$\{\{/);
  assert.match(script, /installations\.paths="\$ALLIUM_JDK_PATHS"/);
  assert.match(env, /ALLIUM_JDK_PATHS: \$\{\{ steps\.jdk8\.outputs\.path \}\},\$\{\{ steps\.jdk17\.outputs\.path \}\},\$\{\{ steps\.jdk21\.outputs\.path \}\}\n/);
});

test('GriefPrevention3D SpigotMC releases the universal jar instead of a direct Modrinth link', () => {
  assert.equal(config.GriefPrevention3D.spigot, 127137);
  assert.equal(
    config.GriefPrevention3D.spigot_download_url,
    'https://github.com/{repo_owner}/{repo_name}/releases/download/{release_tag}/{repo_name}.jar',
  );
  assert.doesNotMatch(config.GriefPrevention3D.spigot_download_url, /modrinth\.com/);
});

test('the release workflow publishes one canonical JAR and one combined changelog', () => {
  assert.doesNotMatch(workflow, /experimental_fabric_only|modrinth-fabric-experimental|fabric-marker/);
  assert.doesNotMatch(workflow, /v\$\{VERSION\}-\*\.md/);
  assert.doesNotMatch(changelogScript, /notes_suffix|suffix/);

  const paths = [
    '/runner/_temp/release-assets/GriefPrevention3D.jar',
    '/runner/_temp/modrinth-fabric-experimental/GriefPrevention3D.jar',
  ];
  const universal = config.GriefPrevention3D.modrinth_releases[0];
  assert.deepEqual(filterJarPaths(paths, universal.asset_pattern, '19.0.0'), [paths[0]]);
});

test('the combined Modrinth release uses the base release notes', () => {
  const notesDir = mkdtempSync(join(tmpdir(), 'gp3d-notes-'));
  writeFileSync(join(notesDir, 'v19.0.0.md'), 'v19.0.0: combined title\n# Heading\n\nCombined body.\n');
  writeFileSync(join(notesDir, 'v19.0.0-fabric.md'), 'Fabric title\nFabric-only body.\n');

  assert.equal(readChangelogBody(notesDir, '19.0.0'), '# Heading\n\nCombined body.');
  assert.equal(readChangelogBody.length, 2);
});

test('the universal Modrinth version resolves release metadata for every supported loader', () => {
  const repoConfig = config.GriefPrevention3D;
  const project = repoConfig.modrinth_releases[0];
  const metadata = resolveProjectReleaseMetadata({
    repoName: 'GriefPrevention3D',
    version: '19.0.0',
    project,
    repoConfig,
    docsDependencies: [{ project_id: 'ignored', dependency_type: 'optional' }],
  });

  assert.deepEqual(metadata, {
    projectId: 'pqVXF7b5',
    version: '19.0.0',
    name: 'GriefPrevention3D v19.0.0',
    gameVersions: project.game_versions,
    loaders: ['bukkit', 'folia', 'paper', 'purpur', 'spigot', 'fabric', 'neoforge'],
    dependencies: project.dependencies,
    environment: 'dedicated_server_only',
    versionType: 'release',
    featured: false,
    status: 'listed',
  });
});

test('the upload stays inside NeoForge/Fabric floor and the release widens the listing', () => {
  const universal = config.GriefPrevention3D.modrinth_releases[0];
  const plan = planGameVersions({
    gameVersions: universal.game_versions,
    loaders: universal.loaders,
  });

  assert.equal(plan.createGameVersions[0], '1.20.1');
  assert.ok(!plan.createGameVersions.includes('1.8.8'));
  assert.ok(!plan.createGameVersions.includes('1.14'));
  assert.ok(!plan.createGameVersions.includes('1.20'));
  assert.ok(plan.createGameVersions.includes('1.20.1'));
  assert.ok(plan.createGameVersions.includes('26.3'));
  assert.deepEqual(plan.patchGameVersions, universal.game_versions);
});

test('listings that already clear Fabric floor publish in a single request', () => {
  const withoutFabric = planGameVersions({
    gameVersions: ['1.8.8', '1.21.11'],
    loaders: ['paper', 'spigot'],
  });
  assert.deepEqual(withoutFabric.createGameVersions, ['1.8.8', '1.21.11']);
  assert.equal(withoutFabric.patchGameVersions, null);

  const fabricOnly = planGameVersions({
    gameVersions: ['1.14', '26.3'],
    loaders: ['fabric'],
  });
  assert.deepEqual(fabricOnly.createGameVersions, ['1.14', '26.3']);
  assert.equal(fabricOnly.patchGameVersions, null);

  const empty = planGameVersions({ gameVersions: [], loaders: ['fabric'] });
  assert.deepEqual(empty.createGameVersions, []);
  assert.equal(empty.patchGameVersions, null);

  const snapshots = planGameVersions({
    gameVersions: ['17w47a', '1.14'],
    loaders: ['fabric'],
  });
  assert.deepEqual(snapshots.createGameVersions, ['1.14']);
  assert.deepEqual(snapshots.patchGameVersions, ['17w47a', '1.14']);
});

test('the publisher PATCHes the widened range onto the created version', () => {
  assert.match(changelogScript, /planGameVersions\(metadata\)/);
  assert.match(changelogScript, /editModrinthVersionGameVersions\(\{/);
  assert.match(changelogScript, /gameVersions: plan\.patchGameVersions/);
});

test('GriefPrevention3D and GPExpansion release together, GriefPrevention3D first', () => {
  assert.match(workflow, /- GriefPrevention3D \+ GPExpansion\n/);
  assert.match(workflow, /gpexpansion_version:/);
  // max-parallel is 1, so matrix order is release order: the addon follows the release it was checked against.
  assert.match(
    workflow,
    /"GriefPrevention3D \+ GPExpansion"\)[\s\S]*?\{\\"repository\\":\\"GriefPrevention3D\\",\\"version\\":\\"\$\{\{ inputs\.version \}\}\\"\},\{\\"repository\\":\\"GPExpansion\\",\\"version\\":\\"\$gv\\"\}/,
  );
  assert.match(workflow, /Set gpexpansion_version for a GriefPrevention3D \+ GPExpansion release/);
});
