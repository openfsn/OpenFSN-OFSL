// 静态依赖事实仅来自生产 CMake target；交付读取不访问源码或构建缓存。
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function nativeStaticLinkMetadataName(library) {
  if (!/^[a-z][a-z0-9_]*$/u.test(library?.id ?? '')) throw new Error('Native 静态依赖库身份无效');
  return `ofsl_${library.id}_static.link.json`;
}

export function readNativeStaticLinkClosure({ nativeRoot, scopeRoot, deliveryDirectory, library, checkArchives = true }) {
  const path = scopeRoot
    ? `lib/${deliveryDirectory}/${nativeStaticLinkMetadataName(library)}`
    : `${library.id}/${nativeStaticLinkMetadataName(library)}`;
  const root = resolve(scopeRoot ?? nativeRoot);
  assertNativeClosureFile(root, path);
  if (lstatSync(resolve(root, path)).size >= 40000) throw new Error(`Native 静态依赖元数据超过 40K：${path}`);
  const closure = validateNativeStaticLinkClosure(JSON.parse(readFileSync(resolve(root, path), 'utf8')), library);
  for (const archive of checkArchives ? closure.archives : []) {
    assertNativeClosureFile(root, scopeRoot ? `lib/${deliveryDirectory}/${archive.path.split('/').at(-1)}` : archive.path);
  }
  return closure;
}

export function validateNativeStaticLinkClosure(closure, library) {
  nativeStaticLinkMetadataName(library);
  if (closure?.format !== 'ofsl.native-static-link.v1' || closure.library !== library.id
      || JSON.stringify(closure.units) !== JSON.stringify(library.units)
      || !Array.isArray(closure.archives) || !Array.isArray(closure.systemLibraries)) {
    throw new Error(`Native 静态依赖元数据身份或集合无效：${library.id}`);
  }
  const paths = new Set();
  const names = new Set();
  // 物化把库扁平化到同一 lib 目录，外部 archive 不得覆盖 Core 或成员薄封装。
  const reservedNames = new Set([
    ...(library.linkage === 'both' ? [`ofsl_${library.id}.lib`] : []),
    `ofsl_${library.id}_static.lib`, `libofsl_${library.id}_static.a`,
    ...library.units.flatMap((unit) => [`ofsl_${unit}_cpp_sdk_static.lib`, `libofsl_${unit}_cpp_sdk_static.a`]),
  ].map((name) => name.toLowerCase()));
  for (const archive of closure.archives) {
    if (!/^[A-Za-z_][A-Za-z0-9_.:-]*$/u.test(archive?.target ?? '')
        || typeof archive.path !== 'string' || !/^dependencies\/[A-Za-z0-9_.:-]+\/[A-Za-z0-9_.+-]+\.(?:a|lib)$/u.test(archive.path)
        || paths.has(archive.path) || names.has(archive.path.split('/').at(-1).toLowerCase())) {
      throw new Error(`Native 静态依赖 archive 路径或身份无效：${library.id}`);
    }
    if (reservedNames.has(archive.path.split('/').at(-1).toLowerCase())) {
      throw new Error(`Native 静态依赖与 Core 或 SDK 交付文件名冲突：${library.id}/${archive.path}`);
    }
    paths.add(archive.path);
    names.add(archive.path.split('/').at(-1).toLowerCase());
  }
  const links = new Set();
  for (const link of closure.systemLibraries) {
    if (typeof link !== 'string' || !/^[A-Za-z0-9_+.-]+$/u.test(link) || links.has(link)) {
      throw new Error(`Native 静态依赖系统链接事实无效：${library.id}`);
    }
    links.add(link);
  }
  if (Object.hasOwn(closure, 'physicalRuntime')) {
    const runtime = closure.physicalRuntime;
    if (runtime?.target !== 'ofsl_runtime' || !Array.isArray(runtime.units) || !runtime.units.length
        || runtime.units.some((unit) => !/^[a-z][a-z0-9_]*$/u.test(unit))
        || JSON.stringify(runtime.units) !== JSON.stringify([...new Set(runtime.units)].sort())
        || !library.units.every((unit) => runtime.units.includes(unit))
        || closure.archives.filter(({ target }) => target === runtime.target).length !== 1) {
      throw new Error(`Native physicalRuntime 身份或集合无效：${library.id}`);
    }
    if (runtime.policyCatalog !== null
        && (typeof runtime.policyCatalog !== 'string'
          || !/^metadata\/permission-catalog\/[a-z][a-z0-9_-]*\.json$/u.test(runtime.policyCatalog))) {
      throw new Error(`Native physicalRuntime 目录路径无效：${library.id}`);
    }
  }
  return closure;
}

export function assertNativeClosureFile(root, path) {
  const rootStat = lstatSync(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error(`Native 静态依赖根拒绝链接或非目录：${root}`);
  const segments = path.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..' || /[\\:\r\n]/u.test(segment))) {
    throw new Error(`Native 静态依赖路径越界：${path}`);
  }
  let current = root;
  for (let index = 0; index < segments.length; index += 1) {
    current = resolve(current, segments[index]);
    const stat = lstatSync(current);
    if (stat.isSymbolicLink() || (index === segments.length - 1 ? !stat.isFile() || stat.size <= 0 : !stat.isDirectory())) {
      throw new Error(`Native 静态依赖拒绝链接或非普通文件：${current}`);
    }
  }
}
