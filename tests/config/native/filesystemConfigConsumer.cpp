#include <Config.hpp>
#include <FilesystemIo.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace {
namespace config = openfsn::config;
namespace filesystem = openfsn::filesystem_io;
using OwnerToken = std::array<std::uint8_t, 32>;

constexpr std::size_t kMaxSourceBytes = 1024U * 1024U;
constexpr std::string_view kPrimaryUri = "datafile://root/config-primary.json";
constexpr std::string_view kDefaultsUri = "datafile://root/config-defaults.json";
constexpr std::string_view kInvalidUri = "datafile://root/config-invalid.json";
constexpr std::string_view kOverBudgetUri = "datafile://root/config-over-budget.json";

void check(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

void writeFile(const std::filesystem::path& path, std::string_view contents) {
  std::ofstream output(path, std::ios::binary | std::ios::trunc);
  check(output.is_open(), "无法创建 Config Native 文件夹具");
  output.write(contents.data(), static_cast<std::streamsize>(contents.size()));
  check(output.good(), "写入 Config Native 文件夹具失败");
}

template <typename Action>
void expectConfigStatus(ofsn_status_t expected, const char* label, Action&& action) {
  try {
    std::forward<Action>(action)();
  } catch (const config::OFSLError& error) {
    check(error.code == expected, label);
    return;
  }
  throw std::runtime_error(label);
}

void checkSnapshot(config::Config& config) {
  check(config.getNumber("service.port") == 8443.0,
        "失败的文件替换改变了旧 port");
  check(config.getString("service.host") == "localhost",
        "失败的文件替换改变了旧 defaults 值");
  check(config.getString("label") == "primary",
        "失败的文件替换改变了旧优先级结果");
}

}  // namespace

namespace ofsl_config_native_consumer {
namespace config = openfsn::config;
namespace filesystem = openfsn::filesystem_io;
using OwnerToken = std::array<std::uint8_t, 32>;

void runAllowedReadAndReplacementCases(
    const filesystem::OfslContext& filesystemContext,
    const OwnerToken& owner,
    config::Config& config,
    const std::filesystem::path& managedRoot) {
  const std::string primary =
      R"({"service":{"port":8443},"label":"primary","region":"\u914d\u7f6e"})";
  const std::string defaults =
      R"({"service":{"host":"localhost"},"label":"fallback"})";
  const std::string invalid = R"({"service":)";
  const std::string overBudget(kMaxSourceBytes + 1U, 'x');
  writeFile(managedRoot / "config-primary.json", primary);
  writeFile(managedRoot / "config-defaults.json", defaults);
  writeFile(managedRoot / "config-invalid.json", invalid);
  writeFile(managedRoot / "config-over-budget.json", overBudget);

  const auto primaryBytes = filesystem::File::readAsync(
      filesystemContext, owner,
      {std::string(kPrimaryUri), 0, std::nullopt});
  const auto defaultsBytes = filesystem::File::readAsync(
      filesystemContext, owner,
      {std::string(kDefaultsUri), 0, std::nullopt});
  check(primaryBytes == std::vector<std::uint8_t>(primary.begin(), primary.end()),
        "File.readAsync 未返回主配置文件的原始 UTF-8 字节");
  check(defaultsBytes == std::vector<std::uint8_t>(defaults.begin(), defaults.end()),
        "File.readAsync 未返回默认配置文件的原始 UTF-8 字节");

  config::ConfigSourcesRequest request;
  request.sources.push_back({"primary", primaryBytes});
  request.sources.push_back({"defaults", defaultsBytes});
  config.replace(std::move(request));

  check(config.getNumber("service.port") == 8443.0,
        "文件配置未按值进入 Config 查询");
  check(config.getString("region") == std::string("\xe9\x85\x8d\xe7\xbd\xae"),
        "文件配置中文 JSON 值解析不符");
  check(config.getString("service.host") == "localhost",
        "低优先级文件配置没有补足缺失键");
  check(config.getString("label") == "primary",
        "文件配置来源优先级不符");

  const auto invalidBytes = filesystem::File::readAsync(
      filesystemContext, owner,
      {std::string(kInvalidUri), 0, std::nullopt});
  config::ConfigSourcesRequest invalidRequest;
  invalidRequest.sources.push_back({"invalid", invalidBytes});
  expectConfigStatus(OFSN_ERR_INVALID_ARG, "非法 JSON 替换未返回 INVALID_ARG", [&] {
    config.replace(std::move(invalidRequest));
  });
  checkSnapshot(config);

  constexpr std::uint64_t kMaxFileReadBytes = 1024ULL * 1024ULL;
  auto overBudgetBytes = filesystem::File::readAsync(
      filesystemContext, owner,
      {std::string(kOverBudgetUri), 0, kMaxFileReadBytes});
  const auto finalByte = filesystem::File::readAsync(
      filesystemContext, owner,
      {std::string(kOverBudgetUri), kMaxFileReadBytes, 1});
  check(overBudgetBytes.size() == kMaxSourceBytes && finalByte.size() == 1U,
        "超限配置文件未通过两次受限 File.readAsync 读取");
  overBudgetBytes.insert(overBudgetBytes.end(), finalByte.begin(), finalByte.end());
  check(overBudgetBytes.size() == kMaxSourceBytes + 1U,
        "分块 File.readAsync 结果长度与 Config 单源预算不符");

  config::ConfigSourcesRequest overBudgetRequest;
  overBudgetRequest.sources.push_back({
      "over-budget", std::move(overBudgetBytes)});
  expectConfigStatus(OFSN_ERR_RESOURCE_EXHAUSTED,
                     "超预算替换未返回 RESOURCE_EXHAUSTED", [&] {
    config.replace(std::move(overBudgetRequest));
  });
  checkSnapshot(config);
}

void runDeniedReadCase(
    const filesystem::OfslContext& filesystemContext,
    const OwnerToken& owner,
    config::Config& config) {
  try {
    static_cast<void>(filesystem::File::readAsync(
        filesystemContext, owner,
        {std::string(kPrimaryUri), 0, std::nullopt}));
  } catch (const filesystem::OFSLError& error) {
    check(error.code == OFSN_ERR_PERMISSION_DENIED,
          "撤权后文件读取错误码不是 PERMISSION_DENIED");
    checkSnapshot(config);
    return;
  }
  throw std::runtime_error("撤权后的 File.readAsync 意外成功");
}

}  // namespace ofsl_config_native_consumer
