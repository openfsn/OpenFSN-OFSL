#!/usr/bin/env node
// OFSL 消费端 CLI：仅读取 manifest、选择 SDK 路由、校验或拷贝 Native 资产。
import {
  copyNativeAssets,
  formatCapabilityStatus,
  loadConsumerManifest,
  selectSdkRoute,
  verifyNativeAssets,
} from './index.js';

interface ParsedCliArgs {
  _: string[];
  [key: string]: string | boolean | string[];
}

const commands = new Set(['inspect', 'verify-assets', 'route', 'copy-assets']);

async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  const command = argv[0];
  if (!command || !commands.has(command)) {
    printHelp();
    process.exitCode = command ? 1 : 0;
    return;
  }

  const args = parseArgs(argv.slice(1));
  const manifestPath = stringOption(args.manifest ?? args.m ?? args._[0]);
  if (!manifestPath) {
    throw new Error('缺少 manifest 文件路径，请使用 --manifest <path>');
  }

  if (command === 'inspect') {
    const manifest = loadConsumerManifest(manifestPath);
    printJson({
      schemaVersion: manifest.schemaVersion ?? manifest.format ?? null,
      modules: manifest.modules ?? [],
      targets: manifest.targets ?? [],
      packages: manifest.packages ?? [],
      nativeAssets: manifest.nativeAssets ?? manifest.assets ?? [],
      capabilities: (manifest.capabilities ?? []).map((capability) => ({
        id: capability.id ?? capability.capabilityId ?? capability.name,
        status: capability.status ?? 'available',
        summary: formatCapabilityStatus(capability),
      })),
    });
    return;
  }

  if (command === 'verify-assets') {
    const manifest = loadConsumerManifest(manifestPath);
    const result = verifyNativeAssets(manifest, {
      assetRoot: stringOption(args.assetRoot ?? args.root),
    });
    printJson(result);
    if (result.status !== 'pass') process.exitCode = 1;
    return;
  }

  if (command === 'route') {
    const manifest = loadConsumerManifest(manifestPath);
    const route = selectSdkRoute(manifest, {
      host: stringOption(args.host ?? args.profile),
      capabilityId: stringOption(args.capability ?? args.capabilityId),
    });
    printJson(route);
    if (route.status !== 'available') process.exitCode = 2;
    return;
  }

  if (command === 'copy-assets') {
    const manifest = loadConsumerManifest(manifestPath);
    const result = copyNativeAssets(manifest, {
      assetRoot: stringOption(args.assetRoot ?? args.root),
      targetDir: stringOption(args.to ?? args.out ?? args.target),
    });
    printJson(result);
    if (result.status !== 'copied') process.exitCode = 1;
  }
}

function stringOption(value: string | boolean | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function parseArgs(argv: string[]): ParsedCliArgs {
  const result: ParsedCliArgs = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('-')) {
      result._.push(arg);
      continue;
    }
    const key = arg.replace(/^-+/, '').replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
    const next = argv[i + 1];
    if (!next || next.startsWith('-')) {
      result[key] = true;
      continue;
    }
    result[key] = next;
    i += 1;
  }
  return result;
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function printHelp(): void {
  console.log(`用法：
  ofsl-consumer inspect --manifest <file>
  ofsl-consumer verify-assets --manifest <file> [--asset-root <dir>]
  ofsl-consumer route --manifest <file> --host <profile> [--capability <id>]
  ofsl-consumer copy-assets --manifest <file> --asset-root <dir> --to <dir>

说明：
  本 CLI 只读取 manifest、选择 route、校验 / 复制资产，不调用 OFSL 根 scripts。`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
