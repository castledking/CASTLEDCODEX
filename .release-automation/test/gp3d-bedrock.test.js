import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const stage = fileURLToPath(new URL('../src/stage-gp3d-bedrock.sh', import.meta.url));
const version = '20.0.0';
const wheel = `endstone_griefprevention3d-${version}-py3-none-any.whl`;

function fixture(t, retry, fault = '') {
  const dir = mkdtempSync(join(tmpdir(), 'GP3D Bedrock '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const assets = join(dir, 'release assets');
  mkdirSync(assets);
  const build = spawnSync('python3', ['-c', String.raw`
from io import BytesIO
import sys, zipfile
fault = sys.argv[1]
engine = BytesIO()
with zipfile.ZipFile(engine, 'w') as jar:
    jar.writestr("META-INF/MANIFEST.MF", "Main-Class: com.griefprevention.endstone.BedrockClaims\r\n")
    if fault != 'engine':
        jar.writestr("com/griefprevention/endstone/BedrockClaims.class", b"class")
pkg = "endstone_griefprevention3d"
info = pkg + "-20.0.0.dist-info/"
with zipfile.ZipFile("sample.whl", 'w') as wheel:
    version = "19.3.9" if fault == 'version' else "20.0.0"
    wheel.writestr(info + "METADATA", f"Name: endstone-griefprevention3d\nVersion: {version}\n")
    wheel.writestr(info + "WHEEL", "Wheel-Version: 1.0\nTag: py3-none-any\n")
    wheel.writestr(info + "RECORD", "")
    entry = "Other" if fault == 'entry' else "GriefPrevention3D"
    wheel.writestr(info + "entry_points.txt", f"[endstone]\ngriefprevention3d = {pkg}.plugin:{entry}\n")
    for name in ("plugin.py", "engine.py", "protection.py"):
        wheel.writestr(pkg + "/" + name, "# module")
    wheel.writestr(pkg + "/claims.jar", engine.getvalue())
`, fault], { cwd: dir, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const executable = (file, body) => writeFileSync(join(dir, file), '#!/bin/bash\nset -eu\n' + body, { mode: 0o755 });
  if (retry) {
    // No checkout, Gradle or dependency installation should be needed for a retry.
    executable('gh', `
test "$1 $2 $3 $4 $5 $6 $7 $8" = "release download v20.0.0 --repo castledking/GriefPrevention3D --pattern ${wheel} --dir"
cp sample.whl "$9/$7"
`);
  } else {
    writeFileSync(join(dir, 'gradle.properties'), 'version=20.0.0\n');
    executable('python3.11', `
test "$1 $2" = "-m venv"
mkdir -p "$3/bin"
printf '#!/bin/bash\\ntest "$*" = "-m pip install -r platforms/endstone/requirements-dev.txt"\\n' > "$3/bin/python"
chmod +x "$3/bin/python"
`);
    executable('gradlew', `
test "$1 $2" = "-Pjitpack=true -Pendstone=true"
test -x "\${3#-PendstonePython=}"
test "$4 $5 $6" = ":endstone:clean :endstone:check --no-daemon"
mkdir -p platforms/endstone/build/dist
cp sample.whl platforms/endstone/build/dist/${wheel}
`);
  }
  const result = spawnSync('bash', [stage, assets], {
    cwd: dir, encoding: 'utf8',
    env: {
      PATH: dir + ':' + process.env.PATH, RUNNER_TEMP: dir, REUSE_GP3D_RELEASE_JAR: String(retry),
      REPO_OWNER: 'castledking', REPO_NAME: 'GriefPrevention3D', VERSION: version, RELEASE_TAG: 'v' + version,
    },
  });
  assert.ok(!readdirSync(dir).some(file => file.startsWith('gp3d-bedrock.')));
  return { dir, assets, result };
}

for (const retry of [false, true]) {
  test(`Bedrock ${retry ? 'retry' : 'build'} stages the installable wheel alone`, t => {
    const { dir, assets, result } = fixture(t, retry);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.deepEqual(readdirSync(assets), [wheel]);
    assert.deepEqual(readFileSync(join(assets, wheel)), readFileSync(join(dir, 'sample.whl')));
  });
}

for (const [fault, message] of [['version', /Wrong project or version/], ['entry', /Wrong plugin entry point/], ['engine', /claim engine/]]) {
  test(`Bedrock rejects a mismatched ${fault} before staging`, t => {
    const { assets, result } = fixture(t, true, fault);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.deepEqual(readdirSync(assets), []);
  });
}
