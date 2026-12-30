// storage Native C ABI 驱动与完整加密持久化验收测试（供 matrix runner 与直跑 smoke 共用）。
#include "../../../cpp/c_api/ofsn_storage.h"
#include "../../../tests/framework/native/json_line_driver.h"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace {
namespace jsonline = ofsl::test::jsonline;

constexpr std::string_view kModule = "storage";
constexpr std::string_view kStorageResource = "StorageRef";
using Bytes = std::vector<std::uint8_t>;
using Args = std::map<std::string, jsonline::JsonValue, std::less<>>;

const std::uint8_t* dataOrNull(const Bytes& bytes) {
  return bytes.empty() ? nullptr : bytes.data();
}

void appendBe32(Bytes& out, std::uint32_t value) {
  out.push_back(static_cast<std::uint8_t>((value >> 24U) & 0xFFU));
  out.push_back(static_cast<std::uint8_t>((value >> 16U) & 0xFFU));
  out.push_back(static_cast<std::uint8_t>((value >> 8U) & 0xFFU));
  out.push_back(static_cast<std::uint8_t>(value & 0xFFU));
}

Bytes makeCreatePayload(std::string_view password, std::string_view persistencePath = {}) {
  Bytes payload;
  appendBe32(payload, static_cast<std::uint32_t>(password.size()));
  payload.insert(payload.end(), password.begin(), password.end());
  if (!persistencePath.empty()) {
    appendBe32(payload, static_cast<std::uint32_t>(persistencePath.size()));
    payload.insert(payload.end(), persistencePath.begin(), persistencePath.end());
  }
  return payload;
}

bool containsSubsequence(const Bytes& haystack, std::string_view needle) {
  if (needle.empty() || haystack.size() < needle.size()) return false;
  const auto it = std::search(
      haystack.begin(),
      haystack.end(),
      reinterpret_cast<const std::uint8_t*>(needle.data()),
      reinterpret_cast<const std::uint8_t*>(needle.data() + needle.size()));
  return it != haystack.end();
}

jsonline::Request makeRequest(std::string method, Args args, std::string permission = {}) {
  jsonline::Request request;
  request.method = std::move(method);
  request.args = std::move(args);
  if (!permission.empty()) {
    request.context = jsonline::JsonValue::arrayValue({jsonline::JsonValue::string(std::move(permission))});
  }
  return request;
}

std::string dispatch(const jsonline::Request& request, jsonline::ResourceStore& resources) {
  auto context = jsonline::ContextHandle::fromRequest(request);
  if (context.status() != OFSN_OK) {
    return jsonline::errorResponse(kModule, context.status());
  }

  if (request.method == "create") {
    const auto& payload = jsonline::asBytes(request.arg("payload"));
    ofsn_storage_t* store = nullptr;
    const auto status = ofsn_storage_create(
        context.native(),
        dataOrNull(payload),
        static_cast<std::uint64_t>(payload.size()),
        &store);
    if (status != OFSN_OK) {
      if (store != nullptr) static_cast<void>(ofsn_storage_destroy(store));
      return jsonline::errorResponse(kModule, status);
    }
    const auto token = resources.insert(
        store,
        kStorageResource,
        [](ofsn_storage_t* raw) { return ofsn_storage_destroy(raw); });
    return jsonline::successJson(jsonline::resourceEnvelope(token));
  }

  if (request.method == "set") {
    auto* store = resources.lookup<ofsn_storage_t>(request.arg("store"), kStorageResource);
    const auto& key = jsonline::asBytes(request.arg("key"));
    const auto& value = jsonline::asBytes(request.arg("value"));
    const auto status = ofsn_storage_set(
        context.native(),
        store,
        dataOrNull(key),
        static_cast<std::uint64_t>(key.size()),
        dataOrNull(value),
        static_cast<std::uint64_t>(value.size()));
    if (status != OFSN_OK) return jsonline::errorResponse(kModule, status);
    return jsonline::successJson(jsonline::JsonValue::null());
  }

  if (request.method == "get") {
    auto* store = resources.lookup<ofsn_storage_t>(request.arg("store"), kStorageResource);
    const auto& key = jsonline::asBytes(request.arg("key"));
    const auto result = jsonline::invokeTwoPhase(
        [&](std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) {
          return ofsn_storage_get(
              context.native(),
              store,
              dataOrNull(key),
              static_cast<std::uint64_t>(key.size()),
              output,
              capacity,
              length);
        });
    if (result.contractFailure) {
      return jsonline::errorResponse(kModule, result.status, "C ABI two-phase contract failure");
    }
    if (result.status != OFSN_OK) return jsonline::errorResponse(kModule, result.status);
    return jsonline::successBytes(result.bytes);
  }

  if (request.method == "remove") {
    auto* store = resources.lookup<ofsn_storage_t>(request.arg("store"), kStorageResource);
    const auto& key = jsonline::asBytes(request.arg("key"));
    const auto status = ofsn_storage_remove(
        context.native(),
        store,
        dataOrNull(key),
        static_cast<std::uint64_t>(key.size()));
    if (status != OFSN_OK) return jsonline::errorResponse(kModule, status);
    return jsonline::successJson(jsonline::JsonValue::null());
  }

  if (request.method == "clear") {
    auto* store = resources.lookup<ofsn_storage_t>(request.arg("store"), kStorageResource);
    const auto status = ofsn_storage_clear(context.native(), store);
    if (status != OFSN_OK) return jsonline::errorResponse(kModule, status);
    return jsonline::successJson(jsonline::JsonValue::null());
  }

  if (request.method == "exportSnapshot") {
    auto* store = resources.lookup<ofsn_storage_t>(request.arg("store"), kStorageResource);
    const auto result = jsonline::invokeTwoPhase(
        [&](std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) {
          return ofsn_storage_save(context.native(), store, output, capacity, length);
        });
    if (result.contractFailure) {
      return jsonline::errorResponse(kModule, result.status, "C ABI two-phase contract failure");
    }
    if (result.status != OFSN_OK) return jsonline::errorResponse(kModule, result.status);
    return jsonline::successBytes(result.bytes);
  }

  if (request.method == "importSnapshot") {
    auto* store = resources.lookup<ofsn_storage_t>(request.arg("store"), kStorageResource);
    const auto& snapshot = jsonline::asBytes(request.arg("snapshot"));
    const auto status = ofsn_storage_load(
        context.native(),
        store,
        dataOrNull(snapshot),
        static_cast<std::uint64_t>(snapshot.size()));
    if (status != OFSN_OK) return jsonline::errorResponse(kModule, status);
    return jsonline::successJson(jsonline::JsonValue::null());
  }

  if (request.method == "dispose") {
    auto* store = resources.lookup<ofsn_storage_t>(request.arg("store"), kStorageResource);
    const auto status = ofsn_storage_destroy(store);
    if (status != OFSN_OK) return jsonline::errorResponse(kModule, status);
    resources.consume(request.arg("store"), kStorageResource);
    return jsonline::successJson(jsonline::JsonValue::null());
  }

  return jsonline::errorResponse(kModule, OFSN_ERR_NOT_SUPPORTED, "unsupported matrix method");
}

int runMatrix() {
  jsonline::ResourceStore resources;
  std::string line;
  while (std::getline(std::cin, line)) {
    try {
      jsonline::emitLine(dispatch(jsonline::parseRequest(line), resources));
    } catch (...) {
      jsonline::emitLine(jsonline::errorFromCurrentException(kModule));
    }
  }
  return 0;
}

bool isSuccessResponse(const std::string& response) {
  const auto document = jsonline::Parser(response).parseDocument();
  return jsonline::asBool(jsonline::requireField(document, "ok"));
}

int errorCodeOf(const std::string& response) {
  const auto document = jsonline::Parser(response).parseDocument();
  if (jsonline::asBool(jsonline::requireField(document, "ok"))) return 0;
  const auto& errorObj = jsonline::requireField(document, "error");
  return static_cast<int>(jsonline::asDouble(jsonline::requireField(errorObj, "code")));
}

Bytes decodeHexString(const std::string& hex) {
  auto nibble = [](char c) -> int {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  };
  Bytes out;
  if (hex.size() % 2 != 0) return out;
  out.reserve(hex.size() / 2);
  for (std::size_t i = 0; i < hex.size(); i += 2) {
    const int hi = nibble(hex[i]);
    const int lo = nibble(hex[i + 1]);
    if (hi < 0 || lo < 0) return {};
    out.push_back(static_cast<std::uint8_t>((hi << 4) | lo));
  }
  return out;
}

Bytes bytesOf(const std::string& response) {
  const auto document = jsonline::Parser(response).parseDocument();
  if (!jsonline::asBool(jsonline::requireField(document, "ok"))) return {};
  return decodeHexString(jsonline::asString(jsonline::requireField(document, "bytes")));
}

bool failWith(const char* label, const std::string& detail = {}) {
  std::fprintf(stderr, "STORAGE NATIVE CHECK FAILED [%s]: %s\n", label, detail.c_str());
  return false;
}

bool verifyEncryptionAndSnapshot(jsonline::ResourceStore& resources) {
  const auto payloadA = makeCreatePayload("botan-pass-A");
  const auto createdA = dispatch(
      makeRequest("create", Args{{"payload", jsonline::JsonValue::bytes(payloadA)}}, "storage.init"),
      resources);
  if (!isSuccessResponse(createdA)) return failWith("createA", createdA);
  const auto storeA = jsonline::requireField(jsonline::Parser(createdA).parseDocument(), "json");

  const std::string secretKeyStr = "user-session-token-key";
  const std::string secretValStr = "top-secret-bearer-payload-9876543210";
  const Bytes key(secretKeyStr.begin(), secretKeyStr.end());
  const Bytes val(secretValStr.begin(), secretValStr.end());
  if (!isSuccessResponse(dispatch(
          makeRequest("set", Args{
              {"store", storeA},
              {"key", jsonline::JsonValue::bytes(key)},
              {"value", jsonline::JsonValue::bytes(val)},
          }, "storage.secure_set"),
          resources))) {
    return failWith("setA");
  }

  // 验证语义安全：同明文两次导出因随机 salt/nonce 必产生不同密文，且不含明文 key/value。
  const auto snapResp1 = dispatch(makeRequest("exportSnapshot", Args{{"store", storeA}}, "storage.secure_get"), resources);
  const auto snapResp2 = dispatch(makeRequest("exportSnapshot", Args{{"store", storeA}}, "storage.secure_get"), resources);
  if (!isSuccessResponse(snapResp1) || !isSuccessResponse(snapResp2)) return failWith("exportSnapshot");
  const Bytes snap1 = bytesOf(snapResp1);
  const Bytes snap2 = bytesOf(snapResp2);
  if (snap1.size() < 60 || std::memcmp(snap1.data(), "OFSLST2\0", 8) != 0) return failWith("snapHeader");
  if (snap1 == snap2) return failWith("randomNonceSemantics", "two snapshots matched");
  if (containsSubsequence(snap1, secretKeyStr) || containsSubsequence(snap1, secretValStr)) {
    return failWith("plaintextLeak", "snapshot leaked plaintext key or value");
  }

  // 同密码新实例导入恢复。
  const auto createdB = dispatch(
      makeRequest("create", Args{{"payload", jsonline::JsonValue::bytes(payloadA)}}, "storage.init"),
      resources);
  if (!isSuccessResponse(createdB)) return failWith("createB", createdB);
  const auto storeB = jsonline::requireField(jsonline::Parser(createdB).parseDocument(), "json");
  const auto importOk = dispatch(
      makeRequest("importSnapshot", Args{
          {"store", storeB},
          {"snapshot", jsonline::JsonValue::bytes(snap1)},
      }, "storage.secure_set"),
      resources);
  if (!isSuccessResponse(importOk)) return failWith("importOk", importOk);
  const auto gotB = dispatch(
      makeRequest("get", Args{{"store", storeB}, {"key", jsonline::JsonValue::bytes(key)}}, "storage.secure_get"),
      resources);
  if (gotB != jsonline::successBytes(val)) return failWith("getB", gotB);

  // 篡改头部、密文、tag 均必报 -2003 CORRUPT_BLOB，且不破坏原值。
  for (const std::size_t pos : {std::size_t{10}, std::size_t{45}, snap1.size() - 1}) {
    Bytes tampered = snap1;
    tampered[pos] ^= 0x01U;
    const auto badImport = dispatch(
        makeRequest("importSnapshot", Args{
            {"store", storeB},
            {"snapshot", jsonline::JsonValue::bytes(tampered)},
        }, "storage.secure_set"),
        resources);
    if (errorCodeOf(badImport) != OFSN_STORAGE_ERR_CORRUPT_BLOB) {
      return failWith("tamperReject", badImport);
    }
  }
  const auto stillIntact = dispatch(
      makeRequest("get", Args{{"store", storeB}, {"key", jsonline::JsonValue::bytes(key)}}, "storage.secure_get"),
      resources);
  if (stillIntact != jsonline::successBytes(val)) return failWith("atomicPreserveAfterTamper", stillIntact);

  // 错密码导入必报 -2003 CORRUPT_BLOB。
  const auto payloadWrong = makeCreatePayload("wrong-password-B");
  const auto createdWrong = dispatch(
      makeRequest("create", Args{{"payload", jsonline::JsonValue::bytes(payloadWrong)}}, "storage.init"),
      resources);
  if (!isSuccessResponse(createdWrong)) return failWith("createWrong", createdWrong);
  const auto storeWrong = jsonline::requireField(jsonline::Parser(createdWrong).parseDocument(), "json");
  const auto wrongImport = dispatch(
      makeRequest("importSnapshot", Args{
          {"store", storeWrong},
          {"snapshot", jsonline::JsonValue::bytes(snap1)},
      }, "storage.secure_set"),
      resources);
  if (errorCodeOf(wrongImport) != OFSN_STORAGE_ERR_CORRUPT_BLOB) {
    return failWith("wrongPassImport", wrongImport);
  }

  static_cast<void>(dispatch(makeRequest("dispose", Args{{"store", storeA}}), resources));
  static_cast<void>(dispatch(makeRequest("dispose", Args{{"store", storeB}}), resources));
  static_cast<void>(dispatch(makeRequest("dispose", Args{{"store", storeWrong}}), resources));
  return true;
}

bool verifyNativeFilePersistence(jsonline::ResourceStore& resources) {
  namespace fs = std::filesystem;
  const fs::path baseDir = fs::temp_directory_path() / "ofsl-storage-persist-smoke";
  std::error_code ec;
  fs::remove_all(baseDir, ec);
  fs::create_directories(baseDir, ec);
  const fs::path vaultPath = baseDir / "vault.ofslst2";
  const std::string vaultPathUtf8 = vaultPath.u8string().empty()
      ? vaultPath.string()
      : std::string(reinterpret_cast<const char*>(vaultPath.u8string().data()), vaultPath.u8string().size());

  // 路径注入、正斜杠 UNC、设备路径、NTFS ADS、驱动器相对路径与穿越负例必报 -2 INVALID_ARG。
  const std::vector<std::string_view> badPaths = {
      "../escape.bin",
      "\\\\?\\C:\\vault.bin",
      "//server/share/vault.bin",
      "//?/C:/vault.bin",
      "/\\server/share/vault.bin",
      "\\/server/share/vault.bin",
      "\\??\\C:\\vault.bin",
      "bad\npath.bin",
#if defined(_WIN32)
      "C:rel.bin",
      "vault.bin:ads",
      "\\rootrel.bin",
#endif
  };
  for (const std::string_view badPath : badPaths) {
    const auto badPayload = makeCreatePayload("persist-pass", badPath);
    const auto badResp = dispatch(
        makeRequest("create", Args{{"payload", jsonline::JsonValue::bytes(badPayload)}}, "storage.init"),
        resources);
    if (errorCodeOf(badResp) != OFSN_ERR_INVALID_ARG) {
      fs::remove_all(baseDir, ec);
      return failWith("badPathReject", std::string(badPath) + " -> " + badResp);
    }
  }

  // 创建持久化存储并写入敏感键值。
  const auto persistPayload = makeCreatePayload("persist-pass-123", vaultPathUtf8);
  const auto c1 = dispatch(
      makeRequest("create", Args{{"payload", jsonline::JsonValue::bytes(persistPayload)}}, "storage.init"),
      resources);
  if (!isSuccessResponse(c1)) {
    fs::remove_all(baseDir, ec);
    return failWith("persistCreate1", c1);
  }
  const auto store1 = jsonline::requireField(jsonline::Parser(c1).parseDocument(), "json");
  const std::string kStr = "refresh-token";
  const std::string vStr = "secret-persisted-value-001";
  const Bytes key(kStr.begin(), kStr.end());
  const Bytes val(vStr.begin(), vStr.end());
  if (!isSuccessResponse(dispatch(
          makeRequest("set", Args{
              {"store", store1},
              {"key", jsonline::JsonValue::bytes(key)},
              {"value", jsonline::JsonValue::bytes(val)},
          }, "storage.secure_set"),
          resources))) {
    fs::remove_all(baseDir, ec);
    return failWith("persistSet");
  }
  static_cast<void>(dispatch(makeRequest("dispose", Args{{"store", store1}}), resources));

  // 检查磁盘文件为 OFSLST2 密文且不含明文 key/value。
  Bytes diskBytes;
  {
    std::ifstream ifs(vaultPath, std::ios::binary);
    diskBytes.assign(std::istreambuf_iterator<char>(ifs), std::istreambuf_iterator<char>());
  }
  if (diskBytes.size() < 60 || std::memcmp(diskBytes.data(), "OFSLST2\0", 8) != 0
      || containsSubsequence(diskBytes, kStr) || containsSubsequence(diskBytes, vStr)) {
    fs::remove_all(baseDir, ec);
    return failWith("diskPlaintextCheck");
  }

  // 错密码重开必报 -2003 CORRUPT_BLOB。
  const auto wrongPersist = makeCreatePayload("wrong-persist-pass", vaultPathUtf8);
  const auto cWrong = dispatch(
      makeRequest("create", Args{{"payload", jsonline::JsonValue::bytes(wrongPersist)}}, "storage.init"),
      resources);
  if (errorCodeOf(cWrong) != OFSN_STORAGE_ERR_CORRUPT_BLOB) {
    fs::remove_all(baseDir, ec);
    return failWith("persistWrongPassword", cWrong);
  }

  // 正确密码重开并精确读回。
  const auto c2 = dispatch(
      makeRequest("create", Args{{"payload", jsonline::JsonValue::bytes(persistPayload)}}, "storage.init"),
      resources);
  if (!isSuccessResponse(c2)) {
    fs::remove_all(baseDir, ec);
    return failWith("persistReopen", c2);
  }
  const auto store2 = jsonline::requireField(jsonline::Parser(c2).parseDocument(), "json");
  const auto got2 = dispatch(
      makeRequest("get", Args{{"store", store2}, {"key", jsonline::JsonValue::bytes(key)}}, "storage.secure_get"),
      resources);
  if (got2 != jsonline::successBytes(val)) {
    fs::remove_all(baseDir, ec);
    return failWith("persistReadback", got2);
  }
  static_cast<void>(dispatch(makeRequest("dispose", Args{{"store", store2}}), resources));

  // 篡改磁盘密文 1 字节后重开必报 -2003 CORRUPT_BLOB。
  diskBytes.back() ^= 0xFFU;
  {
    std::ofstream ofs(vaultPath, std::ios::binary | std::ios::trunc);
    ofs.write(reinterpret_cast<const char*>(diskBytes.data()), static_cast<std::streamsize>(diskBytes.size()));
  }
  const auto cTampered = dispatch(
      makeRequest("create", Args{{"payload", jsonline::JsonValue::bytes(persistPayload)}}, "storage.init"),
      resources);
  fs::remove_all(baseDir, ec);
  if (errorCodeOf(cTampered) != OFSN_STORAGE_ERR_CORRUPT_BLOB) {
    return failWith("persistTamperedDisk", cTampered);
  }
  return true;
}

int runNativeSmoke() {
  jsonline::ResourceStore resources;
  const Bytes payload = makeCreatePayload("matrix-smoke");
  const auto created = dispatch(
      makeRequest("create", Args{{"payload", jsonline::JsonValue::bytes(payload)}}, "storage.init"),
      resources);
  const auto createDocument = jsonline::Parser(created).parseDocument();
  if (!jsonline::asBool(jsonline::requireField(createDocument, "ok"))) {
    std::fprintf(stderr, "%s\n", created.c_str());
    return 1;
  }
  const auto store = jsonline::requireField(createDocument, "json");

  const Bytes key{'s', 'm', 'o', 'k', 'e', '-', 'k', 'e', 'y'};
  const Bytes value{'o', 'p', 'e', 'n', 'f', 's', 'n'};
  if (!isSuccessResponse(dispatch(
          makeRequest("set", Args{
              {"store", store},
              {"key", jsonline::JsonValue::bytes(key)},
              {"value", jsonline::JsonValue::bytes(value)},
          }, "storage.secure_set"),
          resources))) {
    return 1;
  }
  if (dispatch(
          makeRequest("get", Args{
              {"store", store},
              {"key", jsonline::JsonValue::bytes(key)},
          }, "storage.secure_get"),
          resources) != jsonline::successBytes(value)) {
    return 1;
  }
  if (!isSuccessResponse(dispatch(
          makeRequest("remove", Args{{"store", store}, {"key", jsonline::JsonValue::bytes(key)}}, "storage.secure_remove"),
          resources))) {
    return 1;
  }
  if (!isSuccessResponse(dispatch(makeRequest("clear", Args{{"store", store}}, "storage.secure_clear"), resources))) {
    return 1;
  }
  if (!isSuccessResponse(dispatch(makeRequest("dispose", Args{{"store", store}}), resources))) {
    return 1;
  }

  if (!verifyEncryptionAndSnapshot(resources)) return 1;
  if (!verifyNativeFilePersistence(resources)) return 1;

  std::puts("ALL STORAGE C ABI, BOTAN AEAD & PERSISTENCE CHECKS PASSED");
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    if (argc == 2 && std::string_view(argv[1]) == "--matrix") return runMatrix();
    if (argc == 1) return runNativeSmoke();
    return 2;
  } catch (const std::exception& ex) {
    std::fprintf(stderr, "STORAGE NATIVE EXCEPTION: %s\n", ex.what());
    return 1;
  } catch (...) {
    std::fprintf(stderr, "STORAGE NATIVE UNKNOWN EXCEPTION\n");
    return 1;
  }
}
