#ifndef OFSL_EMBEDDED_TZDATA_H_
#define OFSL_EMBEDDED_TZDATA_H_

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>

namespace cctz {
class ZoneInfoSource;
}  // namespace cctz

namespace ofsl::tzdata {

// 嵌入式 TZif 数据视图（指向进程期受控静态只读解压缓冲）。
struct EmbeddedZoneDataView {
  const std::uint8_t* data = nullptr;
  std::size_t size = 0;
};

// 返回嵌入式 IANA tzdata 版本字符串（例如 "2026f"）。
std::string_view Version() noexcept;

// 返回嵌入式索引中的时区名称总数与去重后的 TZif 负载数量。
std::size_t ZoneCount() noexcept;
std::size_t UniquePayloadCount() noexcept;

// 线程安全（内部通过 std::call_once 借助 ofsl_zlib 解压到受控静态只读缓冲）按名称查找时区 TZif 数据。
// 严格纯内存查找，不触碰宿主文件系统或环境变量；未找到时返回 false。
bool FindZoneData(std::string_view zone_name, EmbeddedZoneDataView* out_view) noexcept;

// 构造基于嵌入式只读内存的 CCTZ ZoneInfoSource；未找到时返回 nullptr。
std::unique_ptr<cctz::ZoneInfoSource> OpenZoneInfoSource(const std::string& zone_name);

// 纯指针+长度零 STL 桥接类型与函数，供 cpp/core/time/ 在零 STL 暴露约束下复用 ofsl_cctz。
struct ResolvedCivilTime {
  std::int32_t year = 0;
  std::int32_t month = 1;
  std::int32_t day = 1;
  std::int32_t hour = 0;
  std::int32_t minute = 0;
  std::int32_t second = 0;
  std::int32_t offset_seconds = 0;
  std::int32_t weekday = 1;      // ISO-8601：1=星期一 .. 7=星期日
  std::int32_t day_of_year = 1;  // 1..366
  bool is_dst = false;
  char abbreviation[32]{};
  std::size_t abbreviation_len = 0;
};

enum class CivilLookupKind : std::int32_t {
  kUnique = 0,
  kSkipped = 1,
  kRepeated = 2,
};

struct ResolvedCivilLookup {
  CivilLookupKind kind = CivilLookupKind::kUnique;
  std::int64_t pre_seconds = 0;
  std::int64_t trans_seconds = 0;
  std::int64_t post_seconds = 0;
};

struct ResolvedZoneInfo {
  std::int32_t offset_seconds = 0;
  bool is_dst = false;
  char abbreviation[32]{};
  std::size_t abbreviation_len = 0;
};

// 校验时区名称语法（拒绝空串、路径穿越、绝对路径与非嵌入式前缀）并确认其存在于嵌入式 tzdata 中。
bool HasZoneName(const char* zone_name, std::size_t zone_name_len) noexcept;

// 按升序索引读取嵌入式 tzdata 时区名称视图（指向进程期静态只读解压缓冲）。
bool ZoneNameAt(std::size_t index, const char** out_name, std::size_t* out_len) noexcept;

// 将 UTC 秒级时间戳按指定嵌入式 IANA 时区解析为公历日期时间与偏移信息。
bool ResolveInstantToCivil(const char* zone_name,
                           std::size_t zone_name_len,
                           std::int64_t epoch_seconds,
                           ResolvedCivilTime* out_civil) noexcept;

// 将公历日期时间按指定嵌入式 IANA 时区解析为 CCTZ civil_lookup 候选（区分 UNIQUE/SKIPPED/REPEATED）。
bool ResolveCivilToInstant(const char* zone_name,
                           std::size_t zone_name_len,
                           std::int32_t year,
                           std::int32_t month,
                           std::int32_t day,
                           std::int32_t hour,
                           std::int32_t minute,
                           std::int32_t second,
                           ResolvedCivilLookup* out_lookup) noexcept;

// 查询指定嵌入式 IANA 时区在给定 UTC 秒级时间戳下的偏移、夏令时标记与缩写。
bool QueryTimeZoneInfo(const char* zone_name,
                       std::size_t zone_name_len,
                       std::int64_t epoch_seconds,
                       ResolvedZoneInfo* out_info) noexcept;

}  // namespace ofsl::tzdata

#endif  // OFSL_EMBEDDED_TZDATA_H_
