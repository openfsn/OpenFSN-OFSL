// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/header-only-zero-stl-cpp-sdk
// 验证零 STL、零异常、100% Header-Only C++20 SDK 底座（ofsn_cpp_sdk_base.hpp / ofsn_cpp_json.hpp）：
// 覆盖静态零 STL/零异常门禁、Windows <windows.h> 双向包含、MSVC /EHs-c- /W4 /WX 编译运行、
// P6 零泄漏内存守恒、两阶段缓冲重试，以及与 ofstd_canonical_json.h 的字节级交叉校验。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const runtimeDir = resolve(repoRoot, 'cpp/runtime');
const ofstdDir = resolve(repoRoot, 'cpp/core/ofstd');
const baseHeaderPath = resolve(runtimeDir, 'ofsn_cpp_sdk_base.hpp');
const jsonHeaderPath = resolve(runtimeDir, 'ofsn_cpp_json.hpp');
const tempParent = resolve(repoRoot, 'temp');

const MAX_HEADER_BYTES = 36 * 1024;
const REQUIRED_ANCHOR = '@aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/header-only-zero-stl-cpp-sdk';

const FORBIDDEN_PATTERNS = [
  ['throw ', /throw\s/u],
  ['try', /\btry\b/u],
  ['catch', /\bcatch\b/u],
  ['OFSLError', /\bOFSLError\b/u],
  [
    '禁止的 std:: 类型',
    /\bstd::(?:runtime_error|exception|string|string_view|vector|map|set|optional|variant|shared_ptr|unique_ptr|function|span|pair|tuple|thread|chrono|sstream|iostream|algorithm)\b/u,
  ],
  [
    '禁止的标准库头',
    /#\s*include\s*<(?:stdexcept|string|string_view|vector|map|set|optional|variant|memory|functional|span|thread|chrono|sstream|iostream|algorithm)>/u,
  ],
];

let cachedMsvcEnv = null;

function getCompilerSession(workspace) {
  if (process.platform === 'win32') {
    if (cachedMsvcEnv === null) {
      const tools = resolveNativeTools();
      cachedMsvcEnv = captureVcvarsEnvironment({
        vcvars: tools.vcvars,
        cwd: workspace,
        temporaryDirectory: workspace,
        timeout: 120_000,
      });
    }
    return { platform: 'win32', compiler: 'cl.exe', env: cachedMsvcEnv };
  }
  for (const candidate of ['clang++', 'g++', 'c++']) {
    if (runReleaseProcess(candidate, ['--version'], { windowsHide: true }).status === 0) {
      return { platform: 'posix', compiler: candidate, env: process.env };
    }
  }
  throw new Error('未找到可用 C++20 编译器');
}

function compileAndRun({ workspace, sources, includeDirs, outputExe = null, syntaxOnly = false, c11 = false, enableExceptions = false }) {
  const session = getCompilerSession(workspace);
  let exe = session.compiler;
  let args;
  if (session.platform === 'win32') {
    args = ['/nologo', '/utf-8', '/W4', '/WX', ...(c11 ? ['/TC', '/std:c11'] : ['/std:c++20', enableExceptions ? '/EHsc' : '/EHs-c-'])];
    if (syntaxOnly) args.push('/Zs');
    else {
      const objDir = resolve(workspace, 'obj');
      mkdirSync(objDir, { recursive: true });
      args.push(`/Fo:${objDir}\\`, `/Fe:${outputExe}`);
    }
    args.push(...includeDirs.map((d) => `/I${d}`), ...sources);
  } else {
    if (c11) {
      exe = session.compiler === 'clang++' ? 'clang' : 'gcc';
      args = ['-std=c11', '-Wall', '-Wextra', '-Werror'];
    } else {
      args = ['-std=c++20', '-Wall', '-Wextra', '-Werror', ...(enableExceptions ? [] : ['-fno-exceptions'])];
    }
    args.push(...(syntaxOnly ? ['-fsyntax-only'] : ['-o', outputExe]), ...includeDirs.flatMap((d) => ['-I', d]), ...sources);
  }
  const compile = runReleaseProcess(exe, args, { cwd: workspace, env: session.env, timeout: 120_000, windowsHide: true });
  if (compile.error) throw compile.error;
  if (syntaxOnly || compile.status !== 0) return { compile, run: null };
  const run = runReleaseProcess(outputExe, [], { cwd: workspace, env: session.env, timeout: 30_000, windowsHide: true });
  if (run.error) throw run.error;
  return { compile, run };
}

function withWorkspace(prefix, fn) {
  mkdirSync(tempParent, { recursive: true });
  const workspace = mkdtempSync(resolve(tempParent, `${prefix}-`));
  try {
    return fn(workspace);
  } finally {
    rmSync(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('静态检查：两个底座头文件 ≤ 36 KB、无 BOM/CRLF、含锚点与中文注释、零 STL 与零异常', () => {
  for (const [name, filePath] of [['ofsn_cpp_sdk_base.hpp', baseHeaderPath], ['ofsn_cpp_json.hpp', jsonHeaderPath]]) {
    const raw = readFileSync(filePath);
    const size = statSync(filePath).size;
    assert.ok(size > 0 && size <= MAX_HEADER_BYTES, `${name} 字节数 ${size} 超过 36 KB (${MAX_HEADER_BYTES})`);
    assert.ok(!(raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf), `${name} 禁止包含 UTF-8 BOM`);
    const text = raw.toString('utf8');
    assert.equal(text.includes('\r\n'), false, `${name} 必须使用 LF 换行`);
    assert.ok(text.includes(REQUIRED_ANCHOR), `${name} 缺少 Plan0052 @aiep 锚点`);
    assert.match(text, /[\u4e00-\u9fff]/u, `${name} 必须包含简体中文注释`);
    assert.ok(text.includes('#ifdef __cplusplus'), `${name} 必须具备 #ifdef __cplusplus 保护`);
    for (const [label, pattern] of FORBIDDEN_PATTERNS) {
      assert.equal(pattern.test(text), false, `${name} 命中禁用项：${label}`);
    }
  }
});

test('C11 兼容与 Windows <windows.h> 双向包含在 /EHs-c- /W4 /WX 下零警告零错误', { timeout: 120_000 }, () => {
  withWorkspace('ofsl-cpp-base-headers', (workspace) => {
    const c11File = resolve(workspace, 'check_c11.c');
    writeFileSync(c11File, '#include "ofsn_cpp_sdk_base.hpp"\n#include "ofsn_cpp_json.hpp"\nint ofsn_c11_ok(void){return OFSN_OK;}\n', 'utf8');
    const c11Res = compileAndRun({ workspace, sources: [c11File], includeDirs: [runtimeDir], syntaxOnly: true, c11: true });
    assert.equal(c11Res.compile.status, 0, `C11 检查失败：\n${c11Res.compile.stdout}\n${c11Res.compile.stderr}`);

    if (process.platform === 'win32') {
      const files = [
        ['win_first.cpp', '#include <windows.h>\n#include "ofsn_cpp_sdk_base.hpp"\n#include "ofsn_cpp_json.hpp"\nint f1() noexcept { openfsn::detail::pollYield(0U); openfsn::detail::pollYield(1000U); openfsn::String s("ok"); return s == "ok" ? 0 : 1; }\n'],
        ['sdk_first.cpp', '#include "ofsn_cpp_sdk_base.hpp"\n#include "ofsn_cpp_json.hpp"\n#include <windows.h>\nint f2() noexcept { openfsn::detail::pollYield(0U); openfsn::detail::pollYield(1000U); auto v = openfsn::JsonValue::string("ok"); return v.stringValue == "ok" ? 0 : 1; }\n'],
      ];
      for (const [name, content] of files) {
        const p = resolve(workspace, name);
        writeFileSync(p, content, 'utf8');
        const res = compileAndRun({ workspace, sources: [p], includeDirs: [runtimeDir], syntaxOnly: true, enableExceptions: false });
        assert.equal(res.compile.status, 0, `${name} 编译失败：\n${res.compile.stdout}\n${res.compile.stderr}`);
      }
    }
  });
});

test('C++20 /EHs-c- /W4 /WX 全功能实测：容器、移动资源、P6 零泄漏、两阶段重试与 Canonical JSON v2', { timeout: 120_000 }, () => {
  withWorkspace('ofsl-cpp-base-runtime', (workspace) => {
    const mainCpp = resolve(workspace, 'runtime_suite.cpp');
    const exePath = resolve(workspace, process.platform === 'win32' ? 'runtime_suite.exe' : 'runtime_suite');
    writeFileSync(mainCpp, buildRuntimeSuiteCpp(), 'utf8');
    const { compile, run } = compileAndRun({ workspace, sources: [mainCpp], includeDirs: [runtimeDir], outputExe: exePath, enableExceptions: false });
    assert.equal(compile.status, 0, `无异常模式编译失败：\n${compile.stdout}\n${compile.stderr}`);
    assert.ok(run && run.status === 0, `无异常模式运行失败（exit=${run?.status}）：\n${run?.stdout}\n${run?.stderr}`);
  });
});

test('字节级一致性交叉校验：ofsn_cpp_json.hpp 与 ofstd_canonical_json.h 全部正负向量 100% 一致', { timeout: 120_000 }, () => {
  withWorkspace('ofsl-cpp-json-oracle', (workspace) => {
    const newTu = resolve(workspace, 'oracle_new.cpp');
    const oldTu = resolve(workspace, 'oracle_ref.cpp');
    const exePath = resolve(workspace, process.platform === 'win32' ? 'json_oracle.exe' : 'json_oracle');
    writeFileSync(newTu, buildOracleNewTuCpp(), 'utf8');
    writeFileSync(oldTu, buildOracleRefTuCpp(), 'utf8');
    const { compile, run } = compileAndRun({ workspace, sources: [newTu, oldTu], includeDirs: [runtimeDir, ofstdDir], outputExe: exePath, enableExceptions: true });
    assert.equal(compile.status, 0, `交叉校验编译失败：\n${compile.stdout}\n${compile.stderr}`);
    assert.ok(run && run.status === 0, `交叉校验运行失败（exit=${run?.status}）：\n${run?.stdout}\n${run?.stderr}`);
  });
});

function buildRuntimeSuiteCpp() {
  return `#include "ofsn_cpp_sdk_base.hpp"
#include "ofsn_cpp_json.hpp"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// 模拟 P6 Runtime 分配器：严格追踪每次分配来源与平衡，检测泄漏、重复释放与非法指针。
namespace {
struct Slot { void* ptr; uint64_t size; bool used; };
constexpr size_t kMaxSlots = 8192U;
Slot g_slots[kMaxSlots]{};
size_t g_live = 0U, g_allocs = 0U, g_frees = 0U, g_invalid = 0U;
bool g_forceOom = false;

int findSlot(void* p) noexcept {
  for (size_t i = 0U; i < kMaxSlots; ++i) if (g_slots[i].used && g_slots[i].ptr == p) return static_cast<int>(i);
  return -1;
}
int findFree() noexcept {
  for (size_t i = 0U; i < kMaxSlots; ++i) if (!g_slots[i].used) return static_cast<int>(i);
  return -1;
}
}  // namespace

extern "C" {
void* ofsn_alloc(uint64_t size) {
  if (g_forceOom || size == 0U || size > UINT64_C(268435456)) return nullptr;
  const int i = findFree(); if (i < 0) return nullptr;
  void* m = malloc(static_cast<size_t>(size)); if (!m) return nullptr;
  g_slots[i] = {m, size, true}; ++g_live; ++g_allocs; return m;
}
void* ofsn_realloc(void* p, uint64_t size) {
  if (!p) return ofsn_alloc(size);
  if (!size) { ofsn_free(p); return nullptr; }
  if (g_forceOom) return nullptr;
  const int i = findSlot(p); if (i < 0) { ++g_invalid; return nullptr; }
  void* m = realloc(p, static_cast<size_t>(size)); if (!m) return nullptr;
  g_slots[i].ptr = m; g_slots[i].size = size; return m;
}
void ofsn_free(void* p) {
  if (!p) return;
  const int i = findSlot(p); if (i < 0) { ++g_invalid; return; }
  g_slots[i] = {nullptr, 0U, false}; --g_live; ++g_frees; free(p);
}
const char* ofsn_status_name_get(ofsn_status_t s) {
  switch (s) {
    case OFSN_OK: return "OFSN_OK";
    case OFSN_ERR_INVALID_ARG: return "OFSN_ERR_INVALID_ARG";
    case OFSN_ERR_BUFFER_TOO_SMALL: return "OFSN_ERR_BUFFER_TOO_SMALL";
    case OFSN_ERR_RESOURCE_EXHAUSTED: return "OFSN_ERR_RESOURCE_EXHAUSTED";
    case OFSN_ERR_INTERNAL: return "OFSN_ERR_INTERNAL";
    default: return "OFSN_ERR_UNKNOWN";
  }
}
const char* ofsn_status_message_get(ofsn_status_t s) {
  return s == OFSN_OK ? "ok" : (s == OFSN_ERR_INVALID_ARG ? "invalid argument" : "error");
}
}

#define CHECK(c) do { if (!(c)) { fprintf(stderr, "CHECK FAILED L%d: %s\\n", __LINE__, #c); return 1; } } while (0)
using namespace openfsn;

struct FileHandleRef final {
  int fd = -1;
  static int live;
  FileHandleRef() noexcept = default;
  explicit FileHandleRef(int f) noexcept : fd(f) { if (fd >= 0) ++live; }
  ~FileHandleRef() noexcept { if (fd >= 0) --live; }
  FileHandleRef(const FileHandleRef&) = delete;
  FileHandleRef& operator=(const FileHandleRef&) = delete;
  FileHandleRef(FileHandleRef&& o) noexcept : fd(o.fd) { o.fd = -1; }
  FileHandleRef& operator=(FileHandleRef&& o) noexcept {
    if (this != &o) { if (fd >= 0) --live; fd = o.fd; o.fd = -1; } return *this;
  }
};
int FileHandleRef::live = 0;

struct FrameText { String text; bool operator==(const FrameText& o) const noexcept { return text == o.text; } };
struct FrameBin { Bytes payload; bool operator==(const FrameBin& o) const noexcept { return payload == o.payload; } };
struct FrameClose { uint16_t code; String reason; bool operator==(const FrameClose& o) const noexcept { return code == o.code && reason == o.reason; } };
struct FramePing { uint64_t seq; bool operator==(const FramePing& o) const noexcept { return seq == o.seq; } };

enum class DemoMode : int32_t { Alpha = 1, Beta = 2 };
struct DemoNested {
  int64_t bigSigned = 0; uint64_t bigUnsigned = 0U; Optional<String> tag;
  bool operator==(const DemoNested& o) const noexcept { return bigSigned == o.bigSigned && bigUnsigned == o.bigUnsigned && tag == o.tag; }
};
struct DemoPacket {
  bool active = false; Bytes blob; Array<int32_t> counts; JsonValue extra;
  Map<String> labels; DemoMode mode = DemoMode::Alpha; DemoNested nested; double ratio = 0.0;
  bool operator==(const DemoPacket& o) const noexcept {
    return active == o.active && blob == o.blob && counts == o.counts && extra == o.extra
        && labels == o.labels && mode == o.mode && nested == o.nested && ratio == o.ratio;
  }
};

namespace openfsn::detail {
template <> struct JsonTraits<DemoMode> {
  static constexpr int64_t kV[] = {1, 2};
  static St encodeTo(JsonWriter& w, DemoMode v) noexcept { return encodeEnumValue(w, v, kV, 2U); }
  static St decodeFrom(const ParsedJson& p, DemoMode& o) noexcept { return decodeEnumValue(p, kV, 2U, o); }
};
template <> struct JsonTraits<DemoNested> {
  static St encodeTo(JsonWriter& w, const DemoNested& v) noexcept {
    St s = w.beginObject();
    if (s == kOk) s = encodeStructField(w, "bigSigned", v.bigSigned, 0U);
    if (s == kOk) s = encodeStructField(w, "bigUnsigned", v.bigUnsigned, 1U);
    if (s == kOk) s = encodeStructField(w, "tag", v.tag, 2U);
    return s == kOk ? w.endObject() : s;
  }
  static St decodeFrom(const ParsedJson& p, DemoNested& o) noexcept {
    St s = verifyClosedStruct(p, 3U);
    if (s == kOk) s = decodeStructField(p, "bigSigned", o.bigSigned);
    if (s == kOk) s = decodeStructField(p, "bigUnsigned", o.bigUnsigned);
    if (s == kOk) s = decodeStructField(p, "tag", o.tag);
    return s;
  }
};
template <> struct JsonTraits<DemoPacket> {
  static St encodeTo(JsonWriter& w, const DemoPacket& v) noexcept {
    St s = w.beginObject();
    if (s == kOk) s = encodeStructField(w, "active", v.active, 0U);
    if (s == kOk) s = encodeStructField(w, "blob", v.blob, 1U);
    if (s == kOk) s = encodeStructField(w, "counts", v.counts, 2U);
    if (s == kOk) s = encodeStructField(w, "extra", v.extra, 3U);
    if (s == kOk) s = encodeStructField(w, "labels", v.labels, 4U);
    if (s == kOk) s = encodeStructField(w, "mode", v.mode, 5U);
    if (s == kOk) s = encodeStructField(w, "nested", v.nested, 6U);
    if (s == kOk) s = encodeStructField(w, "ratio", v.ratio, 7U);
    return s == kOk ? w.endObject() : s;
  }
  static St decodeFrom(const ParsedJson& p, DemoPacket& o) noexcept {
    St s = verifyClosedStruct(p, 8U);
    if (s == kOk) s = decodeStructField(p, "active", o.active);
    if (s == kOk) s = decodeStructField(p, "blob", o.blob);
    if (s == kOk) s = decodeStructField(p, "counts", o.counts);
    if (s == kOk) s = decodeStructField(p, "extra", o.extra);
    if (s == kOk) s = decodeStructField(p, "labels", o.labels);
    if (s == kOk) s = decodeStructField(p, "mode", o.mode);
    if (s == kOk) s = decodeStructField(p, "nested", o.nested);
    if (s == kOk) s = decodeStructField(p, "ratio", o.ratio);
    return s;
  }
};
}  // namespace openfsn::detail

static_assert(!::std::is_default_constructible_v<CallbackScope>);
static_assert(!::std::is_copy_constructible_v<RawBuffer>);
static_assert(!::std::is_copy_constructible_v<Result<FileHandleRef>> && ::std::is_move_constructible_v<Result<FileHandleRef>>);
static_assert(!::std::is_copy_constructible_v<Array<FileHandleRef>> && ::std::is_move_constructible_v<Array<FileHandleRef>>);

int testBaseContainers() noexcept {
  {
    Error okE{}, badE{OFSN_ERR_INVALID_ARG, "crypto"};
    CHECK(okE.ok() && !okE.isError() && badE.isError() && badE != okE);
    CHECK(strcmp(badE.name(), "OFSN_ERR_INVALID_ARG") == 0 && strcmp(badE.message(), "invalid argument") == 0);
    CHECK(Status::success().ok() && !Status::failure("fs", OFSN_OK).ok() && Status::failure("fs", OFSN_OK).code() == OFSN_ERR_INTERNAL);

    auto rH = Result<FileHandleRef>::success(FileHandleRef(42));
    CHECK(rH.ok() && rH->fd == 42 && FileHandleRef::live == 1);
    auto mH = detail::mv(rH);
    CHECK(mH.ok() && (*mH).fd == 42 && FileHandleRef::live == 1);
    CHECK(Result<FileHandleRef>::failure("fs", OFSN_ERR_INVALID_ARG).valueOr(FileHandleRef(7)).fd == 7);

    auto sc = detail::CallbackScopeAccess::create(11U, 12U, 13U, 14U, Bytes{0xaaU, 0xbbU});
    CHECK(detail::CallbackScopeAccess::ownerToken(sc) == 11U && detail::CallbackScopeAccess::causalToken(sc) == 14U);
    auto scRes = Result<CallbackScope>::success(detail::mv(sc));
    CHECK(scRes.ok() && scRes->requestBytes.size() == 2U && scRes->requestBytes[1] == 0xbbU);

    String emptyS, s("hello");
    CHECK(emptyS.empty() && strcmp(emptyS.c_str(), "") == 0);
    CHECK(s.valid() && s == "hello" && "hello" == s && s != "world" && s == StringView("hello") && StringView("hello") == s);
    CHECK(s.append(s.data(), s.size()) && s == "hellohello" && strcmp(s.c_str(), "hellohello") == 0);
    StringView sv = s;
    CHECK(sv == "hellohello" && "hellohello" == sv && sv.substr(5, 5) == "hello" && String("a") < String("b"));

    const uint8_t raw[3] = {1U, 2U, 3U};
    ByteSpan spA = raw;
    Bytes b = Bytes::fromSpan(spA);
    CHECK(b.valid() && b == Bytes({1U, 2U, 3U}) && ByteSpan(b) == spA && b.append(b.view()) && b.size() == 6U);
    CHECK(ByteSpan(StringView("AB")).size() == 2U && ByteSpan(StringView("AB"))[1] == 'B');

    g_forceOom = true;
    Bytes oomB = Bytes::fromCopy(raw, 3U);
    g_forceOom = false;
    CHECK(!oomB.valid() && oomB.empty());

    Array<String> arr{String("one"), String("two")};
    CHECK(arr.valid() && arr.push(arr[0]) && arr.push(String("four")) && arr.size() == 4U && arr.capacity() == 4U);
    CHECK(arr.insertAt(0U, detail::mv(arr[0])) && arr.size() == 5U && arr.capacity() >= 5U);
    CHECK(arr[0] == "one" && arr[1].empty() && arr[2] == "two" && arr[3] == "one" && arr[4] == "four");
    CHECK(arr.push(String("f5")) && arr.push(String("f6")) && arr.push(String("f7")) && arr.size() == 8U && arr.capacity() == 8U);
    CHECK(arr.insertAt(0U, detail::mv(arr[7])) && arr.size() == 9U && arr.capacity() >= 9U);
    CHECK(arr[0] == "f7" && arr[8].empty() && arr[1] == "one");
    CHECK(arr.insertAt(2U, detail::mv(arr[0])) && arr.size() == 10U && arr[2] == "f7" && arr[0].empty());
    Array<FileHandleRef> hs;
    for (int i = 0; i < 4; ++i) CHECK(hs.emplace(i + 1));
    CHECK(hs.size() == 4U && hs.capacity() == 4U && hs.insertAt(0U, detail::mv(hs[0])) && hs.size() == 5U);
    CHECK(hs[0].fd == 1 && hs[1].fd == -1 && hs[2].fd == 2 && FileHandleRef::live == 5);
    Array<FileHandleRef> hsMore;
    for (int i = 0; i < 10; ++i) CHECK(hsMore.emplace(i + 1));
    CHECK(hsMore.size() == 10U && hsMore[9].fd == 10);

    Map<String> m;
    CHECK(m.set("\\xe4\\xb8\\xad", String("zh")) && m.set("b", String("2")) && m.set("a", String("1")) && m.set("b", String("TWO")));
    CHECK(m.size() == 3U && *m.find("b") == "TWO" && m.begin()[0].key == "a" && m.begin()[2].key == "\\xe4\\xb8\\xad");
    CHECK(m.erase("b") && !m.contains("b"));
    Map<FileHandleRef> hm;
    CHECK(hm.set("k2", FileHandleRef(20)) && hm.set("k1", FileHandleRef(10)) && hm.find("k1")->fd == 10);

    Optional<String> opt = nullopt;
    CHECK(!opt && opt == nullopt);
    opt.emplace("ok"); CHECK(opt && *opt == "ok" && opt.valueOr(String("x")) == "ok");
    opt.reset(); CHECK(!opt && opt.valueOr(String("fb")) == "fb");

    Variant<FrameText, FrameBin> msg(FrameText{String("hi")});
    CHECK(msg.index() == 0U && msg.holds<FrameText>() && !msg.get_if<FrameBin>());
    msg.emplace<FrameBin>(Bytes{9U, 8U});
    CHECK(msg.index() == 1U && get_if<FrameBin>(&msg)->payload.size() == 2U);

    Variant<FrameText, FrameBin, FrameClose, FramePing> fr(FramePing{99U});
    CHECK(fr.index() == 3U && fr.get_if<FramePing>()->seq == 99U && (decltype(fr)(fr) == fr));
    fr.emplace<FrameClose>(static_cast<uint16_t>(1000U), String("bye"));
    CHECK(fr.index() == 2U && fr.get_if<FrameClose>()->code == 1000U);

    Variant<FileHandleRef, int32_t> mv1(FileHandleRef(55));
    Variant<FileHandleRef, int32_t> mv2 = detail::mv(mv1);
    CHECK(mv2.holds<FileHandleRef>() && mv2.get_if<FileHandleRef>()->fd == 55);

    const auto* fakeCtx = reinterpret_cast<const ofsn_context_t*>(static_cast<uintptr_t>(0x1234U));
    OfslContext ctx(fakeCtx);
    CHECK(ctx.valid() && ctx.nativeHandle() == fakeCtx);
    detail::pollYield(0U); detail::pollYield(1000U);
  }
  CHECK(FileHandleRef::live == 0 && g_live == 0U && g_invalid == 0U);
  return 0;
}

int testTwoPhaseBuffers() noexcept {
  {
    uint8_t* p = nullptr; uint64_t l = 0U; const uint8_t d[4] = {10U, 20U, 30U, 40U};
    CHECK(detail::copyInBytes(ByteSpan(d), &p, &l) == OFSN_OK && l == 4U && memcmp(p, d, 4U) == 0);
    { detail::OfsnAllocGuard g(p); }
    char* sp = nullptr;
    CHECK(detail::copyInString(StringView("abc"), &sp, &l) == OFSN_OK && l == 3U && strcmp(sp, "abc") == 0);
    { detail::OfsnAllocGuard g(sp); }

    int calls = 0; size_t freesAtRetry = 0U; const char* grown = "grown-payload-after-retry"; const size_t gn = strlen(grown);
    auto r1 = detail::callBytesOutput("mock", [&](uint8_t* b, uint64_t c, uint64_t* ol) noexcept -> ofsn_status_t {
      ++calls;
      if (!b) { *ol = 4U; return OFSN_ERR_BUFFER_TOO_SMALL; }
      if (calls == 2) { *ol = static_cast<uint64_t>(gn); return OFSN_ERR_BUFFER_TOO_SMALL; }
      freesAtRetry = g_frees;
      if (c < gn) return OFSN_ERR_INTERNAL;
      memcpy(b, grown, gn); *ol = static_cast<uint64_t>(gn); return OFSN_OK;
    });
    CHECK(r1.ok() && calls == 3 && freesAtRetry > 0U && r1->size() == gn && memcmp(r1->data(), grown, gn) == 0);

    int badCalls = 0;
    auto r2 = detail::callBytesOutput("mock", [&](uint8_t*, uint64_t, uint64_t* ol) noexcept -> ofsn_status_t {
      ++badCalls; *ol = static_cast<uint64_t>(8 + badCalls * 4); return OFSN_ERR_BUFFER_TOO_SMALL;
    });
    CHECK(!r2.ok() && r2.code() == OFSN_ERR_BUFFER_TOO_SMALL && badCalls == 3);

    auto rS = detail::callStringOutput("mock", [](char* b, uint64_t c, uint64_t* ol) noexcept -> ofsn_status_t {
      *ol = 10U; if (!b || c < 10U) return OFSN_ERR_BUFFER_TOO_SMALL; memcpy(b, "hello-utf8", 10U); return OFSN_OK;
    });
    CHECK(rS.ok() && *rS == "hello-utf8");

    auto o0 = detail::callOptionalBytesOutput("mock", [](int32_t* pr, uint8_t*, uint64_t, uint64_t* ol) noexcept -> ofsn_status_t {
      *pr = 0; *ol = 0U; return OFSN_OK;
    });
    CHECK(o0.ok() && !o0->has_value());
    auto oBad = detail::callOptionalBytesOutput("mock", [](int32_t* pr, uint8_t*, uint64_t, uint64_t* ol) noexcept -> ofsn_status_t {
      *pr = 2; *ol = 0U; return OFSN_OK;
    });
    CHECK(!oBad.ok() && oBad.code() == OFSN_ERR_INTERNAL);

    int oCalls = 0;
    auto o1 = detail::callOptionalBytesOutput("mock", [&](int32_t* pr, uint8_t* b, uint64_t c, uint64_t* ol) noexcept -> ofsn_status_t {
      ++oCalls; *pr = 1;
      if (!b) { *ol = 2U; return OFSN_OK; }
      if (oCalls == 2) { *ol = 5U; return OFSN_ERR_BUFFER_TOO_SMALL; }
      if (c < 5U) return OFSN_ERR_BUFFER_TOO_SMALL;
      memcpy(b, "12345", 5U); *ol = 5U; return OFSN_OK;
    });
    CHECK(o1.ok() && o1->has_value() && o1->value().size() == 5U && oCalls == 3);

    int op = 77;
    auto tk = detail::callOperationTakeBuffer("mock", [](int* h, uint8_t* b, uint64_t c, uint64_t* ol) noexcept -> ofsn_status_t {
      if (!h || *h != 77) return OFSN_ERR_INVALID_ARG;
      *ol = 3U; if (!b || c < 3U) return OFSN_ERR_BUFFER_TOO_SMALL;
      b[0] = 7U; b[1] = 8U; b[2] = 9U; return OFSN_OK;
    }, &op);
    CHECK(tk.ok() && *tk == Bytes({7U, 8U, 9U}));

    // 模拟 operation-model.mjs 状态机：0 字节结果探测不消费，正式取数置 CONSUMED，二次取数返回 OFSN_ERR_BUSY。
    struct MockZeroOp {
      enum State { READY, CONSUMED } state = READY;
      int probeCalls = 0;
      int takeCalls = 0;
    } zop{};
    auto takeZeroOp = [](MockZeroOp* h, uint8_t* b, uint64_t c, uint64_t* ol) noexcept -> ofsn_status_t {
      if (!h || !ol) return OFSN_ERR_NULL_PTR;
      if (h->state == MockZeroOp::CONSUMED) return OFSN_ERR_BUSY;
      *ol = 0U;
      if (b == nullptr && c == 0U) { ++h->probeCalls; return OFSN_OK; }
      if (b == nullptr) return OFSN_ERR_NULL_PTR;
      ++h->takeCalls;
      h->state = MockZeroOp::CONSUMED;
      return OFSN_OK;
    };
    auto z1 = detail::callOperationTakeBuffer("mock", takeZeroOp, &zop);
    CHECK(z1.ok() && z1->valid() && z1->empty() && zop.probeCalls == 1 && zop.takeCalls == 1 && zop.state == MockZeroOp::CONSUMED);
    auto z2 = detail::callOperationTakeBuffer("mock", takeZeroOp, &zop);
    CHECK(!z2.ok() && z2.code() == OFSN_ERR_BUSY && zop.probeCalls == 1 && zop.takeCalls == 1);
  }
  CHECK(g_live == 0U && g_invalid == 0U);
  return 0;
}

int testCanonicalJsonV2() noexcept {
  {
    Bytes raw;
    CHECK(encodeCanonicalJson<int64_t>(INT64_MIN, raw) == OFSN_OK && StringView(detail::cp(raw.data()), raw.size()) == "\\"-9223372036854775808\\"");
    int64_t i64 = 0; uint64_t u64 = 0U; int8_t i8 = 0; uint16_t u16 = 0U;
    CHECK(decodeCanonicalJson<int64_t>(raw, i64) == OFSN_OK && i64 == INT64_MIN);
    CHECK(decodeCanonicalJson<int64_t>(StringView("123"), i64) == OFSN_ERR_INVALID_ARG);
    CHECK(decodeCanonicalJson<int64_t>(StringView("\\"+1\\""), i64) == OFSN_ERR_INVALID_ARG);
    CHECK(encodeCanonicalJson<uint64_t>(UINT64_MAX, raw) == OFSN_OK && decodeCanonicalJson<uint64_t>(raw, u64) == OFSN_OK && u64 == UINT64_MAX);
    CHECK(decodeCanonicalJson<int8_t>(StringView("-128"), i8) == OFSN_OK && decodeCanonicalJson<int8_t>(StringView("128"), i8) == OFSN_ERR_INVALID_ARG);
    CHECK(decodeCanonicalJson<uint16_t>(StringView("65535"), u16) == OFSN_OK && decodeCanonicalJson<uint16_t>(StringView("65536"), u16) == OFSN_ERR_INVALID_ARG);

    auto chkD = [&](double v, const char* exp) noexcept {
      Bytes o; double back = 0.0;
      return encodeCanonicalJson<double>(v, o) == OFSN_OK && StringView(detail::cp(o.data()), o.size()) == exp
          && decodeCanonicalJson<double>(o, back) == OFSN_OK && (v == 0.0 ? back == 0.0 : back == v);
    };
    CHECK(chkD(-0.0, "0") && chkD(1e-6, "0.000001") && chkD(1e-7, "1e-7") && chkD(1e20, "100000000000000000000") && chkD(1e21, "1e+21"));
    CHECK(encodeCanonicalJson<double>(static_cast<double>(NAN), raw) == OFSN_ERR_INVALID_ARG);
    CHECK(encodeCanonicalJson<double>(static_cast<double>(INFINITY), raw) == OFSN_ERR_INVALID_ARG);
    double badD = 0.0;
    for (const char* bad : {"-0", "1e-6", "0.0000001", "1e+20", "1.0", "1E+21"}) CHECK(decodeCanonicalJson<double>(StringView(bad), badD) == OFSN_ERR_INVALID_ARG);

    float f32 = 0.0f;
    CHECK(encodeCanonicalJson<float>(1e-6f, raw) == OFSN_OK && StringView(detail::cp(raw.data()), raw.size()) == "0.000001");
    CHECK(decodeCanonicalJson<float>(raw, f32) == OFSN_OK && f32 == 1e-6f);
    char normBuf[64]{}; size_t normLen = 0U;
    CHECK(detail::normalizeNumberText("12.34e+20", 9U, normBuf, sizeof(normBuf), &normLen) == OFSN_OK && StringView(normBuf, normLen) == "1.234e+21");
    CHECK(detail::normalizeNumberText("123.4e-25", 9U, normBuf, sizeof(normBuf), &normLen) == OFSN_OK && StringView(normBuf, normLen) == "1.234e-23");

    Bytes binIn{0x00U, 0x01U, 0xfbU, 0xffU}, binOut;
    CHECK(encodeCanonicalJson<Bytes>(binIn, raw) == OFSN_OK && StringView(detail::cp(raw.data()), raw.size()) == "\\"AAH7_w\\"");
    CHECK(decodeCanonicalJson<Bytes>(raw, binOut) == OFSN_OK && binOut == binIn);
    for (const char* bad : {"\\"AAE=\\"", "\\"AB\\"", "\\"AAB\\""}) CHECK(decodeCanonicalJson<Bytes>(StringView(bad), binOut) == OFSN_ERR_INVALID_ARG);

    const uint8_t overlong[2] = {0xc0U, 0xafU}, surr[3] = {0xedU, 0xa0U, 0x80U}, nul[3] = {'a', 0U, 'b'};
    CHECK(detail::validateUtf8(overlong, 2U, true) == OFSN_ERR_INVALID_ARG && detail::validateUtf8(surr, 3U, true) == OFSN_ERR_INVALID_ARG && detail::validateUtf8(nul, 3U, true) == OFSN_ERR_INVALID_ARG);

    String ctrl("\\x01\\b\\f\\n\\r\\t\\"\\\\/", 9U), ctrlOut;
    CHECK(encodeCanonicalJson<String>(ctrl, raw) == OFSN_OK && StringView(detail::cp(raw.data()), raw.size()) == "\\"\\\\u0001\\\\b\\\\f\\\\n\\\\r\\\\t\\\\\\"\\\\\\\\/\\"");
    CHECK(decodeCanonicalJson<String>(raw, ctrlOut) == OFSN_OK && ctrlOut == ctrl);
    for (const char* bad : {"\\"\\\\u001F\\"", "\\"\\\\/\\"", "\\"\\\\u0000\\"", "\\"\\\\u000a\\""}) CHECK(decodeCanonicalJson<String>(StringView(bad), ctrlOut) == OFSN_ERR_INVALID_ARG);

    for (const char* bad : {"{\\"b\\":1,\\"a\\":2}", "{\\"a\\":1,\\"a\\":2}", "{ \\"a\\":1}", "{} "}) CHECK(!JsonValue::parse(bad).ok());
    CHECK(JsonValue::parse("\\"\\xf0\\x9f\\x98\\x80\\"", JsonBudget{6ULL, 4ULL, 1U, 1U}).ok());
    CHECK(!JsonValue::parse("\\"\\xf0\\x9f\\x98\\x80\\"", JsonBudget{6ULL, 3ULL, 1U, 1U}).ok());

    JsonValue obj = JsonValue::emptyObject();
    CHECK(obj.setMember("z", JsonValue::signedInteger(10)) && obj.setMember("a", JsonValue::boolean(true)));
    auto objS = obj.stringify();
    CHECK(objS.ok() && *objS == "{\\"a\\":true,\\"z\\":10}" && obj.findMember("z")->signedValue == 10);
    CHECK(!JsonValue::bytes(ByteSpan(binIn)).stringify().ok() && !JsonValue::signedInteger(kMaxSafeJsonInteger + 1).stringify().ok());

    DemoPacket pkt;
    pkt.active = true; pkt.blob = Bytes{0xdeU, 0xadU, 0xbeU, 0xefU};
    CHECK(pkt.counts.push(1) && pkt.counts.push(-2) && pkt.counts.push(3));
    CHECK(pkt.labels.set("zeta", String("last")) && pkt.labels.set("alpha", String("first")));
    pkt.mode = DemoMode::Beta; pkt.nested.bigSigned = INT64_C(-9007199254740993); pkt.nested.bigUnsigned = UINT64_MAX;
    pkt.nested.tag.emplace("nested-ok"); pkt.ratio = 0.000001;
    pkt.extra = JsonValue::emptyObject(); CHECK(pkt.extra.setMember("k", JsonValue::string("v")));
    Bytes encPkt; DemoPacket decPkt;
    CHECK(encodeCanonicalJson<DemoPacket>(pkt, encPkt) == OFSN_OK && decodeCanonicalJson<DemoPacket>(encPkt, decPkt) == OFSN_OK && decPkt == pkt);
  }
  CHECK(g_live == 0U && g_invalid == 0U);
  return 0;
}

int main() {
  if (testBaseContainers() || testTwoPhaseBuffers() || testCanonicalJsonV2()) return 1;
  if (g_live != 0U || g_invalid != 0U || g_allocs != g_frees) {
    fprintf(stderr, "LEAK: live=%zu invalid=%zu allocs=%zu frees=%zu\\n", g_live, g_invalid, g_allocs, g_frees);
    return 2;
  }
  return 0;
}
`;
}

function buildOracleNewTuCpp() {
  return `#include "ofsn_cpp_json.hpp"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern "C" {
void* ofsn_alloc(uint64_t n) { return n ? malloc(static_cast<size_t>(n)) : nullptr; }
void* ofsn_realloc(void* p, uint64_t n) { if (!p) return ofsn_alloc(n); if (!n) { free(p); return nullptr; } return realloc(p, static_cast<size_t>(n)); }
void ofsn_free(void* p) { free(p); }
const char* ofsn_status_name_get(ofsn_status_t) { return "STATUS"; }
const char* ofsn_status_message_get(ofsn_status_t) { return "status"; }
size_t ref_fmt_d(double v, char* o, size_t c);
size_t ref_fmt_f(float v, char* o, size_t c);
size_t ref_b64(const uint8_t* p, size_t n, char* o, size_t c);
int ref_val(const char* w, size_t n);
}

#define CHECK(c) do { if (!(c)) { fprintf(stderr, "ORACLE MISMATCH L%d: %s\\n", __LINE__, #c); return 1; } } while (0)

int main() {
  char ref[128]{};
  for (double d : {0.0, -0.0, 1.0, -1.0, 0.1, 0.2, 0.3, 1e-6, 9.999999e-7, 1e-7, 1e-300, 1e20, 1.5e20, 9.999999999999999e20, 1e21, -1.2345678901234567e+25, 9007199254740991.0}) {
    const size_t n = ref_fmt_d(d, ref, sizeof(ref));
    openfsn::String got;
    CHECK(openfsn::detail::formatCanonicalNumber(d, got) == OFSN_OK && got.size() == n && memcmp(got.data(), ref, n) == 0);
  }
  for (float f : {0.0f, -0.0f, 0.1f, 0.5f, 1.0000001f, 1e-6f, 1e-7f, 1e20f, 1e21f, 3.4028235e+38f, -1.1754944e-38f}) {
    const size_t n = ref_fmt_f(f, ref, sizeof(ref));
    openfsn::String got;
    CHECK(openfsn::detail::formatCanonicalNumber(f, got) == OFSN_OK && got.size() == n && memcmp(got.data(), ref, n) == 0);
  }
  const uint8_t b[] = {0U, 1U, 2U, 0xfbU, 0xfcU, 0xfdU, 0xfeU, 0xffU};
  for (size_t i = 0U; i <= sizeof(b); ++i) {
    const size_t n = ref_b64(b, i, ref, sizeof(ref));
    openfsn::String got;
    CHECK(openfsn::detail::encodeBase64Url(openfsn::ByteSpan(b, i), got) == OFSN_OK && got.size() == n && memcmp(got.data(), ref, n) == 0);
  }
  const char* wires[] = {
    "null", "true", "false", "0", "-0", "0.000001", "1e-6", "1e-7", "0.0000001",
    "100000000000000000000", "1e+20", "1e+21", "\\"\\\\u0001\\\\b\\\\f\\\\n\\\\r\\\\t\\\\\\"\\\\\\\\/\\"",
    "\\"\\\\u001F\\"", "\\"\\\\/\\"", "\\"\\\\u0000\\"", "{\\"a\\":1,\\"b\\":[true,null,\\"x\\"]}",
    "{\\"b\\":1,\\"a\\":2}", "{\\"a\\":1,\\"a\\":2}", "{ \\"a\\":1}", "[1,2,]",
  };
  for (const char* w : wires) {
    const size_t n = strlen(w);
    openfsn::detail::ParsedJson p;
    openfsn::detail::JsonParser parser(openfsn::ByteSpan(reinterpret_cast<const uint8_t*>(w), n));
    CHECK((ref_val(w, n) == 1) == (parser.parse(p) == OFSN_OK));
  }
  return 0;
}
`;
}

function buildOracleRefTuCpp() {
  return `#include "ofstd_canonical_json.h"
#include <stddef.h>
#include <stdint.h>
#include <string.h>
extern "C" {
size_t ref_fmt_d(double v, char* o, size_t c) { auto s = ofsl::ofstd::CanonicalJsonValidator::formatNumber(v); if (s.size() > c) return 0U; if (!s.empty()) memcpy(o, s.data(), s.size()); return s.size(); }
size_t ref_fmt_f(float v, char* o, size_t c) { auto s = ofsl::ofstd::CanonicalJsonValidator::formatNumber(v); if (s.size() > c) return 0U; if (!s.empty()) memcpy(o, s.data(), s.size()); return s.size(); }
size_t ref_b64(const uint8_t* p, size_t n, char* o, size_t c) { auto s = ofsl::ofstd::canonical_json_detail::encodeBase64Url({p, p + n}); if (s.size() > c) return 0U; if (!s.empty()) memcpy(o, s.data(), s.size()); return s.size(); }
int ref_val(const char* w, size_t n) {
  ofsl::ofstd::ByteStorage b(reinterpret_cast<const uint8_t*>(w), reinterpret_cast<const uint8_t*>(w) + n);
  try { (void)ofsl::ofstd::validateCanonicalJson(b, 64U, 65536U); return 1; } catch (...) { return 0; }
}
}
`;
}
