// OpenFSN 版本隔离输出路径、安装根与组件包路径解析。

import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join, relative } from 'node:path';

import {
  directoryRoot,
  directoryRootChoices,
  formatDeliverySlot,
  formatDirectorySlot,
  isDirectoryCandidateId,
  isDirectoryTarget,
  validateDirectoryConfig,
  validateModuleDirectories,
  type DirectoryRootValue,
} from './directoryRoots.js';
import { PackageConfigError, type PackageConfigDiagnostic } from './errors.js';
import {
  canonicalDirectoryWithMissingTail,
  canonicalExistingDirectory,
  isAbsoluteDirectory,
  isPlainObject,
  isStrictSemVer,
  normalizeRelativeConfigPath,
  pathsOverlap,
  resolveSafePath,
} from './internal.js';

export interface ResolvePackagePathsOptions {
  sourceRoot?: string;
  outputBaseRoot?: string;
  mode?: 'development' | 'release';
  candidateId?: string | null;
  outputTarget?: string;
  historical?: boolean;
}

export interface ResolvedFixedReleasePaths {
  root: string;
  modules: string;
  archives: string;
  evidence: string;
}

export interface ResolvedPackagePaths {
  sourceRoot: string;
  outputBaseRoot: string;
  source: string[];
  outputRoot: string;
  runRoot: string;
  mode: 'development' | 'release';
  version: string;
  candidateId: string | null;
  outputTarget?: string;
  generated: string;
  build: string;
  sdk: string;
  libraries: string;
  packages: string;
  evidence?: string;
  modules?: string;
  fixed?: ResolvedFixedReleasePaths;
}

export interface ResolveInstalledModulesOptions {
  projectRoot?: string;
  outputTarget?: string;
}

export interface ResolveComponentPackagePathsOptions {
  modulesRoot?: string;
  packageName?: string;
}

export interface ResolvedComponentPackagePaths {
  root: string;
  manifest: string;
  web: Record<string, string>;
  native: Record<string, string>;
}

function addDiagnostic(
  diagnostics: PackageConfigDiagnostic[],
  code: string,
  path: string,
  message: string,
): void {
  diagnostics.push({ code, path, message });
}

function requireRelativePath(
  value: unknown,
  path: string,
  diagnostics: PackageConfigDiagnostic[],
): string | null {
  const normalized = normalizeRelativeConfigPath(value);
  if (normalized === null) {
    addDiagnostic(diagnostics, 'CONFIG_PATH_INVALID', path, '路径必须是无越界段的相对路径');
  }
  return normalized;
}

function validateAbsoluteRoot(
  value: unknown,
  path: string,
  diagnostics: PackageConfigDiagnostic[],
  { allowMissing = false }: { allowMissing?: boolean } = {},
): string | null {
  if (!isAbsoluteDirectory(value)) {
    addDiagnostic(diagnostics, 'CONFIG_SOURCE_ROOT_INVALID', path, '根目录必须是显式绝对路径');
    return null;
  }
  try {
    return allowMissing
      ? canonicalDirectoryWithMissingTail(value)
      : canonicalExistingDirectory(value);
  } catch {
    addDiagnostic(diagnostics, 'CONFIG_SOURCE_ROOT_INVALID', path, '根目录必须指向目录');
    return null;
  }
}

function validateCandidateId(value: unknown, diagnostics: PackageConfigDiagnostic[]): string | null {
  if (!isDirectoryCandidateId(value)) {
    addDiagnostic(diagnostics, 'CONFIG_CANDIDATE_ID_INVALID', 'candidateId', 'candidateId 必须是单一路径安全标识符');
    return null;
  }
  return value;
}

function resolvePath(
  root: string,
  relativePath: string | null,
  path: string,
  diagnostics: PackageConfigDiagnostic[],
  escapeCode: string,
  options?: { rejectLinks?: boolean },
): string | null {
  if (relativePath === null) return null;
  return resolveSafePath(root, relativePath, path, diagnostics, escapeCode, options);
}

function validateUnlinkedRoot(
  value: unknown,
  path: string,
  diagnostics: PackageConfigDiagnostic[],
  options?: { allowMissing?: boolean },
): string | null {
  const root = validateAbsoluteRoot(value, path, diagnostics, options);
  if (root && typeof value === 'string' && relative(value, root) !== '') {
    addDiagnostic(diagnostics, 'CONFIG_OUTPUT_LINK_ESCAPE', path, '组件根不得经过 symlink/Junction');
  }
  return root;
}

export function resolvePackagePaths(
  config: unknown,
  {
    sourceRoot,
    outputBaseRoot = sourceRoot,
    mode = isPlainObject(config) && isPlainObject(config.build) ? config.build.mode as 'development' | 'release' | undefined : undefined,
    candidateId,
    outputTarget,
    historical = false,
  }: ResolvePackagePathsOptions = {},
): ResolvedPackagePaths {
  const diagnostics: PackageConfigDiagnostic[] = [];
  if (!isPlainObject(config)) {
    addDiagnostic(diagnostics, 'CONFIG_TYPE_INVALID', 'config', '配置必须是对象');
    throw new PackageConfigError(diagnostics);
  }
  if (!isStrictSemVer(config.version)) addDiagnostic(diagnostics, 'CONFIG_VERSION_INVALID', 'version', 'version 必须符合严格 SemVer');
  if (!isPlainObject(config.build)) addDiagnostic(diagnostics, 'CONFIG_BUILD_INVALID', 'build', 'build 必须是对象');
  validateDirectoryConfig(config.directories, diagnostics);
  const directories = config.directories as Record<string, unknown> | undefined;
  const compact = Boolean(directories?.modules) && !historical;
  if ((compact || outputTarget !== undefined) && !isDirectoryTarget(outputTarget)) {
    addDiagnostic(diagnostics, 'CONFIG_OUTPUT_TARGET_INVALID', 'outputTarget', 'outputTarget 必须是安全的平台目标标识符');
  }
  if (mode !== 'development' && mode !== 'release') {
    addDiagnostic(diagnostics, 'CONFIG_BUILD_MODE_INVALID', 'mode', 'mode 只能是 development 或 release');
  }
  if (mode === 'development' && candidateId !== undefined && candidateId !== null) {
    addDiagnostic(diagnostics, 'CONFIG_CANDIDATE_ID_INVALID', 'candidateId', 'development 模式不得指定 candidateId');
  }
  const normalizedCandidateId = mode === 'release'
    ? validateCandidateId(candidateId, diagnostics)
    : null;
  const canonicalSourceRoot = validateAbsoluteRoot(sourceRoot, 'sourceRoot', diagnostics);
  const canonicalOutputBaseRoot = validateAbsoluteRoot(
    outputBaseRoot,
    'outputBaseRoot',
    diagnostics,
    { allowMissing: true },
  );
  if (diagnostics.length > 0 || !canonicalSourceRoot || !canonicalOutputBaseRoot || !directories) {
    throw new PackageConfigError(diagnostics);
  }

  const version = config.version as string;
  const resolvedMode = mode as 'development' | 'release';
  const sourceList = directories.source as string[];
  const source = sourceList.map((relativePath, index) => resolvePath(
    canonicalSourceRoot,
    normalizeRelativeConfigPath(relativePath),
    `directories.source.${index}`,
    diagnostics,
    'CONFIG_SOURCE_LINK_ESCAPE',
  ));
  const outputDirectory = normalizeRelativeConfigPath(
    directoryRoot(directories.output as DirectoryRootValue, outputTarget),
  )!;
  const buildDirectory = normalizeRelativeConfigPath(
    directoryRoot(directories.build as DirectoryRootValue, outputTarget),
  )!;
  const derive = (path: string, field: string): string => resolvePath(
    canonicalOutputBaseRoot,
    path,
    field,
    diagnostics,
    'CONFIG_OUTPUT_LINK_ESCAPE',
    { rejectLinks: true },
  ) ?? '';

  const outputRoot = derive(outputDirectory, 'directories.output');
  const runSegments: string[] = resolvedMode === 'release'
    ? ['candidates', version, normalizedCandidateId as string]
    : ['development', version];
  if (outputTarget !== undefined) runSegments.unshift(outputTarget);
  if (compact) {
    const outputConf = directories.output as { slots: Record<string, string> };
    const slot = formatDeliverySlot({
      stage: resolvedMode === 'release' ? 'candidate' : 'development',
      version,
      candidateId: normalizedCandidateId,
    }, outputConf.slots);
    runSegments.splice(0, runSegments.length, outputTarget as string, slot);
  }
  const runRelative = join(outputDirectory, ...runSegments);
  const runRoot = derive(runRelative, 'runRoot');
  const outputs = compact
    ? resolveCompactDirectories({
        directories,
        derive,
        buildDirectory,
        outputDirectory,
        runRelative,
        sourceRoot: canonicalSourceRoot,
        outputBaseRoot: canonicalOutputBaseRoot,
        outputTarget: outputTarget as string,
        version,
        mode: resolvedMode,
        candidateId: normalizedCandidateId,
      })
    : {
        generated: derive(join(runRelative, (directories.generated as string | undefined) ?? 'generated'), 'directories.generated'),
        build: derive(outputTarget === undefined ? join(runRelative, buildDirectory) : buildDirectory, 'directories.build'),
        sdk: derive(join(runRelative, (directories.sdk as string | undefined) ?? 'sdk'), 'directories.sdk'),
        libraries: derive(join(runRelative, (directories.libraries as string | undefined) ?? 'lib'), 'directories.libraries'),
        packages: derive(join(runRelative, (directories.packages as string | undefined) ?? '_artifacts'), 'directories.packages'),
      };

  if (diagnostics.length > 0) throw new PackageConfigError(diagnostics);

  if (outputTarget !== undefined && pathsOverlap(outputRoot, outputs.build)) {
    addDiagnostic(diagnostics, 'CONFIG_PATH_OVERLAP', 'directories.build', '构建目录不得与产物根目录重叠');
  }
  const sourcePaths = source.filter((item): item is string => Boolean(item));
  const { fixed, ...writable } = outputs as {
    fixed?: ResolvedFixedReleasePaths;
    generated: string;
    build: string;
    sdk: string;
    libraries: string;
    packages: string;
    evidence?: string;
    modules?: string;
  };
  const outputPaths = [outputRoot, ...Object.values(writable)].filter((item): item is string => Boolean(item));
  for (const sourcePath of sourcePaths) {
    for (const outputPath of outputPaths) {
      if (pathsOverlap(sourcePath, outputPath)) {
        addDiagnostic(diagnostics, 'CONFIG_PATH_OVERLAP', 'directories', '输出目录与 source 目录重叠');
      }
    }
  }
  const outputLeaves = Object.entries(writable).filter((entry): entry is [string, string] => typeof entry[1] === 'string');
  for (let first = 0; first < outputLeaves.length; first += 1) {
    for (let second = first + 1; second < outputLeaves.length; second += 1) {
      const fields = [outputLeaves[first][0], outputLeaves[second][0]];
      if (compact && fields.includes('build') && fields.some((field) => ['generated', 'libraries', 'sdk'].includes(field))) continue;
      if (pathsOverlap(outputLeaves[first][1], outputLeaves[second][1])) {
        addDiagnostic(
          diagnostics,
          'CONFIG_PATH_OVERLAP',
          `directories.${outputLeaves[second][0]}`,
          '输出分类目录相互重叠',
        );
      }
    }
  }
  if (diagnostics.length > 0) throw new PackageConfigError(diagnostics);

  return {
    sourceRoot: canonicalSourceRoot,
    outputBaseRoot: canonicalOutputBaseRoot,
    source: sourcePaths,
    outputRoot,
    runRoot,
    mode: resolvedMode,
    version,
    candidateId: normalizedCandidateId,
    ...(outputTarget === undefined ? {} : { outputTarget }),
    ...writable,
    ...(fixed ? { fixed } : {}),
  };
}

function resolveCompactDirectories({
  directories,
  derive,
  outputDirectory,
  buildDirectory,
  runRelative,
  sourceRoot,
  outputBaseRoot,
  outputTarget,
  version,
  mode,
  candidateId,
}: {
  directories: Record<string, unknown>;
  derive: (path: string, field: string) => string;
  outputDirectory: string;
  buildDirectory: string;
  runRelative: string;
  sourceRoot: string;
  outputBaseRoot: string;
  outputTarget: string;
  version: string;
  mode: 'development' | 'release';
  candidateId: string | null;
}) {
  // 生成输入和 SDK 组装在短缓存槽内，交付目录只承载本次输出。
  const key = `g${createHash('sha256').update(JSON.stringify([sourceRoot, outputBaseRoot, outputTarget, mode, candidateId])).digest('hex').slice(0, 12)}`;
  const buildConf = directories.build as { slot: string; generated: string; sdk: string; libraries: string };
  const outputConf = directories.output as { slots: Record<string, string>; archives: string; evidence: string };
  const staging = join(buildDirectory, outputTarget, formatDirectorySlot(buildConf.slot, { version, key }));
  const modules = directoryRoot(directories.modules as DirectoryRootValue, outputTarget);
  const fixed = join(outputDirectory, outputTarget, formatDeliverySlot({ stage: 'release', version }, outputConf.slots));
  return {
    build: derive(buildDirectory, 'directories.build'),
    generated: derive(join(staging, buildConf.generated), 'directories.build.generated'),
    sdk: derive(join(staging, buildConf.sdk), 'directories.build.sdk'),
    libraries: derive(join(staging, buildConf.libraries), 'directories.build.libraries'),
    packages: derive(join(runRelative, outputConf.archives), 'directories.output.archives'),
    evidence: derive(join(runRelative, outputConf.evidence), 'directories.output.evidence'),
    modules: derive(join(runRelative, modules), 'directories.modules'),
    fixed: {
      root: derive(fixed, 'directories.output.slots.release'),
      modules: derive(join(fixed, modules), 'directories.modules'),
      archives: derive(join(fixed, outputConf.archives), 'directories.output.archives'),
      evidence: derive(join(fixed, outputConf.evidence), 'directories.output.evidence'),
    },
  };
}

export function resolveInstalledModules(
  config: unknown,
  { projectRoot, outputTarget }: ResolveInstalledModulesOptions = {},
): string {
  const diagnostics: PackageConfigDiagnostic[] = [];
  const root = validateUnlinkedRoot(projectRoot, 'projectRoot', diagnostics);
  const directories = isPlainObject(config) && isPlainObject(config.directories)
    ? config.directories
    : undefined;
  if (!isDirectoryTarget(outputTarget)) addDiagnostic(diagnostics, 'CONFIG_OUTPUT_TARGET_INVALID', 'outputTarget', '安装目标无效');
  validateDirectoryConfig(directories, diagnostics);
  if (!directories?.modules) addDiagnostic(diagnostics, 'CONFIG_FIELD_REQUIRED', 'directories.modules', '缺少组件目录配置');
  if (diagnostics.length > 0 || !root || !directories) throw new PackageConfigError(diagnostics);
  const modules = resolvePath(
    root,
    directoryRoot(directories.modules as DirectoryRootValue, outputTarget),
    'directories.modules',
    diagnostics,
    'CONFIG_OUTPUT_LINK_ESCAPE',
    { rejectLinks: true },
  );
  const otherRoots = [
    ...(directories.source as string[]),
    ...directoryRootChoices(directories.output as DirectoryRootValue),
    ...directoryRootChoices(directories.build as DirectoryRootValue),
  ];
  if (modules && otherRoots.some((item) => pathsOverlap(modules, join(root, normalizeRelativeConfigPath(item)!)))) {
    addDiagnostic(diagnostics, 'CONFIG_PATH_OVERLAP', 'directories.modules', '安装根不得与源码、产物或构建根重叠');
  }
  if (diagnostics.length > 0 || !modules) throw new PackageConfigError(diagnostics);
  return modules;
}

export function resolveComponentPackagePaths(
  config: unknown,
  { modulesRoot, packageName }: ResolveComponentPackagePathsOptions = {},
): ResolvedComponentPackagePaths {
  const diagnostics: PackageConfigDiagnostic[] = [];
  const root = validateUnlinkedRoot(modulesRoot, 'modulesRoot', diagnostics, { allowMissing: true });
  if (typeof packageName !== 'string' || !/^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/u.test(packageName)) {
    addDiagnostic(diagnostics, 'CONFIG_PACKAGE_NAME_INVALID', 'packageName', '组件名必须为 @scope/name');
  }
  const directories = isPlainObject(config) && isPlainObject(config.directories) && isPlainObject(config.directories.modules)
    ? config.directories.modules
    : undefined;
  validateModuleDirectories(directories, 'directories.modules', diagnostics);
  if (diagnostics.length > 0 || !root || typeof packageName !== 'string' || !directories) {
    throw new PackageConfigError(diagnostics);
  }
  const relativeName = requireRelativePath(packageName.slice(1), 'packageName', diagnostics);
  const packageRoot = resolvePath(
    root,
    relativeName,
    'packageName',
    diagnostics,
    'CONFIG_OUTPUT_LINK_ESCAPE',
    { rejectLinks: true },
  );
  if (diagnostics.length > 0 || !packageRoot || !relativeName) throw new PackageConfigError(diagnostics);
  const manifest = join(packageRoot, 'openfsn.package.json');
  try {
    if (!lstatSync(manifest).isFile()) {
      addDiagnostic(diagnostics, 'CONFIG_SOURCE_FILE_INVALID', 'manifest', '组件清单必须是普通文件');
    }
  } catch (error) {
    const code = error !== null && typeof error === 'object' && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
    if (code !== 'ENOENT') {
      addDiagnostic(diagnostics, 'CONFIG_PATH_INSPECTION_FAILED', 'manifest', '无法检查组件清单路径');
    }
  }
  const surfaces = Object.fromEntries(['web', 'native'].map((kind) => {
    const subpaths = directories[kind] as Record<string, string>;
    return [kind, Object.fromEntries(
      Object.entries(subpaths).map(([id, subpath]) => [
        id,
        resolvePath(
          root,
          join(relativeName, subpath),
          `directories.modules.${kind}.${id}`,
          diagnostics,
          'CONFIG_OUTPUT_LINK_ESCAPE',
          { rejectLinks: true },
        ) ?? '',
      ]),
    )];
  })) as { web: Record<string, string>; native: Record<string, string> };
  if (diagnostics.length > 0) throw new PackageConfigError(diagnostics);
  return { root: packageRoot, manifest, ...surfaces };
}
