#include "filesystem_io_core.h"
#if defined(OFSL_INTEGRATION_LIFECYCLE)
#include "FilesystemIo.hpp"
#include "ofsn_filesystem_io.h"
#endif

#include <cassert>
#include <chrono>
#include <cstdio>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <string>
#include <vector>

#if defined(OFSL_FILESYSTEM_TRUSTED_COVERAGE)
int ofslFilesystemTrustedCoverageVectors(int argc, char** argv);
#endif

namespace {

using ofsl::filesystem_io::AlreadyExists;
using ofsl::filesystem_io::CopyRequest;
using ofsl::filesystem_io::DirectoryEntry;
using ofsl::filesystem_io::FilesystemCore;
using ofsl::filesystem_io::MoveOptions;
using ofsl::filesystem_io::MoveRequest;
using ofsl::filesystem_io::NotFound;
using ofsl::filesystem_io::OpenFileRequest;
using ofsl::filesystem_io::PathRequest;
using ofsl::filesystem_io::ReadFileOptions;
using ofsl::filesystem_io::ReadFileRequest;
using ofsl::filesystem_io::WriteFileRequest;

std::vector<std::uint8_t> bytes(const std::string& value) {
  return std::vector<std::uint8_t>(value.begin(), value.end());
}

std::filesystem::path createProbeWorkDirectory(
    const std::filesystem::path& parent, const std::string& token) {
  std::filesystem::create_directories(parent);
  for (unsigned attempt = 0; attempt < 128; ++attempt) {
    const auto candidate = parent /
        ("release-filesystem-coverage-cpp-" + token + "-" + std::to_string(attempt));
    std::error_code error;
    if (std::filesystem::create_directory(candidate, error)) return candidate;
    if (error && error != std::errc::file_exists) {
      throw std::filesystem::filesystem_error("无法创建探针独占目录", candidate, error);
    }
  }
  throw std::runtime_error("探针独占目录碰撞次数超限");
}

void setProviderRoot(const std::string& value) {
#if defined(_WIN32)
  _putenv_s("OFSL_FILESYSTEM_PROVIDER_ROOT", value.c_str());
#else
  setenv("OFSL_FILESYSTEM_PROVIDER_ROOT", value.c_str(), 1);
#endif
}

template <typename Call>
void expectInvalid(Call&& call) {
  bool caught = false;
  try {
    call();
  } catch (const std::invalid_argument&) {
    caught = true;
  }
  assert(caught);
}

template <typename Call>
void expectNotFound(Call&& call) {
  bool caught = false;
  try {
    call();
  } catch (const NotFound&) {
    caught = true;
  }
  assert(caught);
}

template <typename Call>
void expectAlreadyExists(Call&& call) {
  bool caught = false;
  try {
    call();
  } catch (const AlreadyExists&) {
    caught = true;
  }
  assert(caught);
}

bool containsEntry(
    const std::vector<DirectoryEntry>& entries,
    const std::string& name,
    const std::string& kind = {}) {
  for (const auto& entry : entries) {
    if (entry.name == name && (kind.empty() || entry.kind == kind)) return true;
  }
  return false;
}

#if defined(OFSL_INTEGRATION_LIFECYCLE)
ofsn_context_t* createLifecycleContext() {
  const char permissions[] =
      "[\"filesystem.grant_valid\",\"filesystem.read\",\"filesystem.write\",\"filesystem.close\","
      "\"filesystem.scheme.datafile\",\"filesystem.grant.datafile.read:datafile://coverage\","
      "\"filesystem.grant.datafile.write:datafile://coverage\","
      "\"filesystem.grant.datafile.read:datafile://coverage/lifecycle.txt\","
      "\"filesystem.grant.datafile.write:datafile://coverage/lifecycle.txt\"]";
  ofsn_context_t* context = nullptr;
  assert(ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permissions), sizeof(permissions) - 1, &context) == OFSN_OK);
  return context;
}

void runResourceLifecycleSanitizerChecks() {
  auto* auth = createLifecycleContext();
  const auto writeRequest = bytes(R"({"content":"bGlmZWN5Y2xl","uri":"datafile://coverage/lifecycle.txt"})");
  std::uint64_t outLength = 0;
  assert(ofsn_file_contents_write(
      auth, writeRequest.data(), writeRequest.size(), nullptr, 0, &outLength) == OFSN_OK);
  std::uint8_t emptyOutput = 0;
  assert(ofsn_file_contents_write(
      auth, writeRequest.data(), writeRequest.size(), &emptyOutput, 0, &outLength) == OFSN_OK);

  assert(ofsn_file_close(nullptr) == OFSN_ERR_NOT_INITIALIZED);
  const auto openRequest = bytes(R"({"uri":"datafile://coverage/lifecycle.txt"})");

  ofsn_file_t* single = nullptr;
  assert(ofsn_file_open(auth, openRequest.data(), openRequest.size(), &single) == OFSN_OK);
  assert(ofsn_file_close(single) == OFSN_OK);
  assert(ofsn_file_close(single) == OFSN_ERR_NOT_INITIALIZED);

  ofsn_file_t* many[3] = {nullptr, nullptr, nullptr};
  for (auto*& item : many) {
    assert(ofsn_file_open(auth, openRequest.data(), openRequest.size(), &item) == OFSN_OK);
  }
  for (auto* item : many) assert(ofsn_file_close(item) == OFSN_OK);

  {
    const openfsn::OfslContext context(auth);
    const openfsn::filesystem_io::file::WriteRequest sdkWriteRequest{
        "datafile://coverage/lifecycle.txt",
        openfsn::Bytes::fromSpan(openfsn::ByteSpan(openfsn::StringView("lifecycle")))};
    const openfsn::filesystem_io::file::OpenRequest sdkOpenRequest{
        "datafile://coverage/lifecycle.txt"};
    assert(openfsn::filesystem_io::File::writeAll(context, sdkWriteRequest).ok());
    auto opened = openfsn::filesystem_io::File::open(context, sdkOpenRequest);
    assert(opened.ok());
    auto resource = std::move(opened.value());
    assert(openfsn::filesystem_io::File::close(resource).ok());
    const auto repeatedClose = openfsn::filesystem_io::File::close(resource);
    assert(!repeatedClose.ok() && repeatedClose.code() == OFSN_ERR_NOT_INITIALIZED);
  }

  {
    const openfsn::OfslContext context(auth);
    auto opened = openfsn::filesystem_io::File::open(
        context, openfsn::filesystem_io::file::OpenRequest{"datafile://coverage/lifecycle.txt"});
    assert(opened.ok());
    auto explicitResource = std::move(opened.value());
    const auto readRes = openfsn::filesystem_io::File::read(context, explicitResource, 4);
    assert(readRes.ok() && readRes.value().size() == 4);
    assert(openfsn::filesystem_io::File::close(explicitResource).ok());
  }

  assert(ofsn_context_destroy(auth) == OFSN_OK);
  std::fputs(
      "[filesystem-lifecycle-v2] c-abi=null/1/N sdk-close-repeat=not-initialized sdk-explicit-close=ok\n",
      stderr);
}
#endif

}  // namespace

int main() {
#if defined(OFSL_INTEGRATION_LIFECYCLE)
  runResourceLifecycleSanitizerChecks();
#endif
  FilesystemCore fs;
  const auto repoTemp = createProbeWorkDirectory(
      std::filesystem::current_path() / "temp",
      std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
  std::fprintf(stderr, "[filesystem-probe-owned-directory] %s\n", repoTemp.string().c_str());
  std::filesystem::create_directories(repoTemp / "provider");
  std::filesystem::create_directories(repoTemp / "provider" / "nested");
  std::ofstream(repoTemp / "provider" / "seed.txt") << "filesystem coverage seed";
  std::ofstream(repoTemp / "provider" / "nested" / "child.txt") << "child";
  setProviderRoot("");
  expectInvalid([&] { fs.readFile(ReadFileRequest{"osfile://provider-smoke/seed.txt", ReadFileOptions{"bytes"}}); });
  setProviderRoot(std::filesystem::current_path().string());
  expectInvalid([&] { fs.readFile(ReadFileRequest{"osfile://provider-smoke/seed.txt", ReadFileOptions{"bytes"}}); });
  setProviderRoot((repoTemp / "missing-provider").string());
  expectInvalid([&] { fs.readFile(ReadFileRequest{"osfile://provider-smoke/seed.txt", ReadFileOptions{"bytes"}}); });
  setProviderRoot((repoTemp / "provider").string());

  const std::vector<std::string> invalidUris = {
    "", "miniapp://outside/file", "file://outside/file", "datafile://", "datafile:///leading",
    "datafile://trailing/", "datafile://double//slash", "datafile://query/file?x",
    "datafile://fragment/file#x", "datafile://drive/C:", "datafile://percent/%2e",
    "datafile://dot/./file", "datafile://reserved/CON.txt", "datafile://backslash/\\file",
  };
  for (const auto& uri : invalidUris) {
    expectInvalid([&] { fs.readFile(ReadFileRequest{uri, ReadFileOptions{"bytes"}}); });
  }
#if !defined(OFSL_SANITIZER_WASM)
  const auto seed = fs.readFile(ReadFileRequest{"osfile://provider-smoke/seed.txt", ReadFileOptions{"bytes"}});
  assert(std::string(seed.begin(), seed.end()) == "filesystem coverage seed");
  fs.writeFile(WriteFileRequest{"osfile://provider-smoke/coverage.txt", bytes("coverage payload")});
  const auto providerValue = fs.readFile(
      ReadFileRequest{"osfile://provider-smoke/coverage.txt", ReadFileOptions{"bytes"}});
  assert(std::string(providerValue.begin(), providerValue.end()) == "coverage payload");
  const auto listed = fs.listDirectory(PathRequest{"osfile://provider-smoke"});
  assert(containsEntry(listed, "coverage.txt", "file"));
  assert(containsEntry(listed, "nested", "directory"));
  const auto providerStat = fs.stat(PathRequest{"osfile://provider-smoke/coverage.txt"});
  assert(providerStat.kind == "file");
  assert(providerStat.size == 16);
  assert(fs.exists(PathRequest{"osfile://provider-smoke/coverage.txt"}));
  assert(!fs.exists(PathRequest{"osfile://provider-smoke/missing.txt"}));
  expectInvalid([&] { fs.stat(PathRequest{"osfile://provider-smoke"}); });
  expectInvalid([&] { fs.listDirectory(PathRequest{"osfile://provider-smoke/coverage.txt"}); });
  expectNotFound([&] { fs.open(OpenFileRequest{"osfile://provider-smoke/missing.txt"}); });
  expectInvalid([&] { fs.open(OpenFileRequest{"osfile://provider-smoke"}); });
  const auto providerHandle = fs.open(OpenFileRequest{"osfile://provider-smoke/coverage.txt"});
  assert(fs.read(providerHandle, 64).size() == 16);
  fs.close(providerHandle);
  fs.copy(CopyRequest{
      "osfile://provider-smoke/coverage.txt", "osfile://provider-smoke/copy.txt", true});
  expectAlreadyExists([&] { fs.copy(CopyRequest{
      "osfile://provider-smoke/coverage.txt", "osfile://provider-smoke/copy.txt", false}); });
  expectInvalid([&] { fs.copy(CopyRequest{
      "osfile://provider-smoke/coverage.txt", "osfile://provider-smoke", true}); });
  fs.move(MoveRequest{
      "osfile://provider-smoke/copy.txt", "osfile://provider-smoke/moved.txt", MoveOptions{false}});
  fs.remove(PathRequest{"osfile://provider-smoke/moved.txt"});
  expectNotFound([&] { fs.remove(PathRequest{"osfile://provider-smoke/missing.txt"}); });
  expectInvalid([&] { fs.remove(PathRequest{"osfile://provider-smoke/nested"}); });
#endif

  expectInvalid([&] { fs.readFile(ReadFileRequest{
      "datafile://coverage/../escape.txt", ReadFileOptions{"bytes"}}); });
  expectNotFound([&] { fs.readFile(ReadFileRequest{
      "datafile://coverage/missing.txt", ReadFileOptions{"bytes"}}); });

  fs.writeFile(WriteFileRequest{"datafile://coverage/handle.txt", bytes("handle payload")});
  fs.writeFile(WriteFileRequest{"datafile://coverage/empty.txt", {}});
  fs.writeFile(WriteFileRequest{"datafile://coverage/one.txt", bytes("a")});
  fs.writeFile(WriteFileRequest{"datafile://coverage/two.txt", bytes("ab")});
  fs.writeFile(WriteFileRequest{"appfile://coverage/app.txt", bytes("app")});
  assert(fs.exists(PathRequest{"appfile://coverage/app.txt"}));
  const auto inMemoryList = fs.listDirectory(PathRequest{"datafile://coverage"});
  assert(containsEntry(inMemoryList, "handle.txt", "file"));
  const auto inMemoryStat = fs.stat(PathRequest{"datafile://coverage/handle.txt"});
  assert(inMemoryStat.kind == "file");
  assert(inMemoryStat.size == 14);
  assert(!fs.exists(PathRequest{"datafile://coverage/missing.txt"}));
  expectNotFound([&] { fs.stat(PathRequest{"datafile://coverage/missing.txt"}); });
  expectNotFound([&] { fs.listDirectory(PathRequest{"datafile://empty"}); });
  fs.writeFile(WriteFileRequest{"datafile://coverage/nested/child.txt", bytes("child")});
  const auto nestedList = fs.listDirectory(PathRequest{"datafile://coverage"});
  assert(containsEntry(nestedList, "nested", "directory"));

  fs.copy(CopyRequest{
      "datafile://coverage/handle.txt", "datafile://coverage/copy.txt", false});
  expectAlreadyExists([&] { fs.copy(CopyRequest{
      "datafile://coverage/handle.txt", "datafile://coverage/copy.txt", false}); });
  fs.copy(CopyRequest{"datafile://coverage/one.txt", "datafile://coverage/copy.txt", true});
  expectNotFound([&] { fs.copy(CopyRequest{
      "datafile://coverage/missing.txt", "datafile://coverage/target.txt", false}); });
  expectInvalid([&] { fs.copy(CopyRequest{
      "datafile://coverage/one.txt", "osfile://unmapped/target.txt", false}); });

  expectInvalid([&] { fs.move(MoveRequest{
      "datafile://coverage/two.txt", "appfile://coverage/two.txt", MoveOptions{false}}); });
  fs.move(MoveRequest{
      "datafile://coverage/two.txt", "appfile://coverage/two.txt", MoveOptions{true}});
  assert(!fs.exists(PathRequest{"datafile://coverage/two.txt"}));
  assert(fs.exists(PathRequest{"appfile://coverage/two.txt"}));
  expectNotFound([&] { fs.move(MoveRequest{
      "datafile://coverage/missing.txt", "datafile://coverage/other.txt", MoveOptions{false}}); });
  const auto handle = fs.open(OpenFileRequest{"datafile://coverage/handle.txt"});
  const auto handleValue = fs.read(handle, 6);
  assert(std::string(handleValue.begin(), handleValue.end()) == "handle");
  fs.close(handle);
  expectInvalid([&] { fs.read(handle, 6); });
  expectInvalid([&] { fs.read(0, 1); });
  expectInvalid([&] { fs.read(handle, -1); });
  expectInvalid([&] { fs.close(handle); });
#if defined(OFSL_FILESYSTEM_TRUSTED_COVERAGE)
  auto trustedRoot = (repoTemp / "trusted-sync").string();
  std::string catalog = OFSL_FILESYSTEM_COVERAGE_CATALOG;
  char program[] = "filesystem-trusted-coverage";
  char* arguments[] = {program, trustedRoot.data(), catalog.data()};
  assert(ofslFilesystemTrustedCoverageVectors(3, arguments) == 0);
#endif
  std::filesystem::remove_all(repoTemp);
  return 0;
}
