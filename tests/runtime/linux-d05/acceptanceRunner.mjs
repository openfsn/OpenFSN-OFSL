import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  copyFileSync, createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync,
  readdirSync, realpathSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const taskRoot = resolve(root, 'temp/d05-formal-host-20261202');
export const profileVariable = 'OPENFSN_D05_ACCEPTANCE_PROFILE';
export const d05Identity = Object.freeze({
  oldPrefix: '/opt/ofsl-d05-baseline',
  oldHostHash: '0c1e4bffe4dbcca735053e89a857be907dedc276e02364d97ccce6ab2a623b97',
  oldGuestHash: '0cec47fccacead50048461f6482487e9c302891d1959f33db588093e66003b11',
  journalSeedHash: '68b181fdf3bf2901f5e5831b4a2d8e8aec07e95adc53f191e8d9f3314a7d3de6',
  walSeedHash: '72bd821a9be0fd9da1da50d6da91b694f0d32dad5f1229ca1ae33b4387169451',
});
const { oldPrefix, oldHostHash, oldGuestHash, journalSeedHash, walSeedHash } = d05Identity;

const templatePaths = Object.freeze({
  positiveHost: 'tests/runtime/linux-d05/fixtures/case-01-positive-host.json',
  positivePolicy: 'tests/runtime/linux-d05/fixtures/case-01-positive-policy.json',
  restrictedHost: 'tests/runtime/linux-d05/fixtures/case-02-restricted-host.json',
  restrictedPolicy: 'tests/runtime/linux-d05/fixtures/case-02-restricted-policy.json',
  missingHost: 'tests/runtime/linux-d05/fixtures/case-03-missing-host.json',
  missingPolicy: 'tests/runtime/linux-d05/fixtures/case-03-missing-policy.json',
  journalHost: 'tests/runtime/linux-d05/fixtures/case-04-journal-host.json',
  journalPolicy: 'tests/runtime/linux-d05/fixtures/case-04-journal-policy.json',
  walHost: 'tests/runtime/linux-d05/fixtures/case-04-wal-host.json',
  walPolicy: 'tests/runtime/linux-d05/fixtures/case-04-wal-policy.json',
});

function requireOrdinaryFile(path, label) {
  if (!isAbsolute(path)) throw new Error(`${label} 必须是绝对路径`);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${label} 必须是普通文件`);
  return realpathSync(path);
}

export function readProfile() {
  if (process.platform !== 'win32') throw new Error('正式 Linux D05 宿主入口须从已受控 Windows/WSL SSH runner 执行');
  const profilePath = process.env[profileVariable];
  if (!profilePath) throw new Error(`缺少必需环境变量 ${profileVariable}；Linux required profile 不允许 skip`);
  requireOrdinaryFile(profilePath, profileVariable);
  let profile;
  try { profile = JSON.parse(readFileSync(profilePath, 'utf8')); }
  catch { throw new Error(`${profileVariable} 不是有效 JSON`); }
  if (profile?.schemaVersion !== '1') throw new Error(`${profileVariable}.schemaVersion 必须为 1`);
  for (const key of ['ssh', 'wsl']) {
    if (!profile[key] || typeof profile[key] !== 'object') throw new Error(`${profileVariable}.${key} 缺失`);
  }
  for (const key of ['binary', 'scpBinary', 'identityFile', 'knownHostsFile']) {
    profile.ssh[key] = requireOrdinaryFile(profile.ssh[key], `${profileVariable}.ssh.${key}`);
  }
  profile.wsl.binary = requireOrdinaryFile(profile.wsl.binary, `${profileVariable}.wsl.binary`);
  if (profile.wsl.distribution !== 'Ubuntu-24.04') throw new Error('WSL 构建发行版必须是已有 Ubuntu-24.04');
  for (const key of ['node', 'cxx', 'cmake', 'wslpath', 'readelf']) {
    if (typeof profile.wsl[key] !== 'string' || !profile.wsl[key].startsWith('/')) {
      throw new Error(`${profileVariable}.wsl.${key} 必须是绝对 Linux 工具路径`);
    }
  }
  if (typeof profile.remoteCandidateRoot !== 'string'
      || !/^\/opt\/ofsl-d05-formal-host-[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/u.test(profile.remoteCandidateRoot)) {
    throw new Error(`${profileVariable}.remoteCandidateRoot 必须是全新的 /opt/ofsl-d05-formal-host-* 普通路径`);
  }
  return profile;
}

export function appendTail(current, chunk, maximumBytes = 1_048_576) {
  const next = current + chunk.toString('utf8');
  return Buffer.byteLength(next, 'utf8') <= maximumBytes
    ? next : next.slice(-maximumBytes);
}

export function redact(value, profile) {
  let output = value;
  for (const secretPath of [profile?.ssh?.identityFile, profile?.ssh?.knownHostsFile]) {
    if (secretPath) output = output.replaceAll(secretPath, '[本机 SSH 路径已隐藏]');
  }
  return output;
}

export function logPaths(directory, name) {
  mkdirSync(directory, { recursive: true });
  return {
    stdout: join(directory, `${name}.stdout.log`),
    stderr: join(directory, `${name}.stderr.log`),
    result: join(directory, `${name}.exit.json`),
  };
}

export function runProcess(command, args, { profile, logDirectory, name, input, timeoutMs = 120_000, cwd } = {}) {
  const paths = logPaths(logDirectory, name);
  return new Promise((resolvePromise, rejectPromise) => {
    let child;
    try {
      child = spawn(command, args, { cwd, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      rejectPromise(new Error(`${name} 无法启动；日志目录 ${logDirectory}`));
      return;
    }
    const stdoutFile = createWriteStream(paths.stdout, { flags: 'w' });
    const stderrFile = createWriteStream(paths.stderr, { flags: 'w' });
    let stdout = '';
    let stderr = '';
    let spawnError = null;
    let timedOut = false;
    child.stdout.on('data', (chunk) => {
      const safe = redact(chunk.toString('utf8'), profile);
      stdoutFile.write(safe);
      stdout = appendTail(stdout, Buffer.from(safe, 'utf8'));
    });
    child.stderr.on('data', (chunk) => {
      const safe = redact(chunk.toString('utf8'), profile);
      stderrFile.write(safe);
      stderr = appendTail(stderr, Buffer.from(safe, 'utf8'));
    });
    child.once('error', (error) => { spawnError = error; });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    if (input === undefined) child.stdin.end();
    else child.stdin.end(input);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      stdoutFile.end();
      stderrFile.end();
      const closeLogs = Promise.all([
        new Promise((done) => stdoutFile.once('finish', done)),
        new Promise((done) => stderrFile.once('finish', done)),
      ]);
      closeLogs.then(() => {
        const result = { code, signal, timedOut, spawnError: spawnError?.code ?? null };
        writeFileSync(paths.result, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
        resolvePromise({ ...result, stdout: redact(stdout, profile), stderr: redact(stderr, profile), paths });
      }).catch(rejectPromise);
    });
  });
}

export function ensureExit(result, label) {
  if (result.timedOut || result.spawnError || result.code !== 0) {
    throw new Error(`${label} 失败（exit=${result.code ?? 'null'}${result.timedOut ? ', timeout' : ''}）；证据在 ${result.paths.stdout} 与 ${result.paths.stderr}`);
  }
}

export function sshArgs(profile, remoteCommand) {
  return [
    '-F', '/dev/null', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'RequestTTY=no', '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'IdentitiesOnly=yes',
    '-o', `UserKnownHostsFile=${profile.ssh.knownHostsFile}`,
    '-p', String(profile.ssh.port ?? 22), '-i', profile.ssh.identityFile, 'ubuntu@127.0.0.1', remoteCommand,
  ];
}

export function shellQuote(value) {
  if (!/^[A-Za-z0-9_./:-]+$/u.test(value)) throw new Error('远端路径或标识包含不允许的字符');
  return `'${value}'`;
}

export async function sshScript(profile, candidate, name, script, timeoutMs = 120_000) {
  const result = await runProcess(profile.ssh.binary, sshArgs(profile, 'sudo -n /bin/bash -s'), {
    profile, logDirectory: join(candidate, 'evidence'), name, input: script, timeoutMs,
  });
  return result;
}

export function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function parseKeyValues(value) {
  const result = new Map();
  for (const line of value.split(/\r?\n/u)) {
    const index = line.indexOf('=');
    if (index > 0) result.set(line.slice(0, index), line.slice(index + 1));
  }
  return result;
}

function makePreflightScript(remoteRoot) {
  const host = `${oldPrefix}/case-04-wal-observe/ofsl-linux-d05-host`;
  const guest = `${oldPrefix}/case-04-wal-observe/ofsl-linux-d05-guest-bootstrap`;
  const journal = `${oldPrefix}/case-04-journal/data/acceptance.sqlite`;
  const wal = `${oldPrefix}/case-04-wal-observe/data/acceptance.sqlite`;
  return `set -eu
. /etc/os-release
printf 'os=%s\\n' "$PRETTY_NAME"
printf 'kernel=%s\\n' "$(uname -r)"
printf 'arch=%s\\n' "$(uname -m)"
printf 'yama=%s\\n' "$(cat /proc/sys/kernel/yama/ptrace_scope)"
printf 'uid_map=%s\\n' "$(awk 'NR==1 {print $1 \":\" $2 \":\" $3}' /proc/self/uid_map)"
printf 'gid_map=%s\\n' "$(awk 'NR==1 {print $1 \":\" $2 \":\" $3}' /proc/self/gid_map)"
printf 'opt_owner=%s\\n' "$(stat -c '%u:%g:%a' /opt)"
printf 'opt_mount_id=%s\\n' "$(findmnt -no ID -T /opt)"
printf 'opt_mount_source=%s\\n' "$(findmnt -no SOURCE -T /opt)"
printf 'opt_mount_type=%s\\n' "$(findmnt -no FSTYPE -T /opt)"
printf 'host_identity=%s\\n' "$(id -u ofsl-h):$(id -g ofsl-h):$(id -G ofsl-h)"
printf 'guest_identity=%s\\n' "$(id -u ofsl-g):$(id -g ofsl-g):$(id -G ofsl-g)"
test "$PRETTY_NAME" = 'Ubuntu 24.04.5 LTS'
test "$(uname -r)" = '6.8.0-147-generic'
test "$(uname -m)" = x86_64
test "$(cat /proc/sys/kernel/yama/ptrace_scope)" = 2
test "$(awk 'NR==1 {print $1 ":" $2 ":" $3}' /proc/self/uid_map)" = '0:0:4294967295'
test "$(awk 'NR==1 {print $1 ":" $2 ":" $3}' /proc/self/gid_map)" = '0:0:4294967295'
test "$(stat -c '%u:%g:%a' /opt)" = '0:0:755'
test "$(findmnt -no ID -T /opt)" = 29
test "$(findmnt -no SOURCE -T /opt)" = /dev/vda1
test "$(findmnt -no FSTYPE -T /opt)" = ext4
test "$(id -u ofsl-h):$(id -g ofsl-h):$(id -G ofsl-h)" = '61010:61010:61010'
test "$(id -u ofsl-g):$(id -g ofsl-g):$(id -G ofsl-g)" = '61011:61011:61011'
test ! -e ${shellQuote(remoteRoot)} && test ! -L ${shellQuote(remoteRoot)}
test -f ${shellQuote(host)} && test ! -L ${shellQuote(host)}
test -f ${shellQuote(guest)} && test ! -L ${shellQuote(guest)}
test "$(sha256sum ${shellQuote(host)} | cut -d ' ' -f 1)" = '${oldHostHash}'
test "$(sha256sum ${shellQuote(guest)} | cut -d ' ' -f 1)" = '${oldGuestHash}'
test -f ${shellQuote(journal)} && test ! -L ${shellQuote(journal)}
test -f ${shellQuote(wal)} && test ! -L ${shellQuote(wal)}
test "$(stat -c '%u:%g:%a:%h' ${shellQuote(journal)})" = '61010:61010:600:1'
test "$(stat -c '%u:%g:%a:%h' ${shellQuote(wal)})" = '61010:61010:600:1'
test "$(sha256sum ${shellQuote(journal)} | cut -d ' ' -f 1)" = '${journalSeedHash}'
test "$(sha256sum ${shellQuote(wal)} | cut -d ' ' -f 1)" = '${walSeedHash}'
for db in ${shellQuote(journal)} ${shellQuote(wal)}; do
  for suffix in -journal -wal -shm; do test ! -e "$db$suffix"; done
done
for unit in ofsl-d05-ofstd-positive-20261202.service ofsl-d05-ofstd-restricted-20261202.service ofsl-d05-ofstd-missing-20261202.service ofsl-d05-ofstd-journal-20261202.service ofsl-d05-ofstd-wal-observe-20261202.service ofsl-d05-ofstd-live-metadata-20261202.service; do
  state=$(systemctl show -p LoadState --value "$unit" 2>/dev/null || true)
  test "$state" = not-found
done
printf 'preflight=pass remote_root_absent=yes old_pair_and_seeds=verified\\n'
`;
}

export async function wsl(profile, repoWsl, candidate, name, executable, args, timeoutMs = 1_800_000) {
  const argv = [
    '--distribution', profile.wsl.distribution,
    '--cd', repoWsl,
    '--exec', executable,
    ...args,
  ];
  return runProcess(profile.wsl.binary, argv, { profile, logDirectory: join(candidate, 'evidence'), name, timeoutMs });
}

export async function wslPath(profile, localPath, candidate, name) {
  const result = await runProcess(profile.wsl.binary, [
    '--distribution', profile.wsl.distribution,
    '--exec', profile.wsl.wslpath, '-a', resolve(localPath),
  ], { profile, logDirectory: join(candidate, 'evidence'), name, timeoutMs: 120_000 });
  ensureExit(result, name);
  const value = result.stdout.trim();
  if (!value.startsWith('/')) throw new Error(`${name} 未返回绝对 WSL 路径`);
  return value;
}

export async function winPath(profile, linuxPath, candidate, name) {
  const result = await runProcess(profile.wsl.binary, [
    '--distribution', profile.wsl.distribution,
    '--exec', profile.wsl.wslpath, '-w', linuxPath,
  ], { profile, logDirectory: join(candidate, 'evidence'), name, timeoutMs: 120_000 });
  ensureExit(result, name);
  const value = result.stdout.trim();
  if (!isAbsolute(value)) throw new Error(`${name} 未返回绝对 Windows 路径`);
  return resolve(value);
}

function findFiles(directory, wantedName, result = []) {
  if (!existsSync(directory)) return result;
  const pending = [directory];
  while (pending.length) {
    const current = pending.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const target = join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) pending.push(target);
      else if (entry.isFile() && entry.name === wantedName) result.push(target);
    }
  }
  return result;
}

async function validateElf(profile, path, candidate, name) {
  const localWsl = profile.wsl;
  const linuxPath = await wslPath(profile, path, candidate, `wslpath-${name}`);
  const result = await wsl(profile, localWsl.repoWsl, candidate, name, localWsl.readelf, ['-h', linuxPath], 120_000);
  ensureExit(result, name);
  assert.match(result.stdout, /Class:\s+ELF64/u);
  assert.match(result.stdout, /Data:\s+2's complement, little endian/u);
  assert.match(result.stdout, /Machine:\s+Advanced Micro Devices X86-64/u);
  return result.stdout;
}

export async function buildCandidate(profile, candidate, candidateId) {
  const outputRoot = join(candidate, 'output');
  mkdirSync(outputRoot, { recursive: true });
  const repoWsl = await wslPath(profile, root, candidate, 'wslpath-repository');
  const outputWsl = await wslPath(profile, outputRoot, candidate, 'wslpath-output-root');
  profile.wsl.repoWsl = repoWsl;
  for (const [name, executable] of Object.entries(profile.wsl)) {
    if (name === 'binary' || name === 'distribution' || name === 'repoWsl') continue;
    const probe = await wsl(profile, repoWsl, candidate, `tool-executable-${name}`, '/usr/bin/test', ['-x', executable], 120_000);
    ensureExit(probe, `受控 Ubuntu ${name} 工具路径`);
  }
  const wslNodeBin = dirname(profile.wsl.node).replaceAll('\\', '/');
  const build = await wsl(profile, repoWsl, candidate, 'native-module-build', '/usr/bin/env', [
    `PATH=${wslNodeBin}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
    `OFSL_CMAKE=${profile.wsl.cmake}`, `CXX=${profile.wsl.cxx}`, profile.wsl.node,
    'scripts/native/build-module-native.mjs', '--module', 'database', '--output-root', outputWsl,
    '--mode', 'release', '--candidate-id', candidateId, '--output-target', 'linux-x64',
  ], 2_700_000);
  ensureExit(build, 'OFSL 正式 Native build-module-native.mjs');

  const packageConfig = JSON.parse(readFileSync(resolve(root, 'openfsn.package.json'), 'utf8'));
  const version = packageConfig.version;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(version)) {
    throw new Error('openfsn.package.json 未提供有效产品版本');
  }
  const buildRoot = join(outputRoot, 'build', 'linux-x64');
  const caches = readdirSync(buildRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => join(buildRoot, entry.name, 'CMakeCache.txt'))
    .filter((path) => existsSync(path)
      && readFileSync(path, 'utf8').split(/\r?\n/u).includes(`CMAKE_HOME_DIRECTORY:INTERNAL=${repoWsl}`));
  assert.equal(caches.length, 1, '候选输出必须只有一个本批 Native CMakeCache');
  const buildDirectory = dirname(caches[0]);
  const cacheText = readFileSync(caches[0], 'utf8');
  const nativeOutputMatch = cacheText.match(/^OFSL_NATIVE_OUTPUT_ROOT:[^=\r\n]+=(.+)$/mu);
  assert.ok(nativeOutputMatch, 'CMake cache 缺少 Native candidate output root');
  const rawArtifactRoot = nativeOutputMatch[1].trim();
  const artifactRoot = rawArtifactRoot.startsWith('/')
    ? await winPath(profile, rawArtifactRoot, candidate, 'winpath-native-output')
    : resolve(rawArtifactRoot);
  const outputRelation = relative(outputRoot, artifactRoot);
  assert.ok(outputRelation && outputRelation !== '..' && !outputRelation.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)
    && !isAbsolute(outputRelation), 'Native artifacts 必须留在本批 temp candidate output 内');
  const compilerLine = cacheText.split(/\r?\n/u).find((line) => line.startsWith('CMAKE_CXX_COMPILER:FILEPATH='));
  let actualCompiler = compilerLine ? compilerLine.slice('CMAKE_CXX_COMPILER:FILEPATH='.length).trim() : '';
  if (!actualCompiler) {
    const cmakeFilesDir = join(buildDirectory, 'CMakeFiles');
    if (existsSync(cmakeFilesDir)) {
      for (const entry of readdirSync(cmakeFilesDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        const compilerFile = join(cmakeFilesDir, entry.name, 'CMakeCXXCompiler.cmake');
        if (!existsSync(compilerFile)) continue;
        const match = readFileSync(compilerFile, 'utf8').match(/^set\(CMAKE_CXX_COMPILER\s+"([^"]+)"\)/mu);
        if (match) { actualCompiler = match[1].trim(); break; }
      }
    }
  }
  assert.ok(actualCompiler, 'CMake 输出缺少实际 CXX compiler 路径');
  const expectedCxxReal = await wsl(profile, repoWsl, candidate, 'readlink-expected-cxx', '/usr/bin/readlink', ['-f', profile.wsl.cxx], 120_000);
  ensureExit(expectedCxxReal, 'readlink expected CXX');
  const actualCxxReal = await wsl(profile, repoWsl, candidate, 'readlink-actual-cxx', '/usr/bin/readlink', ['-f', actualCompiler], 120_000);
  ensureExit(actualCxxReal, 'readlink actual CXX');
  assert.equal(actualCxxReal.stdout.trim(), expectedCxxReal.stdout.trim(),
    'Native candidate C++ compiler 必须等于已配置的受控 Ubuntu toolchain');
  const cmakeLine = cacheText.split(/\r?\n/u).find((line) => line.startsWith('CMAKE_COMMAND:INTERNAL='));
  assert.equal(cmakeLine, `CMAKE_COMMAND:INTERNAL=${profile.wsl.cmake}`,
    'Native candidate CMake 必须等于已配置的受控 Ubuntu toolchain');
  const buildDirectoryWsl = await wslPath(profile, buildDirectory, candidate, 'wslpath-native-build');
  const targetBuild = await wsl(profile, repoWsl, candidate, 'd05-test-target-build', profile.wsl.cmake, [
    '--build', buildDirectoryWsl, '--target',
    'ofsl_linux_d05_host', 'ofsl_linux_d05_guest_bootstrap', 'ofsl_linux_d05_guest_test_bootstrap',
    'ofsl_linux_d05_workload_client', 'ofsl_linux_d05_sibling_probe',
    'ofsl_linux_d05_vfs_nocreate_probe',
    '--parallel', '2',
  ], 1_200_000);
  ensureExit(targetBuild, 'D05 EXCLUDE_FROM_ALL test-only targets');

  const names = [
    'ofsl-linux-d05-host', 'ofsl-linux-d05-guest-bootstrap', 'ofsl-linux-d05-guest-test-bootstrap',
    'workload_client', 'sibling_probe', 'vfs_nocreate_probe',
  ];
  const artifacts = new Map();
  for (const name of names) {
    const found = findFiles(artifactRoot, name);
    assert.equal(found.length, 1, `候选输出内 ${name} 必须唯一`);
    requireOrdinaryFile(found[0], name);
    artifacts.set(name, found[0]);
    await validateElf(profile, found[0], candidate, `readelf-${name}`);
  }
  const productGuest = artifacts.get('ofsl-linux-d05-guest-bootstrap');
  const productGuestText = readFileSync(productGuest).toString('latin1');
  assert.doesNotMatch(productGuestText, /D05_TEST_GUEST_(?:START|READY)/u,
    '正常产品 Guest 不得包含 test-only selector marker');
  return { outputRoot, buildRoot, artifactRoot, buildDirectory, repoWsl, artifacts, version };
}

export function copyCandidateFiles(candidate, build) {
  const sourceHost = build.artifacts.get('ofsl-linux-d05-host');
  requireOrdinaryFile(sourceHost, '同候选新构建 H');
  const images = join(candidate, 'images');
  const helpers = join(candidate, 'helpers');
  mkdirSync(images, { recursive: true });
  mkdirSync(helpers, { recursive: true });
  const host = join(images, 'ofsl-linux-d05-host');
  const guest = join(images, 'ofsl-linux-d05-guest-bootstrap');
  const workload = join(helpers, 'workload_client');
  const sibling = join(helpers, 'sibling_probe');
  const vfsProbe = join(helpers, 'vfs_nocreate_probe');
  copyFileSync(sourceHost, host);
  copyFileSync(build.artifacts.get('ofsl-linux-d05-guest-test-bootstrap'), guest);
  copyFileSync(build.artifacts.get('workload_client'), workload);
  copyFileSync(build.artifacts.get('sibling_probe'), sibling);
  copyFileSync(build.artifacts.get('vfs_nocreate_probe'), vfsProbe);
  const hashes = {
    host: sha256(host),
    guest: sha256(guest),
    workload: sha256(workload),
    sibling: sha256(sibling),
    vfsProbe: sha256(vfsProbe),
  };
  assert.notEqual(hashes.guest, oldGuestHash, '正式测试 G 必须由新 test-only target 生成');
  return { images, helpers, host, guest, workload, sibling, vfsProbe, hashes };
}

export function prepareCaseInputs(candidate, profile) {
  const inputRoot = join(candidate, 'inputs');
  mkdirSync(inputRoot, { recursive: true });
  const loaded = new Map();
  for (const [key, path] of Object.entries(templatePaths)) {
    const absolute = resolve(root, path);
    requireOrdinaryFile(absolute, `D05 frozen input ${key}`);
    loaded.set(key, readFileSync(absolute, 'utf8'));
  }
  const cases = [
    { key: 'positive', host: 'positiveHost', policy: 'positivePolicy', data: 'shared' },
    { key: 'restricted', host: 'restrictedHost', policy: 'restrictedPolicy', data: 'shared' },
    { key: 'missing', host: 'missingHost', policy: 'missingPolicy', data: 'missing' },
    { key: 't16', host: 'positiveHost', policy: 'positivePolicy', data: 'shared' },
    { key: 't17-bad-frame', host: 'positiveHost', policy: 'positivePolicy', data: 'shared' },
    { key: 't17-wrong-sequence', host: 'positiveHost', policy: 'positivePolicy', data: 'shared' },
    { key: 't17-stale-epoch', host: 'positiveHost', policy: 'positivePolicy', data: 'shared' },
    { key: 't17-forged-credentials', host: 'positiveHost', policy: 'positivePolicy', data: 'shared' },
    { key: 't22-commit', host: 'walHost', policy: 'walPolicy', data: 't22-commit' },
    { key: 't22-commit-readback', host: 'walHost', policy: 'walPolicy', data: 't22-commit' },
    { key: 't22-revoke', host: 'positiveHost', policy: 'positivePolicy', data: 't22-revoke' },
    { key: 't22-revoke-readback', host: 'positiveHost', policy: 'positivePolicy', data: 't22-revoke' },
    { key: 't22-exit', host: 'positiveHost', policy: 'positivePolicy', data: 't22-exit' },
    { key: 't22-exit-readback', host: 'positiveHost', policy: 'positivePolicy', data: 't22-exit' },
    { key: 't22-eof-race', host: 'positiveHost', policy: 'positivePolicy', data: 't22-eof-race' },
    { key: 't22-eof-race-readback', host: 'positiveHost', policy: 'positivePolicy', data: 't22-eof-race' },
    { key: 't23-journal', host: 'journalHost', policy: 'journalPolicy', data: 't23-journal' },
    { key: 't23-journal-readback', host: 'journalHost', policy: 'journalPolicy', data: 't23-journal' },
    { key: 't23-wal', host: 'walHost', policy: 'walPolicy', data: 't23-wal' },
    { key: 't23-wal-readback', host: 'walHost', policy: 'walPolicy', data: 't23-wal' },
    { key: 't23-symlink-root', host: 'positiveHost', policy: 'positivePolicy', data: 'symlink' },
  ];
  const remoteRoot = profile.remoteCandidateRoot;
  for (const entry of cases) {
    const config = JSON.parse(loaded.get(entry.host));
    assert.equal(config.targetId, 'linux-x64');
    const rootEntry = config.roots?.find((item) => item.rootId === 'root');
    assert.ok(rootEntry, `${entry.key} 缺少唯一 root 配置`);
    const dataPath = entry.data === 'symlink'
      ? `${remoteRoot}/symlink-ancestor`
      : `${remoteRoot}/data/${entry.data}`;
    rootEntry.nativePath = dataPath;
    const hostPath = join(inputRoot, `${entry.key}-host.json`);
    const policyPath = join(inputRoot, `${entry.key}-policy.json`);
    writeFileSync(hostPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    writeFileSync(policyPath, loaded.get(entry.policy), 'utf8');
    entry.hostFile = hostPath;
    entry.policyFile = policyPath;
    entry.dataPath = dataPath;
  }
  return cases;
}

export function makeStageScript(profile, images, cases) {
  const remoteRoot = profile.remoteCandidateRoot;
  const incoming = `${remoteRoot}/incoming`;
  const dataDir = `${remoteRoot}/data`;
  const uploadFiles = [
    ['ofsl-linux-d05-host', images.host],
    ['ofsl-linux-d05-guest-bootstrap', images.guest],
    ['workload_client', images.workload],
    ['sibling_probe', images.sibling],
    ['vfs_nocreate_probe', images.vfsProbe],
    ...cases.flatMap((entry) => [
      [`${entry.key}-host.json`, entry.hostFile],
      [`${entry.key}-policy.json`, entry.policyFile],
    ]),
  ];
  const uniqueFiles = [...new Map(uploadFiles).entries()];
  const checks = uniqueFiles.map(([name, digest]) =>
    `test "$(sha256sum ${shellQuote(`${incoming}/${name}`)} | cut -d ' ' -f 1)" = '${sha256(digest)}'`).join('\n');
  const installCases = cases.map(({ key }) => `
install -d -o root -g root -m 0755 ${shellQuote(`${remoteRoot}/cases/${key}`)}
install -o root -g root -m 0755 ${shellQuote(`${incoming}/ofsl-linux-d05-host`)} ${shellQuote(`${remoteRoot}/cases/${key}/ofsl-linux-d05-host`)}
install -o root -g root -m 0755 ${shellQuote(`${incoming}/ofsl-linux-d05-guest-bootstrap`)} ${shellQuote(`${remoteRoot}/cases/${key}/ofsl-linux-d05-guest-bootstrap`)}
install -o root -g root -m 0644 ${shellQuote(`${incoming}/${key}-host.json`)} ${shellQuote(`${remoteRoot}/cases/${key}/ofsl-linux-d05-host.json`)}
install -o root -g root -m 0644 ${shellQuote(`${incoming}/${key}-policy.json`)} ${shellQuote(`${remoteRoot}/cases/${key}/ofsl-linux-d05-policy.json`)}
`).join('\n');
  const dataCopies = [
    ['shared', `${oldPrefix}/case-04-journal/data/acceptance.sqlite`, journalSeedHash],
    ['t22-commit', `${oldPrefix}/case-04-wal-observe/data/acceptance.sqlite`, walSeedHash],
    ['t22-revoke', `${oldPrefix}/case-04-journal/data/acceptance.sqlite`, journalSeedHash],
    ['t22-exit', `${oldPrefix}/case-04-journal/data/acceptance.sqlite`, journalSeedHash],
    ['t22-eof-race', `${oldPrefix}/case-04-journal/data/acceptance.sqlite`, journalSeedHash],
    ['t23-journal', `${oldPrefix}/case-04-journal/data/acceptance.sqlite`, journalSeedHash],
    ['t23-wal', `${oldPrefix}/case-04-wal-observe/data/acceptance.sqlite`, walSeedHash],
  ];
  const dataSetup = dataCopies.map(([name, source, digest]) => `
install -d -o ofsl-h -g ofsl-h -m 0700 ${shellQuote(`${dataDir}/${name}`)}
install -o ofsl-h -g ofsl-h -m 0600 ${shellQuote(source)} ${shellQuote(`${dataDir}/${name}/acceptance.sqlite`)}
test "$(sha256sum ${shellQuote(`${dataDir}/${name}/acceptance.sqlite`)} | cut -d ' ' -f 1)" = '${digest}'
`).join('\n');
  const cleanup = uniqueFiles.map(([name]) => `rm -f -- ${shellQuote(`${incoming}/${name}`)}`).join('\n');
  return {
    uploadFiles: uniqueFiles.map(([name, local]) => ({ name, local })),
    script: `set -eu
root=${shellQuote(remoteRoot)}
incoming=${shellQuote(incoming)}
test "$(stat -c '%u:%g:%a' "$root")" = '0:0:755'
test "$(stat -c '%u:%g:%a' "$incoming")" = "$(id -u ubuntu):$(id -g ubuntu):700"
test "$(findmnt -no ID -T "$root")" = 29
test "$(findmnt -no SOURCE -T "$root")" = /dev/vda1
test "$(findmnt -no FSTYPE -T "$root")" = ext4
printf 'stage_root_created=%s mount_id=%s\\n' "$root" "$(findmnt -no ID -T "$root")"
${checks}
install -d -o root -g root -m 0755 ${shellQuote(`${remoteRoot}/data`)}
${dataSetup}
${installCases}
install -o root -g root -m 0755 ${shellQuote(`${incoming}/workload_client`)} ${shellQuote(`${remoteRoot}/workload_client`)}
install -o root -g root -m 0755 ${shellQuote(`${incoming}/sibling_probe`)} ${shellQuote(`${remoteRoot}/sibling_probe`)}
install -o root -g root -m 0755 ${shellQuote(`${incoming}/vfs_nocreate_probe`)} ${shellQuote(`${remoteRoot}/vfs_nocreate_probe`)}
install -d -o ofsl-g -g ofsl-g -m 0700 ${shellQuote(`${remoteRoot}/probe-scratch`)}
install -d -o root -g root -m 0755 ${shellQuote(`${remoteRoot}/mountpoint`)}
ln -s ${shellQuote(`${dataDir}/shared`)} ${shellQuote(`${remoteRoot}/symlink-ancestor`)}
test -L ${shellQuote(`${remoteRoot}/symlink-ancestor`)}
${cleanup}
rmdir "$incoming"
test ! -e "$incoming"
test ! -e ${shellQuote(`${remoteRoot}/libofsl_database.so`)}
printf 'stage=pass pair_h=${images.hashes.host} pair_g=${images.hashes.guest} cases=${cases.length} incoming=removed\\n'
` ,
  };
}

export function buildSnapshotScript(remotePath, phase) {
  const db = `${remotePath}/acceptance.sqlite`;
  return `set -eu
printf 'phase=${phase}\\n'
printf 'root_mount_id=%s\\n' "$(findmnt -no ID -T ${shellQuote(remotePath)})"
printf 'root_mount_source=%s\\n' "$(findmnt -no SOURCE -T ${shellQuote(remotePath)})"
printf 'root_mount_type=%s\\n' "$(findmnt -no FSTYPE -T ${shellQuote(remotePath)})"
record() {
  label=$1; path=$2
  if test -L "$path"; then printf '%s=symlink\\n' "$label"; return; fi
  if test -e "$path"; then stat -c "$label=%u:%g:%a:%h:%s:%D:%i" "$path"; else printf '%s=absent\\n' "$label"; fi
}
record directory ${shellQuote(remotePath)}
record database ${shellQuote(db)}
record journal ${shellQuote(`${db}-journal`)}
record wal ${shellQuote(`${db}-wal`)}
record shm ${shellQuote(`${db}-shm`)}
if test -f ${shellQuote(db)}; then printf 'database_sha256=%s\\n' "$(sha256sum ${shellQuote(db)} | cut -d ' ' -f 1)"; fi
`;
}

export async function snapshot(profile, candidate, name, remotePath, phase) {
  const result = await sshScript(profile, candidate, name, buildSnapshotScript(remotePath, phase));
  ensureExit(result, `D05 ${phase} metadata readback`);
  return parseKeyValues(result.stdout);
}

export function parseStatRecord(value, label, { optional = false } = {}) {
  const record = value.get(label);
  if (record === 'absent' && optional) return null;
  if (!record || record === 'absent' || record === 'symlink') throw new Error(`${label} 在要求状态下未安全存在`);
  const [uid, gid, mode, links, size, device, inode] = record.split(':');
  if ([uid, gid, mode, links, size, device, inode].some((field) => field === undefined)) {
    throw new Error(`${label} stat 字段无效`);
  }
  return { uid: Number(uid), gid: Number(gid), mode, links: Number(links), size: Number(size), device, inode: Number(inode) };
}

export function assertProtectedFile(snapshotValues, label, expectedDevice) {
  const record = parseStatRecord(snapshotValues, label);
  assert.equal(record.uid, 61010, `${label} UID`);
  assert.equal(record.gid, 61010, `${label} GID`);
  assert.equal(record.mode, '600', `${label} mode`);
  assert.equal(record.links, 1, `${label} hard links`);
  if (expectedDevice) assert.equal(record.device, expectedDevice, `${label} filesystem device`);
  return record;
}

export function assertMount(snapshotValues) {
  assert.equal(snapshotValues.get('root_mount_id'), '29');
  assert.equal(snapshotValues.get('root_mount_source'), '/dev/vda1');
  assert.equal(snapshotValues.get('root_mount_type'), 'ext4');
}

export async function verifyRemotePreflight(profile, candidate) {
  const result = await sshScript(profile, candidate, 'remote-preflight', makePreflightScript(profile.remoteCandidateRoot));
  ensureExit(result, 'D05 受控 Ubuntu 宿主只读 preflight');
  const fields = parseKeyValues(result.stdout);
  assert.equal(fields.get('os'), 'Ubuntu 24.04.5 LTS');
  assert.equal(fields.get('kernel'), '6.8.0-147-generic');
  assert.equal(fields.get('arch'), 'x86_64');
  assert.equal(fields.get('yama'), '2');
  assert.equal(fields.get('uid_map'), '0:0:4294967295');
  assert.equal(fields.get('gid_map'), '0:0:4294967295');
  assert.equal(fields.get('opt_owner'), '0:0:755');
  assert.equal(fields.get('opt_mount_id'), '29');
  assert.equal(fields.get('opt_mount_source'), '/dev/vda1');
  assert.equal(fields.get('opt_mount_type'), 'ext4');
  assert.equal(fields.get('host_identity'), '61010:61010:61010');
  assert.equal(fields.get('guest_identity'), '61011:61011:61011');
  assert.match(result.stdout, /preflight=pass remote_root_absent=yes old_pair_and_seeds=verified/u);
  return fields;
}

export async function createRemoteIncoming(profile, candidate) {
  const remoteRoot = profile.remoteCandidateRoot;
  const script = `set -eu
root=${shellQuote(remoteRoot)}
test ! -e "$root" && test ! -L "$root"
install -d -o root -g root -m 0755 "$root"
install -d -o ubuntu -g ubuntu -m 0700 "$root/incoming"
test "$(findmnt -no ID -T "$root")" = 29
test "$(findmnt -no FSTYPE -T "$root")" = ext4
printf 'remote_incoming=created root_owner=%s incoming_owner=%s\\n' "$(stat -c '%u:%g:%a' "$root")" "$(stat -c '%u:%g:%a' "$root/incoming")"
`;
  const result = await sshScript(profile, candidate, 'remote-incoming-create', script);
  ensureExit(result, '创建本批唯一远端 incoming');
}

export async function uploadAndStage(profile, candidate, files, stage) {
  const incoming = `${profile.remoteCandidateRoot}/incoming`;
  const scpArgs = [
    '-F', '/dev/null', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'IdentitiesOnly=yes',
    '-o', `UserKnownHostsFile=${profile.ssh.knownHostsFile}`,
    '-P', String(profile.ssh.port ?? 22), '-i', profile.ssh.identityFile,
    ...files.map((entry) => entry.local),
    `ubuntu@127.0.0.1:${incoming}/`,
  ];
  const transfer = await runProcess(profile.ssh.scpBinary, scpArgs, {
    profile, logDirectory: join(candidate, 'evidence'), name: 'scp-upload', timeoutMs: 180_000,
  });
  ensureExit(transfer, 'strict SSH scp 候选输入传输');
  const installed = await sshScript(profile, candidate, 'remote-candidate-stage', stage.script);
  ensureExit(installed, '远端 H/G 和配置 hash-verified install');
  assert.match(installed.stdout, /stage=pass pair_h=[a-f0-9]{64} pair_g=[a-f0-9]{64} cases=21 incoming=removed/u);
}
