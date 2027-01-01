#include <Config.hpp>
#include <FilesystemIo.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>

namespace {
namespace config = openfsn::config;
namespace filesystem = openfsn::filesystem_io;
using OwnerToken = std::array<std::uint8_t, 32>;

constexpr std::size_t kMaxSourceBytes = 1024U * 1024U;
constexpr openfsn::StringView kPrimaryUri("datafile://root/config-primary.json");
constexpr openfsn::StringView kDefaultsUri("datafile://root/config-defaults.json");
constexpr openfsn::StringView kInvalidUri("datafile://root/config-invalid.json");
constexpr openfsn::StringView kOverBudgetUri("datafile://root/config-over-budget.json");

void check(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

openfsn::ByteSpan toByteSpan(std::string_view text) {
  return {reinterpret_cast<const uint8_t*>(text.data()), text.size()};
}

openfsn::ByteSpan ownerSpan(const OwnerToken& owner) {
  return {owner.data(), owner.size()};
}

void writeFile(const std::filesystem::path& path, std::string_view contents) {
  std::ofstream output(path, std::ios::binary | std::ios::trunc);
  check(output.is_open(), "无法创建 Config Native 文件夹具");
  output.write(contents.data(), static_cast<std::streamsize>(contents.size()));
  check(output.good(), "写入 Config Native 文件夹具失败");
}

void checkSnapshot(config::Config& config) {
  const auto portRes = config.getNumber("service.port");
  check(portRes.ok() && portRes.value() == 8443.0,
        "失败的文件替换改变了旧 port");
  const auto hostRes = config.getString("service.host");
  check(hostRes.ok() && hostRes.value() == "localhost",
        "失败的文件替换改变了旧 defaults 值");
  const auto labelRes = config.getString("label");
  check(labelRes.ok() && labelRes.value() == "primary",
        "失败的文件替换改变了旧优先级结果");
}

}  // namespace

namespace ofsl_config_native_consumer {
namespace config = openfsn::config;
namespace filesystem = openfsn::filesystem_io;
using OwnerToken = std::array<std::uint8_t, 32>;

void runAllowedReadAndReplacementCases(
    const openfsn::OfslContext& filesystemContext,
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

  const auto primaryRes = filesystem::File::readAsync(
      filesystemContext, ownerSpan(owner),
      {openfsn::String(kPrimaryUri), 0, openfsn::nullopt});
  const auto defaultsRes = filesystem::File::readAsync(
      filesystemContext, ownerSpan(owner),
      {openfsn::String(kDefaultsUri), 0, openfsn::nullopt});
  check(primaryRes.ok() && primaryRes.value().view() == toByteSpan(primary),
        "File.readAsync 未返回主配置文件的原始 UTF-8 字节");
  check(defaultsRes.ok() && defaultsRes.value().view() == toByteSpan(defaults),
        "File.readAsync 未返回默认配置文件的原始 UTF-8 字节");

  config::ConfigSourcesRequest request;
  check(request.sources.push({openfsn::String("primary"), primaryRes.value()}), "append primary source");
  check(request.sources.push({openfsn::String("defaults"), defaultsRes.value()}), "append defaults source");
  check(config.replace(request).ok(), "Config.replace 失败");

  const auto portRes = config.getNumber("service.port");
  check(portRes.ok() && portRes.value() == 8443.0,
        "文件配置未按值进入 Config 查询");
  const auto regionRes = config.getString("region");
  check(regionRes.ok() && regionRes.value() == "\xe9\x85\x8d\xe7\xbd\xae",
        "文件配置中文 JSON 值解析不符");
  const auto hostRes = config.getString("service.host");
  check(hostRes.ok() && hostRes.value() == "localhost",
        "低优先级文件配置没有补足缺失键");
  const auto labelRes = config.getString("label");
  check(labelRes.ok() && labelRes.value() == "primary",
        "文件配置来源优先级不符");

  const auto invalidBytesRes = filesystem::File::readAsync(
      filesystemContext, ownerSpan(owner),
      {openfsn::String(kInvalidUri), 0, openfsn::nullopt});
  check(invalidBytesRes.ok(), "读取 invalid JSON 夹具失败");
  config::ConfigSourcesRequest invalidRequest;
  check(invalidRequest.sources.push({openfsn::String("invalid"), invalidBytesRes.value()}), "append invalid source");
  const auto invalidReplace = config.replace(invalidRequest);
  check(!invalidReplace.ok() && invalidReplace.code() == OFSN_ERR_INVALID_ARG,
        "非法 JSON 替换未返回 INVALID_ARG");
  checkSnapshot(config);

  constexpr std::uint64_t kMaxFileReadBytes = 1024ULL * 1024ULL;
  auto overBudgetRes = filesystem::File::readAsync(
      filesystemContext, ownerSpan(owner),
      {openfsn::String(kOverBudgetUri), 0, kMaxFileReadBytes});
  const auto finalByteRes = filesystem::File::readAsync(
      filesystemContext, ownerSpan(owner),
      {openfsn::String(kOverBudgetUri), kMaxFileReadBytes, 1});
  check(overBudgetRes.ok() && finalByteRes.ok()
        && overBudgetRes.value().size() == kMaxSourceBytes && finalByteRes.value().size() == 1U,
        "超限配置文件未通过两次受限 File.readAsync 读取");
  auto overBudgetBytes = std::move(overBudgetRes.value());
  check(overBudgetBytes.append(finalByteRes.value().view()), "合并超限配置字节失败");
  check(overBudgetBytes.size() == kMaxSourceBytes + 1U,
        "分块 File.readAsync 结果长度与 Config 单源预算不符");

  config::ConfigSourcesRequest overBudgetRequest;
  check(overBudgetRequest.sources.push({openfsn::String("over-budget"), std::move(overBudgetBytes)}),
        "append over-budget source");
  const auto overReplace = config.replace(overBudgetRequest);
  check(!overReplace.ok() && overReplace.code() == OFSN_ERR_RESOURCE_EXHAUSTED,
        "超预算替换未返回 RESOURCE_EXHAUSTED");
  checkSnapshot(config);
}

void runDeniedReadCase(
    const openfsn::OfslContext& filesystemContext,
    const OwnerToken& owner,
    config::Config& config) {
  const auto denied = filesystem::File::readAsync(
      filesystemContext, ownerSpan(owner),
      {openfsn::String(kPrimaryUri), 0, openfsn::nullopt});
  check(!denied.ok(), "撤权后的 File.readAsync 意外成功");
  check(denied.code() == OFSN_ERR_PERMISSION_DENIED,
        "撤权后文件读取错误码不是 PERMISSION_DENIED");
  checkSnapshot(config);
}

}  // namespace ofsl_config_native_consumer
