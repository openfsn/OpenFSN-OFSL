// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-process-module
// Process Windows 实机验收套件：结构化异步 SpawnRequest、零信任环境隔离、特殊参数往返、预算/未知字段/32767 拒绝、Job Object 收口与 ownerCleanup。

#include "Process.hpp"
#include "ofsn_context.h"
#include "ofsn_process.h"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <initializer_list>
#include <iostream>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace {

using namespace openfsn::process;

openfsn::String toOfsnString(std::string_view text) {
  return openfsn::String(text.data(), text.size());
}

openfsn::Array<openfsn::String> makeArgs(std::initializer_list<std::string_view> items) {
  openfsn::Array<openfsn::String> out;
  for (const auto item : items) {
    out.push(toOfsnString(item));
  }
  return out;
}

openfsn::Map<openfsn::String> makeEnv(
    std::initializer_list<std::pair<std::string_view, std::string_view>> items) {
  openfsn::Map<openfsn::String> out;
  for (const auto& [key, value] : items) {
    out.set(toOfsnString(key), toOfsnString(value));
  }
  return out;
}

SpawnRequest makeSpawnRequest(
    std::string_view executable,
    std::initializer_list<std::string_view> args = {},
    std::initializer_list<std::pair<std::string_view, std::string_view>> env = {},
    std::optional<std::string_view> workingDirectory = std::nullopt,
    std::uint32_t outputLimitBytes = 4096U) {
  SpawnRequest req{};
  req.executable = toOfsnString(executable);
  req.args = makeArgs(args);
  req.env = makeEnv(env);
  if (workingDirectory.has_value()) {
    req.workingDirectory.emplace(toOfsnString(*workingDirectory));
  }
  req.outputLimitBytes = outputLimitBytes;
  return req;
}

ofsn_context_t* createContext(const std::string& permissionsJson) {
  ofsn_context_t* context = nullptr;
  const ofsn_status_t status = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permissionsJson.data()),
      static_cast<std::uint64_t>(permissionsJson.size()),
      &context);
  if (status != OFSN_OK || context == nullptr) {
    throw std::runtime_error("ofsn_context_create_from_json 失败");
  }
  return context;
}

struct ContextGuard final {
  ofsn_context_t* raw = nullptr;
  explicit ContextGuard(const std::string& permissionsJson) : raw(createContext(permissionsJson)) {}
  ~ContextGuard() noexcept {
    if (raw != nullptr) {
      ofsn_context_destroy(raw);
      raw = nullptr;
    }
  }
  ContextGuard(const ContextGuard&) = delete;
  ContextGuard& operator=(const ContextGuard&) = delete;
  OfslContext sdk() const noexcept { return OfslContext(raw); }
};

void check(bool condition, const std::string& message) {
  if (!condition) throw std::runtime_error("断言失败: " + message);
}

void expectStatus(ofsn_status_t actual, ofsn_status_t expected, const std::string& label) {
  if (actual != expected) {
    throw std::runtime_error(label + " 状态码不匹配: 期望=" + std::to_string(expected)
        + " 实际=" + std::to_string(actual));
  }
}

template <typename ResultT>
void expectResultError(const ResultT& result, ofsn_status_t expectedCode, const std::string& label) {
  if (result.ok()) {
    throw std::runtime_error("未按预期返回错误 Result: " + label);
  }
  expectStatus(result.code(), expectedCode, label);
}

template <typename T>
T requireOk(openfsn::Result<T>&& result, const std::string& label) {
  if (!result.ok()) {
    throw std::runtime_error(label + " 失败 code=" + std::to_string(result.code()));
  }
  if constexpr (!std::is_void_v<T>) return std::move(result.value());
}

ofsn_status_t invokeRawSpawn(const ofsn_context_t* context, const std::string& jsonPayload, ofsn_process_t** outHandle) {
  if (outHandle) *outHandle = nullptr;
  ofsn_process_create_operation_t* op = nullptr;
  const ofsn_status_t createStatus = ofsn_process_create(
      context,
      reinterpret_cast<const std::uint8_t*>(jsonPayload.data()),
      static_cast<std::uint64_t>(jsonPayload.size()),
      &op);
  if (createStatus != OFSN_OK) return createStatus;
  if (op == nullptr) return OFSN_ERR_INTERNAL;
  struct OpGuard final {
    ofsn_process_create_operation_t* value;
    ~OpGuard() noexcept {
      if (value != nullptr) (void)ofsn_process_create_operation_destroy(value);
    }
  } guard{op};

  ofsn_process_operation_state_t state = OFSN_PROCESS_OPERATION_PENDING;
  for (;;) {
    const ofsn_status_t pollStatus = ofsn_process_create_operation_poll(op, &state);
    if (pollStatus != OFSN_OK) return pollStatus;
    if (state != OFSN_PROCESS_OPERATION_PENDING) break;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  ofsn_process_t* handle = nullptr;
  const ofsn_status_t takeStatus = ofsn_process_create_operation_take_process(op, &handle);
  if (takeStatus != OFSN_OK) return takeStatus;
  if (outHandle) *outHandle = handle;
  else (void)ofsn_process_destroy(handle);
  return OFSN_OK;
}

std::string bytesToString(const openfsn::Bytes& bytes) {
  return std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size());
}

std::string waitForOutputMatch(ProcessHandle& handle, const OfslContext& inspectCtx, const std::string& needle,
    int timeoutMs = 8000) {
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
  std::string acc;
  while (std::chrono::steady_clock::now() < deadline) {
    const auto out = requireOk(handle.readOutput(inspectCtx, 4096U), "waitForOutputMatch readOutput");
    acc += bytesToString(out.standardOutput);
    if (acc.find(needle) != std::string::npos) return acc;
    std::this_thread::sleep_for(std::chrono::milliseconds(40));
  }
  throw std::runtime_error("等待子进程输出包含 " + needle + " 超时，已收输出: " + acc);
}

void assertProcessDead(const OfslContext& inspectCtx, std::uint32_t pid, const std::string& label) {
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(5000);
  while (std::chrono::steady_clock::now() < deadline) {
    const auto probed = requireOk(ProcessProbe::probe(inspectCtx, pid), "assertProcessDead probe");
    if (!probed.exists) return;
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
  }
  throw std::runtime_error(label + " (pid=" + std::to_string(pid) + ") 应在进程树收口后退出");
}

std::string jsonEscape(std::string_view text) {
  std::string out;
  out.reserve(text.size() + 8);
  out.push_back('"');
  for (unsigned char c : text) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20U) {
          char buf[7];
          std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned int>(c));
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  out.push_back('"');
  return out;
}

void testSpawnAndEnvIsolation(const std::string& nodeExe, const std::string& repoRoot) {
  const ContextGuard allGuard("[\"process.spawn\",\"process.inspect\",\"process.signal\"]");
  const auto ctx = allGuard.sdk();

  const std::string script =
      "const out = { val: process.env.OFSL_CHILD_ENV || null, "
      "secret: process.env.OFSL_PARENT_SECRET || null, arg1: process.argv[1] || null }; "
      "process.stdout.write(JSON.stringify(out));";
  SpawnRequest req = makeSpawnRequest(
      nodeExe,
      {"-e", script, "hello-arg"},
      {{"OFSL_CHILD_ENV", "explicit_ok"}},
      repoRoot,
      65536U);

  auto handle = requireOk(ProcessHandle::spawn(ctx, req), "spawn_env_isolation spawn");
  const auto st = requireOk(handle.wait(ctx, 10000U), "spawn_env_isolation wait");
  check(!st.running, "spawn_env_isolation 子进程应已退出");
  check(st.exitCode.has_value() && *st.exitCode == 0, "spawn_env_isolation 退出码应为 0");
  check(st.processId > 0U, "processId 必须大于 0");

  const auto out = requireOk(handle.readOutput(ctx, 65536U), "spawn_env_isolation readOutput");
  const std::string stdoutStr = bytesToString(out.standardOutput);
  check(stdoutStr.find("\"val\":\"explicit_ok\"") != std::string::npos, "缺少显式环境变量: " + stdoutStr);
  check(stdoutStr.find("\"secret\":null") != std::string::npos, "父进程环境变量泄漏: " + stdoutStr);
  check(stdoutStr.find("\"arg1\":\"hello-arg\"") != std::string::npos, "参数未传达: " + stdoutStr);

  // 验证改名后的 ofsn_managed_process_info 与 C++ SDK status() 均可正常读取
  const auto statusSnap = requireOk(handle.status(ctx), "spawn_env_isolation status");
  check(statusSnap.processId == st.processId && !statusSnap.running, "status() 结果应与 wait() 一致");
  handle.dispose();
}

void testSpecialArgsRoundtrip(const std::string& nodeExe, const std::string& repoRoot) {
  const ContextGuard allGuard("[\"process.spawn\",\"process.inspect\"]");
  const auto ctx = allGuard.sdk();

  // 使用 hex 编码输出 argv 与 env，避免 JSON 转义混淆，验证字节级精确往返
  const std::string script =
      "const hex = (s) => Buffer.from(s, 'utf8').toString('hex'); "
      "console.log(JSON.stringify({ argv: process.argv.slice(1).map(hex), envVal: hex(process.env.OFSL_MULTI || '') }));";

  const std::vector<std::string> expectedArgs = {
      "hello world",
      "say \"hi\"",
      "C:\\a\\b\\",
      "a\\\"b",
      "\\\\",
      "abc\\\\",
      "\\\\\"quoted\\\\\"",
      "a\\\\\\b\\",
      "line1\nline2",
      "cr1\rcr2",
      "tab\tval",
      "mix \"q\" \\ \n end\\",
      "",
  };
  const std::string expectedEnvVal = "v1\nv2\r\n\tv3";

  SpawnRequest req = makeSpawnRequest(nodeExe, {"-e", script}, {{"OFSL_MULTI", expectedEnvVal}}, repoRoot, 65536U);
  for (const auto& item : expectedArgs) {
    req.args.push(toOfsnString(item));
  }

  auto handle = requireOk(ProcessHandle::spawn(ctx, req), "special_args_roundtrip spawn");
  const auto st = requireOk(handle.wait(ctx, 10000U), "special_args_roundtrip wait");
  check(!st.running && st.exitCode.has_value() && *st.exitCode == 0, "special_args_roundtrip 子进程应正常退出");
  const auto out = requireOk(handle.readOutput(ctx, 65536U), "special_args_roundtrip readOutput");
  const std::string stdoutStr = bytesToString(out.standardOutput);

  auto toHex = [](std::string_view s) {
    static constexpr char kHex[] = "0123456789abcdef";
    std::string h;
    h.reserve(s.size() * 2);
    for (unsigned char c : s) {
      h.push_back(kHex[c >> 4]);
      h.push_back(kHex[c & 0x0F]);
    }
    return h;
  };

  for (std::size_t i = 0; i < expectedArgs.size(); ++i) {
    const std::string needle = "\"" + toHex(expectedArgs[i]) + "\"";
    check(stdoutStr.find(needle) != std::string::npos,
        "参数 #" + std::to_string(i) + " 未能原样往返，stdout=" + stdoutStr);
  }
  const std::string envNeedle = "\"envVal\":\"" + toHex(expectedEnvVal) + "\"";
  check(stdoutStr.find(envNeedle) != std::string::npos,
      "环境变量换行/制表符未能原样往返，stdout=" + stdoutStr);
  handle.dispose();
}

void testRejectInvalidAndUnauthorized(const std::string& nodeExe, const std::string& cmdExe, const std::string& psExe) {
  const ContextGuard spawnGuard("[\"process.spawn\"]");
  const ContextGuard inspectOnlyGuard("[\"process.inspect\"]");
  const auto ctx = spawnGuard.sdk();
  const auto inspectCtx = inspectOnlyGuard.sdk();

  const std::vector<std::string> deniedExes = {
      cmdExe,
      psExe,
      "C:\\tools\\evil.bat",
      "C:\\tools\\evil.cmd",
      "C:\\tools\\evil.ps1",
  };
  for (const auto& exe : deniedExes) {
    SpawnRequest req = makeSpawnRequest(exe);
    expectResultError(ProcessHandle::spawn(ctx, req),
        OFSN_PROCESS_ERR_EXECUTABLE_DENIED, "解释器/脚本入口拒绝 " + exe);
  }

  const auto slash = nodeExe.find_last_of("\\/");
  const std::string nodeDir = slash == std::string::npos ? "C:\\" : nodeExe.substr(0, slash);
  const std::vector<std::string> badPaths = {
      "node.exe",
      ".\\node.exe",
      nodeDir + "\\..\\node.exe",
      "C:\\tools\\*.exe",
      nodeDir + "\\bad\n.exe",
      cmdExe + "::$DATA",
      nodeExe + "::$DATA",
      "C:\\tools\\app.exe:hidden",
      cmdExe + ".",
      cmdExe + " ",
      nodeExe + ".",
      nodeExe + " ",
      nodeDir + " \\node.exe",
      nodeDir + ".\\node.exe",
  };
  for (const auto& bad : badPaths) {
    SpawnRequest req = makeSpawnRequest(bad);
    expectResultError(ProcessHandle::spawn(ctx, req),
        OFSN_ERR_INVALID_ARG, "非法路径拒绝 " + bad);
  }

  // workingDirectory 同样禁止 NTFS ADS 与尾点/尾空格段
  for (const std::string& badCwd : {"C:\\Windows\\System32:ads", "C:\\Windows.", "C:\\Windows "}) {
    SpawnRequest req = makeSpawnRequest(nodeExe, {"-e", "process.exit(0)"}, {}, badCwd, 4096U);
    expectResultError(ProcessHandle::spawn(ctx, req),
        OFSN_ERR_INVALID_ARG, "非法工作目录拒绝 " + badCwd);
  }

  for (const std::string& badEnvKey : {
           "NODE_OPTIONS", "NODE_EXTRA_CA_CERTS", "LD_PRELOAD", "LD_LIBRARY_PATH",
           "DYLD_INSERT_LIBRARIES", "PATH", "Path", "PATHEXT", "OPENSSL_CONF",
           "OpenSSL_Engines", "SSLKEYLOGFILE", "IFS", "ENV", "BASH_ENV", "SHELLOPTS",
           "PS4", "CDPATH", "GLOBIGNORE", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS",
           "PYTHONPATH", "PYTHONSTARTUP", "PYTHONHOME", "PERL5OPT", "PERL5LIB",
           "RUBYOPT", "RUBYLIB", "DOTNET_STARTUP_HOOKS", "GCONV_PATH", "LOCPATH",
           "NLSPATH", "HOSTALIASES", "LOCALDOMAIN", "RES_OPTIONS", "TMPDIR",
           "", "BAD=KEY"}) {
    SpawnRequest req = makeSpawnRequest(nodeExe, {"-e", "process.exit(0)"}, {{badEnvKey, "x"}});
    expectResultError(ProcessHandle::spawn(ctx, req),
        OFSN_ERR_INVALID_ARG, "危险/非法环境变量键拒绝 " + badEnvKey);
  }

  // args 与 env value 严禁 NUL 及除 \n/\r/\t 外的控制字符
  {
    // C++ SDK canonical JSON 序列化或 Core 拦截 NUL，零异常返回 OFSN_ERR_INVALID_ARG；同时验证 C API 入口对 \u0000 返回 OFSN_ERR_INVALID_ARG
    std::string withNul("abc");
    withNul.push_back('\0');
    SpawnRequest req = makeSpawnRequest(nodeExe, {withNul});
    expectResultError(ProcessHandle::spawn(ctx, req),
        OFSN_ERR_INVALID_ARG, "args 含 NUL 拒绝");

    const std::string nulJson =
        "{\"args\":[\"abc\\u0000\"],\"env\":{},\"executable\":" + jsonEscape(nodeExe)
        + ",\"outputLimitBytes\":4096,\"workingDirectory\":null}";
    ofsn_process_t* nulHandle = nullptr;
    expectStatus(invokeRawSpawn(spawnGuard.raw, nulJson, &nulHandle),
        OFSN_ERR_INVALID_ARG, "C API 入口 args 含 \\u0000 拒绝");
    check(nulHandle == nullptr, "NUL 拒绝时句柄必须为空");
  }
  {
    std::string withEsc("abc");
    withEsc.push_back('\x1b');
    SpawnRequest req = makeSpawnRequest(nodeExe, {withEsc});
    expectResultError(ProcessHandle::spawn(ctx, req),
        OFSN_ERR_INVALID_ARG, "args 含 ESC 控制字符拒绝");
  }
  {
    std::string envWithCtrl("val");
    envWithCtrl.push_back('\x07');
    SpawnRequest req = makeSpawnRequest(nodeExe, {"-e", "process.exit(0)"}, {{"OK_KEY", envWithCtrl}});
    expectResultError(ProcessHandle::spawn(ctx, req),
        OFSN_ERR_INVALID_ARG, "env value 含 BEL 控制字符拒绝");
  }

  // 缺权拦截
  {
    SpawnRequest req = makeSpawnRequest(nodeExe, {"-e", "process.exit(0)"});
    expectResultError(ProcessHandle::spawn(inspectCtx, req),
        OFSN_ERR_PERMISSION_DENIED, "缺少 process.spawn 权限必须被拒绝");
  }
}

void testRejectUnknownFieldsAndBudgets(const std::string& nodeExe) {
  const ContextGuard spawnGuard("[\"process.spawn\"]");
  const auto ctx = spawnGuard.sdk();

  // 1. SpawnRequest 含未知字段（canonical key 字典序且含 extraField），必须由 C API 严格拒绝
  {
    const std::string unknownJson =
        "{\"args\":[],\"env\":{},\"executable\":" + jsonEscape(nodeExe)
        + ",\"extraField\":1,\"outputLimitBytes\":4096,\"workingDirectory\":null}";
    ofsn_process_t* handle = nullptr;
    const ofsn_status_t st = invokeRawSpawn(spawnGuard.raw, unknownJson, &handle);
    expectStatus(st, OFSN_ERR_INVALID_ARG, "SpawnRequest 未知字段拒绝");
    check(handle == nullptr, "未知字段失败时句柄必须为空");
  }

  // 2. 超 canonical_input_max_bytes (524288 字节) 上限拒绝 -> OFSN_ERR_RESOURCE_EXHAUSTED (-10)
  {
    std::string hugeJson = "{\"args\":[";
    const std::string chunk(8192, 'a');
    for (int i = 0; i < 65; ++i) {
      if (i > 0) hugeJson.push_back(',');
      hugeJson.push_back('"');
      hugeJson += chunk;
      hugeJson.push_back('"');
    }
    hugeJson += "],\"env\":{},\"executable\":" + jsonEscape(nodeExe)
        + ",\"outputLimitBytes\":4096,\"workingDirectory\":null}";
    check(hugeJson.size() > 524288U, "测试载荷必须超过 524288 字节");
    ofsn_process_create_operation_t* op = nullptr;
    const ofsn_status_t st = ofsn_process_create(
        spawnGuard.raw,
        reinterpret_cast<const std::uint8_t*>(hugeJson.data()),
        static_cast<std::uint64_t>(hugeJson.size()),
        &op);
    expectStatus(st, OFSN_ERR_RESOURCE_EXHAUSTED, "超 canonical_input_max_bytes (524288) 拒绝");
    check(op == nullptr, "超限失败时 op 必须为 nullptr");
  }

  // 3. 超 Windows 32767 命令行上限拒绝 (5 * 7000 = 35000 > 32767，且远小于 524288 JSON 预算)
  {
    SpawnRequest req{};
    req.executable = toOfsnString(nodeExe);
    const std::string longArg(7000U, 'x');
    for (std::size_t i = 0; i < 5U; ++i) {
      req.args.push(toOfsnString(longArg));
    }
    req.outputLimitBytes = 4096U;
    expectResultError(ProcessHandle::spawn(ctx, req),
        OFSN_ERR_INVALID_ARG, "超 Windows 32767 命令行上限拒绝");
  }
}

void testJobObjectTreeCleanup(const std::string& nodeExe, const std::string& repoRoot) {
  const ContextGuard allGuard("[\"process.spawn\",\"process.inspect\",\"process.signal\"]");
  const auto ctx = allGuard.sdk();

  const std::string childCode =
      "const procMod = require('node:' + 'child_' + 'process'); "
      "const gc = procMod['sp' + 'awn'](process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' }); "
      "console.log('GRANDCHILD_PID=' + gc.pid); "
      "setTimeout(() => {}, 30000);";

  for (const std::string_view action : {"stop", "kill", "dispose"}) {
    SpawnRequest req = makeSpawnRequest(nodeExe, {"-e", childCode}, {}, repoRoot, 65536U);
    auto handle = requireOk(ProcessHandle::spawn(ctx, req), std::string(action) + " spawn");
    const auto st = requireOk(handle.status(ctx), std::string(action) + " status");
    check(st.running, std::string(action) + " 子进程启动后应处于 running 状态");

    const std::string outAcc = waitForOutputMatch(handle, ctx, "GRANDCHILD_PID=");
    const auto pos = outAcc.find("GRANDCHILD_PID=");
    const std::uint32_t grandchildPid = static_cast<std::uint32_t>(
        std::stoul(outAcc.substr(pos + std::strlen("GRANDCHILD_PID="))));
    check(grandchildPid > 0U, "孙子进程 PID 无效");

    const auto probeChild = requireOk(ProcessProbe::probe(ctx, st.processId), "probeChild");
    const auto probeGrand = requireOk(ProcessProbe::probe(ctx, grandchildPid), "probeGrand");
    check(probeChild.exists && probeChild.startTimeMs.has_value(), "子进程 probe 应存在");
    check(probeGrand.exists, "孙子进程 probe 应存在");

    if (action == "stop") {
      const auto stopped = requireOk(handle.stop(ctx, 50U), "handle.stop");
      check(!stopped.running && stopped.terminatedByControl, "stop 后应已停止且标记 terminatedByControl");
      handle.dispose();
    } else if (action == "kill") {
      const auto killed = requireOk(handle.kill(ctx), "handle.kill");
      check(!killed.running && killed.terminatedByControl, "kill 后应已停止且标记 terminatedByControl");
      handle.dispose();
    } else {
      handle.dispose();
    }

    assertProcessDead(ctx, st.processId, std::string(action) + " 子进程");
    assertProcessDead(ctx, grandchildPid, std::string(action) + " 孙子进程");
  }
}

void testOutputLimitProbeAndOwnerCleanup(const std::string& nodeExe, const std::string& repoRoot) {
  const ContextGuard allGuard("[\"process.spawn\",\"process.inspect\",\"process.signal\"]");
  const auto ctx = allGuard.sdk();

  // 输出上限截断
  {
    const std::string floodCode = "process.stdout.write('O'.repeat(2048)); process.stderr.write('E'.repeat(2048));";
    SpawnRequest req = makeSpawnRequest(nodeExe, {"-e", floodCode}, {}, repoRoot, 128U);
    auto handle = requireOk(ProcessHandle::spawn(ctx, req), "flood spawn");
    const auto st = requireOk(handle.wait(ctx, 10000U), "flood wait");
    check(!st.running && st.exitCode.has_value() && *st.exitCode == 0, "flood 子进程应正常退出");
    const auto out = requireOk(handle.readOutput(ctx, 4096U), "flood readOutput");
    check(out.standardOutputTruncated && out.standardErrorTruncated, "输出应触发截断标记");
    check(out.standardOutput.size() <= 128U && out.standardError.size() <= 128U, "输出长度不得超 128");
    handle.dispose();
  }

  // probe 不存在 PID
  {
    const auto missing = requireOk(ProcessProbe::probe(ctx, 99999991U), "probe missing");
    check(!missing.exists && !missing.startTimeMs.has_value(), "不存在 PID 的 probe 应返回 exists=false");
  }

  // ownerCleanup 清理泄漏句柄并收口进程树
  {
    SpawnRequest req = makeSpawnRequest(nodeExe, {"-e", "setTimeout(() => {}, 30000)"}, {}, repoRoot, 4096U);
    auto leaked = requireOk(ProcessHandle::spawn(ctx, req), "leaked spawn");
    const auto st = requireOk(leaked.status(ctx), "leaked status");
    check(st.running && st.processId > 0U, "泄漏子进程应处于 running 状态");

    expectStatus(ofsn_process_owner_cleanup(), OFSN_OK, "ofsn_process_owner_cleanup");
    expectResultError(leaked.status(ctx),
        OFSN_ERR_NOT_INITIALIZED, "ownerCleanup 后旧 ProcessHandle 应返回 OFSN_ERR_NOT_INITIALIZED");
    assertProcessDead(ctx, st.processId, "ownerCleanup 泄漏子进程");
    leaked.dispose();
  }
}

void testConcurrentWaitAndOwnerCleanup(const std::string& nodeExe, const std::string& repoRoot) {
  const ContextGuard allGuard("[\"process.spawn\",\"process.inspect\",\"process.signal\"]");
  const auto ctx = allGuard.sdk();

  for (const int preWaitMs : {80, 10, 0}) {
    SpawnRequest req = makeSpawnRequest(nodeExe, {"-e", "setTimeout(() => {}, 30000)"}, {}, repoRoot, 4096U);
    auto handle = requireOk(ProcessHandle::spawn(ctx, req), "concurrent spawn");
    const auto initial = requireOk(handle.status(ctx), "concurrent initial status");
    check(initial.running && initial.processId > 0U, "并发 wait+ownerCleanup 子进程应处于 running 状态");

    std::atomic<bool> waiterEntered{false};
    std::optional<ProcessStatus> waitResult;
    std::optional<ofsn_status_t> waitErrCode;

    std::thread waiter([&]() {
      waiterEntered.store(true);
      auto res = handle.wait(ctx, 5000U);
      if (!res.ok()) {
        waitErrCode = res.code();
      } else {
        waitResult = std::move(res.value());
      }
    });

    while (!waiterEntered.load()) std::this_thread::yield();
    if (preWaitMs > 0) std::this_thread::sleep_for(std::chrono::milliseconds(preWaitMs));

    const auto start = std::chrono::steady_clock::now();
    expectStatus(ofsn_process_owner_cleanup(), OFSN_OK, "并发 wait 时 ofsn_process_owner_cleanup");
    const auto elapsedMs = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - start).count();

    waiter.join();
    if (waitErrCode.has_value()) {
      expectStatus(*waitErrCode, OFSN_ERR_NOT_INITIALIZED, "并发 ownerCleanup 抢先关闭槽时 wait 错误码");
    } else {
      check(waitResult.has_value() && !waitResult->running, "并发 wait 被 ownerCleanup 唤醒后子进程应已退出");
    }
    check(elapsedMs < 3500, "ownerCleanup 应及时唤醒阻塞 wait，耗时过长: " + std::to_string(elapsedMs) + "ms");

    expectResultError(handle.status(ctx),
        OFSN_ERR_NOT_INITIALIZED, "并发 ownerCleanup 完成后旧句柄 status 应返回 OFSN_ERR_NOT_INITIALIZED");
    assertProcessDead(ctx, initial.processId, "并发 wait+ownerCleanup 子进程");
    handle.dispose();
  }
}

void testRejectReparsePoint(const std::string& reparseExePath) {
  const ContextGuard spawnGuard("[\"process.spawn\"]");
  const auto ctx = spawnGuard.sdk();
  SpawnRequest req = makeSpawnRequest(reparseExePath);
  expectResultError(ProcessHandle::spawn(ctx, req),
      OFSN_PROCESS_ERR_EXECUTABLE_DENIED, "重解析点/Junction 路径必须被拒绝: " + reparseExePath);
}

}  // namespace

int main(int argc, char** argv) {
  try {
    if (argc < 5) {
      std::cerr << "用法: process_controlled_windows_test <nodeExe> <repoRoot> <cmdExe> <psExe> [case] [extraArg]\n";
      return 2;
    }
    const std::string nodeExe = argv[1];
    const std::string repoRoot = argv[2];
    const std::string cmdExe = argv[3];
    const std::string psExe = argv[4];
    const std::string targetCase = argc >= 6 ? argv[5] : "all";
    const std::string extraArg = argc >= 7 ? argv[6] : "";

    if (targetCase == "all" || targetCase == "spawn_env_isolation") {
      testSpawnAndEnvIsolation(nodeExe, repoRoot);
    }
    if (targetCase == "all" || targetCase == "special_args_roundtrip") {
      testSpecialArgsRoundtrip(nodeExe, repoRoot);
    }
    if (targetCase == "all" || targetCase == "reject_invalid_and_unauthorized") {
      testRejectInvalidAndUnauthorized(nodeExe, cmdExe, psExe);
    }
    if (targetCase == "all" || targetCase == "reject_unknown_fields_and_budgets") {
      testRejectUnknownFieldsAndBudgets(nodeExe);
    }
    if (targetCase == "all" || targetCase == "job_object_tree_cleanup") {
      testJobObjectTreeCleanup(nodeExe, repoRoot);
    }
    if (targetCase == "all" || targetCase == "output_limit_probe_and_owner_cleanup") {
      testOutputLimitProbeAndOwnerCleanup(nodeExe, repoRoot);
    }
    if (targetCase == "all" || targetCase == "concurrent_wait_and_owner_cleanup") {
      testConcurrentWaitAndOwnerCleanup(nodeExe, repoRoot);
    }
    if (targetCase == "reject_reparse_point") {
      if (extraArg.empty()) throw std::runtime_error("reject_reparse_point 需要传入待测重解析点路径");
      testRejectReparsePoint(extraArg);
    }

    std::cout << "PROCESS_CONTROLLED_WINDOWS_OK:" << targetCase << "\n";
    return 0;
  } catch (const std::exception& ex) {
    std::cerr << ex.what() << "\n";
    return 1;
  }
}
