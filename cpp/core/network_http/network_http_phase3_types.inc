// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP Phase 3 扩展值类型：ByteRange、Multipart 字段与进度快照。

struct HTTPByteRange final {
  std::uint64_t start = 0;
  ofsl::ofstd::Optional<std::uint64_t> end;
};

struct HTTPMultipartFormFieldWire final {
  std::string name;
  ofsl::ofstd::Optional<std::string> filename;
  ofsl::ofstd::Optional<std::string> contentType;
  ofsl::ofstd::ValueStorage<std::byte> data;
};

struct HTTPMultipartPartPayload final {
  NetworkHeadersWire headers;
  ofsl::ofstd::ValueStorage<std::byte> data;
};

struct HTTPProgress final {
  std::uint64_t uploadedBytes = 0;
  ofsl::ofstd::Optional<std::uint64_t> uploadTotalBytes;
  std::uint64_t downloadedBytes = 0;
  ofsl::ofstd::Optional<std::uint64_t> downloadTotalBytes;
  bool done = false;
};

using HTTPTextStorage = std::string;
