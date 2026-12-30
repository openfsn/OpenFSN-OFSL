#!/usr/bin/env node
// 按需整槽物化 Web/WASM 交付包并依次执行多模块 WASM P5 同向量验收测试群（复用于 full CI）。
// 单一职责：核验当前版本 dist/web/dev-<version>/openfsn_modules/openfsn 下所需 Web 包，命中缓存则零构建跳过；若任意必需 profile 缺失则传全部必需 profile 调用 build-active-profiles.mjs 原子替换整槽（避免仅传子集覆盖丢失既有 profile），随后串行执行 5 项测试。
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createOfslOutputLayoutEnvironment,
  resolveOfslOutputLayout,
} from '../lib/ofsl-output-layout.mjs';
import { runReleaseProcess } from '../release/lib/release-utils.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** 依次执行的 5 项 WASM P5 同向量与流协议验收测试。 */
export const WASM_PARITY_TESTS = Object.freeze([
  'tests/hardware/hardwareWasmParity.test.mjs',
  'tests/archive/stdlibAndArchiveWasmParity.test.mjs',
  'tests/format/formatIntlStreamWasmParity.test.mjs',
  'tests/app_shell/appPlatformWasmParity.test.mjs',
  'tests/cache/cacheObservabilityWasmParity.test.mjs',
]);

/**
 * 5 项 WASM parity 测试所需的 Web profile 及其在 `openfsn_modules/openfsn/` 下的关键验收文件清单。
 */
export const REQUIRED_WEB_PROFILES = Object.freeze([
  Object.freeze({
    profile: 'ofstd',
    files: Object.freeze([
      'ofsl-numeric/wasm/numeric.wasm',
      'ofsl-numeric/wasm/numeric.wasm.js',
      'ofsl-collections/wasm/ofsl_collections.wasm',
      'ofsl-collections/wasm/ofsl_collections.wasm.js',
      'ofsl-text_utils/wasm/ofsl_text_utils.wasm',
      'ofsl-text_utils/wasm/ofsl_text_utils.wasm.js',
      'ofsl-text_codec/wasm/ofsl_text_codec.wasm',
      'ofsl-text_codec/wasm/ofsl_text_codec.wasm.js',
      'ofsl-text_codec/js/TextCodec.js',
      'ofsl-binary/wasm/binary.wasm',
      'ofsl-binary/wasm/binary.wasm.js',
      'ofsl-time/wasm/time.wasm',
      'ofsl-time/wasm/time.wasm.js',
    ]),
  }),
  Object.freeze({
    profile: 'crypto',
    files: Object.freeze([
      'ofsl-crypto/wasm/ofsl_crypto.wasm',
      'ofsl-crypto/wasm/ofsl_crypto.wasm.js',
      'ofsl-crypto/js/units/crypto_stream/CryptoStream.js',
    ]),
  }),
  Object.freeze({
    profile: 'filesystem',
    files: Object.freeze([
      'ofsl-filesystem/wasm/ofsl_filesystem.wasm',
      'ofsl-filesystem/wasm/ofsl_filesystem.wasm.js',
      'ofsl-filesystem/wasm/ofsl_filesystem_opfs.wasm',
      'ofsl-filesystem/wasm/ofsl_filesystem_opfs.wasm.js',
      'ofsl-filesystem/js/FilesystemIo.js',
    ]),
  }),
  Object.freeze({
    profile: 'filesystem_mmap',
    files: Object.freeze([
      'ofsl-filesystem-mmap/wasm/ofsl_filesystem_mmap.wasm',
      'ofsl-filesystem-mmap/wasm/ofsl_filesystem_mmap.wasm.js',
    ]),
  }),
  Object.freeze({
    profile: 'network',
    files: Object.freeze([
      'ofsl-network/package.json',
      'ofsl-network/wasm/network_cidr.wasm',
      'ofsl-network/wasm/network_cidr.wasm.js',
    ]),
  }),
  Object.freeze({
    profile: 'network_http',
    files: Object.freeze([
      'ofsl-network-http/wasm/network_http.wasm',
      'ofsl-network-http/wasm/network_http.wasm.js',
    ]),
  }),
  Object.freeze({
    profile: 'network_tls',
    files: Object.freeze([
      'ofsl-network-tls/wasm/network_tls.wasm',
      'ofsl-network-tls/wasm/network_tls.wasm.js',
    ]),
  }),
  Object.freeze({
    profile: 'archive',
    files: Object.freeze([
      'ofsl-archive/wasm/ofsl_archive.wasm',
      'ofsl-archive/wasm/ofsl_archive.wasm.js',
      'ofsl-archive/js/Archive.js',
    ]),
  }),
  Object.freeze({
    profile: 'terminal',
    files: Object.freeze([
      'ofsl-terminal/wasm/ofsl_terminal.wasm',
      'ofsl-terminal/wasm/ofsl_terminal.wasm.js',
    ]),
  }),
  Object.freeze({
    profile: 'ipc',
    files: Object.freeze([
      'ofsl-ipc/wasm/ofsl_ipc.wasm',
      'ofsl-ipc/wasm/ofsl_ipc.wasm.js',
    ]),
  }),
  Object.freeze({
    profile: 'hardware',
    files: Object.freeze([
      'ofsl-hardware/wasm/ofsl_hardware.wasm',
      'ofsl-hardware/wasm/ofsl_hardware.wasm.js',
      'ofsl-hardware/wasm/ofsl_hardware_attestation.wasm',
      'ofsl-hardware/wasm/ofsl_hardware_attestation.wasm.js',
      'ofsl-hardware/wasm/ofsl_hardware_peripherals.wasm',
      'ofsl-hardware/wasm/ofsl_hardware_peripherals.wasm.js',
      'ofsl-hardware/js/units/hardware_attestation/HardwareAttestation.js',
      'ofsl-hardware/js/units/hardware_peripherals/owners/HardwarePeripherals.js',
      'ofsl-hardware/js/owners/Power.js',
    ]),
  }),
  Object.freeze({
    profile: 'device_identity',
    files: Object.freeze([
      'ofsl-device-identity/wasm/ofsl_device_identity.wasm',
      'ofsl-device-identity/wasm/ofsl_device_identity.wasm.js',
      'ofsl-device-identity/js/DeviceIdentity.js',
    ]),
  }),
  Object.freeze({
    profile: 'format',
    files: Object.freeze([
      'ofsl-format/wasm/ofsl_format_csv.wasm',
      'ofsl-format/wasm/ofsl_format_xml.wasm',
      'ofsl-format/wasm/ofsl_format_html.wasm',
      'ofsl-format/wasm/ofsl_format_toml_ini.wasm',
      'ofsl-format/wasm/ofsl_format_cbor.wasm',
      'ofsl-format/wasm/ofsl_format_msgpack.wasm',
      'ofsl-format/js/FormatCsv.js',
      'ofsl-format/js/units/format_xml/FormatXml.js',
      'ofsl-format/js/units/format_html/FormatHtml.js',
      'ofsl-format/js/units/format_toml_ini/FormatTomlIni.js',
      'ofsl-format/js/units/format_cbor/FormatCbor.js',
      'ofsl-format/js/units/format_msgpack/FormatMsgpack.js',
    ]),
  }),
  Object.freeze({
    profile: 'intl',
    files: Object.freeze([
      'ofsl-intl/wasm/ofsl_intl.wasm',
      'ofsl-intl/wasm/ofsl_intl.wasm.js',
      'ofsl-intl/js/Intl.js',
    ]),
  }),
  Object.freeze({
    profile: 'language',
    files: Object.freeze([
      'ofsl-language/wasm/ofsl_language.wasm',
      'ofsl-language/wasm/ofsl_language.wasm.js',
      'ofsl-language/js/Language.js',
    ]),
  }),
  Object.freeze({
    profile: 'config',
    files: Object.freeze([
      'ofsl-config/wasm/config.wasm',
      'ofsl-config/wasm/config.wasm.js',
      'ofsl-config/js/Config.js',
      'ofsl-config/js/owners/ConfigLayeredSource.js',
    ]),
  }),
  Object.freeze({
    profile: 'compression',
    files: Object.freeze([
      'ofsl-compression/wasm/ofsl_compression.wasm',
      'ofsl-compression/wasm/ofsl_compression.wasm.js',
      'ofsl-compression/js/Compression.js',
    ]),
  }),
  Object.freeze({
    profile: 'compression_xz_bzip2',
    files: Object.freeze([
      'ofsl-compression-xz-bzip2/wasm/ofsl_compression_xz_bzip2.wasm',
      'ofsl-compression-xz-bzip2/wasm/ofsl_compression_xz_bzip2.wasm.js',
      'ofsl-compression-xz-bzip2/js/CompressionXzBzip2.js',
    ]),
  }),
  Object.freeze({
    profile: 'app_shell',
    files: Object.freeze([
      'ofsl-app-shell/wasm/ofsl_app_shell.wasm',
      'ofsl-app-shell/wasm/ofsl_app_shell.wasm.js',
      'ofsl-app-shell/js/owners/Clipboard.js',
    ]),
  }),
  Object.freeze({
    profile: 'secret_store',
    files: Object.freeze([
      'ofsl-secret-store/wasm/ofsl_secret_store.wasm',
      'ofsl-secret-store/wasm/ofsl_secret_store.wasm.js',
      'ofsl-secret-store/js/units/device_biometrics/owners/DeviceBiometrics.js',
    ]),
  }),
  Object.freeze({
    profile: 'platform',
    files: Object.freeze([
      'ofsl-platform/wasm/ofsl_platform.wasm',
      'ofsl-platform/wasm/ofsl_platform.wasm.js',
      'ofsl-platform/js/owners/Environment.js',
    ]),
  }),
  Object.freeze({
    profile: 'cache',
    files: Object.freeze([
      'ofsl-cache/wasm/ofsl_cache.wasm',
      'ofsl-cache/wasm/ofsl_cache.wasm.js',
      'ofsl-cache/js/Cache.js',
    ]),
  }),
  Object.freeze({
    profile: 'observability',
    files: Object.freeze([
      'ofsl-observability/wasm/ofsl_observability.wasm',
      'ofsl-observability/wasm/ofsl_observability.wasm.js',
      'ofsl-observability/js/Observability.js',
    ]),
  }),
]);

/** 扫描当前版本 Web 交付目录，返回缺少必需包或 WASM 产物的 profile 名称列表。 */
export function findMissingWebProfiles({ sourceRoot = repoRoot, layout = null } = {}) {
  const webLayout = layout ?? resolveOfslOutputLayout({ sourceRoot, outputTarget: 'web' });
  const webModulesRoot = resolve(webLayout.paths.modules, 'openfsn');
  const missing = [];
  for (const entry of REQUIRED_WEB_PROFILES) {
    const absentFiles = entry.files.filter((relPath) => !existsSync(resolve(webModulesRoot, relPath)));
    if (absentFiles.length > 0) {
      missing.push({ profile: entry.profile, absentFiles });
    }
  }
  return missing;
}

function buildMissingWebProfiles(missingEntries, { layout }) {
  if (missingEntries.length === 0) {
    console.log(`[OFSL ci] Web/WASM 交付包已齐全（${REQUIRED_WEB_PROFILES.length} 个 profile 命中缓存，跳过构建）`);
    return;
  }
  const missingNames = missingEntries.map((item) => item.profile);
  // packComponentDelivery 对 dist/web/dev-<version> 执行原子整槽替换，必须传入全部必需 profile
  // 以保留槽内既有包，CMake/WASM 增量对象仍直接复用 build/web/<version>-* 缓存。
  const allRequiredProfiles = REQUIRED_WEB_PROFILES.map((item) => item.profile);
  console.log(
    `[OFSL ci] 检测到 ${missingNames.length} 个缺失 Web profile（${missingNames.join(', ')}），`
    + `整槽增量物化全部 ${allRequiredProfiles.length} 个必需 Web profile`,
  );
  const buildProfilesScript = resolve(repoRoot, 'scripts/build/build-active-profiles.mjs');
  const args = [
    buildProfilesScript,
    '--output-target', 'web',
    '--output-root', layout.paths.outputBaseRoot,
    '--mode', layout.paths.mode,
    ...allRequiredProfiles.flatMap((profileName) => ['--profile', profileName]),
  ];
  const result = runReleaseProcess(process.execPath, args, {
    cwd: repoRoot,
    env: createOfslOutputLayoutEnvironment(layout, process.env),
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function main() {
  const webLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'web' });
  const missing = findMissingWebProfiles({ sourceRoot: repoRoot, layout: webLayout });
  buildMissingWebProfiles(missing, { layout: webLayout });

  const testResult = runReleaseProcess(
    process.execPath,
    ['--test', '--test-concurrency=1', ...WASM_PARITY_TESTS],
    {
      cwd: repoRoot,
      env: process.env,
      stdio: 'inherit',
      windowsHide: true,
    },
  );
  if (testResult.error) {
    throw testResult.error;
  }
  process.exit(testResult.status ?? 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
