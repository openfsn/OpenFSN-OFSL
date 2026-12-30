// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_csv 内部纯无 STL 轻量 RFC 8259 JSON 工具与严格 UTF-8 校验（零异常、零未授权 STL）。
#ifndef OPENFSN_OFSL_CPP_CORE_FORMAT_CSV_FORMAT_CSV_JSON_HELPER_HPP_
#define OPENFSN_OFSL_CPP_CORE_FORMAT_CSV_FORMAT_CSV_JSON_HELPER_HPP_

#include "../ofstd/ofstd_storage.h"
#include "../ofstd/ofstd_canonical_json_value.h"

#include <charconv>
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::format_csv::detail {

using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

inline constexpr std::uint64_t kCsvHardMaxBytes = 16777216ULL;
inline constexpr std::uint32_t kCsvDefaultMaxRows = 100000U;
inline constexpr std::uint32_t kCsvDefaultMaxColumns = 10000U;
inline constexpr std::uint64_t kCsvHardMaxCells = 1000000ULL;

// 纯 C++ 零未授权 STL 开放寻址字符串表头索引（将对象数组列映射从 O(C^2) 降至 O(C)）。
class HeaderHashIndex final {
 public:
  std::size_t find(const ValueStorage<TextStorage>& headers, const TextStorage& key) const noexcept {
    if (buckets_.empty()) {
      for (std::size_t i = 0U; i < headers.size(); ++i) {
        if (headers[i] == key) return i;
      }
      return static_cast<std::size_t>(-1);
    }
    const std::size_t mask = buckets_.size() - 1U;
    std::size_t slot = static_cast<std::size_t>(hash_key(key)) & mask;
    while (buckets_[slot] != 0U) {
      const std::size_t idx = static_cast<std::size_t>(buckets_[slot] - 1U);
      if (headers[idx] == key) return idx;
      slot = (slot + 1U) & mask;
    }
    return static_cast<std::size_t>(-1);
  }

  void insert(const ValueStorage<TextStorage>& headers, const std::size_t new_idx) {
    if (headers.size() < 8U && buckets_.empty()) return;
    if (buckets_.empty() || (headers.size() * 2U >= buckets_.size())) {
      std::size_t cap = buckets_.empty() ? 16U : (buckets_.size() * 2U);
      while (cap < headers.size() * 2U) cap *= 2U;
      buckets_.assign(cap, 0U);
      const std::size_t mask = cap - 1U;
      for (std::size_t i = 0U; i < headers.size(); ++i) {
        std::size_t slot = static_cast<std::size_t>(hash_key(headers[i])) & mask;
        while (buckets_[slot] != 0U) slot = (slot + 1U) & mask;
        buckets_[slot] = static_cast<std::uint32_t>(i + 1U);
      }
      return;
    }
    const std::size_t mask = buckets_.size() - 1U;
    std::size_t slot = static_cast<std::size_t>(hash_key(headers[new_idx])) & mask;
    while (buckets_[slot] != 0U) slot = (slot + 1U) & mask;
    buckets_[slot] = static_cast<std::uint32_t>(new_idx + 1U);
  }

 private:
  static std::uint64_t hash_key(const TextStorage& s) noexcept {
    std::uint64_t h = 14695981039346656037ULL;
    for (const char c : s) {
      h ^= static_cast<std::uint8_t>(c);
      h *= 1099511628211ULL;
    }
    return h;
  }

  ValueStorage<std::uint32_t> buckets_;
};

// 严格 RFC 3629 UTF-8 检验（拒绝过长编码、截断续字节、NUL 与孤立 UTF-16 代理项编码）。
inline bool validate_strict_utf8(const char* const data, const std::size_t len, std::size_t* const out_bad_offset) noexcept {
  std::size_t i = 0U;
  while (i < len) {
    const unsigned char b0 = static_cast<unsigned char>(data[i]);
    if (b0 == 0x00U) {
      if (out_bad_offset != nullptr) *out_bad_offset = i;
      return false;
    }
    if (b0 <= 0x7FU) {
      ++i;
      continue;
    }
    if (b0 >= 0xC2U && b0 <= 0xDFU) {
      if (i + 1U >= len || (static_cast<unsigned char>(data[i + 1U]) & 0xC0U) != 0x80U) {
        if (out_bad_offset != nullptr) *out_bad_offset = i;
        return false;
      }
      i += 2U;
      continue;
    }
    if (b0 >= 0xE0U && b0 <= 0xEFU) {
      if (i + 2U >= len) {
        if (out_bad_offset != nullptr) *out_bad_offset = i;
        return false;
      }
      const unsigned char b1 = static_cast<unsigned char>(data[i + 1U]);
      const unsigned char b2 = static_cast<unsigned char>(data[i + 2U]);
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U ||
          (b0 == 0xE0U && b1 < 0xA0U) || (b0 == 0xEDU && b1 > 0x9FU)) {
        if (out_bad_offset != nullptr) *out_bad_offset = i;
        return false;
      }
      i += 3U;
      continue;
    }
    if (b0 >= 0xF0U && b0 <= 0xF4U) {
      if (i + 3U >= len) {
        if (out_bad_offset != nullptr) *out_bad_offset = i;
        return false;
      }
      const unsigned char b1 = static_cast<unsigned char>(data[i + 1U]);
      const unsigned char b2 = static_cast<unsigned char>(data[i + 2U]);
      const unsigned char b3 = static_cast<unsigned char>(data[i + 3U]);
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U ||
          (b0 == 0xF0U && b1 < 0x90U) || (b0 == 0xF4U && b1 > 0x8FU)) {
        if (out_bad_offset != nullptr) *out_bad_offset = i;
        return false;
      }
      i += 4U;
      continue;
    }
    if (out_bad_offset != nullptr) *out_bad_offset = i;
    return false;
  }
  return true;
}

inline bool append_json_escaped(TextStorage& out, const char* const s, const std::size_t len, const std::uint64_t max_bytes) {
  if (out.size() + 2U > max_bytes) return false;
  out.push_back('"');
  static constexpr char kHex[] = "0123456789abcdef";
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(s[i]);
    if (out.size() + 8U > max_bytes) return false;
    switch (c) {
      case '"': out.append("\\\"", 2U); break;
      case '\\': out.append("\\\\", 2U); break;
      case '\b': out.append("\\b", 2U); break;
      case '\f': out.append("\\f", 2U); break;
      case '\n': out.append("\\n", 2U); break;
      case '\r': out.append("\\r", 2U); break;
      case '\t': out.append("\\t", 2U); break;
      default:
        if (c < 0x20U) {
          char esc[6] = {'\\', 'u', '0', '0', kHex[(c >> 4U) & 0x0FU], kHex[c & 0x0FU]};
          out.append(esc, 6U);
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  if (out.size() + 1U > max_bytes) return false;
  out.push_back('"');
  return true;
}

// 面向 CSV stringify 的轻量 RFC 8259 JSON 数组解析器（仅支持二维数组或对象数组，无递归深度爆炸）。
class CsvJsonRowsReader final {
 public:
  CsvJsonRowsReader(const char* const data, const std::size_t len, const std::uint64_t max_bytes) noexcept
      : data_(data), len_(len), max_bytes_(max_bytes) {}

  enum class Status : std::uint8_t { Ok, SyntaxError, LimitExceeded };

  Status parse_rows(ValueStorage<ValueStorage<TextStorage>>& out_rows) {
    skip_ws();
    if (pos_ >= len_ || data_[pos_] != '[') return Status::SyntaxError;
    ++pos_;
    skip_ws();
    if (pos_ < len_ && data_[pos_] == ']') {
      ++pos_;
      skip_ws();
      return pos_ == len_ ? Status::Ok : Status::SyntaxError;
    }
    if (pos_ >= len_) return Status::SyntaxError;
    if (data_[pos_] == '[') {
      return parse_array_of_arrays(out_rows);
    }
    if (data_[pos_] == '{') {
      return parse_array_of_objects(out_rows);
    }
    return Status::SyntaxError;
  }

 private:
  void skip_ws() noexcept {
    while (pos_ < len_) {
      const char c = data_[pos_];
      if (c == ' ' || c == '\t' || c == '\n' || c == '\r') {
        ++pos_;
      } else {
        break;
      }
    }
  }

  static bool parse_hex4(const char* const p, std::uint32_t* const out) noexcept {
    std::uint32_t v = 0U;
    for (std::size_t i = 0U; i < 4U; ++i) {
      const char c = p[i];
      std::uint32_t d = 0U;
      if (c >= '0' && c <= '9') d = static_cast<std::uint32_t>(c - '0');
      else if (c >= 'a' && c <= 'f') d = static_cast<std::uint32_t>(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') d = static_cast<std::uint32_t>(c - 'A' + 10);
      else return false;
      v = (v << 4U) | d;
    }
    *out = v;
    return true;
  }

  static void append_utf8(TextStorage& dst, const std::uint32_t cp) {
    if (cp <= 0x7FU) {
      dst.push_back(static_cast<char>(cp));
    } else if (cp <= 0x7FFU) {
      dst.push_back(static_cast<char>(0xC0U | (cp >> 6U)));
      dst.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
    } else if (cp <= 0xFFFFU) {
      dst.push_back(static_cast<char>(0xE0U | (cp >> 12U)));
      dst.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
      dst.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
    } else {
      dst.push_back(static_cast<char>(0xF0U | (cp >> 18U)));
      dst.push_back(static_cast<char>(0x80U | ((cp >> 12U) & 0x3FU)));
      dst.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
      dst.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
    }
  }

  Status parse_string(TextStorage& out) {
    out.clear();
    if (pos_ >= len_ || data_[pos_] != '"') return Status::SyntaxError;
    ++pos_;
    while (pos_ < len_) {
      const unsigned char c = static_cast<unsigned char>(data_[pos_++]);
      if (c == '"') return Status::Ok;
      if (c < 0x20U) return Status::SyntaxError;
      if (out.size() >= max_bytes_) return Status::LimitExceeded;
      if (c != '\\') {
        out.push_back(static_cast<char>(c));
        continue;
      }
      if (pos_ >= len_) return Status::SyntaxError;
      const char e = data_[pos_++];
      switch (e) {
        case '"': out.push_back('"'); break;
        case '\\': out.push_back('\\'); break;
        case '/': out.push_back('/'); break;
        case 'b': out.push_back('\b'); break;
        case 'f': out.push_back('\f'); break;
        case 'n': out.push_back('\n'); break;
        case 'r': out.push_back('\r'); break;
        case 't': out.push_back('\t'); break;
        case 'u': {
          if (pos_ + 4U > len_) return Status::SyntaxError;
          std::uint32_t hi = 0U;
          if (!parse_hex4(data_ + pos_, &hi)) return Status::SyntaxError;
          pos_ += 4U;
          if (hi >= 0xDC00U && hi <= 0xDFFFU) return Status::SyntaxError;
          std::uint32_t cp = hi;
          if (hi >= 0xD800U && hi <= 0xDBFFU) {
            if (pos_ + 6U > len_ || data_[pos_] != '\\' || data_[pos_ + 1U] != 'u') {
              return Status::SyntaxError;
            }
            std::uint32_t lo = 0U;
            if (!parse_hex4(data_ + pos_ + 2U, &lo) || lo < 0xDC00U || lo > 0xDFFFU) {
              return Status::SyntaxError;
            }
            pos_ += 6U;
            cp = 0x10000U + ((hi - 0xD800U) << 10U) + (lo - 0xDC00U);
          }
          if (cp == 0U) return Status::SyntaxError;
          append_utf8(out, cp);
          break;
        }
        default:
          return Status::SyntaxError;
      }
    }
    return Status::SyntaxError;
  }

  Status parse_scalar_as_text(TextStorage& out) {
    skip_ws();
    if (pos_ >= len_) return Status::SyntaxError;
    const char c = data_[pos_];
    if (c == '"') return parse_string(out);
    if (c == 'n') {
      if (pos_ + 4U <= len_ && std::memcmp(data_ + pos_, "null", 4U) == 0) {
        pos_ += 4U;
        out.clear();
        return Status::Ok;
      }
      return Status::SyntaxError;
    }
    if (c == 't') {
      if (pos_ + 4U <= len_ && std::memcmp(data_ + pos_, "true", 4U) == 0) {
        pos_ += 4U;
        out.assign("true", 4U);
        return Status::Ok;
      }
      return Status::SyntaxError;
    }
    if (c == 'f') {
      if (pos_ + 5U <= len_ && std::memcmp(data_ + pos_, "false", 5U) == 0) {
        pos_ += 5U;
        out.assign("false", 5U);
        return Status::Ok;
      }
      return Status::SyntaxError;
    }
    if (c == '-' || (c >= '0' && c <= '9')) {
      const std::size_t start = pos_;
      if (data_[pos_] == '-') ++pos_;
      if (pos_ >= len_) return Status::SyntaxError;
      if (data_[pos_] == '0') {
        ++pos_;
        if (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') return Status::SyntaxError;
      } else if (data_[pos_] >= '1' && data_[pos_] <= '9') {
        while (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') ++pos_;
      } else {
        return Status::SyntaxError;
      }
      if (pos_ < len_ && data_[pos_] == '.') {
        ++pos_;
        const std::size_t fs = pos_;
        while (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') ++pos_;
        if (pos_ == fs) return Status::SyntaxError;
      }
      if (pos_ < len_ && (data_[pos_] == 'e' || data_[pos_] == 'E')) {
        ++pos_;
        if (pos_ < len_ && (data_[pos_] == '+' || data_[pos_] == '-')) ++pos_;
        const std::size_t es = pos_;
        while (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') ++pos_;
        if (pos_ == es) return Status::SyntaxError;
      }
      out.assign(data_ + start, pos_ - start);
      return Status::Ok;
    }
    return Status::SyntaxError;
  }

  Status parse_array_of_arrays(ValueStorage<ValueStorage<TextStorage>>& out_rows) {
    std::uint64_t total_cells = 0ULL;
    std::uint64_t total_bytes = 0ULL;
    while (true) {
      skip_ws();
      if (out_rows.size() >= kCsvDefaultMaxRows) return Status::LimitExceeded;
      if (pos_ >= len_ || data_[pos_] != '[') return Status::SyntaxError;
      ++pos_;
      ValueStorage<TextStorage> row;
      skip_ws();
      if (pos_ < len_ && data_[pos_] == ']') {
        ++pos_;
      } else {
        while (true) {
          if (row.size() >= kCsvDefaultMaxColumns || total_cells >= kCsvHardMaxCells) {
            return Status::LimitExceeded;
          }
          TextStorage cell;
          const Status st = parse_scalar_as_text(cell);
          if (st != Status::Ok) return st;
          ++total_cells;
          const std::uint64_t add = static_cast<std::uint64_t>(cell.size()) + 1ULL;
          if (add > max_bytes_ || total_bytes > max_bytes_ - add) return Status::LimitExceeded;
          total_bytes += add;
          row.push_back(std::move(cell));
          skip_ws();
          if (pos_ >= len_) return Status::SyntaxError;
          if (data_[pos_] == ',') {
            ++pos_;
            continue;
          }
          if (data_[pos_] == ']') {
            ++pos_;
            break;
          }
          return Status::SyntaxError;
        }
      }
      out_rows.push_back(std::move(row));
      skip_ws();
      if (pos_ >= len_) return Status::SyntaxError;
      if (data_[pos_] == ',') {
        ++pos_;
        continue;
      }
      if (data_[pos_] == ']') {
        ++pos_;
        skip_ws();
        return pos_ == len_ ? Status::Ok : Status::SyntaxError;
      }
      return Status::SyntaxError;
    }
  }

  Status parse_array_of_objects(ValueStorage<ValueStorage<TextStorage>>& out_rows) {
    struct Entry final {
      std::size_t col_idx = 0U;
      TextStorage val;
    };
    ValueStorage<TextStorage> headers;
    HeaderHashIndex header_index;
    ValueStorage<ValueStorage<Entry>> objects;
    std::uint64_t header_bytes = 0ULL;

    while (true) {
      skip_ws();
      if (objects.size() >= kCsvDefaultMaxRows) return Status::LimitExceeded;
      if (pos_ >= len_ || data_[pos_] != '{') return Status::SyntaxError;
      ++pos_;
      ValueStorage<Entry> obj;
      skip_ws();
      if (pos_ < len_ && data_[pos_] == '}') {
        ++pos_;
      } else {
        while (true) {
          skip_ws();
          TextStorage key;
          const Status kst = parse_string(key);
          if (kst != Status::Ok) return kst;
          skip_ws();
          if (pos_ >= len_ || data_[pos_] != ':') return Status::SyntaxError;
          ++pos_;
          TextStorage val;
          const Status vst = parse_scalar_as_text(val);
          if (vst != Status::Ok) return vst;

          std::size_t col_idx = header_index.find(headers, key);
          if (col_idx == static_cast<std::size_t>(-1)) {
            if (headers.size() >= kCsvDefaultMaxColumns) return Status::LimitExceeded;
            const std::uint64_t hadd = static_cast<std::uint64_t>(key.size()) + 1ULL;
            if (hadd > max_bytes_ || header_bytes > max_bytes_ - hadd) return Status::LimitExceeded;
            header_bytes += hadd;
            col_idx = headers.size();
            headers.push_back(std::move(key));
            header_index.insert(headers, col_idx);
          }
          obj.push_back({col_idx, std::move(val)});
          skip_ws();
          if (pos_ >= len_) return Status::SyntaxError;
          if (data_[pos_] == ',') {
            ++pos_;
            continue;
          }
          if (data_[pos_] == '}') {
            ++pos_;
            break;
          }
          return Status::SyntaxError;
        }
      }
      objects.push_back(std::move(obj));
      // 实时防溢出细胞数预检：阻断稀疏对象矩阵膨胀 OOM（如 10k 行 x 90k 列）。
      if (!headers.empty()) {
        const std::uint64_t row_total = static_cast<std::uint64_t>(objects.size()) + 1ULL;
        const std::uint64_t col_total = static_cast<std::uint64_t>(headers.size());
        if (row_total > kCsvHardMaxCells / col_total) return Status::LimitExceeded;
      }
      skip_ws();
      if (pos_ >= len_) return Status::SyntaxError;
      if (data_[pos_] == ',') {
        ++pos_;
        continue;
      }
      if (data_[pos_] == ']') {
        ++pos_;
        skip_ws();
        if (pos_ != len_) return Status::SyntaxError;
        break;
      }
      return Status::SyntaxError;
    }

    // 分配二维矩阵前再次防溢出校验总单元格数 <= kCsvHardMaxCells 及累计字节 <= max_bytes_。
    if (!headers.empty()) {
      const std::uint64_t total_rows = static_cast<std::uint64_t>(objects.size()) + 1ULL;
      const std::uint64_t col_total = static_cast<std::uint64_t>(headers.size());
      if (total_rows > kCsvHardMaxCells / col_total) return Status::LimitExceeded;
      if (total_rows > max_bytes_ / col_total) return Status::LimitExceeded;
    }
    std::uint64_t total_out_bytes = header_bytes;
    out_rows.reserve(objects.size() + 1U);
    out_rows.push_back(headers);
    for (const auto& obj : objects) {
      ValueStorage<TextStorage> row;
      row.resize(headers.size());
      for (const auto& e : obj) {
        if (e.col_idx < row.size() && row[e.col_idx].empty()) {
          row[e.col_idx] = e.val;
        }
      }
      for (std::size_t col = 0U; col < row.size(); ++col) {
        const std::uint64_t cadd = static_cast<std::uint64_t>(row[col].size()) + 1ULL;
        if (cadd > max_bytes_ || total_out_bytes > max_bytes_ - cadd) return Status::LimitExceeded;
        total_out_bytes += cadd;
      }
      out_rows.push_back(std::move(row));
    }
    return Status::Ok;
  }

  const char* data_ = nullptr;
  std::size_t len_ = 0U;
  std::size_t pos_ = 0U;
  std::uint64_t max_bytes_ = kCsvHardMaxBytes;
};

}  // namespace ofsl::format_csv::detail

#endif  // OPENFSN_OFSL_CPP_CORE_FORMAT_CSV_FORMAT_CSV_JSON_HELPER_HPP_
