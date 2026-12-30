// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1b-intl-and-language
// 零 ICU4C @openfsn/ofsl-intl 11 项公开能力、SEC-11 Unicode 安全审计、对抗语料与 @openfsn/ofsl-language v2.0 激活向量验收。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeCmakeToolchain } from '../../scripts/native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function toCmakePath(p) {
  return p.replaceAll('\\', '/');
}

test('用例 1：核验 intl 与 language 激活向量契约对齐及 >= 8 份对抗语料完整存在', () => {
  const intlVectorsPath = resolve(repoRoot, 'tests/modules/intl/vectors/core.json');
  const intlIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/intl/intl.json'), 'utf8'));
  const intlVectors = JSON.parse(readFileSync(intlVectorsPath, 'utf8'));
  assert.ok(Array.isArray(intlVectors) && intlVectors.length >= 11, 'intl core 向量应覆盖全部 11 项方法');
  const intlFns = new Set(Object.keys(intlIdl.services.Intl.functions));
  const coveredFns = new Set(intlVectors.map((v) => v.method));
  for (const fnName of intlFns) {
    assert.ok(coveredFns.has(fnName), `intl core.json 缺少方法向量：${fnName}`);
  }

  const langVectorsPath = resolve(repoRoot, 'tests/modules/language/vectors/smoke.json');
  const langIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/language/language.json'), 'utf8'));
  const langVectors = JSON.parse(readFileSync(langVectorsPath, 'utf8'));
  const langFns = new Set(Object.keys(langIdl.services.Language.functions));
  assert.ok(Array.isArray(langVectors) && langVectors.length >= 1, 'language smoke.json 不能为空');
  const stepMethods = new Set(langVectors.flatMap((v) => (v.steps ?? []).map((s) => s.method)));
  for (const required of ['create', 'configure', 'trans', 'destroy']) {
    assert.ok(langFns.has(required) && stepMethods.has(required), `language smoke.json 必须对齐 v2.0 方法 ${required}`);
  }
  assert.equal(stepMethods.has('setLocaleState'), false, 'language smoke.json 不得残留 v1 旧方法');

  const corpusDir = resolve(repoRoot, 'tests/fuzz/intl/corpus');
  assert.ok(existsSync(corpusDir), '缺少 tests/fuzz/intl/corpus 目录');
  const corpusFiles = readdirSync(corpusDir).filter((name) => !name.startsWith('.')).sort();
  assert.ok(corpusFiles.length >= 8, `intl 对抗语料应 >= 8 份，实际 ${corpusFiles.length}`);
  const zwjCorpus = readFileSync(resolve(corpusDir, '10-zwj-emoji-flag-sequence.txt'), 'utf8');
  assert.equal(zwjCorpus.includes('\r'), false, 'm1: 10-zwj-emoji-flag-sequence.txt 必须为纯 LF 换行');
});

test('用例 2：编译并实机运行零 ICU4C intl Core（11 方法、SEC-11、IANA DST、CLDR 复数/排序/分段与对抗语料）', {
  skip: process.platform !== 'win32' && process.platform !== 'linux',
  timeout: 240_000,
}, () => {
  const workDir = mkRepoTempDir(repoRoot, ['intl-core-security'], 'native');
  writeFileSync(
    join(workDir, 'README.md'),
    '归属：intlCoreAndSecurity.test.mjs；用途：零 ICU4C intl Core 实机编译测试；结束自动清理。\n',
    'utf8',
  );
  try {
    const driverPath = join(workDir, 'intl_driver.cpp');
    const corpusDir = resolve(repoRoot, 'tests/fuzz/intl/corpus');
    const corpusFiles = readdirSync(corpusDir).filter((name) => !name.startsWith('.')).sort();

    writeFileSync(driverPath, [
      '// 零 ICU4C intl Core 11 方法、SEC-11 安全审计与对抗语料实机验证驱动。',
      '#include "intl_core.h"',
      '#include <cmath>',
      '#include <cstdint>',
      '#include <cstdio>',
      '#include <cstdlib>',
      '#include <cstring>',
      '#include <fstream>',
      '#include <limits>',
      '#include <string>',
      '#include <vector>',
      '',
      'namespace {',
      'void check(bool cond, const char* msg) {',
      '  if (!cond) { std::fprintf(stderr, "[INTL FAIL] %s\\n", msg); std::exit(1); }',
      '}',
      'std::string callTwoPhase(auto fn) {',
      '  std::uint64_t need = 0ULL;',
      '  check(fn(nullptr, 0ULL, &need) == OFSN_OK, "two-phase probe failed");',
      '  std::string out(static_cast<std::size_t>(need), \'\\0\');',
      '  std::uint64_t got = 0ULL;',
      '  check(fn(reinterpret_cast<std::uint8_t*>(out.data()), need, &got) == OFSN_OK, "two-phase read failed");',
      '  check(got == need, "two-phase len mismatch");',
      '  return out;',
      '}',
      '} // namespace',
      '',
      'int main(int argc, char** argv) {',
      '  // 1. canonicalizeLocale：BCP-47 大小写规范化、旧标签映射与超限拒绝',
      '  {',
      '    const std::string s1 = callTwoPhase([](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::canonicalizeLocale("zh-hans-cn", 10, b, c, l);',
      '    });',
      '    check(s1.find("\\"tag\\":\\"zh-Hans-CN\\"") != std::string::npos, "zh-Hans-CN 规范化失败");',
      '    const std::string s2 = callTwoPhase([](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::canonicalizeLocale("iw-il", 5, b, c, l);',
      '    });',
      '    check(s2.find("\\"tag\\":\\"he-IL\\"") != std::string::npos, "iw -> he 映射失败");',
      '    const std::string s3 = callTwoPhase([](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::canonicalizeLocale("in-id", 5, b, c, l);',
      '    });',
      '    check(s3.find("\\"tag\\":\\"id-ID\\"") != std::string::npos, "in -> id 映射失败");',
      '    std::uint64_t outLen = 0ULL;',
      '    check(ofsl::intl::canonicalizeLocale("en_US", 5, nullptr, 0, &outLen) == OFSN_INTL_ERR_INTL_INVALID_LOCALE, "非法下划线应拒");',
      '    std::string tooLong(130, \'a\');',
      '    check(ofsl::intl::canonicalizeLocale(tooLong.data(), tooLong.size(), nullptr, 0, &outLen) == OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED, "超 128 字节应拒");',
      '  }',
      '',
      '  // 2. normalize：NFC/NFD/NFKC/NFKD 与非法 UTF-8 拒绝',
      '  {',
      '    const std::string nfc = callTwoPhase([](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::normalize("e\\xCC\\x81", 3, OFSN_INTL_INTL_NORMALIZATION_FORM_NFC, b, c, l);',
      '    });',
      '    check(nfc == "\\xC3\\xA9", "NFC 组合重音失败");',
      '    const std::string nfkc = callTwoPhase([](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::normalize("\\xEF\\xAC\\x81le", 5, OFSN_INTL_INTL_NORMALIZATION_FORM_NFKC, b, c, l);',
      '    });',
      '    check(nfkc == "file", "NFKC 连字展开失败");',
      '    std::uint64_t outLen = 0ULL;',
      '    const char badUtf8[2] = {static_cast<char>(0xC0), static_cast<char>(0xAF)};',
      '    check(ofsl::intl::normalize(badUtf8, 2, OFSN_INTL_INTL_NORMALIZATION_FORM_NFC, nullptr, 0, &outLen) == OFSN_INTL_ERR_INTL_INVALID_UTF8, "过长 UTF-8 必须拒");',
      '  }',
      '',
      '  // 3. auditUnicodeSecurity（SEC-11）与 stripBidiControls',
      '  {',
      '    const std::uint8_t overlong[2] = {0xC0U, 0xAFU};',
      '    const std::string r1 = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::auditUnicodeSecurity(overlong, 2, b, c, l);',
      '    });',
      '    check(r1.find("\\"hasInvalidUtf8\\":true") != std::string::npos && r1.find("overlong-utf8") != std::string::npos, "SEC-11 过长 UTF-8 检测失败");',
      '    const std::uint8_t surrogate[3] = {0xEDU, 0xA0U, 0x80U};',
      '    const std::string r2 = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::auditUnicodeSecurity(surrogate, 3, b, c, l);',
      '    });',
      '    check(r2.find("surrogate-codepoint") != std::string::npos, "SEC-11 孤立代理检测失败");',
      '    const std::string trojan = "\\xEF\\xAC\\x81\\xE2\\x80\\xAE""admin";',
      '    const std::string r3 = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::auditUnicodeSecurity(reinterpret_cast<const std::uint8_t*>(trojan.data()), trojan.size(), b, c, l);',
      '    });',
      '    check(r3.find("\\"hasBidiControl\\":true") != std::string::npos && r3.find("\\"nfkcNormalized\\":\\"fiadmin\\"") != std::string::npos, "SEC-11 NFKC+剥离BiDi规范串失败");',
      '    const std::string homograph = "p\\xD0\\xB0ypal";',
      '    const std::string r4 = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::auditUnicodeSecurity(reinterpret_cast<const std::uint8_t*>(homograph.data()), homograph.size(), b, c, l);',
      '    });',
      '    check(r4.find("mixed-script-confusable") != std::string::npos && r4.find("\\"safe\\":false") != std::string::npos, "SEC-11 混合脚本欺骗检测失败");',
      '    const std::string stripped = callTwoPhase([](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      const char* s = "ok\\xE2\\x80\\xAE\\xE2\\x81\\xA6!\\xE2\\x81\\xA9";',
      '      return ofsl::intl::stripBidiControls(s, std::strlen(s), b, c, l);',
      '    });',
      '    check(stripped == "ok!", "stripBidiControls 失败");',
      '  }',
      '',
      '  // 4. formatNumber：decimal/currency/percent/compact 与 NaN/Infinity',
      '  {',
      '    const char* curOpt = "{\\"currency\\":\\"USD\\",\\"maximumFractionDigits\\":null,\\"minimumFractionDigits\\":null,\\"style\\":2,\\"useGrouping\\":true}";',
      '    const std::string usd = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::formatNumber(1234.5, "en-US", 5, reinterpret_cast<const std::uint8_t*>(curOpt), std::strlen(curOpt), b, c, l);',
      '    });',
      '    check(usd == "$1,234.50", "en-US USD 格式化失败");',
      '    const char* cmpOpt = "{\\"currency\\":null,\\"maximumFractionDigits\\":1,\\"minimumFractionDigits\\":0,\\"style\\":4,\\"useGrouping\\":true}";',
      '    const std::string cmpZh = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::formatNumber(12500.0, "zh-CN", 5, reinterpret_cast<const std::uint8_t*>(cmpOpt), std::strlen(cmpOpt), b, c, l);',
      '    });',
      '    check(cmpZh == "1.3\\xE4\\xB8\\x87" || cmpZh == "1.2\\xE4\\xB8\\x87", "zh-CN compact 格式化失败");',
      '    const std::string nanStr = callTwoPhase([](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::formatNumber(std::numeric_limits<double>::quiet_NaN(), "en-US", 5, nullptr, 0, b, c, l);',
      '    });',
      '    check(nanStr == "NaN", "NaN 确定性格式失败");',
      '    // M5 回归：DBL_MAX 不截断（>300 位）且 PERCENT 1e307 溢出返回 INVALID_ARG 而非 "inf%"',
      '    const char* noGrpOpt = "{\\"currency\\":null,\\"maximumFractionDigits\\":0,\\"minimumFractionDigits\\":0,\\"style\\":1,\\"useGrouping\\":false}";',
      '    const std::string maxStr = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::formatNumber((std::numeric_limits<double>::max)(), "en-US", 5, reinterpret_cast<const std::uint8_t*>(noGrpOpt), std::strlen(noGrpOpt), b, c, l);',
      '    });',
      '    check(maxStr.size() >= 309U && maxStr.find("inf") == std::string::npos, "M5: DBL_MAX 格式化被截断");',
      '    const char* pctOpt = "{\\"currency\\":null,\\"maximumFractionDigits\\":0,\\"minimumFractionDigits\\":0,\\"style\\":3,\\"useGrouping\\":false}";',
      '    std::uint64_t pctLen = 0ULL;',
      '    check(ofsl::intl::formatNumber(1e307, "en-US", 5, reinterpret_cast<const std::uint8_t*>(pctOpt), std::strlen(pctOpt), nullptr, 0, &pctLen) == OFSN_ERR_INVALID_ARG, "M5: PERCENT 1e307 溢出必须返 INVALID_ARG");',
      '  }',
      '',
      '  // 5. formatDateTime：内嵌 IANA 时区 + DST 切换 + 无效时区拒绝',
      '  {',
      '    const char* nyOpt = "{\\"dateStyle\\":5,\\"hour12\\":null,\\"timeStyle\\":5,\\"timeZone\\":\\"America/New_York\\"}";',
      '    const std::string winter = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::formatDateTime(1705276800000LL, "en-US", 5, reinterpret_cast<const std::uint8_t*>(nyOpt), std::strlen(nyOpt), b, c, l);',
      '    });',
      '    check(winter == "2024-01-14T19:00:00-05:00", "America/New_York 冬令时失败");',
      '    const std::string summer = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::formatDateTime(1720915200000LL, "en-US", 5, reinterpret_cast<const std::uint8_t*>(nyOpt), std::strlen(nyOpt), b, c, l);',
      '    });',
      '    check(summer == "2024-07-13T20:00:00-04:00", "America/New_York 夏令时 DST 失败");',
      '    const char* badTz = "{\\"dateStyle\\":5,\\"hour12\\":null,\\"timeStyle\\":5,\\"timeZone\\":\\"Invalid/Zone\\"}";',
      '    std::uint64_t outLen = 0ULL;',
      '    check(ofsl::intl::formatDateTime(0LL, "en-US", 5, reinterpret_cast<const std::uint8_t*>(badTz), std::strlen(badTz), nullptr, 0, &outLen) == OFSN_INTL_ERR_INTL_INVALID_TIMEZONE, "无效 IANA 时区必须拒绝");',
      '  }',
      '',
      '  // 6. formatRelativeTime、formatList、selectPluralRule',
      '  {',
      '    const char* autoOpt = "{\\"numericAlways\\":false,\\"shortStyle\\":false}";',
      '    const std::string relEn = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::formatRelativeTime(-1, OFSN_INTL_INTL_RELATIVE_UNIT_DAY, "en-US", 5, reinterpret_cast<const std::uint8_t*>(autoOpt), std::strlen(autoOpt), b, c, l);',
      '    });',
      '    check(relEn == "yesterday", "en yesterday 失败");',
      '    const std::string relZh = callTwoPhase([](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::formatRelativeTime(3, OFSN_INTL_INTL_RELATIVE_UNIT_DAY, "zh-CN", 5, nullptr, 0, b, c, l);',
      '    });',
      '    check(relZh == "3\\xE5\\xA4\\xA9\\xE5\\x90\\x8E", "zh 3天后 失败");',
      '    const char* items = "[\\"A\\",\\"B\\",\\"C\\"]";',
      '    const std::string lstEn = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::formatList(reinterpret_cast<const std::uint8_t*>(items), std::strlen(items), "en-US", 5, OFSN_INTL_INTL_LIST_STYLE_CONJUNCTION, b, c, l);',
      '    });',
      '    check(lstEn == "A, B, and C", "en formatList 失败");',
      '    ofsn_intl_intl_plural_category_t cat = 0;',
      '    check(ofsl::intl::selectPluralRule(3.0, "ru-RU", 5, OFSN_INTL_INTL_PLURAL_TYPE_CARDINAL, &cat) == OFSN_OK && cat == OFSN_INTL_INTL_PLURAL_CATEGORY_FEW, "ru cardinal 3 -> FEW 失败");',
      '    check(ofsl::intl::selectPluralRule(2.0, "ar", 2, OFSN_INTL_INTL_PLURAL_TYPE_CARDINAL, &cat) == OFSN_OK && cat == OFSN_INTL_INTL_PLURAL_CATEGORY_TWO, "ar cardinal 2 -> TWO 失败");',
      '    check(ofsl::intl::selectPluralRule(2.0, "en-US", 5, OFSN_INTL_INTL_PLURAL_TYPE_ORDINAL, &cat) == OFSN_OK && cat == OFSN_INTL_INTL_PLURAL_CATEGORY_TWO, "en ordinal 2 -> TWO 失败");',
      '  }',
      '',
      '  // 7. compareStrings 与 segmentText',
      '  {',
      '    std::int32_t cmp = 0;',
      '    const char* numOpt = "{\\"ignorePunctuation\\":false,\\"numeric\\":true,\\"sensitivity\\":4}";',
      '    check(ofsl::intl::compareStrings("file2", 5, "file10", 6, "en-US", 5, reinterpret_cast<const std::uint8_t*>(numOpt), std::strlen(numOpt), &cmp) == OFSN_OK && cmp < 0, "numeric compare file2 < file10 失败");',
      '    const char* baseOpt = "{\\"ignorePunctuation\\":true,\\"numeric\\":false,\\"sensitivity\\":1}";',
      '    check(ofsl::intl::compareStrings("Caf\\xC3\\xA9!", 6, "cafe", 4, "en-US", 5, reinterpret_cast<const std::uint8_t*>(baseOpt), std::strlen(baseOpt), &cmp) == OFSN_OK && cmp == 0, "base+ignorePunctuation 失败");',
      '    const std::string segs = callTwoPhase([](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      const char* s = "Dr. Smith ran. \\xE4\\xBD\\xA0\\xE5\\xA5\\xBD\\xE3\\x80\\x82";',
      '      return ofsl::intl::segmentText(s, std::strlen(s), "en-US", 5, OFSN_INTL_INTL_SEGMENT_GRANULARITY_SENTENCE, b, c, l);',
      '    });',
      '    check(segs.find("Dr. Smith ran.") != std::string::npos, "句子分段缩写保护失败");',
      '    // M5 回归：超 16,384 段在 segmentText 循环前置早停返 INTL_LIMIT_EXCEEDED',
      '    std::string hugeAscii(20000U, \'a\');',
      '    std::uint64_t segLen = 0ULL;',
      '    check(ofsl::intl::segmentText(hugeAscii.data(), hugeAscii.size(), "en-US", 5, OFSN_INTL_INTL_SEGMENT_GRANULARITY_GRAPHEME, nullptr, 0, &segLen) == OFSN_INTL_ERR_INTL_LIMIT_EXCEEDED, "M5: 超大 segmentText 必须前置早停返 INTL_LIMIT_EXCEEDED");',
      '  }',
      '',
      '  // 8. 对抗语料零崩溃喂入测试',
      '  for (int i = 1; i < argc; ++i) {',
      '    std::ifstream ifs(argv[i], std::ios::binary);',
      '    check(ifs.good(), "无法打开对抗语料文件");',
      '    std::vector<std::uint8_t> raw((std::istreambuf_iterator<char>(ifs)), std::istreambuf_iterator<char>());',
      '    const std::string rep = callTwoPhase([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {',
      '      return ofsl::intl::auditUnicodeSecurity(raw.data(), raw.size(), b, c, l);',
      '    });',
      '    check(rep.find("\\"safe\\":") != std::string::npos, "对抗语料审计必须返回合法 JSON");',
      '    std::uint64_t locLen = 0ULL;',
      '    (void)ofsl::intl::canonicalizeLocale(reinterpret_cast<const char*>(raw.data()), raw.size(), nullptr, 0, &locLen);',
      '  }',
      '  std::puts("INTL_CORE_AND_SECURITY_OK");',
      '  return 0;',
      '}',
      '',
    ].join('\n'), 'utf8');

    const cmakePath = join(workDir, 'CMakeLists.txt');
    const buildDir = join(workDir, 'build');
    mkdirSync(buildDir, { recursive: true });
    writeFileSync(cmakePath, [
      'cmake_minimum_required(VERSION 3.24)',
      'project(ofsl_intl_unit_test LANGUAGES C CXX)',
      'set(CMAKE_CXX_STANDARD 20)',
      'set(CMAKE_CXX_STANDARD_REQUIRED ON)',
      `set(OFSL_ROOT "${toCmakePath(repoRoot)}")`,
      'include("${OFSL_ROOT}/cmake/ofsl-libunicode.cmake")',
      'include("${OFSL_ROOT}/cmake/ofsl-cctz.cmake")',
      'ofsl_define_private_libunicode()',
      'ofsl_define_private_cctz()',
      'add_executable(intl_driver',
      `  "${toCmakePath(driverPath)}"`,
      '  "${OFSL_ROOT}/cpp/core/intl/intl_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/intl/intl_format_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/intl/intl_locale_rules_core.cpp"',
      '  "${OFSL_ROOT}/cpp/core/intl/intl_collator_segment_core.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_runtime.cpp"',
      '  "${OFSL_ROOT}/cpp/runtime/ofsn_debug.cpp"',
      ')',
      'target_include_directories(intl_driver PRIVATE',
      '  "${OFSL_ROOT}/cpp/core/intl"',
      '  "${OFSL_ROOT}/cpp/core/ofstd"',
      '  "${OFSL_ROOT}/cpp/c_api"',
      '  "${OFSL_ROOT}/cpp/runtime"',
      ')',
      'if(MSVC)',
      '  target_compile_options(intl_driver PRIVATE /utf-8 /EHsc /W4)',
      'endif()',
      'target_link_libraries(intl_driver PRIVATE ofsl_libunicode ofsl_cctz)',
      '',
    ].join('\n'), 'utf8');

    const cmakeTools = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true });
    const tools = process.platform === 'win32' ? resolveNativeTools() : null;
    const toolchain = process.platform === 'win32'
      ? resolveNativeCmakeToolchain({ vcvars: tools.vcvars, cwd: repoRoot })
      : null;
    const cmakeBin = cmakeTools.cmake;
    const env = toolchain ? toolchain.executionEnvironment : process.env;
    const configArgs = [
      '-S', workDir,
      '-B', buildDir,
      ...(cmakeTools.ninja ? ['-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${cmakeTools.ninja}`] : []),
      '-DCMAKE_BUILD_TYPE=Release',
      ...(toolchain ? [
        `-DCMAKE_C_COMPILER=${toolchain.compiler}`,
        `-DCMAKE_CXX_COMPILER=${toolchain.compiler}`,
      ] : []),
    ];
    const cfg = runTestProcess(cmakeBin, configArgs, { cwd: repoRoot, env, encoding: 'utf8', timeout: 120_000 });
    assert.equal(cfg.status, 0, `CMake 配置失败：\n${cfg.stdout}\n${cfg.stderr}`);

    const bld = runTestProcess(cmakeBin, ['--build', buildDir, '--target', 'intl_driver'], {
      cwd: repoRoot, env, encoding: 'utf8', timeout: 180_000,
    });
    assert.equal(bld.status, 0, `CMake 编译 intl_driver 失败：\n${bld.stdout}\n${bld.stderr}`);

    const exePath = join(buildDir, process.platform === 'win32' ? 'intl_driver.exe' : 'intl_driver');
    const corpusArgs = corpusFiles.map((f) => join(corpusDir, f));
    const run = runTestProcess(exePath, corpusArgs, { cwd: workDir, env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(run.status, 0, `运行 intl_driver 失败：\n${run.stdout}\n${run.stderr}`);
    assert.ok(`${run.stdout}${run.stderr}`.includes('INTL_CORE_AND_SECURITY_OK'), '缺少 INTL_CORE_AND_SECURITY_OK 标记');
  } finally {
    cleanupRepoTempDir(repoRoot, workDir);
  }
});
