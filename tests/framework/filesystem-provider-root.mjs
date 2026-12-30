// filesystem provider smoke 只在 matrix temp/** 下准备受控 osfile 根，禁止把任意宿主路径注入测试。
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');

export function prepareFilesystemProviderEnv(ctx, vector = {}) {
  if (!['filesystem', 'filesystem_io', 'filesystem_meta'].includes(ctx.module)) {
    return {};
  }
  const rootMode = vector.provider?.rootMode;
  if (rootMode === 'empty') {
    return {
      OFSL_FILESYSTEM_PROVIDER_ROOT: '',
    };
  }
  if (rootMode === 'nonexistent') {
    const providerRoot = resolve(ctx.tempDir, 'provider', 'missing-provider-root');
    rmSync(providerRoot, { force: true, recursive: true });
    return {
      OFSL_FILESYSTEM_PROVIDER_ROOT: providerRoot,
    };
  }
  const providerRoot = rootMode === 'repo-root' ? repoRoot : resolve(ctx.tempDir, 'provider', 'provider-smoke');
  mkdirSync(providerRoot, { recursive: true });
  if (rootMode !== 'repo-root') {
    writeFileSync(resolve(providerRoot, 'read.txt'), 'openfsn provider smoke', 'utf8');
    if (vector.provider?.fixture === 'link-escape') {
      const outsideRoot = resolve(ctx.tempDir, 'provider-outside');
      const outsideDir = resolve(outsideRoot, 'escape-target');
      const linkPath = resolve(providerRoot, 'escape-link');
      mkdirSync(outsideDir, { recursive: true });
      writeFileSync(resolve(outsideDir, 'escape.txt'), 'openfsn provider escape', 'utf8');
      rmSync(linkPath, { force: true, recursive: true });
      symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    }
  }
  return {
    OFSL_FILESYSTEM_PROVIDER_ROOT: providerRoot,
  };
}

export function installFilesystemProviderEnv(ctx, vector = {}) {
  const next = prepareFilesystemProviderEnv(ctx, vector);
  const previous = new Map();
  for (const [key, value] of Object.entries(next)) {
    previous.set(key, process.env[key]);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  };
}

export function withFilesystemProviderEnv(ctx, vector, callback) {
  const restore = installFilesystemProviderEnv(ctx, vector);
  try {
    return callback();
  } finally {
    restore();
  }
}
