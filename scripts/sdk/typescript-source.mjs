import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function resolveSharedRepositoryTypeScript({
  root,
  sourceRepoRoot,
  exists = existsSync,
  lstat = lstatSync,
  realpath = realpathSync,
  readFile = readFileSync,
  readPackageMetadata,
  samePath,
  isPathInside,
}) {
  if (typeof sourceRepoRoot !== 'string' || !isAbsolute(sourceRepoRoot) || /(?:^|[\\/])\.{1,2}(?:[\\/]|$)/.test(sourceRepoRoot)) {
    throw new Error('OPENFSN_SOURCE_REPO_ROOT 必须是 absolute canonical source checkout 路径');
  }
  const candidateRoot = resolve(root);
  const sourceRoot = resolve(sourceRepoRoot);
  const candidateRootRealpath = resolveCanonicalDirectory(candidateRoot, 'candidate checkout', { exists, lstat, realpath, samePath });
  const sourceRootRealpath = resolveCanonicalDirectory(sourceRoot, 'source repo root', { exists, lstat, realpath, samePath });
  const sourceCommonDir = resolveGitCommonDirectory(sourceRootRealpath, {
    ordinaryCheckout: true,
    exists,
    lstat,
    realpath,
    readFile,
    samePath,
  });
  const candidateCommonDir = resolveGitCommonDirectory(candidateRootRealpath, {
    exists,
    lstat,
    realpath,
    readFile,
    samePath,
  });
  if (!samePath(candidateCommonDir, sourceCommonDir)) {
    throw new Error(`candidate Git common-dir 必须与 explicit source 一致：source=${sourceCommonDir} candidate=${candidateCommonDir}`);
  }

  const sourcePackagePath = resolve(sourceRootRealpath, 'node_modules', 'typescript');
  const candidatePackagePath = resolve(candidateRootRealpath, 'node_modules', 'typescript');
  if (!exists(sourcePackagePath)) throw new Error(`source checkout 缺少已安装 TypeScript package：${sourcePackagePath}`);
  if (!exists(candidatePackagePath)) throw new Error(`candidate checkout 缺少 TypeScript package link：${candidatePackagePath}`);
  let sourcePackageRealpath;
  let candidatePackageRealpath;
  try {
    sourcePackageRealpath = realpath(sourcePackagePath);
    candidatePackageRealpath = realpath(candidatePackagePath);
  } catch (error) {
    throw new Error(`无法解析 source/candidate TypeScript package realpath：${error.message}`);
  }
  if (!samePath(candidatePackageRealpath, sourcePackageRealpath)) {
    throw new Error(`candidate TypeScript package 必须精确连到 source 已安装 package：source=${sourcePackageRealpath} candidate=${candidatePackageRealpath}`);
  }

  const packageMetadata = readPackageMetadata(sourcePackageRealpath);
  if (packageMetadata?.name !== 'typescript') throw new Error(`共享 TypeScript package name 必须为 typescript：${packageMetadata?.name ?? 'missing'}`);
  if (typeof packageMetadata.version !== 'string' || !SEMVER_PATTERN.test(packageMetadata.version)) {
    throw new Error(`共享 TypeScript package version 不是合法版本：${packageMetadata.version ?? 'missing'}`);
  }
  if (packageMetadata.bin?.tsc !== './bin/tsc') {
    throw new Error(`共享 TypeScript package bin.tsc 必须精确为 ./bin/tsc：${packageMetadata.bin?.tsc ?? 'missing'}`);
  }

  const sourceCompilerPath = resolve(sourcePackageRealpath, packageMetadata.bin.tsc);
  const candidateCompilerPath = resolve(candidatePackageRealpath, packageMetadata.bin.tsc);
  if (!isPathInside(sourcePackageRealpath, sourceCompilerPath)) {
    throw new Error(`共享 TypeScript package bin.tsc 越出 package root：${packageMetadata.bin.tsc}`);
  }
  if (!exists(sourceCompilerPath) || !exists(candidateCompilerPath)) {
    throw new Error(`共享 TypeScript package bin.tsc 不存在：${sourceCompilerPath}`);
  }
  let compilerStat;
  let sourceCompilerRealpath;
  let candidateCompilerRealpath;
  try {
    compilerStat = lstat(sourceCompilerPath);
    sourceCompilerRealpath = realpath(sourceCompilerPath);
    candidateCompilerRealpath = realpath(candidateCompilerPath);
  } catch (error) {
    throw new Error(`无法核验共享 TypeScript compiler identity：${error.message}`);
  }
  if (!compilerStat?.isFile?.() || compilerStat.isSymbolicLink?.() || compilerStat.isReparsePoint?.()) {
    throw new Error(`共享 TypeScript compiler 必须是 package 内 regular file：${sourceCompilerPath}`);
  }
  if (!samePath(sourceCompilerRealpath, sourceCompilerPath) || !samePath(candidateCompilerRealpath, sourceCompilerRealpath)) {
    throw new Error(`candidate compiler 必须精确绑定 source package bin.tsc：source=${sourceCompilerRealpath} candidate=${candidateCompilerRealpath}`);
  }

  return {
    compilerPath: sourceCompilerRealpath,
    packageBinTsc: sourceCompilerRealpath,
    root: candidateRootRealpath,
    typescriptRoot: sourcePackageRealpath,
    version: packageMetadata.version,
  };
}

function resolveCanonicalDirectory(path, label, { exists, lstat, realpath, samePath }) {
  if (!exists(path)) throw new Error(`${label} 不存在：${path}`);
  let stat;
  let actualPath;
  try {
    stat = lstat(path);
    actualPath = realpath(path);
  } catch (error) {
    throw new Error(`无法核验 ${label} canonical directory：${error.message}`);
  }
  if (!stat?.isDirectory?.() || stat.isSymbolicLink?.() || stat.isReparsePoint?.() || !samePath(actualPath, path)) {
    throw new Error(`${label} 必须是 canonical ordinary directory：${path} -> ${actualPath}`);
  }
  return actualPath;
}

function resolveGitCommonDirectory(root, { ordinaryCheckout = false, exists, lstat, realpath, readFile, samePath }) {
  const gitMetadataPath = resolve(root, '.git');
  if (!exists(gitMetadataPath)) throw new Error(`checkout 缺少 .git metadata：${root}`);
  let metadataStat;
  try {
    metadataStat = lstat(gitMetadataPath);
  } catch (error) {
    throw new Error(`无法核验 checkout .git metadata：${error.message}`);
  }
  if (metadataStat?.isSymbolicLink?.() || metadataStat?.isReparsePoint?.()) {
    throw new Error(`checkout .git metadata 不得是 link/reparse：${gitMetadataPath}`);
  }

  let gitDir;
  if (metadataStat?.isDirectory?.()) {
    gitDir = resolveCanonicalDirectory(gitMetadataPath, 'checkout .git directory', { exists, lstat, realpath, samePath });
    if (ordinaryCheckout && exists(resolve(gitDir, 'commondir'))) {
      throw new Error(`source repo 必须是 ordinary checkout，不能包含 linked-worktree commondir：${gitDir}`);
    }
  } else if (metadataStat?.isFile?.() && !ordinaryCheckout) {
    const gitFileContents = String(readFile(gitMetadataPath, 'utf8')).trim();
    const gitDirMatch = /^gitdir:\s*([^\r\n]+)$/i.exec(gitFileContents);
    if (!gitDirMatch) throw new Error(`candidate .git file 格式无效：${gitMetadataPath}`);
    const declaredGitDir = isAbsolute(gitDirMatch[1])
      ? resolve(gitDirMatch[1])
      : resolve(root, gitDirMatch[1]);
    gitDir = resolveCanonicalDirectory(declaredGitDir, 'candidate gitdir metadata', { exists, lstat, realpath, samePath });
  } else {
    throw new Error(ordinaryCheckout
      ? `source repo 必须有 ordinary .git directory：${gitMetadataPath}`
      : `candidate .git metadata 必须是 canonical directory 或 gitdir file：${gitMetadataPath}`);
  }

  const commonDirFile = resolve(gitDir, 'commondir');
  let commonDirPath = gitDir;
  if (exists(commonDirFile)) {
    let commonDirStat;
    try {
      commonDirStat = lstat(commonDirFile);
    } catch (error) {
      throw new Error(`无法核验 Git commondir metadata：${error.message}`);
    }
    if (!commonDirStat?.isFile?.() || commonDirStat.isSymbolicLink?.() || commonDirStat.isReparsePoint?.()) {
      throw new Error(`Git commondir metadata 必须是 regular file：${commonDirFile}`);
    }
    const declaredCommonDir = String(readFile(commonDirFile, 'utf8')).trim();
    if (!declaredCommonDir || /[\r\n]/.test(declaredCommonDir)) {
      throw new Error(`Git commondir metadata 格式无效：${commonDirFile}`);
    }
    commonDirPath = isAbsolute(declaredCommonDir)
      ? resolve(declaredCommonDir)
      : resolve(gitDir, declaredCommonDir);
  } else if (metadataStat?.isFile?.()) {
    throw new Error(`candidate gitdir metadata 缺少 commondir authority：${gitDir}`);
  }

  const commonDir = resolveCanonicalDirectory(commonDirPath, 'Git common-dir authority', { exists, lstat, realpath, samePath });
  const headPath = resolve(commonDir, 'HEAD');
  const objectsPath = resolve(commonDir, 'objects');
  if (!exists(headPath) || !exists(objectsPath)) throw new Error(`Git common-dir authority 缺少 HEAD/objects：${commonDir}`);
  let headStat;
  let objectsStat;
  try {
    headStat = lstat(headPath);
    objectsStat = lstat(objectsPath);
  } catch (error) {
    throw new Error(`无法核验 Git common-dir authority：${error.message}`);
  }
  if (!headStat?.isFile?.() || headStat.isSymbolicLink?.() || headStat.isReparsePoint?.()
    || !objectsStat?.isDirectory?.() || objectsStat.isSymbolicLink?.() || objectsStat.isReparsePoint?.()) {
    throw new Error(`Git common-dir authority 必须含 regular HEAD 与 objects directory：${commonDir}`);
  }
  return commonDir;
}
