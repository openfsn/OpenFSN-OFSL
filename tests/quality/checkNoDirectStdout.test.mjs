// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// 零直接 stdout/console 输出门禁词法与精确白名单自检单元测试（覆盖 B-5 与 N-2 全部边界）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ALLOWED_CPP_STDERR_FILE,
  scanCppSourceText,
  scanTsSourceText,
} from '../../scripts/quality/check-no-direct-stdout.mjs';

test('B-5 C++14 数字分隔符不得吞掉后续源码，跨行与全部 stdio/iostream 漏项 100% 检出', () => {
  const cppAfterDigitSep = `
    constexpr std::size_t kLimit = 4'096U;
    constexpr std::uint32_t kMask = 0x1'0000U;
    void leak() {
      printf("should be caught");
    }
  `;
  const sepFindings = scanCppSourceText('cpp/core/sample/sample.cpp', cppAfterDigitSep);
  assert.equal(sepFindings.length, 1, `4'096U 之后的 printf 必须 100% 检出，实际：${JSON.stringify(sepFindings)}`);
  assert.match(sepFindings[0], /:5:/u);

  const cppAllVariants = `
    void multi() {
      std::
        vprintf("%s", args);
      vfprintf(stdout, "%s", args);
      fputs("a", stdout);
      fputc('a', stdout);
      wprintf(L"x");
      fwprintf(stdout, L"x");
      perror("err");
      std :: wcout << L"hi";
      cerr << "oops";
    }
  `;
  const varFindings = scanCppSourceText('cpp/core/sample/variants.cpp', cppAllVariants);
  assert.equal(varFindings.length, 9, `全部 9 种 C++ 输出漏项必须全部检出，实际：${JSON.stringify(varFindings)}`);
});

test('B-5 TS 模板字符串嵌套引号/注释、console 索引访问与 process.stdout.write 100% 检出', () => {
  const tsSample = `
    const a = \`prefix \${"}" + console.log(1)} suffix\`;
    const b = \`prefix \${/* } */ console.trace(2)} suffix\`;
    console
      ['warn']('bracket');
    console["table"]({});
    process.stdout.write("leak");
    const safeText = "console['log'](1); process.stdout.write('ok')";
  `;
  const findings = scanTsSourceText('packages/ofsl-runtime/src/fake.ts', tsSample);
  assert.equal(findings.length, 5, `5 处 TS 违规输出必须全部检出且忽略纯字符串，实际：${JSON.stringify(findings)}`);
});

test('N-2 ofsn_debug.cpp 精确白名单：单处 stderr 放行，同行追加 stdout 或第 2 处 stderr 必拒', () => {
  const validSingle = `
    void ok() {
      std::fprintf(stderr, "[OFSL ASSERT] %s\\n", msg);
    }
  `;
  assert.deepEqual(scanCppSourceText(ALLOWED_CPP_STDERR_FILE, validSingle), []);

  const sameLineSneak = `
    void bad1() {
      std::fprintf(stderr, "ok"); fprintf(stdout, "sneak");
    }
  `;
  const sneakFindings = scanCppSourceText(ALLOWED_CPP_STDERR_FILE, sameLineSneak);
  assert.equal(sneakFindings.length, 1, `同行追加 fprintf(stdout, ...) 必拒：${JSON.stringify(sneakFindings)}`);

  const secondStderr = `
    void bad2() {
      std::fprintf(stderr, "first");
      std::fprintf(stderr, "second");
    }
  `;
  const secondFindings = scanCppSourceText(ALLOWED_CPP_STDERR_FILE, secondStderr);
  assert.equal(secondFindings.length, 1, `第 2 处 std::fprintf(stderr, ...) 必拒：${JSON.stringify(secondFindings)}`);
});
