// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
// 宿主静态托管根目录注册与路径穿越/符号链接/重解析点安全读取实现（不向小程序暴露 OS 路径）。
#pragma once

namespace {

[[nodiscard]] std::filesystem::path utf8FilesystemPath(std::string_view text) {
  const auto* begin = reinterpret_cast<const char8_t*>(text.data());
  return std::filesystem::path(std::u8string_view(begin, text.size()));
}

[[nodiscard]] std::string filesystemPathUtf8(const std::filesystem::path& value) {
  const auto u8 = value.u8string();
  return std::string(reinterpret_cast<const char*>(u8.data()), u8.size());
}

void validateHostStaticProfileId(std::string_view profileId) {
  if (profileId.empty() || profileId.size() > 128U || profileId == "." || profileId == "..") {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态托管 profileId 非法");
  }
  for (const unsigned char ch : profileId) {
    const bool valid = std::isalnum(ch) != 0 || ch == '.' || ch == '_' || ch == '-';
    if (!valid) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态托管 profileId 含非法字符");
    }
  }
}

[[nodiscard]] std::vector<std::string> splitValidatedStaticRequestPath(std::string_view requestPath) {
  if (requestPath.empty() || requestPath.size() > 1024U || !requestPath.starts_with('/')) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源逻辑路径非法");
  }
  if (requestPath.find("..") != std::string_view::npos
      || requestPath.find_first_of("\\%?#:\r\n") != std::string_view::npos
      || requestPath.find('\0') != std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源逻辑路径含禁止字符");
  }
  std::vector<std::string> segments;
  std::size_t offset = 1U;
  while (offset < requestPath.size()) {
    const auto slash = requestPath.find('/', offset);
    const auto segment = requestPath.substr(
        offset, slash == std::string_view::npos ? std::string_view::npos : slash - offset);
    if (segment.empty() || segment == "." || segment == "..") {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源逻辑路径段非法");
    }
    segments.emplace_back(segment);
    if (slash == std::string_view::npos) break;
    offset = slash + 1U;
    if (offset == requestPath.size()) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源逻辑路径不得以目录斜杠结尾");
    }
  }
  if (segments.empty()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源逻辑路径不能为空");
  }
  return segments;
}

void assertPathNotSymlinkOrReparse(const std::filesystem::path& target) {
  std::error_code ec;
  const auto status = std::filesystem::symlink_status(target, ec);
  if (ec) {
    if (ec == std::errc::no_such_file_or_directory) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源路径不存在");
    }
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "静态资源路径不可访问");
  }
  if (std::filesystem::is_symlink(status)) {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "静态托管拒绝符号链接");
  }
#if defined(_WIN32)
  const DWORD attributes = GetFileAttributesW(target.c_str());
  if (attributes == INVALID_FILE_ATTRIBUTES) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源属性不可访问");
  }
  if ((attributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0U) {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "静态托管拒绝重解析点或 Junction");
  }
#endif
}

struct HostStaticProfileRegistry final {
  std::mutex mutex;
  std::unordered_map<std::string, std::string> roots;
};

[[nodiscard]] HostStaticProfileRegistry& hostStaticProfileRegistry() {
  static HostStaticProfileRegistry registry;
  return registry;
}

}  // namespace

std::string canonicalizeHostStaticProfileRoot(std::string_view rootDirectory) {
  if (rootDirectory.empty() || rootDirectory.find('\0') != std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态托管根目录不能为空");
  }
  const auto rawPath = utf8FilesystemPath(rootDirectory);
  assertPathNotSymlinkOrReparse(rawPath);
  std::error_code ec;
  const auto status = std::filesystem::symlink_status(rawPath, ec);
  if (ec || !std::filesystem::is_directory(status)) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态托管根目录必须是有效目录");
  }
  const auto canonicalRoot = std::filesystem::canonical(rawPath, ec);
  if (ec) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态托管根目录规范化失败");
  }
  assertPathNotSymlinkOrReparse(canonicalRoot);
  return filesystemPathUtf8(canonicalRoot);
}

void registerHostStaticProfileRoot(std::string profileId, std::string rootDirectory) {
  validateHostStaticProfileId(profileId);
  auto canonicalRoot = canonicalizeHostStaticProfileRoot(rootDirectory);
  auto& registry = hostStaticProfileRegistry();
  std::lock_guard lock(registry.mutex);
  registry.roots.insert_or_assign(std::move(profileId), std::move(canonicalRoot));
}

void unregisterHostStaticProfileRoot(std::string_view profileId) noexcept {
  auto& registry = hostStaticProfileRegistry();
  std::lock_guard lock(registry.mutex);
  const auto found = registry.roots.find(std::string(profileId));
  if (found != registry.roots.end()) registry.roots.erase(found);
}

ServerProviderStaticAsset readStaticProfileAssetFromRoot(
    std::string_view canonicalRoot,
    std::string_view requestPath,
    std::size_t maxBytes) {
  if (canonicalRoot.empty() || canonicalRoot.find('\0') != std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态托管根目录无效");
  }
  const auto segments = splitValidatedStaticRequestPath(requestPath);
  const auto rootPath = utf8FilesystemPath(canonicalRoot);
  assertPathNotSymlinkOrReparse(rootPath);
  std::error_code ec;
  if (!std::filesystem::is_directory(std::filesystem::symlink_status(rootPath, ec)) || ec) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态托管根目录无效");
  }
  auto current = rootPath;
  for (const auto& segment : segments) {
    current /= utf8FilesystemPath(segment);
    assertPathNotSymlinkOrReparse(current);
  }
  const auto fileStatus = std::filesystem::symlink_status(current, ec);
  if (ec || !std::filesystem::is_regular_file(fileStatus)) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源不是普通文件");
  }
  const auto canonicalFile = std::filesystem::canonical(current, ec);
  if (ec) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源路径规范化失败");
  }
  assertPathNotSymlinkOrReparse(canonicalFile);
  const auto relative = canonicalFile.lexically_relative(rootPath);
  if (relative.empty() || relative == ".") {
    throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "静态资源路径越界");
  }
  for (const auto& part : relative) {
    if (part == "..") {
      throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, "静态资源路径越界");
    }
  }
  const auto fileSize = std::filesystem::file_size(canonicalFile, ec);
  if (ec) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源大小读取失败");
  }
  if (fileSize > static_cast<std::uintmax_t>(maxBytes)) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "静态资源超过 16 MiB 预算");
  }
  std::ifstream input(canonicalFile, std::ios::binary);
  if (!input) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源打开失败");
  }
  ServerProviderStaticAsset asset;
  asset.bytes.resize(static_cast<std::size_t>(fileSize));
  if (!asset.bytes.empty()) {
    input.read(reinterpret_cast<char*>(asset.bytes.data()),
               static_cast<std::streamsize>(asset.bytes.size()));
    if (!input || static_cast<std::size_t>(input.gcount()) != asset.bytes.size()) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "静态资源读取失败");
    }
  }
  return asset;
}

ServerProviderStaticAsset readHostStaticProfileAsset(
    std::string_view profileId,
    std::string_view requestPath,
    std::size_t maxBytes) {
  validateHostStaticProfileId(profileId);
  std::string canonicalRoot;
  {
    auto& registry = hostStaticProfileRegistry();
    std::lock_guard lock(registry.mutex);
    const auto found = registry.roots.find(std::string(profileId));
    if (found == registry.roots.end()) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源 profile 未注册");
    }
    canonicalRoot = found->second;
  }
  return readStaticProfileAssetFromRoot(canonicalRoot, requestPath, maxBytes);
}
