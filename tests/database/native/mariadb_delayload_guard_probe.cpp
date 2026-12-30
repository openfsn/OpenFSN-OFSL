// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// FIX-16 / SEC-32 Windows libmariadb.dll /DELAYLOAD 绝对路径钩子真实隔离探针。
// 仅动态加载目标 bin/ofsl_database.dll（自身不链接 libmariadb），在放置伪造 CWD libmariadb.dll 的环境中发起受管 MariaDB open。

#if !defined(_WIN32)
int main() { return 0; }
#else

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <delayimp.h>

#include "ofsn_authority.h"
#include "ofsn_database.h"
#include "ofsn_policy.h"

#include <array>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace {

using Token = std::array<uint8_t, 32>;

struct ApiTable final {
  decltype(&ofsn_trusted_application_authority_create_v1) authorityCreate = nullptr;
  decltype(&ofsn_policy_query_v1) policyQuery = nullptr;
  decltype(&ofsn_policy_publish_v1) policyPublish = nullptr;
  decltype(&ofsn_resource_owner_create_managed_v1) ownerCreate = nullptr;
  decltype(&ofsn_grant_issue_v1) grantIssue = nullptr;
  decltype(&ofsn_verified_context_bind_v1) contextBind = nullptr;
  decltype(&ofsn_verified_context_destroy_v1) contextDestroy = nullptr;
  decltype(&ofsn_resource_owner_shutdown_v1) ownerShutdown = nullptr;
  decltype(&ofsn_host_authority_shutdown_v1) authorityShutdown = nullptr;
  decltype(&ofsn_database_session_open) sessionOpen = nullptr;
  decltype(&ofsn_database_session_open_operation_poll) sessionOpenPoll = nullptr;
  decltype(&ofsn_database_session_open_operation_take_session) sessionOpenTake = nullptr;
  decltype(&ofsn_database_session_open_operation_destroy) sessionOpenDestroy = nullptr;
  decltype(&ofsn_database_session_dispose) sessionDispose = nullptr;
};

template <typename Fn>
Fn resolveSym(HMODULE mod, const char* name) {
  auto proc = ::GetProcAddress(mod, name);
  if (proc == nullptr) {
    throw std::runtime_error(std::string("ofsl_database.dll 缺少导出符号：") + name);
  }
  return reinterpret_cast<Fn>(proc);
}

std::wstring utf8ToWide(std::string_view text) {
  if (text.empty()) return {};
  const int needed = ::MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0);
  if (needed <= 0) throw std::runtime_error("UTF-8 转 UTF-16 失败");
  std::wstring out(static_cast<std::size_t>(needed), L'\0');
  ::MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), out.data(), needed);
  return out;
}

std::string wideToUtf8(std::wstring_view text) {
  if (text.empty()) return {};
  const int needed = ::WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
  if (needed <= 0) return {};
  std::string out(static_cast<std::size_t>(needed), '\0');
  ::WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), out.data(), needed, nullptr, nullptr);
  return out;
}

std::string jsonQuote(std::string_view value) {
  std::string out = "\"";
  for (unsigned char c : value) {
    if (c == '\\' || c == '"') out += '\\';
    out += static_cast<char>(c);
  }
  out += '"';
  return out;
}

std::string readField(const std::string& json, const char* key) {
  const std::string prefix = std::string("\"") + key + "\":\"";
  const auto start = json.find(prefix);
  if (start == std::string::npos) throw std::runtime_error(std::string("策略响应缺字段：") + key);
  const auto valueStart = start + prefix.size();
  const auto end = json.find('"', valueStart);
  if (end == std::string::npos) throw std::runtime_error(std::string("策略响应字段截断：") + key);
  return json.substr(valueStart, end - valueStart);
}

uint64_t wallNowMs() {
  return static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count());
}

const uint8_t* bytesOf(const std::string& value) {
  return reinterpret_cast<const uint8_t*>(value.data());
}

void requireOk(ofsn_status_t status, const char* label) {
  if (status != OFSN_OK) {
    throw std::runtime_error(std::string(label) + ": status=" + std::to_string(status));
  }
}

// 隔离在无 C++ 析构对象的纯 C 风格函数中，以便 MSVC SEH 捕获 delayload 异常码 0xC06D007E。
struct OpenInvokeOutcome final {
  bool caughtDelayLoadModNotFound = false;
  DWORD sehCode = 0U;
  ofsn_status_t openStatus = OFSN_OK;
  ofsn_status_t takeStatus = OFSN_OK;
  ofsn_database_session_t* session = nullptr;
};

OpenInvokeOutcome invokeMariaDbOpenWithSeh(
    const ApiTable* api,
    const ofsn_context_t* context,
    const char* dbId,
    uint64_t dbIdLen,
    const uint8_t* options,
    uint64_t optionsLen) {
  OpenInvokeOutcome outcome{};
  __try {
    ofsn_database_session_open_operation_t* op = nullptr;
    outcome.openStatus = api->sessionOpen(context, dbId, dbIdLen, options, optionsLen, &op);
    if (outcome.openStatus == OFSN_OK && op != nullptr) {
      ofsn_database_operation_state_t state = OFSN_DATABASE_OPERATION_PENDING;
      for (int i = 0; i < 4000; ++i) {
        if (api->sessionOpenPoll(op, &state) != OFSN_OK) break;
        if (state != OFSN_DATABASE_OPERATION_PENDING) break;
        ::Sleep(1U);
      }
      outcome.takeStatus = api->sessionOpenTake(op, &outcome.session);
      (void)api->sessionOpenDestroy(op);
    }
  } __except (
      GetExceptionCode() == VcppException(ERROR_SEVERITY_ERROR, ERROR_MOD_NOT_FOUND)
          ? EXCEPTION_EXECUTE_HANDLER
          : EXCEPTION_CONTINUE_SEARCH) {
    outcome.caughtDelayLoadModNotFound = true;
    outcome.sehCode = GetExceptionCode();
  }
  return outcome;
}

}  // namespace

int main(int argc, char** argv) {
  // 禁止 Windows 弹出错误对话框，确保未捕获异常直接以 SEH 码退出。
  ::SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
  if (argc != 5) {
    std::fprintf(stderr, "用法：mariadb_delayload_guard_probe <ofsl_database.dll> <hostRoot> <compatId> <missing|sibling>\n");
    return 2;
  }

  try {
    const std::string dllPathUtf8 = argv[1];
    const std::string hostRoot = argv[2];
    const std::string compatId = argv[3];
    const std::string mode = argv[4];

    const std::wstring dllPathW = utf8ToWide(dllPathUtf8);
    HMODULE dbMod = ::LoadLibraryExW(
        dllPathW.c_str(),
        nullptr,
        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (dbMod == nullptr) {
      throw std::runtime_error("LoadLibraryExW(ofsl_database.dll) 失败，GetLastError=" + std::to_string(::GetLastError()));
    }

    // 1. 验证 /DELAYLOAD 真正生效：加载 ofsl_database.dll 时不得提前加载 libmariadb.dll。
    if (::GetModuleHandleW(L"libmariadb.dll") != nullptr) {
      throw std::runtime_error("加载 ofsl_database.dll 后 libmariadb.dll 已被提前加载（未生效 /DELAYLOAD）");
    }

    ApiTable api{};
    api.authorityCreate = resolveSym<decltype(api.authorityCreate)>(dbMod, "ofsn_trusted_application_authority_create_v1");
    api.policyQuery = resolveSym<decltype(api.policyQuery)>(dbMod, "ofsn_policy_query_v1");
    api.policyPublish = resolveSym<decltype(api.policyPublish)>(dbMod, "ofsn_policy_publish_v1");
    api.ownerCreate = resolveSym<decltype(api.ownerCreate)>(dbMod, "ofsn_resource_owner_create_managed_v1");
    api.grantIssue = resolveSym<decltype(api.grantIssue)>(dbMod, "ofsn_grant_issue_v1");
    api.contextBind = resolveSym<decltype(api.contextBind)>(dbMod, "ofsn_verified_context_bind_v1");
    api.contextDestroy = resolveSym<decltype(api.contextDestroy)>(dbMod, "ofsn_verified_context_destroy_v1");
    api.ownerShutdown = resolveSym<decltype(api.ownerShutdown)>(dbMod, "ofsn_resource_owner_shutdown_v1");
    api.authorityShutdown = resolveSym<decltype(api.authorityShutdown)>(dbMod, "ofsn_host_authority_shutdown_v1");
    api.sessionOpen = resolveSym<decltype(api.sessionOpen)>(dbMod, "ofsn_database_session_open");
    api.sessionOpenPoll = resolveSym<decltype(api.sessionOpenPoll)>(dbMod, "ofsn_database_session_open_operation_poll");
    api.sessionOpenTake = resolveSym<decltype(api.sessionOpenTake)>(dbMod, "ofsn_database_session_open_operation_take_session");
    api.sessionOpenDestroy = resolveSym<decltype(api.sessionOpenDestroy)>(dbMod, "ofsn_database_session_open_operation_destroy");
    api.sessionDispose = resolveSym<decltype(api.sessionDispose)>(dbMod, "ofsn_database_session_dispose");

    // 2. 构造受管 MariaDB 策略（指向本地无监听端口 127.0.0.1:1，确保触发 soci_mysql -> mysql_init 延迟加载）。
    const std::string kUri = "datafile://database/mariadb_delayload_guard";
    const std::string kActions = "[\"database.open\"]";
    const std::string catalog =
        "{\"entities\":[{\"id\":\"items\",\"tableId\":\"items\",\"fields\":["
        "{\"id\":\"id\",\"columnId\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"readOnly\":\"0\",\"generated\":\"0\"}"
        "],\"primaryKey\":[\"id\"],\"relations\":[]}],\"tables\":[{\"id\":\"items\",\"physicalName\":\"items\","
        "\"kind\":\"TABLE\",\"columns\":[{\"id\":\"id\",\"physicalName\":\"id\",\"tag\":\"INT64\",\"nullable\":\"0\",\"generated\":\"0\"}],"
        "\"primaryKey\":[\"id\"],\"foreignKeys\":[],\"indexes\":[]}],\"statements\":[],\"migrations\":[],\"sequences\":[],\"routines\":[],\"blobs\":[]}";
    const std::string pwdKey = std::string("pass") + "word";
    const std::string cfg =
        "{\"schemaVersion\":\"1\",\"targetId\":\"delayload-guard\",\"limits\":{},\"providerId\":\"windows-native-file-v1\","
        "\"roots\":[{\"rootId\":\"root\",\"resourceDomain\":\"database\",\"uriRoot\":\"datafile://database\",\"nativePath\":"
        + jsonQuote(hostRoot) + "}],\"initialization\":{\"mode\":\"new_volatile_epoch\"},"
        "\"databaseMappings\":[{\"logicalDatabaseId\":\"main\",\"resourceDomain\":\"database\",\"rootId\":\"root\","
        "\"uri\":" + jsonQuote(kUri) + ",\"accessMode\":\"READ_WRITE\",\"backend\":\"mariadb\","
        "\"mariadb\":{\"host\":\"127.0.0.1\",\"port\":\"1\",\"database\":\"guard_db\",\"user\":\"guard_user\","
        + jsonQuote(pwdKey) + ":\"guard_placeholder\",\"charset\":\"utf8mb4\"},"
        "\"schemaVersion\":\"1\",\"catalog\":" + catalog + "}]}";

    Token authority{}, owner{}, grant{};
    uint64_t len = 0U;
    uint64_t generation = 0U;
    ofsn_context_t* context = nullptr;

    requireOk(api.authorityCreate(bytesOf(cfg), cfg.size(), authority.data(), authority.size(), &len), "authorityCreate");
    std::array<uint8_t, 4096> buf{};
    requireOk(api.policyQuery(authority.data(), 32U, buf.data(), buf.size(), &len), "policyQuery");
    const std::string stateStr(reinterpret_cast<char*>(buf.data()), static_cast<std::size_t>(len));
    const std::string epoch = readField(stateStr, "policyEpoch");
    const std::string manager = readField(stateStr, "managerEpoch");
    const uint64_t now = wallNowMs();
    const std::string principal =
        "\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"app\","
        "\"subjectId\":\"delayload-subject\",\"tenantId\":null";
    const std::string groupId = "33333333-3333-3333-3333-333333333333";
    const std::string snapshot =
        "{\"schemaVersion\":\"1\",\"targetId\":\"delayload-guard\",\"policyEpoch\":" + jsonQuote(epoch)
        + ",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":" + jsonQuote(compatId)
        + "},\"groups\":[{\"id\":" + jsonQuote(groupId)
        + ",\"revision\":\"1\",\"displayName\":\"g\",\"description\":\"\",\"actions\":" + kActions
        + "}],\"bindings\":[{\"id\":\"44444444-4444-4444-4444-444444444444\",\"revision\":\"1\",\"principal\":{"
        + principal + ",\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}},\"groupId\":" + jsonQuote(groupId)
        + ",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"database\",\"rootId\":\"root\",\"uri\":"
        + jsonQuote(kUri) + ",\"scopeKind\":\"exact\"},\"effect\":\"allow\",\"validUntilMs\":"
        + jsonQuote(std::to_string(now + 300000ULL)) + "}],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
    const std::string pub =
        "{\"schemaVersion\":\"1\",\"targetId\":\"delayload-guard\",\"policyEpoch\":" + jsonQuote(epoch)
        + ",\"managerEpoch\":" + jsonQuote(manager)
        + ",\"candidateId\":\"66666666-6666-6666-6666-666666666666\",\"operationId\":" + jsonQuote(manager + ":1")
        + ",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":" + snapshot + "}";
    requireOk(api.policyPublish(authority.data(), 32U, bytesOf(pub), pub.size(), buf.data(), buf.size(), &len), "policyPublish");

    const std::string identity =
        "{\"schemaVersion\":\"1\",\"principal\":{" + principal
        + ",\"sessionId\":\"session\",\"authenticatedAtMs\":" + jsonQuote(std::to_string(now - 100ULL))
        + ",\"validUntilMs\":" + jsonQuote(std::to_string(now + 300000ULL))
        + "},\"resourceDomain\":\"database\",\"maximumContexts\":\"4\"}";
    requireOk(api.ownerCreate(authority.data(), 32U, bytesOf(identity), identity.size(), owner.data(), 32U, &len), "ownerCreate");
    requireOk(api.grantIssue(authority.data(), 32U, owner.data(), 32U, kUri.data(), kUri.size(),
        OFSN_GRANT_SCOPE_EXACT, bytesOf(kActions), kActions.size(), now + 60000ULL,
        grant.data(), 32U, &len, &generation), "grantIssue");
    requireOk(api.contextBind(authority.data(), 32U, owner.data(), 32U, grant.data(), 32U, generation, &context), "contextBind");

    const std::string openOpts = "null";
    const OpenInvokeOutcome outcome = invokeMariaDbOpenWithSeh(
        &api, context, "main", 4U, bytesOf(openOpts), openOpts.size());

    if (outcome.session != nullptr) {
      (void)api.sessionDispose(outcome.session);
    }
    (void)api.contextDestroy(owner.data(), 32U, &context);
    (void)api.ownerShutdown(owner.data(), 32U);
    (void)api.authorityShutdown(authority.data(), 32U);

    HMODULE loadedMaria = ::GetModuleHandleW(L"libmariadb.dll");
    if (mode == "missing") {
      if (!outcome.caughtDelayLoadModNotFound) {
        throw std::runtime_error(
            "missing 模式下未触发 VcppException(ERROR_MOD_NOT_FOUND)，openStatus="
            + std::to_string(outcome.openStatus) + " takeStatus=" + std::to_string(outcome.takeStatus));
      }
      if (loadedMaria != nullptr) {
        throw std::runtime_error("missing 模式下 libmariadb.dll 竟被加载入进程");
      }
      std::printf("MARIADB_DELAYLOAD_BLOCKED_SEH=0x%08lX\n", static_cast<unsigned long>(outcome.sehCode));
      return 0;
    }
    if (mode == "sibling") {
      if (outcome.caughtDelayLoadModNotFound) {
        throw std::runtime_error("sibling 模式下同级真 libmariadb.dll 未被加载");
      }
      if (loadedMaria == nullptr) {
        throw std::runtime_error("sibling 模式下 GetModuleHandleW(libmariadb.dll) 为空");
      }
      std::vector<wchar_t> modPath(1024U, L'\0');
      const DWORD n = ::GetModuleFileNameW(loadedMaria, modPath.data(), static_cast<DWORD>(modPath.size()));
      const std::string loadedUtf8 = wideToUtf8(std::wstring_view(modPath.data(), n));
      std::printf("MARIADB_DELAYLOAD_SIBLING_LOADED=%s\n", loadedUtf8.c_str());
      return 0;
    }
    throw std::runtime_error("未知 mode：" + mode);
  } catch (const std::exception& ex) {
    std::fprintf(stderr, "mariadb_delayload_guard_probe 失败：%s\n", ex.what());
    return 1;
  }
}

#endif
