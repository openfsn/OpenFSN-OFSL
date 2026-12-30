import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveNetworkV2ReleaseVersion, runConsumers, runFamilyCppConsumer } from './run-consumers.mjs';
import { startLoopbackFixtureProcess } from './loopback-fixture.mjs';
import { runServerGatewayConsumers } from './run-server-gateway-consumers.mjs';
import { CANONICAL_NETWORK_LANES, preflightFamilyRunReceipt, writeFamilyRunReceipt, verifyFamilyRunReceipt } from './family-run-receipt.mjs';

// WHY：家族级入口必须聚合七条独立 lane，并保留 Server/Gateway 的额外部署门禁。
export const NETWORK_FAMILY_LANES = CANONICAL_NETWORK_LANES;

function unwrapLaneResult(lane, value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.results)) return value;
  const laneResult = value.results.find((item) => item?.lane === lane);
  if (!laneResult) return value;
  const { results, ...summary } = value;
  return { ...summary, ...laneResult, lane };
}

export async function runFamilyConsumers(args = process.argv.slice(2), dependencies = {}) {
  const verifyIndex = args.indexOf('--verify-receipt');
  if (verifyIndex >= 0) {
    if (args.length !== 2 || !args[verifyIndex + 1]) throw new Error('--verify-receipt 必须单独指定一个回执路径');
    return verifyFamilyRunReceipt(args[verifyIndex + 1]);
  }
  const receiptIndex = args.indexOf('--receipt-dir');
  const receiptDirectory = receiptIndex < 0 ? null : args[receiptIndex + 1];
  if (receiptIndex >= 0 && (!receiptDirectory || receiptDirectory.startsWith('--'))) throw new Error('--receipt-dir 缺少目录');
  const releaseVersion = resolveNetworkV2ReleaseVersion(args);
  const diagnostic = Object.keys(dependencies).length > 0 || args.includes('--ts-only') || args.includes('--cpp-only');
  if (receiptDirectory) preflightFamilyRunReceipt(receiptDirectory, args, { diagnostic });
  const runLane = dependencies.runLane ?? ((lane, forwarded) => runConsumers(['--lane', lane, ...forwarded]));
  const runServerGateway = dependencies.runServerGateway ?? ((forwarded) => runServerGatewayConsumers(forwarded));
  const runFamilyCpp = dependencies.runFamilyCpp ?? runFamilyCppConsumer;
  const startFixtures = dependencies.startFixtures ?? startLoopbackFixtureProcess;
  const forwarded = ['--release-version', releaseVersion, ...args.filter((arg, index) => {
    if (arg === '--all' || arg === '--release-version' || arg.startsWith('--release-version=') || arg === '--receipt-dir') return false;
    return args[index - 1] !== '--release-version' && args[index - 1] !== '--receipt-dir';
  })];
  let fixtures;
  try {
    fixtures = await startFixtures();
  } catch (error) {
    return {
      status: 'blocked',
      version: releaseVersion,
      lanes: [],
      familyCpp: null,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  try {
    const results = [];
    for (const lane of NETWORK_FAMILY_LANES.slice(0, -1)) {
      const result = unwrapLaneResult(lane, await runLane(lane, forwarded));
      results.push({ lane, ...result });
    }
    const server = await runServerGateway(forwarded);
    results.push({ lane: 'server', ...server });
    const familyCpp = args.includes('--ts-only') ? null : await runFamilyCpp(releaseVersion);
    const combined = [...results, familyCpp].filter(Boolean);
    const status = combined.some((result) => !['pass', 'blocked'].includes(result.status))
      ? 'fail'
      : combined.some((result) => result.status === 'blocked') ? 'blocked' : 'pass';
    const output = { status, version: releaseVersion, lanes: results, familyCpp };
    if (receiptDirectory) {
      try {
        output.receiptPath = writeFamilyRunReceipt(receiptDirectory, output, args, { diagnostic });
      } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error));
        failure.familyOutput = output;
        throw failure;
      }
    }
    return output;
  } finally {
    await fixtures.close();
  }
}

async function main(args = process.argv.slice(2)) {
  try {
    const output = await runFamilyConsumers(args);
    process.stdout.write(`${JSON.stringify(output)}\n`);
    return output.status === 'pass' ? 0 : output.status === 'blocked' ? 3 : 1;
  } catch (error) {
    if (error?.familyOutput) process.stderr.write(`FAMILY_CONSUMERS_OUTPUT=${JSON.stringify(error.familyOutput)}\n`);
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) process.exitCode = await main();
