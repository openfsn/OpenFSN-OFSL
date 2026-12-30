// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-http-client-lane
// HTTP Phase 3 Canonical JSON 类型描述符。

constexpr std::uint64_t kMaxV213PayloadBytes = 16ULL * 1024ULL * 1024ULL;

inline constexpr CanonicalJsonFieldDescriptor kByteRangeFields[] = {
    {"start", &ofsl::ofstd::kCanonicalJsonUInt64Descriptor},
    {"end", &kOptionalUInt64Descriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kByteRangeDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPByteRange", nullptr, nullptr,
    nullptr, kByteRangeFields, 2};
inline constexpr CanonicalJsonTypeDescriptor kOptionalByteRangeDescriptor{
    CanonicalJsonTypeKind::optional, "optional_byte_range", &kByteRangeDescriptor};

inline constexpr CanonicalJsonFieldDescriptor kMultipartFormFieldFields[] = {
    {"name", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
    {"filename", &kOptionalTrustRefDescriptor},
    {"contentType", &kOptionalTrustRefDescriptor},
    {"data", &ofsl::ofstd::kCanonicalJsonBytesDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kMultipartFormFieldDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPMultipartFormField", nullptr, nullptr,
    nullptr, kMultipartFormFieldFields, 4};
inline constexpr CanonicalJsonTypeDescriptor kMultipartFormFieldArrayDescriptor{
    CanonicalJsonTypeKind::array, "HTTPMultipartFormFieldArray", &kMultipartFormFieldDescriptor};

inline constexpr CanonicalJsonFieldDescriptor kProgressFields[] = {
    {"uploadedBytes", &ofsl::ofstd::kCanonicalJsonUInt64Descriptor},
    {"uploadTotalBytes", &kOptionalUInt64Descriptor},
    {"downloadedBytes", &ofsl::ofstd::kCanonicalJsonUInt64Descriptor},
    {"downloadTotalBytes", &kOptionalUInt64Descriptor},
    {"done", &ofsl::ofstd::kCanonicalJsonBoolDescriptor},
};
inline constexpr CanonicalJsonTypeDescriptor kProgressDescriptor{
    CanonicalJsonTypeKind::structure, "HTTPProgress", nullptr, nullptr,
    nullptr, kProgressFields, 5};
