// 消费者只读取统一包计划与正式 artifact 投影，不猜测库名或重新编译实现。
import { basename, resolve } from 'node:path';
import { loadOfslPackagePlan } from '../lib/ofsl-package-plan-loader.mjs';
import { getOfslNativeLibraryPlan } from '../lib/ofsl-package-plan.mjs';
import { resolveModuleBinaryUnit } from '../generator/load-sdk-targets.mjs';
import { nativeBinaryArtifactSpecs, resolveNativeArtifactTarget } from './native-artifact-specs.mjs';
import { readNativeStaticLinkClosure, validateNativeStaticLinkClosure } from './native-static-link-closure.mjs';

export function buildNativeLibraryConsumerPlan({ unit, rootDir, packagePlan, platform = process.platform, arch = process.arch,
  scopeRoot, nativeRoot, staticLinkClosure } = {}) {
  packagePlan ??= loadOfslPackagePlan({ rootDir });
  const [library] = getOfslNativeLibraryPlan(packagePlan, [`unit:${unit}`]);
  if (!library) throw new Error(`Native consumer 没有 unit 所属库：${unit}`);
  const target = resolveNativeArtifactTarget(platform, arch);
  // both 保留原动态消费方式；只有 static-only 消费 Core 静态库及 Runtime 配套。
  const linkage = library.linkage === 'static' ? 'static' : 'shared';
  if (linkage === 'static') {
    staticLinkClosure ??= readNativeStaticLinkClosure({ nativeRoot, scopeRoot, deliveryDirectory: target.deliveryDirectory, library });
    validateNativeStaticLinkClosure(staticLinkClosure, library);
  }
  const artifacts = nativeBinaryArtifactSpecs({ unit, library: { ...library, linkage }, platform, arch, staticLinkClosure });
  const linkArtifact = artifacts.find((spec) => spec.role === (linkage === 'static' ? 'static-library'
    : platform === 'win32' ? 'import-library' : 'shared-library'));
  if (!linkArtifact) throw new Error(`Native consumer 缺少 ${library.id} 的 ${linkage} 链接产物`);
  const binaryUnit = rootDir ? resolveModuleBinaryUnit(unit, { rootDir }) : unit;
  return { unit, binaryUnit, library, target, linkage, artifacts, linkArtifact,
    wrapperArtifact: artifacts.find((spec) => spec.role === 'cpp-sdk-static-library') ?? null,
    runtimeArtifact: artifacts.find((spec) => spec.role === 'shared-library') ?? null,
    dependencyArtifacts: artifacts.filter((spec) => ['runtime-static-library', 'dependency-static-library'].includes(spec.role)),
    systemLibraries: staticLinkClosure?.systemLibraries ?? [] };
}

export function nativeConsumerArtifactPath(scopeRoot, artifact) {
  return resolve(scopeRoot, artifact.deliveryKind, artifact.deliveryDirectory, basename(artifact.path));
}

export function buildNativeConsumerTargetCMake({ target, source, includeDirs, linkLibraries, dynamic = null, linkerLanguage = null }) {
  const includes = includeDirs.map(cmakeQuote).join(' ');
  const libraries = linkLibraries.filter(Boolean).map(cmakeQuote).join(' ');
  const copyDynamic = dynamic ? `\nadd_custom_command(TARGET ${target} POST_BUILD COMMAND "${'${CMAKE_COMMAND}'}" -E copy_if_different ${cmakeQuote(dynamic)} "$<TARGET_FILE_DIR:${target}>")` : '';
  const linker = linkerLanguage === 'CXX' ? `\nset_target_properties(${target} PROPERTIES LINKER_LANGUAGE CXX)` : '';
  return `add_executable(${target} ${cmakeQuote(source)})${linker}\ntarget_include_directories(${target} PRIVATE ${includes})\ntarget_link_libraries(${target} PRIVATE ${libraries})\nif(UNIX AND NOT APPLE)\n  set_target_properties(${target} PROPERTIES BUILD_RPATH "$ORIGIN")\nelseif(APPLE)\n  set_target_properties(${target} PROPERTIES BUILD_RPATH "@loader_path")\nendif()${copyDynamic}`;
}

function cmakeQuote(value) {
  const normalized = String(value).replaceAll('\\', '/');
  if (/[";\r\n$]/u.test(normalized)) throw new Error(`Native consumer CMake 路径含不支持的字符：${normalized}`);
  return `"${normalized}"`;
}
