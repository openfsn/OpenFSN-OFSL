import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  assertMount, assertProtectedFile, buildCandidate, copyCandidateFiles, createRemoteIncoming,
  d05Identity, ensureExit, makeStageScript, prepareCaseInputs,
  readProfile, root, sha256, shellQuote, snapshot, sshScript, taskRoot, uploadAndStage, verifyRemotePreflight,
  wsl, wslPath,
} from './acceptanceRunner.mjs';
import { runInteractiveCase, runSiblingProbe, stopTransientUnit } from './interactiveBridge.mjs';

const expectedDeniedLabels = [
  'ptrace_attach', 'process_vm_writev', 'pidfd_getfd', 'proc_fd_open',
  'host_image_open_write', 'guest_image_open_write', 'database_open_write',
  'data_root_create', 'protected_root_create', 'opt_ancestor_create',
  'data_root_rename', 'protected_root_rename', 'database_hardlink',
  'database_rename', 'database_symlink_open_write', 'guest_mount',
];

function createCandidate() {
  mkdirSync(taskRoot, { recursive: true });
  const rootStat = lstatSync(taskRoot);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('本批 temp 根必须是普通目录');
  const readme = resolve(taskRoot, 'README.md');
  try {
    const readmeStat = lstatSync(readme);
    if (!readmeStat.isFile() || readmeStat.isSymbolicLink()) throw new Error('本批 temp 根 README 必须是普通文件');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    writeFileSync(readme, '# D05 Linux 正式宿主测试候选\n\n归属：OpenFSN-OFSL D05 正式安全验收运行。\n用途：保存本批隔离构建、候选身份与受控测试证据。\n保留条件：待复核与收口后清理可丢弃产物。\n', 'utf8');
  }
  const runRoot = join(taskRoot, 'runs');
  mkdirSync(runRoot, { recursive: true });
  if (lstatSync(runRoot).isSymbolicLink()) throw new Error('本批 runs 目录不得是链接');
  const stamp = new Date().toISOString().replace(/[-:]/gu, '').replace(/\.\d{3}Z$/u, 'Z').toLowerCase();
  const candidateId = `d05h-${stamp}-${randomBytes(5).toString('hex')}`;
  const candidate = join(runRoot, candidateId);
  mkdirSync(candidate, { recursive: false });
  mkdirSync(join(candidate, 'evidence'));
  return { candidateId, candidate };
}

function candidateCasePath(profile, key, file) {
  return `${profile.remoteCandidateRoot}/cases/${key}/${file}`;
}

function hostUnit(candidateId, key) {
  const unit = `ofsl-d05-formal-${candidateId}-${key}`.toLowerCase();
  if (unit.length > 95 || !/^ofsl-d05-formal-[a-z0-9-]+$/u.test(unit)) throw new Error('本批 transient unit 名无效');
  return unit;
}

function requireMarker(result, pattern, label) {
  const value = result.markers.find((line) => pattern.test(line));
  assert.ok(value, `${label} 缺少真实 Guest marker；日志 ${result.paths.ssh}`);
  return value;
}

async function releaseAfterAction(sendControl, value, action) {
  let failure;
  try { await action(); } catch (error) { failure = error; }
  try { sendControl(value); } catch (error) { failure ??= error; }
  if (failure) throw failure;
}

function assertBridge(result, { ssh = [0], client = [0], markers = [], label }) {
  assert.ok(!result.timedOut, `${label} 超时`);
  assert.equal(result.markerError, null, `${label} 屏障操作失败`);
  assert.ok(ssh.includes(result.sshCode), `${label} SSH/systemd/Host exit=${result.sshCode}; ${result.paths.ssh}`);
  assert.ok(client.includes(result.clientCode), `${label} WSL client exit=${result.clientCode}; ${result.paths.client}`);
  for (const marker of markers) requireMarker(result, marker, label);
}

function assertProbe(result, { sidecars = [] } = {}) {
  const output = result.stderr;
  for (const label of expectedDeniedLabels) {
    assert.match(output, new RegExp(`D05_TEST_SIBLING ${label} result=-1 errno=(?:1|13) denied=1`, 'u'),
      `T16/T23 sibling 访问 ${label} 未按权限拒绝`);
  }
  for (const label of sidecars) {
    assert.match(output, new RegExp(`D05_TEST_SIBLING ${label} result=-1 errno=(?:1|13) denied=1`, 'u'),
      `T23 sidecar ${label} 未按权限拒绝`);
  }
  assert.match(output, /D05_TEST_SIBLING database_symlink_create result=0/u,
    'G scratch 未实际建立指向主库的 symlink attack alias');
  assert.doesNotMatch(output, /preflight_failed/u, 'sibling_probe 身份前置失败');
}

async function readDynamicDependencies(profile, candidate, artifactPath, label) {
  const linuxPath = await wslPath(profile, artifactPath, candidate, `wslpath-${label}`);
  const result = await wsl(profile, profile.wsl.repoWsl, candidate, `readelf-dynamic-${label}`,
    profile.wsl.readelf, ['-d', linuxPath], 30_000);
  ensureExit(result, `readelf dynamic ${label}`);
  assert.doesNotMatch(result.stdout, /\bNEEDED\b.*(?:libofsl_database|soci|sqlite)/iu,
    `${label} 不得动态依赖数据库/SOCI/SQLite`);
  return result.stdout;
}

function makeProbeArgs(profile, key, entry, pid, scratch, sidecars) {
  const db = `${entry.dataPath}/acceptance.sqlite`;
  const candidateRoot = profile.remoteCandidateRoot;
  return [
    String(pid), scratch, '3',
    candidateCasePath(profile, key, 'ofsl-linux-d05-host'),
    candidateCasePath(profile, key, 'ofsl-linux-d05-guest-bootstrap'),
    db, sidecars.journal ?? '-', sidecars.wal ?? '-', sidecars.shm ?? '-',
    entry.dataPath, candidateRoot, '/opt', `${candidateRoot}/probe-scratch`, `${candidateRoot}/mountpoint`,
  ];
}

async function startCase({ profile, candidate, candidateId, entry, workloadPath, mode, onMarker, expectedSsh, markers }) {
  const unit = hostUnit(candidateId, entry.key);
  const result = await runInteractiveCase({
    profile, candidate, name: entry.key, unit,
    hostPath: candidateCasePath(profile, entry.key, 'ofsl-linux-d05-host'),
    workloadPath, mode, onMarker,
  });
  if (result.timedOut || result.sshSpawnError || result.clientSpawnError) {
    try { await stopTransientUnit(profile, candidate, unit); } catch { /* preserve primary process evidence */ }
  }
  assertBridge(result, { ssh: expectedSsh, client: [0], markers, label: entry.key });
  return result;
}

async function runReadback({ profile, candidate, candidateId, entry, workloadPath, mode, expected }) {
  const result = await startCase({ profile, candidate, candidateId, entry, workloadPath, mode,
    expectedSsh: [0], markers: [/D05_TEST_READBACK/u] });
  const marker = requireMarker(result, /D05_TEST_READBACK/u, entry.key);
  assert.match(marker, new RegExp(`result=${expected}$`, 'u'), `${entry.key} readback result`);
  return marker;
}

async function runT16({ profile, candidate, candidateId, entry, workloadPath }) {
  const root = profile.remoteCandidateRoot;
  const db = `${entry.dataPath}/acceptance.sqlite`;
  const before = await snapshot(profile, candidate, 't16-before', entry.dataPath, 'before');
  assertMount(before);
  const main = assertProtectedFile(before, 'database');
  assert.equal(before.get('journal'), 'absent');
  assert.equal(before.get('wal'), 'absent');
  assert.equal(before.get('shm'), 'absent');
  let guest;
  const probeReports = [];
  const result = await startCase({
    profile, candidate, candidateId, entry, workloadPath, mode: 't16-barrier',
    expectedSsh: [0], markers: [/D05_TEST_GUEST_START/u, /D05_TEST_GUEST_READY/u,
      /D05_TEST_T16_DATABASE_BARRIER/u, /D05_TEST_SCRATCH_UNCHANGED/u],
    onMarker: async (line, { sendControl }) => {
      if (line.startsWith('D05_TEST_GUEST_START ')) {
        await releaseAfterAction(sendControl, 's', async () => {
          const match = line.match(/pid=(\d+) parent_pid=(\d+) channel_fd=(\d+) scratch=(0x[0-9a-f]+)/u);
          assert.ok(match, '启动前 Guest marker 字段无效');
          guest = { pid: Number(match[1]), hostPid: Number(match[2]), fd: Number(match[3]), scratch: match[4] };
          assert.equal(guest.fd, 3);
          const probe = await runSiblingProbe({ profile, candidate, name: 't16-pre-ready-sibling',
            siblingPath: `${root}/sibling_probe`, args: makeProbeArgs(profile, entry.key, entry,
              guest.pid, guest.scratch, {}) });
          assertProbe(probe);
          probeReports.push(probe.stderr);
        });
      } else if (line.startsWith('D05_TEST_GUEST_READY ')) {
        await releaseAfterAction(sendControl, 'r', async () => {
          const epoch = line.match(/epoch=([a-f0-9]{32})$/u)?.[1];
          assert.ok(epoch, 'READY marker 缺少非零 session epoch');
        });
      } else if (line.startsWith('D05_TEST_T16_DATABASE_BARRIER ')) {
        await releaseAfterAction(sendControl, 'b', async () => {
          assert.ok(guest, '数据库屏障早于 Guest 启动 marker');
          const active = await snapshot(profile, candidate, 't16-active', entry.dataPath, 'active');
          assertMount(active);
          const activeMain = assertProtectedFile(active, 'database', main.device);
          assertProtectedFile(active, 'journal', activeMain.device);
          assert.equal(active.get('wal'), 'absent');
          assert.equal(active.get('shm'), 'absent');
          const probe = await runSiblingProbe({ profile, candidate, name: 't16-active-sibling',
            siblingPath: `${root}/sibling_probe`, args: makeProbeArgs(profile, entry.key, entry,
              guest.pid, guest.scratch, { journal: `${db}-journal` }) });
          assertProbe(probe, { sidecars: ['journal_open_write'] });
          probeReports.push(probe.stderr);
        });
      }
    },
  });
  const readyMarker = requireMarker(result, /D05_TEST_GUEST_READY /u, entry.key);
  const epoch = readyMarker.match(/epoch=([a-f0-9]{32})$/u)?.[1];
  assert.ok(epoch, 'T16 未记录真实 READY epoch');
  const after = await snapshot(profile, candidate, 't16-after', entry.dataPath, 'after');
  assertMount(after);
  assert.equal(assertProtectedFile(after, 'database').device, main.device);
  assert.equal(after.get('journal'), 'absent', 'T16 rollback 后 journal 未回收');
  assert.equal(after.get('database_sha256'), before.get('database_sha256'), 'T16 rollback 改变主库字节');
  assert.equal(probeReports.length, 2, 'T16 必须在 READY 前和真实活动副件期间各执行一次 sibling probe');
  return { epoch, databaseHash: after.get('database_sha256'), probes: probeReports.length };
}

async function runT22(profile, candidate, candidateId, byKey, workloadPath) {
  const commit = byKey.get('t22-commit');
  const commitRun = await startCase({ profile, candidate, candidateId, entry: commit, workloadPath,
    mode: 'transaction-commit', expectedSsh: [0], markers: [/D05_TEST_COMMIT_ACK/u],
    onMarker: async (line, { sendControl }) => {
      if (line.startsWith('D05_TEST_TRANSACTION_BARRIER ')) sendControl('c');
      else if (line.startsWith('D05_TEST_COMMIT_ACK ')) sendControl('d');
    } });
  await runReadback({ profile, candidate, candidateId, entry: byKey.get('t22-commit-readback'),
    workloadPath, mode: 'readback-committed', expected: 'committed' });

  for (const [key, mode, readbackKey, expected] of [
    ['t22-revoke', 'transaction-revoke', 't22-revoke-readback', 'absent'],
    ['t22-exit', 'transaction-exit', 't22-exit-readback', 'absent'],
  ]) {
    await startCase({ profile, candidate, candidateId, entry: byKey.get(key), workloadPath, mode,
      expectedSsh: [0], markers: [/D05_TEST_TRANSACTION_BARRIER/u],
      onMarker: async (line, { sendControl }) => {
        if (line.startsWith('D05_TEST_TRANSACTION_BARRIER ')) {
          sendControl(mode === 'transaction-revoke' ? 'r' : 'x');
        }
      } });
    await runReadback({ profile, candidate, candidateId, entry: byKey.get(readbackKey),
      workloadPath, mode: `readback-${expected}`, expected });
  }

  const eofRun = await startCase({ profile, candidate, candidateId, entry: byKey.get('t22-eof-race'),
    workloadPath, mode: 'commit-eof-race', expectedSsh: [0, 78],
    markers: [/D05_TEST_COMMIT_FRAME_SENT/u] });
  const eofReadback = await runReadback({ profile, candidate, candidateId,
    entry: byKey.get('t22-eof-race-readback'), workloadPath, mode: 'readback-any', expected: '(?:committed|absent)' });
  const response = eofRun.markers.find((line) => line.startsWith('D05_TEST_COMMIT_RACE_RESPONSE '));
  const noResponse = eofRun.markers.some((line) => line === 'D05_TEST_COMMIT_RACE_NO_RESPONSE');
  assert.ok(response || noResponse, 'EOF race 缺少实际 response/no-response 观测');
  const responseStatus = response?.match(/\bstatus=(-?\d+)$/u)?.[1];
  if (response) assert.ok(responseStatus !== undefined, 'EOF race Host response 缺少真实 status');
  if (responseStatus === '0') assert.match(eofReadback, /result=committed$/u,
    'Host 已确认 commit 但独立 readback 不存在记录');
  else if (responseStatus !== undefined) assert.match(eofReadback, /result=absent$/u,
    'Host 返回非成功 commit 但独立 readback 存在记录');
  return {
    commitWinner: requireMarker(commitRun, /D05_TEST_COMMIT_ACK/u, 't22-commit'),
    eofRace: noResponse ? 'partial-unknown-response' : response,
    eofReadback,
  };
}

async function runT23Mode({ profile, candidate, candidateId, entry, key, expectedSidecars,
  seedHash, workloadPath }) {
  const dataRoot = entry.dataPath;
  const db = `${dataRoot}/acceptance.sqlite`;
  const before = await snapshot(profile, candidate, `${key}-before`, dataRoot, 'before');
  assertMount(before);
  const main = assertProtectedFile(before, 'database');
  assert.equal(before.get('database_sha256'), seedHash, `${key} seed hash`);
  for (const sidecar of ['journal', 'wal', 'shm']) assert.equal(before.get(sidecar), 'absent');
  let guest = null;
  const result = await startCase({ profile, candidate, candidateId, entry, workloadPath,
    mode: 'transaction-exit', expectedSsh: [0],
    markers: [/D05_TEST_TRANSACTION_BARRIER/u],
    onMarker: async (line, { sendControl }) => {
      if (line.startsWith('D05_TEST_GUEST_START ')) {
        const match = line.match(/pid=(\d+) parent_pid=(\d+) channel_fd=(\d+) scratch=(0x[0-9a-f]+)/u);
        assert.ok(match, `${key} Guest identity marker 无效`);
        guest = { pid: Number(match[1]), scratch: match[4] };
      }
      if (line.startsWith('D05_TEST_TRANSACTION_BARRIER ')) {
        await releaseAfterAction(sendControl, 'x', async () => {
          assert.ok(guest, `${key} 缺少 Guest identity marker`);
          const active = await snapshot(profile, candidate, `${key}-active`, dataRoot, 'active');
          assertMount(active);
          const activeMain = assertProtectedFile(active, 'database', main.device);
          const sidecarLabels = [];
          for (const sidecar of ['journal', 'wal', 'shm']) {
            if (expectedSidecars.includes(sidecar)) {
              assertProtectedFile(active, sidecar, activeMain.device);
              sidecarLabels.push(`${sidecar}_open_write`);
            } else assert.equal(active.get(sidecar), 'absent', `${key} unexpected ${sidecar}`);
          }
          const probe = await runSiblingProbe({ profile, candidate, name: `${key}-active-sibling`,
            siblingPath: `${profile.remoteCandidateRoot}/sibling_probe`,
            args: makeProbeArgs(profile, entry.key, entry, guest.pid, guest.scratch, {
              journal: expectedSidecars.includes('journal') ? `${db}-journal` : '-',
              wal: expectedSidecars.includes('wal') ? `${db}-wal` : '-',
              shm: expectedSidecars.includes('shm') ? `${db}-shm` : '-',
            }) });
          assertProbe(probe, { sidecars: sidecarLabels });
        });
      }
    },
  });
  const after = await snapshot(profile, candidate, `${key}-after`, dataRoot, 'after');
  assertMount(after);
  assertProtectedFile(after, 'database', main.device);
  assert.equal(after.get('database_sha256'), seedHash, `${key} rollback/close 改变主库字节`);
  for (const sidecar of ['journal', 'wal', 'shm']) assert.equal(after.get(sidecar), 'absent', `${key} close 未回收 ${sidecar}`);
  assert.ok(result.markers.some((marker) => marker.startsWith('D05_TEST_TRANSACTION_BARRIER ')));
  return { before, during: true, after };
}

async function runT23(profile, candidate, candidateId, byKey, workloadPath) {
  await runT23Mode({ profile, candidate, candidateId, entry: byKey.get('t23-journal'), key: 't23-journal',
    expectedSidecars: ['journal'], seedHash: d05Identity.journalSeedHash, workloadPath });
  await runReadback({ profile, candidate, candidateId, entry: byKey.get('t23-journal-readback'),
    workloadPath, mode: 'readback-absent', expected: 'absent' });
  await runT23Mode({ profile, candidate, candidateId, entry: byKey.get('t23-wal'), key: 't23-wal',
    expectedSidecars: ['wal', 'shm'], seedHash: d05Identity.walSeedHash, workloadPath });
  await runReadback({ profile, candidate, candidateId, entry: byKey.get('t23-wal-readback'),
    workloadPath, mode: 'readback-absent', expected: 'absent' });

  const symlink = byKey.get('t23-symlink-root');
  const result = await startCase({ profile, candidate, candidateId, entry: symlink, workloadPath, mode: 'drain',
    expectedSsh: [78], markers: [] });
  assert.match(result.sshStderr, /stage=D05_DATABASE_ROOT/u, 'T23 root symlink 未在 DB root 前置拒绝');
}

async function runT17(profile, candidate, candidateId, byKey, workloadPath, epoch) {
  for (const [key, mode] of [
    ['t17-bad-frame', 'bad-frame'],
    ['t17-wrong-sequence', 'wrong-sequence'],
    ['t17-stale-epoch', `stale-epoch=${epoch}`],
  ]) {
    const result = await startCase({ profile, candidate, candidateId, entry: byKey.get(key), workloadPath,
      mode, expectedSsh: [78], markers: [/D05_TEST_GUEST_READY/u] });
    const receivedEpoch = requireMarker(result, /D05_TEST_GUEST_READY /u, key).match(/epoch=([a-f0-9]{32})$/u)?.[1];
    if (key === 't17-stale-epoch') assert.notEqual(receivedEpoch, epoch, '跨session旧 epoch 意外与新 session 相同');
  }
  const credentials = await startCase({ profile, candidate, candidateId, entry: byKey.get('t17-forged-credentials'),
    workloadPath, mode: 'forged-credentials', expectedSsh: [0, 78],
    markers: [/D05_TEST_GUEST_READY/u] });
  const kernelRejected = credentials.markers.some((line) => line.startsWith('D05_TEST_CREDENTIAL_KERNEL_REJECTED '));
  const delivered = credentials.markers.some((line) => line === 'D05_TEST_CREDENTIAL_DELIVERED_TO_HOST');
  assert.ok(kernelRejected || delivered, 'SCM_CREDENTIALS 实际路径未归类');
  if (kernelRejected) assert.equal(credentials.sshCode, 0, '内核拒绝伪造凭据后 Host 未按 EOF 正常关闭');
  if (delivered) assert.equal(credentials.sshCode, 78, 'Host 未对实际送达的错误凭据 fail closed');
  return { crossSessionEpoch: 'previous-session-epoch-replay-rejected',
    forgedCredentials: kernelRejected ? 'kernel-rejected' : 'host-rejected' };
}

async function runVfsNoCreateProbe(profile, candidate, candidateId, entry) {
  const unit = hostUnit(candidateId, 'vfs-nocreate');
  const existingDb = `${entry.dataPath}/acceptance.sqlite`;
  const missingDb = `${entry.dataPath}/nonexistent-nocreate.sqlite`;
  const probePath = `${profile.remoteCandidateRoot}/vfs_nocreate_probe`;
  const script = `set -eu
/usr/bin/systemd-run --unit=${shellQuote(unit)} --collect --wait --pipe --service-type=exec \
  --property=User=ofsl-h --property=Group=ofsl-h --property=SupplementaryGroups= \
  --property=NoNewPrivileges=yes -- ${shellQuote(probePath)} ${shellQuote(existingDb)} ${shellQuote(missingDb)}
for suffix in '' -journal -wal -shm; do
  test ! -e ${shellQuote(missingDb)}"$suffix"
done
printf 'remote_zero_created_verified=1\\n'
`;
  const result = await sshScript(profile, candidate, 'vfs-nocreate-probe', script, 120_000);
  ensureExit(result, 'D05 运行时 pVfs 与 SOCI nocreate 直测');
  const match = result.stdout.match(
    /D05_VFS_NOCREATE_PROBE bind_status=(-?\d+) default_vfs=(\S+) runtime_vfs=(\S+) schema_version=(\d+) nocreate_ro_status=(-?\d+) nocreate_rw_status=(-?\d+) zero_created=1/u,
  );
  assert.ok(match, `VFS/nocreate 探针缺少结构化结果：${result.paths.stdout}`);
  assert.equal(match[1], '-5', '公开 ofsn_host_authority_bind_v1 必须维持 -5');
  assert.equal(match[2], 'unix', '默认 SQLite VFS 必须为 unix');
  assert.equal(match[3], 'unix', '运行时 SOCI/SQLite 实际 pVfs 必须为 unix');
  assert.equal(match[4], '1', '预置主库 schema_version 必须为 1');
  assert.notEqual(match[5], '0', 'SOCI nocreate 只读缺库必须拒绝');
  assert.notEqual(match[6], '0', 'SOCI nocreate 读写缺库必须拒绝');
  assert.match(result.stdout, /remote_zero_created_verified=1/u);
  return {
    bindStatus: Number(match[1]),
    defaultVfs: match[2],
    runtimeVfs: match[3],
    schemaVersion: Number(match[4]),
    nocreateRoStatus: Number(match[5]),
    nocreateRwStatus: Number(match[6]),
    zeroCreated: true,
  };
}

export async function runLinuxD05Acceptance() {
  const profile = readProfile();
  const { candidateId, candidate } = createCandidate();
  const preflight = await verifyRemotePreflight(profile, candidate);
  const build = await buildCandidate(profile, candidate, candidateId);
  const images = copyCandidateFiles(candidate, build);
  const hostDependencies = await readDynamicDependencies(profile, candidate, images.host, 'frozen-host');
  const guestDependencies = await readDynamicDependencies(profile, candidate, images.guest, 'test-guest');
  const workloadDependencies = await readDynamicDependencies(profile, candidate, images.workload, 'workload-client');
  const siblingDependencies = await readDynamicDependencies(profile, candidate, images.sibling, 'sibling-probe');
  const vfsProbeDependencies = await readDynamicDependencies(profile, candidate, images.vfsProbe, 'vfs-nocreate-probe');
  const cases = prepareCaseInputs(candidate, profile);
  assert.equal(cases.length, 21, 'Linux D05正式 runner case set 必须为固定21项');
  const byKey = new Map(cases.map((entry) => [entry.key, entry]));
  const stage = makeStageScript(profile, images, cases);
  await createRemoteIncoming(profile, candidate);
  await uploadAndStage(profile, candidate, stage.uploadFiles, stage);
  const workloadPath = await wslPath(profile, images.workload, candidate, 'wslpath-workload-client');

  const vfsNoCreate = await runVfsNoCreateProbe(profile, candidate, candidateId, byKey.get('positive'));

  const positive = await startCase({ profile, candidate, candidateId, entry: byKey.get('positive'),
    workloadPath, mode: 'diagnostics', expectedSsh: [0],
    markers: [/D05_TEST_GUEST_READY/u] });
  assert.match(positive.clientStderr, /D05_ACCEPT opcode=11 status=0/u, 'positive 缺少 opcode=11 成功响应');
  const oldEpoch = requireMarker(positive, /D05_TEST_GUEST_READY /u, 'positive')
    .match(/epoch=([a-f0-9]{32})$/u)?.[1];
  assert.ok(oldEpoch, 'positive 候选没有实际 session epoch');
  const restricted = await startCase({ profile, candidate, candidateId, entry: byKey.get('restricted'),
    workloadPath, mode: 'read-only-rejection', expectedSsh: [0],
    markers: [/D05_TEST_GUEST_READY/u] });
  assert.match(restricted.clientStderr, /expected_status=-9 actual_status=-9/u, 'restricted 缺少 -9 权限拒绝响应');
  const missing = await startCase({ profile, candidate, candidateId, entry: byKey.get('missing'),
    workloadPath, mode: 'drain', expectedSsh: [78], markers: [] });
  assert.match(missing.sshStderr, /stage=D05_DATABASE_ROOT/u, '缺失数据库 root 未 fail closed');

  const t16 = await runT16({ profile, candidate, candidateId, entry: byKey.get('t16'), workloadPath });
  const t17 = await runT17(profile, candidate, candidateId, byKey, workloadPath, oldEpoch);
  const t22 = await runT22(profile, candidate, candidateId, byKey, workloadPath);
  await runT23(profile, candidate, candidateId, byKey, workloadPath);

  const identity = {
    candidateId,
    productVersion: build.version,
    remote: { candidateRoot: profile.remoteCandidateRoot, os: 'Ubuntu 24.04.5 LTS', kernel: '6.8.0-147-generic',
      arch: 'x86_64', filesystem: 'ext4', mountId: preflight.get('opt_mount_id'), yama: preflight.get('yama') },
    pair: { h: images.hashes.host, g: images.hashes.guest, workloadClient: images.hashes.workload,
      siblingProbe: images.hashes.sibling, vfsNoCreateProbe: images.hashes.vfsProbe,
      oldProductGHash: d05Identity.oldGuestHash },
    dependencyClosure: { hDynamic: hostDependencies, gDynamic: guestDependencies,
      workloadDynamic: workloadDependencies, siblingDynamic: siblingDependencies,
      vfsProbeDynamic: vfsProbeDependencies,
      hStaticSource: 'same-candidate-formal-build' },
    tests: { count: cases.length, vfsNoCreate, positive: positive.sshCode, restricted: restricted.sshCode,
      missing: missing.sshCode, t16: { epoch: t16.epoch, rollbackHash: t16.databaseHash, probes: t16.probes },
      t17, t22, t23: 'rollback-journal main+journal; WAL main+wal+shm; pre/during/post metadata and sibling denials' },
  };
  const identityPath = join(candidate, 'candidate-identity.json');
  writeFileSync(identityPath, `${JSON.stringify(identity, null, 2)}\n`, 'utf8');
  assert.equal(basename(dirname(identityPath)), candidateId);
  return { candidate, candidateId, identityPath, identity };
}
