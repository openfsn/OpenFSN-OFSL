import { spawn } from 'node:child_process';
import { createWriteStream, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  appendTail, ensureExit, logPaths, redact, runProcess, shellQuote, sshArgs, sshScript,
} from './acceptanceRunner.mjs';

function waitForClose(child) {
  return new Promise((resolve) => {
    let spawnError = null;
    child.once('error', (error) => { spawnError = error; });
    child.once('close', (code, signal) => resolve({ code, signal, spawnError }));
  });
}

function processResult(commandResult, paths, timedOut, markerError, sshText, clientText, profile) {
  return {
    sshCode: commandResult[0].code,
    clientCode: commandResult[1].code,
    sshSignal: commandResult[0].signal,
    clientSignal: commandResult[1].signal,
    sshSpawnError: commandResult[0].spawnError?.code ?? null,
    clientSpawnError: commandResult[1].spawnError?.code ?? null,
    timedOut,
    markerError: markerError?.message ?? null,
    sshStderr: redact(sshText, profile),
    clientStderr: redact(clientText, profile),
    paths,
  };
}

export async function runInteractiveCase({
  profile, candidate, name, unit, hostPath, workloadPath, mode, onMarker, timeoutMs = 120_000,
}) {
  if (!/^ofsl-d05-formal-[a-z0-9-]{1,80}$/u.test(unit)) throw new Error('transient unit 名不符合本批范围');
  const remoteCommand = [
    'sudo -n /usr/bin/systemd-run', `--unit=${unit}`,
    '--collect', '--wait', '--pipe', '--service-type=exec',
    '--property=User=ofsl-h', '--property=Group=ofsl-h', '--property=SupplementaryGroups=',
    "--property='CapabilityBoundingSet=CAP_SETUID CAP_SETGID'",
    "--property='AmbientCapabilities=CAP_SETUID CAP_SETGID'",
    '--property=NoNewPrivileges=yes', '--', shellQuote(hostPath),
  ].join(' ');
  const paths = {
    ssh: join(candidate, 'evidence', `${name}.ssh.stderr.log`),
    client: join(candidate, 'evidence', `${name}.client.stderr.log`),
    result: join(candidate, 'evidence', `${name}.bridge.exit.json`),
  };
  const sshLog = createWriteStream(paths.ssh, { flags: 'w' });
  const clientLog = createWriteStream(paths.client, { flags: 'w' });
  const ssh = spawn(profile.ssh.binary, sshArgs(profile, remoteCommand), {
    windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let client;
  try {
    client = spawn(profile.wsl.binary, [
      '--distribution', profile.wsl.distribution, '--exec', workloadPath, mode,
    ], { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (error) {
    ssh.kill();
    sshLog.end();
    clientLog.end();
    throw error;
  }
  const sshClosed = waitForClose(ssh);
  const clientClosed = waitForClose(client);
  let sshStderr = '';
  let clientStderr = '';
  let sshLineBuffer = '';
  let markerError = null;
  let actionChain = Promise.resolve();
  let timedOut = false;
  const markers = [];
  const stopPeers = (error) => {
    markerError ??= error;
    if (ssh.exitCode === null && !ssh.killed) ssh.kill();
    if (client.exitCode === null && !client.killed) client.kill();
  };
  const sendControl = (value) => {
    if (!/^[a-z]$/u.test(value)) throw new Error('test Guest 控制字符无效');
    if (client.stdin.destroyed || client.stdin.writableEnded) throw new Error('test Guest 控制管道已关闭');
    client.stdin.write(Buffer.from(value, 'ascii'));
  };
  const dispatchMarker = (line) => {
    if (!line.startsWith('D05_TEST_')) return;
    markers.push(line);
    if (onMarker) actionChain = actionChain.then(() => onMarker(line, { sendControl, markers }));
    actionChain = actionChain.catch((error) => { markerError ??= error; });
  };

  ssh.on('error', stopPeers);
  client.on('error', stopPeers);
  ssh.stdout.on('error', stopPeers);
  client.stdout.on('error', stopPeers);
  ssh.stdin.on('error', (error) => { if (error.code !== 'EPIPE') stopPeers(error); });
  client.stdin.on('error', (error) => { if (error.code !== 'EPIPE') stopPeers(error); });
  ssh.stderr.on('data', (chunk) => {
    sshLog.write(redact(chunk.toString('utf8'), profile));
    sshStderr = appendTail(sshStderr, chunk);
    sshLineBuffer += chunk.toString('utf8');
    const lines = sshLineBuffer.split(/\r?\n/u);
    sshLineBuffer = lines.pop() ?? '';
    for (const line of lines) dispatchMarker(line);
  });
  client.stderr.on('data', (chunk) => {
    clientLog.write(redact(chunk.toString('utf8'), profile));
    clientStderr = appendTail(clientStderr, chunk);
  });
  client.stdout.pipe(ssh.stdin);
  const frameRelayModes = new Set(['diagnostics', 'read-only-rejection']);
  if (frameRelayModes.has(mode)) {
    ssh.stdout.pipe(client.stdin);
  } else {
    ssh.stdout.resume();
    const endClientInput = () => {
      if (!client.stdin.destroyed && !client.stdin.writableEnded) client.stdin.end();
    };
    ssh.stdout.once('end', endClientInput);
    ssh.once('close', endClientInput);
  }

  const timer = setTimeout(() => { timedOut = true; stopPeers(new Error(`${name} 超时`)); }, timeoutMs);
  const commandResult = await Promise.all([sshClosed, clientClosed]);
  clearTimeout(timer);
  if (sshLineBuffer) dispatchMarker(sshLineBuffer);
  await actionChain;
  await Promise.all([
    new Promise((done) => sshLog.end(done)),
    new Promise((done) => clientLog.end(done)),
  ]);
  const result = processResult(commandResult, paths, timedOut, markerError, sshStderr, clientStderr, profile);
  writeFileSync(paths.result, `${JSON.stringify({ ...result, sshStderr: undefined, clientStderr: undefined }, null, 2)}\n`, 'utf8');
  return { ...result, markers };
}

export async function runSiblingProbe({ profile, candidate, name, siblingPath, args, timeoutMs = 30_000 }) {
  const remoteCommand = `sudo -n -- ${shellQuote(siblingPath)} ${args.map(shellQuote).join(' ')}`;
  const result = await runProcess(profile.ssh.binary, sshArgs(profile, remoteCommand), {
    profile, logDirectory: join(candidate, 'evidence'), name, timeoutMs,
  });
  ensureExit(result, `同 UID Guest sibling ${name}`);
  return result;
}

export async function stopTransientUnit(profile, candidate, unit) {
  if (!/^ofsl-d05-formal-[a-z0-9-]{1,80}$/u.test(unit)) throw new Error('拒绝清理范围外 systemd unit');
  const service = `${unit}.service`;
  const script = `set -eu
unit=${shellQuote(service)}
state=$(systemctl show -p LoadState --value "$unit" 2>/dev/null || true)
if test "$state" != not-found; then systemctl stop "$unit"; fi
test "$(systemctl show -p LoadState --value "$unit" 2>/dev/null || true)" = not-found
printf 'unit_cleanup=pass unit=%s\\n' "$unit"
`;
  const result = await sshScript(profile, candidate, `unit-stop-${unit}`, script, 60_000);
  ensureExit(result, `停止本批 transient unit ${unit}`);
}
