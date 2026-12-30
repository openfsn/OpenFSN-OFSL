import { basename, relative, resolve } from 'node:path';
import { resolveOfslOutputLayout } from '../../lib/ofsl-output-layout.mjs';
import { loadOfslPackagePlan } from '../../lib/ofsl-package-plan-loader.mjs';
import { readDeliveryComponent, readDeliveryReceipt } from '../../sdk/component-delivery-index.mjs';
import { readBoundFile } from '../../sdk/component-delivery-files.mjs';
import { baselineWasmPath, currentV2UnitSourcePaths, resolveBaselineWasmLayout } from './current-v2-baseline-collect.mjs';
import { describeBaselineBytes } from './current-v2-initial-evidence.mjs';
import { assertManagedPath, readBinary } from './release-utils.mjs';

function checkedOutputRoot(sourceRoot, outputBaseRoot) {
  const path = relative(sourceRoot, outputBaseRoot).replaceAll('\\', '/') || '.';
  assertManagedPath(path, { rootDir: sourceRoot, kind: 'directory' });
  return path;
}

export function readBaselineCandidateComponent({ layout, sourceRoot, commit, profile, units }) {
  const paths = layout?.paths ?? layout;
  const canonical = resolveOfslOutputLayout({
    sourceRoot, outputBaseRoot: paths.outputBaseRoot, mode: 'release',
    candidateId: paths.candidateId, outputTarget: paths.outputTarget,
  }).paths;
  if (relative(sourceRoot, paths.sourceRoot) || paths.mode !== canonical.mode
      || paths.version !== canonical.version || paths.outputTarget !== canonical.outputTarget
      || relative(canonical.runRoot, paths.runRoot) || relative(canonical.generated, paths.generated)) {
    throw new Error('baseline 交付布局与目标配置不一致');
  }
  const outputRoot = checkedOutputRoot(sourceRoot, paths.outputBaseRoot);
  const file = resolve(canonical.runRoot, 'delivery-receipt.json');
  const delivery = readDeliveryReceipt({ receiptPath: file, verifyPackages: false });
  const receipt = delivery.receipt;
  if (receipt.stage !== 'candidate' || receipt.target !== paths.outputTarget || receipt.version !== paths.version
      || receipt.candidateId !== paths.candidateId || receipt.sourceCommit !== commit) {
    throw new Error(`baseline ${paths.outputTarget} 交付收据与 Source、版本或候选身份不匹配`);
  }
  const plan = loadOfslPackagePlan({ rootDir: sourceRoot });
  const publication = plan.publications.find(({ id }) => id === `composition:${profile}`)
    ?? plan.publications.find(({ id }) => id === `unit:${profile}`);
  const row = receipt.packages.find(({ name, version }) => name === publication?.name && version === publication.version);
  if (!row) throw new Error(`baseline 交付收据缺少 ${profile} 组件`);
  const { manifest, root } = readDeliveryComponent(delivery, row);
  if (manifest.profile !== profile) throw new Error('baseline 组件 profile 不匹配');
  if (paths.outputTarget === 'web') {
    const wasmUnits = manifest.sdks.wasm?.units ?? {};
    if (JSON.stringify(Object.keys(wasmUnits).sort()) !== JSON.stringify([...units].sort())) {
      throw new Error('baseline Web 组件 WASM unit 集合不匹配');
    }
    for (const unit of units) {
      const expected = manifest.files.find(({ path }) => path === wasmUnits[unit].binary);
      const packaged = readBoundFile(root, expected, `baseline ${unit} WASM`);
      const generated = readBinary(baselineWasmPath(layout, currentV2UnitSourcePaths(unit).wasmBinary), { rootDir: paths.outputBaseRoot });
      if (!generated.equals(packaged)) throw new Error(`baseline ${unit} WASM 与已打包组件原字节不一致`);
    }
  } else {
    if (!manifest.sdks.native?.assets?.some(({ role }) => role === 'shared-library')) {
      throw new Error('baseline Native 组件缺少实际共享库');
    }
    const headers = new Map((manifest.sdks.c?.headers ?? []).map((path) => [basename(path), path]));
    for (const path of units.flatMap((unit) => currentV2UnitSourcePaths(unit).headers)) {
      const packaged = manifest.files.find((entry) => entry.path === headers.get(basename(path)));
      if (!packaged || !readBoundFile(root, packaged, 'baseline Native C 头').equals(readBinary(path, { rootDir: sourceRoot }))) {
        throw new Error(`baseline Native C 头缺失或与 Source 原字节不一致：${path}`);
      }
    }
  }
  return {
    outputRoot, candidateId: paths.candidateId, outputTarget: paths.outputTarget,
    deliveryReceipt: describeBaselineBytes(relative(paths.outputBaseRoot, file).replaceAll('\\', '/'), delivery.receiptBytes),
  };
}

export function bindCurrentBaselineTargets({ layout, wasmLayout, sourceRoot, commit, profile, units, bindDelivery = false }) {
  const paths = layout.paths ?? layout;
  const wasm = resolveBaselineWasmLayout({ layout, wasmLayout, rootDir: sourceRoot });
  const identity = { mode: 'release', candidateId: paths.candidateId, outputRoot: checkedOutputRoot(sourceRoot, paths.outputBaseRoot) };
  if (paths.outputTarget !== undefined) identity.outputTarget = paths.outputTarget;
  const options = { sourceRoot, commit, profile, units };
  if (bindDelivery || wasmLayout) {
    identity.deliveryReceipt = readBaselineCandidateComponent({ ...options, layout }).deliveryReceipt;
  }
  if (wasmLayout) {
    identity.web = readBaselineCandidateComponent({ ...options, layout: wasm });
  }
  return { wasm, identity };
}
