#include "filesystem_io_core.h"

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <limits>
#include <new>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <system_error>

namespace ofsl::filesystem_io {
namespace {

constexpr std::string_view kDatafileRoot = "datafile://";
constexpr std::string_view kAppfileRoot = "appfile://";
constexpr std::string_view kOsfileRoot = "osfile://";
constexpr std::string_view kProviderSmokeRoot = "osfile://provider-smoke";

bool hasAllowedFilesystemScheme(std::string_view uri) {
  return uri.rfind(kDatafileRoot, 0) == 0 || uri.rfind(kAppfileRoot, 0) == 0 || uri.rfind(kOsfileRoot, 0) == 0;
}

std::string_view uriPath(std::string_view uri) {
  if (uri.rfind(kDatafileRoot, 0) == 0) return uri.substr(kDatafileRoot.size());
  if (uri.rfind(kAppfileRoot, 0) == 0) return uri.substr(kAppfileRoot.size());
  if (uri.rfind(kOsfileRoot, 0) == 0) return uri.substr(kOsfileRoot.size());
  return {};
}

std::string upperAscii(std::string_view value) {
  std::string out(value);
  std::transform(out.begin(), out.end(), out.begin(), [](unsigned char ch) {
    return static_cast<char>(std::toupper(ch));
  });
  return out;
}

bool isWindowsReservedSegment(std::string_view segment) {
  const auto dot = segment.find('.');
  const auto stem = upperAscii(dot == std::string_view::npos ? segment : segment.substr(0, dot));
  static const std::set<std::string> reserved = {
    "CON", "PRN", "AUX", "NUL",
    "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
  };
  return reserved.find(stem) != reserved.end();
}

void validateControlledUri(std::string_view uri) {
  if (!hasAllowedFilesystemScheme(uri)) {
    throw std::invalid_argument("filesystem URI scheme is not allowed");
  }
  const auto path = uriPath(uri);
  if (path.empty() ||
      path.front() == '/' ||
      path.back() == '/' ||
      path.find("//") != std::string_view::npos ||
      path.find('?') != std::string_view::npos ||
      path.find('#') != std::string_view::npos ||
      path.find(':') != std::string_view::npos ||
      path.find('%') != std::string_view::npos) {
    throw std::invalid_argument("filesystem URI is not canonical");
  }
  if (uri.find("..") != std::string_view::npos ||
      uri.find('\\') != std::string_view::npos ||
      uri.find('\0') != std::string_view::npos) {
    throw std::invalid_argument("filesystem URI is not canonical");
  }
  std::size_t segment_start = 0;
  while (segment_start <= path.size()) {
    const auto segment_end = path.find('/', segment_start);
    const auto segment = path.substr(
        segment_start,
        segment_end == std::string_view::npos ? std::string_view::npos : segment_end - segment_start);
    if (segment == "." || segment == ".." || isWindowsReservedSegment(segment)) {
      throw std::invalid_argument("filesystem URI is not canonical");
    }
    if (segment_end == std::string_view::npos) {
      break;
    }
    segment_start = segment_end + 1;
  }
}

bool isChildOf(std::string_view child, std::string_view parent) {
  if (child.size() <= parent.size() || child.rfind(parent, 0) != 0) {
    return false;
  }
  return parent.back() == '/' || child[parent.size()] == '/';
}

bool isOsfileUri(std::string_view uri) {
  return uri.rfind(kOsfileRoot, 0) == 0;
}

bool isProviderSmokeUri(std::string_view uri) {
  return uri == kProviderSmokeRoot || isChildOf(uri, kProviderSmokeRoot);
}

bool pathWithin(const std::filesystem::path& child, const std::filesystem::path& parent) {
  auto child_it = child.begin();
  auto parent_it = parent.begin();
  for (; parent_it != parent.end(); ++parent_it, ++child_it) {
    if (child_it == child.end() || *child_it != *parent_it) {
      return false;
    }
  }
  return true;
}

bool readProviderRootEnv(const char* name, std::filesystem::path& out);  // 安全读取受控临时根
std::optional<std::filesystem::path> providerPathForUri(std::string_view uri) {
  if (!isProviderSmokeUri(uri)) {
    return std::nullopt;
  }
  std::filesystem::path raw_root;
  constexpr std::string_view kProviderRootEnv = "OFSL_FILESYSTEM_PROVIDER_ROOT";
  if (!readProviderRootEnv(kProviderRootEnv.data(), raw_root)) return std::nullopt;
  // 避免 MSVC /sdl 下 std::getenv 触发 C4996。

  std::error_code ec;
  const auto repo_temp = std::filesystem::weakly_canonical(std::filesystem::current_path(ec) / "temp", ec);
  if (ec) {
    throw std::invalid_argument("filesystem provider root is outside controlled temp");
  }
  const auto provider_root = std::filesystem::weakly_canonical(raw_root, ec);
  if (ec || !pathWithin(provider_root, repo_temp)) {
    throw std::invalid_argument("filesystem provider root is outside controlled temp");
  }
  if (!std::filesystem::exists(provider_root, ec) || ec ||
      !std::filesystem::is_directory(provider_root, ec) || ec) {
    throw std::invalid_argument("filesystem provider root is not an existing directory");
  }

  std::string_view relative = {};
  if (uri.size() > kProviderSmokeRoot.size()) {
    relative = uri.substr(kProviderSmokeRoot.size() + 1);
  }
  if (relative.empty()) {
    return provider_root;
  }
  const auto target = std::filesystem::absolute(provider_root / std::filesystem::path(std::string(relative)), ec).lexically_normal();
  if (ec || !pathWithin(target, provider_root)) {
    throw std::invalid_argument("filesystem provider target escapes controlled root");
  }
  const auto canonical_target = std::filesystem::weakly_canonical(target, ec);
  if (ec || !pathWithin(canonical_target, provider_root)) {
    throw std::invalid_argument("filesystem provider target escapes controlled root");
  }
  return canonical_target;
}

std::vector<std::uint8_t> readProviderFile(const std::filesystem::path& path) {
  std::ifstream file(path, std::ios::binary);
  if (!file) {
    throw NotFound();
  }
  return std::vector<std::uint8_t>(
      std::istreambuf_iterator<char>(file),
      std::istreambuf_iterator<char>());
}

bool providerPathExists(const std::filesystem::path& path) {
  std::error_code ec;
  return std::filesystem::exists(path, ec) && !ec;
}

std::string uriScheme(std::string_view uri) {
  const auto separator = uri.find("://");
  if (separator == std::string_view::npos) {
    return {};
  }
  return std::string(uri.substr(0, separator));
}

std::string providerUriForChild(std::string_view parent, std::string_view name) {
  return std::string(parent) + "/" + std::string(name);
}

void writeProviderFile(const std::filesystem::path& path, const std::vector<std::uint8_t>& content) {
  std::error_code ec;
  std::filesystem::create_directories(path.parent_path(), ec);
  if (ec) {
    throw std::invalid_argument("filesystem provider parent cannot be created");
  }
  std::ofstream file(path, std::ios::binary | std::ios::trunc);
  if (!file) {
    throw std::invalid_argument("filesystem provider file cannot be opened");
  }
  if (!content.empty()) {
    file.write(reinterpret_cast<const char*>(content.data()), static_cast<std::streamsize>(content.size()));
  }
}

}  // namespace

void validateFilesystemUri(std::string_view uri) {
  validateControlledUri(uri);
}

std::atomic<std::uint32_t> FilesystemCore::next_instance_id_{1};

std::uint64_t FilesystemCore::open(const OpenFileRequest& request) {
  const auto& uri = request.uri;
  validateControlledUri(uri);
  if (const auto provider_path = providerPathForUri(uri)) {
    std::error_code ec;
    if (!std::filesystem::exists(*provider_path, ec) || ec) {
      throw NotFound();
    }
    if (!std::filesystem::is_regular_file(*provider_path, ec) || ec) {
      throw std::invalid_argument("filesystem open only supports regular files");
    }
  } else if (isOsfileUri(uri)) {
    throw std::invalid_argument("filesystem provider root is not mapped");
  } else if (files_.find(uri) == files_.end()) {
    throw NotFound();
  }
  const auto handle = (static_cast<std::uint64_t>(instance_id_) << 32U) | next_handle_id_++;
  open_handles_[handle] = uri;
  return handle;
}

std::vector<std::uint8_t> FilesystemCore::read(std::uint64_t handle, std::int64_t length) {
  if (handle == 0 || static_cast<std::uint32_t>(handle >> 32U) != instance_id_) {
    throw std::invalid_argument("filesystem handle belongs to another instance");
  }
  const auto handle_it = open_handles_.find(handle);
  if (handle_it == open_handles_.end()) {
    throw std::invalid_argument("filesystem handle is not open");
  }
  const auto uri = handle_it->second;
  std::vector<std::uint8_t> content;
  if (const auto provider_path = providerPathForUri(uri)) {
    content = readProviderFile(*provider_path);
  } else {
    if (isOsfileUri(uri)) {
      throw std::invalid_argument("filesystem provider root is not mapped");
    }
    const auto file_it = files_.find(uri);
    if (file_it == files_.end()) {
      throw NotFound();
    }
    content = file_it->second;
  }
  if (length < 0) {
    throw std::invalid_argument("filesystem read length must be non-negative");
  }
  if (length >= 0) {
    const auto bounded_length = static_cast<std::size_t>(std::min<std::uint64_t>(static_cast<std::uint64_t>(length), content.size()));
    content.resize(bounded_length);
  }
  return content;
}

void FilesystemCore::close(std::uint64_t handle) {
  if (handle == 0 || static_cast<std::uint32_t>(handle >> 32U) != instance_id_) {
    throw std::invalid_argument("filesystem handle belongs to another instance");
  }
  if (open_handles_.erase(handle) == 0) {
    throw std::invalid_argument("filesystem handle is not open");
  }
}

std::vector<std::uint8_t> FilesystemCore::readFile(const ReadFileRequest& request) {
  const auto& uri = request.uri;
  validateControlledUri(uri);
  if (const auto provider_path = providerPathForUri(uri)) {
    return readProviderFile(*provider_path);
  }
  if (isOsfileUri(uri)) {
    throw std::invalid_argument("filesystem provider root is not mapped");
  }
  const auto found = files_.find(uri);
  if (found == files_.end()) {
    throw NotFound();
  }
  return found->second;
}

std::vector<std::uint8_t> FilesystemCore::writeFile(const WriteFileRequest& request) {
  const auto& uri = request.uri;
  validateControlledUri(uri);
  if (const auto provider_path = providerPathForUri(uri)) {
    writeProviderFile(*provider_path, request.content);
    return {};
  }
  if (isOsfileUri(uri) || hasMemoryDirectory(this, uri.data(), uri.size())) {
    throw std::invalid_argument("filesystem provider root is not mapped");
  }
  files_[uri] = request.content;
  return {};
}

bool FilesystemCore::exists(const PathRequest& request) {
  const auto& uri = request.uri;
  validateControlledUri(uri);
  if (const auto provider_path = providerPathForUri(uri)) {
    std::error_code ec;
    return std::filesystem::exists(*provider_path, ec);
  }
  return files_.find(uri) != files_.end() || hasMemoryDirectory(this, uri.data(), uri.size());
}

FileStat FilesystemCore::stat(const PathRequest& request) {
  const auto& uri = request.uri;
  validateControlledUri(uri);
  if (const auto provider_path = providerPathForUri(uri)) {
    std::error_code ec;
    if (!std::filesystem::exists(*provider_path, ec) || ec) {
      throw NotFound();
    }
    if (!std::filesystem::is_regular_file(*provider_path, ec) || ec) {
      throw std::invalid_argument("filesystem provider stat only supports regular files");
    }
    const auto size = std::filesystem::file_size(*provider_path, ec);
    if (ec) throw std::invalid_argument("filesystem provider stat failed");
    if (size > static_cast<std::uintmax_t>(std::numeric_limits<std::int64_t>::max())) {
      throw std::bad_alloc();
    }
    return FileStat{uri, "file", static_cast<std::int64_t>(size)};
  }
  const auto found = files_.find(uri);
  if (found == files_.end()) {
    if (hasMemoryDirectory(this, uri.data(), uri.size())) return FileStat{uri, "directory", 0};
    throw NotFound();
  }
  if (found->second.size() > static_cast<std::size_t>(std::numeric_limits<std::int64_t>::max())) {
    throw std::bad_alloc();
  }
  return FileStat{uri, "file", static_cast<std::int64_t>(found->second.size())};
}

std::vector<DirectoryEntry> FilesystemCore::listDirectory(const PathRequest& request) {
  const auto& uri = request.uri;
  validateControlledUri(uri);
  if (const auto provider_path = providerPathForUri(uri)) {
    std::error_code ec;
    if (!std::filesystem::exists(*provider_path, ec) || ec) {
      throw NotFound();
    }
    if (!std::filesystem::is_directory(*provider_path, ec) || ec) {
      throw std::invalid_argument("filesystem listDirectory requires a directory");
    }
    std::map<std::string, DirectoryEntry> entries;
    for (const auto& item : std::filesystem::directory_iterator(*provider_path, ec)) {
      if (ec) {
        throw std::invalid_argument("filesystem provider directory listing failed");
      }
      const auto name = item.path().filename().string();
      const auto child_uri = providerUriForChild(uri, name);
      const auto child_path = providerPathForUri(child_uri);
      if (!child_path) {
        throw std::invalid_argument("filesystem provider child is not mapped");
      }
      const auto kind = std::filesystem::is_directory(*child_path, ec) && !ec ? "directory" : "file";
      entries.emplace(name, DirectoryEntry{child_uri, name, kind});
    }
    std::vector<DirectoryEntry> output;
    output.reserve(entries.size());
    for (const auto& entry : entries) {
      output.push_back(entry.second);
    }
    return output;
  }
  std::map<std::string, DirectoryEntry> entries;
  for (const auto& item : files_) {
    if (!isChildOf(item.first, uri)) {
      continue;
    }
    const auto relative = item.first.substr(uri.size() + 1);
    const auto separator = relative.find('/');
    const auto name = relative.substr(0, separator);
    const auto child_uri = std::string(uri) + "/" + name;
    const auto kind = separator == std::string_view::npos ? "file" : "directory";
    entries.emplace(std::string(name), DirectoryEntry{child_uri, std::string(name), kind});
  }
  forEachMemoryChildDirectory(this, uri.data(), uri.size(), [](void* ctx, const char* u, std::size_t ul, const char* n, std::size_t nl) {
    static_cast<decltype(&entries)>(ctx)->emplace(decltype(PathRequest::uri)(n, nl), DirectoryEntry{decltype(PathRequest::uri)(u, ul), decltype(PathRequest::uri)(n, nl), "directory"});
  }, &entries);
  if (entries.empty() && !hasMemoryDirectory(this, uri.data(), uri.size())) {
    throw NotFound();
  }
  std::vector<DirectoryEntry> output;
  output.reserve(entries.size());
  for (const auto& entry : entries) {
    output.push_back(entry.second);
  }
  return output;
}

std::vector<std::uint8_t> FilesystemCore::remove(const PathRequest& request) {
  const auto& uri = request.uri;
  validateControlledUri(uri);
  if (const auto provider_path = providerPathForUri(uri)) {
    std::error_code ec;
    if (!std::filesystem::exists(*provider_path, ec) || ec) {
      throw NotFound();
    }
    if (!std::filesystem::remove(*provider_path, ec) || ec) {
      throw std::invalid_argument("filesystem provider remove failed");
    }
    return {};
  }
  if (isOsfileUri(uri)) {
    throw std::invalid_argument("filesystem provider root is not mapped");
  }
  if (files_.erase(uri) == 0 && !eraseEmptyMemoryDirectory(this, uri.data(), uri.size())) {
    throw NotFound();
  }
  return {};
}

std::vector<std::uint8_t> FilesystemCore::copy(const CopyRequest& request) {
  const auto& source_uri = request.sourceUri;
  const auto& target_uri = request.targetUri;
  validateControlledUri(source_uri);
  validateControlledUri(target_uri);
  const auto source_provider = providerPathForUri(source_uri);
  const auto target_provider = providerPathForUri(target_uri);
  if (isOsfileUri(source_uri) && !source_provider) {
    throw std::invalid_argument("filesystem provider root is not mapped");
  }
  if (isOsfileUri(target_uri) && !target_provider) {
    throw std::invalid_argument("filesystem provider root is not mapped");
  }
  const auto target_exists = target_provider ? providerPathExists(*target_provider) : (files_.find(target_uri) != files_.end() || hasMemoryDirectory(this, target_uri.data(), target_uri.size()));
  if (target_exists && (!request.overwrite || (!target_provider && hasMemoryDirectory(this, target_uri.data(), target_uri.size())))) {
    throw AlreadyExists();
  }
  const auto content = source_provider ? readProviderFile(*source_provider) : [&]() {
    const auto source = files_.find(source_uri);
    if (source == files_.end()) throw NotFound();
    return source->second;
  }();
  if (target_provider) {
    if (std::filesystem::is_directory(*target_provider)) {
      throw std::invalid_argument("filesystem copy target is a directory");
    }
    writeProviderFile(*target_provider, content);
  } else {
    files_[target_uri] = content;
  }
  return {};
}

std::vector<std::uint8_t> FilesystemCore::move(const MoveRequest& request) {
  const auto& source_uri = request.sourceUri;
  const auto& target_uri = request.targetUri;
  validateControlledUri(source_uri);
  validateControlledUri(target_uri);
  const auto source_provider = providerPathForUri(source_uri);
  const auto target_provider = providerPathForUri(target_uri);
  if (isOsfileUri(source_uri) && !source_provider) {
    throw std::invalid_argument("filesystem provider root is not mapped");
  }
  if (isOsfileUri(target_uri) && !target_provider) {
    throw std::invalid_argument("filesystem provider root is not mapped");
  }
  const auto source_scheme = uriScheme(source_uri);
  const auto target_scheme = uriScheme(target_uri);
  if (source_scheme != target_scheme && !request.options.allowNonAtomic) {
    throw std::invalid_argument("filesystem cross-scheme move requires allowNonAtomic");
  }
  const auto target_exists = target_provider ? providerPathExists(*target_provider) : (files_.find(target_uri) != files_.end() || hasMemoryDirectory(this, target_uri.data(), target_uri.size()));
  if (target_exists) {
    throw AlreadyExists();
  }
  if (source_provider && target_provider && source_scheme == target_scheme) {
    std::error_code ec;
    std::filesystem::rename(*source_provider, *target_provider, ec);
    if (ec) throw std::invalid_argument("filesystem provider rename failed");
    return {};
  }
  const auto content = source_provider ? readProviderFile(*source_provider) : [&]() {
    const auto source = files_.find(source_uri);
    if (source == files_.end()) throw NotFound();
    return source->second;
  }();
  if (target_provider) {
    if (std::filesystem::is_directory(*target_provider)) {
      throw std::invalid_argument("filesystem move target is a directory");
    }
    writeProviderFile(*target_provider, content);
  } else {
    files_[target_uri] = content;
  }
  if (source_provider) {
    std::error_code ec;
    if (!std::filesystem::remove(*source_provider, ec) || ec) {
      throw std::invalid_argument("filesystem provider move cleanup failed");
    }
  } else {
    files_.erase(source_uri);
  }
  return {};
}

// 供 filesystem_io 与同 binaryUnit 的 filesystem_meta 共享唯一内存核与互斥锁。
FilesystemCore& sharedLegacyCore() noexcept {
  static FilesystemCore core;
  return core;
}

std::mutex& sharedLegacyCoreMutex() noexcept {
  static std::mutex mutex;
  return mutex;
}

namespace {
// 安全读取环境变量，避免 MSVC /sdl 下 std::getenv 触发 C4996，同时保持零 STL 容器依赖。
bool readProviderRootEnv(const char* name, std::filesystem::path& out) {
#ifdef _MSC_VER
  char* raw = nullptr;
  std::size_t length = 0U;
  if (_dupenv_s(&raw, &length, name) != 0 || raw == nullptr) return false;
  const bool nonEmpty = raw[0] != '\0';
  if (nonEmpty) out = std::filesystem::path(raw);
  std::free(raw);
  return nonEmpty;
#else
  const char* raw = std::getenv(name);
  if (raw == nullptr || raw[0] == '\0') return false;
  out = std::filesystem::path(raw);
  return true;
#endif
}
}  // namespace

}  // namespace ofsl::filesystem_io
