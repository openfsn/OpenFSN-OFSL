// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// Config 多源分层配置解析（JSON / KEY_VALUE_ENV / FLAT_PROPERTIES）、优先级合并、不可变原子快照与溯源实现（零未授权 STL、零异常）。

#include "config_layered_internal.hpp"
#include "../json/collections_json.hpp"
#include "../ofstd/ofstd_canonical_json_try.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_security_limits.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <utility>

namespace ofsl::config {
namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonValue;
using ofsl::ofstd::JsonBudget;
using ofsl::ofstd::TextStorage;
using ofsl::ofstd::ValueStorage;

constexpr std::uint64_t kMaxRequestBytes = 8ULL * 1024ULL * 1024ULL;
constexpr std::uint64_t kMaxSourceBytes = OFSN_LIMIT_STRUCTURED_MAX_BYTES_CONFIG_DEFAULT;
constexpr std::uint64_t kMaxAggregateBytes = OFSN_LIMIT_STRUCTURED_MAX_BYTES_CONFIG_HARD_MAX;
constexpr std::uint64_t kMaxTotalNodes = OFSN_LIMIT_STRUCTURED_MAX_NODES_CONFIG_DEFAULT;
constexpr std::uint32_t kMaxDepth = static_cast<std::uint32_t>(OFSN_LIMIT_STRUCTURED_MAX_DEPTH_CONFIG_DEFAULT);
constexpr std::size_t kMaxLayeredSources = 64U;
constexpr std::uint64_t kMaxPathBytes = 4096ULL;

bool less_utf8_text(const TextStorage& a, const TextStorage& b) noexcept {
  const std::size_t n = a.size() < b.size() ? a.size() : b.size();
  for (std::size_t i = 0U; i < n; ++i) {
    const unsigned char ca = static_cast<unsigned char>(a[i]);
    const unsigned char cb = static_cast<unsigned char>(b[i]);
    if (ca != cb) return ca < cb;
  }
  return a.size() < b.size();
}

bool valid_rfc6901_pointer(const char* const p, const std::size_t len) noexcept {
  if (len == 0U) return true;
  if (p == nullptr || p[0] != '/') return false;
  for (std::size_t i = 0U; i < len; ++i) {
    if (p[i] != '~') continue;
    if (i + 1U >= len || (p[i + 1U] != '0' && p[i + 1U] != '1')) return false;
    ++i;
  }
  return true;
}

bool validate_strict_utf8_no_ctrl(const std::uint8_t* const data, const std::size_t len) noexcept {
  std::size_t i = 0U;
  while (i < len) {
    const std::uint8_t b0 = data[i];
    if (b0 == 0x00U) return false;
    if (b0 <= 0x7FU) {
      ++i;
      continue;
    }
    if (b0 >= 0xC2U && b0 <= 0xDFU) {
      if (i + 1U >= len || (data[i + 1U] & 0xC0U) != 0x80U) return false;
      i += 2U;
      continue;
    }
    if (b0 >= 0xE0U && b0 <= 0xEFU) {
      if (i + 2U >= len) return false;
      const std::uint8_t b1 = data[i + 1U];
      const std::uint8_t b2 = data[i + 2U];
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U ||
          (b0 == 0xE0U && b1 < 0xA0U) || (b0 == 0xEDU && b1 > 0x9FU)) {
        return false;
      }
      i += 3U;
      continue;
    }
    if (b0 >= 0xF0U && b0 <= 0xF4U) {
      if (i + 3U >= len) return false;
      const std::uint8_t b1 = data[i + 1U];
      const std::uint8_t b2 = data[i + 2U];
      const std::uint8_t b3 = data[i + 3U];
      if ((b1 & 0xC0U) != 0x80U || (b2 & 0xC0U) != 0x80U || (b3 & 0xC0U) != 0x80U ||
          (b0 == 0xF0U && b1 < 0x90U) || (b0 == 0xF4U && b1 > 0x8FU)) {
        return false;
      }
      i += 4U;
      continue;
    }
    return false;
  }
  return true;
}

TextStorage append_pointer_segment(const TextStorage& base, const TextStorage& seg) {
  TextStorage out = base;
  out.push_back('/');
  for (const char c : seg) {
    if (c == '~') out.append("~0", 2U);
    else if (c == '/') out.append("~1", 2U);
    else out.push_back(c);
  }
  return out;
}

// 零堆分配流式比较：直接将有序溯源指针与 RFC 6901 指针或点路径按 UTF-8 字节序比较（严格 noexcept）。
int compare_origin_vs_path(
    const TextStorage& origin_ptr,
    const char* const path,
    const std::size_t path_len,
    const bool is_pointer) noexcept {
  const char* const safe = (path == nullptr) ? "" : path;
  if (is_pointer) {
    const std::size_t n = origin_ptr.size() < path_len ? origin_ptr.size() : path_len;
    for (std::size_t i = 0U; i < n; ++i) {
      const unsigned char a = static_cast<unsigned char>(origin_ptr[i]);
      const unsigned char b = static_cast<unsigned char>(safe[i]);
      if (a != b) return a < b ? -1 : 1;
    }
    if (origin_ptr.size() != path_len) return origin_ptr.size() < path_len ? -1 : 1;
    return 0;
  }
  if (path_len == 0U) {
    return origin_ptr.empty() ? 0 : 1;
  }
  bool need_leading_slash = true;
  std::size_t p_idx = 0U;
  unsigned char pending = 0U;
  bool has_pending = false;
  const auto next_target = [&](unsigned char* const out) noexcept -> bool {
    if (has_pending) {
      *out = pending;
      has_pending = false;
      return true;
    }
    if (need_leading_slash) {
      need_leading_slash = false;
      *out = static_cast<unsigned char>('/');
      return true;
    }
    if (p_idx >= path_len) return false;
    const char c = safe[p_idx++];
    if (c == '.') {
      *out = static_cast<unsigned char>('/');
      return true;
    }
    if (c == '~') {
      *out = static_cast<unsigned char>('~');
      pending = static_cast<unsigned char>('0');
      has_pending = true;
      return true;
    }
    if (c == '/') {
      *out = static_cast<unsigned char>('~');
      pending = static_cast<unsigned char>('1');
      has_pending = true;
      return true;
    }
    *out = static_cast<unsigned char>(c);
    return true;
  };
  std::size_t o_idx = 0U;
  while (true) {
    unsigned char tb = 0U;
    const bool has_t = next_target(&tb);
    const bool has_o = (o_idx < origin_ptr.size());
    if (!has_o && !has_t) return 0;
    if (!has_o) return -1;
    if (!has_t) return 1;
    const unsigned char ob = static_cast<unsigned char>(origin_ptr[o_idx++]);
    if (ob != tb) return ob < tb ? -1 : 1;
  }
}

void trim_spaces(const char* const s, std::size_t& start, std::size_t& end) noexcept {
  while (start < end && (s[start] == ' ' || s[start] == '\t')) ++start;
  while (end > start && (s[end - 1U] == ' ' || s[end - 1U] == '\t')) --end;
}

bool has_forbidden_ctrl_in_line(const char* const s, const std::size_t len) noexcept {
  for (std::size_t i = 0U; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(s[i]);
    if (c == 0x7FU || (c < 0x20U && c != '\t')) return true;
  }
  return false;
}

ofsn_status_t parse_kv_value(
    const char* const data,
    std::size_t vs,
    std::size_t ve,
    TextStorage& out_val) {
  trim_spaces(data, vs, ve);
  out_val.clear();
  if (vs < ve && (data[vs] == '"' || data[vs] == '\'')) {
    const char q = data[vs++];
    bool closed = false;
    while (vs < ve) {
      const char ch = data[vs++];
      if (ch == q) {
        closed = true;
        break;
      }
      if (q == '"' && ch == '\\') {
        if (vs >= ve) return OFSN_ERR_INVALID_ARG;
        const char e = data[vs++];
        switch (e) {
          case '"': out_val.push_back('"'); break;
          case '\\': out_val.push_back('\\'); break;
          case 'n': out_val.push_back('\n'); break;
          case 'r': out_val.push_back('\r'); break;
          case 't': out_val.push_back('\t'); break;
          default: return OFSN_ERR_INVALID_ARG;
        }
      } else {
        out_val.push_back(ch);
      }
    }
    if (!closed) return OFSN_ERR_INVALID_ARG;
    while (vs < ve && (data[vs] == ' ' || data[vs] == '\t')) ++vs;
    if (vs < ve) return OFSN_ERR_INVALID_ARG;
    return OFSN_OK;
  }
  out_val.assign(data + vs, ve - vs);
  return OFSN_OK;
}

ofsn_status_t parse_env_source(
    const ByteStorage& bytes,
    const TextStorage& env_prefix,
    const TextStorage& nested_delim,
    const std::uint64_t max_nodes,
    CanonicalJsonValue& out_root,
    std::uint64_t& out_nodes) {
  out_root = CanonicalJsonValue::emptyObject();
  out_nodes = 1ULL;
  if (max_nodes == 0ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (bytes.empty()) return OFSN_OK;
  if (!validate_strict_utf8_no_ctrl(bytes.data(), bytes.size())) return OFSN_ERR_INVALID_ARG;

  detail::KvTreePool pool;
  const char* const data = reinterpret_cast<const char*>(bytes.data());
  const std::size_t len = bytes.size();
  const TextStorage delim = nested_delim.empty() ? TextStorage("__") : nested_delim;
  std::size_t pos = 0U;

  while (pos < len) {
    const std::size_t ls = pos;
    while (pos < len && data[pos] != '\n' && data[pos] != '\r') ++pos;
    const std::size_t le = pos;
    if (pos < len) {
      if (data[pos] == '\r') {
        if (pos + 1U < len && data[pos + 1U] == '\n') pos += 2U;
        else return OFSN_ERR_INVALID_ARG;  // 拒裸 CR 注入
      } else {
        ++pos;
      }
    }
    if (has_forbidden_ctrl_in_line(data + ls, le - ls)) return OFSN_ERR_INVALID_ARG;

    std::size_t s = ls;
    std::size_t e = le;
    trim_spaces(data, s, e);
    if (s == e || data[s] == '#') continue;

    std::size_t eq = s;
    while (eq < e && data[eq] != '=') ++eq;
    if (eq >= e) return OFSN_ERR_INVALID_ARG;

    std::size_t ks = s;
    std::size_t ke = eq;
    trim_spaces(data, ks, ke);
    if (ks >= ke) return OFSN_ERR_INVALID_ARG;
    // 校验环境变量原始键名仅含合法可见字符且不含空白/控制符。
    for (std::size_t i = ks; i < ke; ++i) {
      const unsigned char c = static_cast<unsigned char>(data[i]);
      if (c <= 0x20U || c == 0x7FU) return OFSN_ERR_INVALID_ARG;
    }

    const std::size_t raw_klen = ke - ks;
    if (!env_prefix.empty()) {
      if (raw_klen <= env_prefix.size() ||
          std::memcmp(data + ks, env_prefix.data(), env_prefix.size()) != 0) {
        continue;
      }
      ks += env_prefix.size();
    }

    TextStorage val;
    const ofsn_status_t vst = parse_kv_value(data, eq + 1U, e, val);
    if (vst != OFSN_OK) return vst;

    // 按 nested_delim 拆分并转为小写嵌套路径。
    ValueStorage<TextStorage> segments;
    std::size_t cur = ks;
    while (cur <= ke) {
      std::size_t found = ke;
      if (cur + delim.size() <= ke) {
        for (std::size_t j = cur; j + delim.size() <= ke; ++j) {
          if (std::memcmp(data + j, delim.data(), delim.size()) == 0) {
            found = j;
            break;
          }
        }
      }
      if (found == cur) return OFSN_ERR_INVALID_ARG;  // 空段拒绝
      TextStorage seg;
      seg.reserve(found - cur);
      for (std::size_t j = cur; j < found; ++j) {
        unsigned char c = static_cast<unsigned char>(data[j]);
        if (c >= 'A' && c <= 'Z') c = static_cast<unsigned char>(c + ('a' - 'A'));
        seg.push_back(static_cast<char>(c));
      }
      segments.push_back(std::move(seg));
      if (found == ke) break;
      cur = found + delim.size();
      if (cur == ke) return OFSN_ERR_INVALID_ARG;  // 尾部分隔符拒绝
    }

    const ofsn_status_t ins_st = pool.insert_nested_string(segments, std::move(val), out_nodes, max_nodes, kMaxDepth);
    if (ins_st != OFSN_OK) return ins_st;
  }

  out_root = pool.to_sorted_json(0U);
  return OFSN_OK;
}

ofsn_status_t parse_flat_properties_source(
    const ByteStorage& bytes,
    const std::uint64_t max_nodes,
    CanonicalJsonValue& out_root,
    std::uint64_t& out_nodes) {
  out_root = CanonicalJsonValue::emptyObject();
  out_nodes = 1ULL;
  if (max_nodes == 0ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (bytes.empty()) return OFSN_OK;
  if (!validate_strict_utf8_no_ctrl(bytes.data(), bytes.size())) return OFSN_ERR_INVALID_ARG;

  detail::KvTreePool pool;
  const char* const data = reinterpret_cast<const char*>(bytes.data());
  const std::size_t len = bytes.size();
  std::size_t pos = 0U;

  while (pos < len) {
    const std::size_t ls = pos;
    while (pos < len && data[pos] != '\n' && data[pos] != '\r') ++pos;
    const std::size_t le = pos;
    if (pos < len) {
      if (data[pos] == '\r') {
        if (pos + 1U < len && data[pos + 1U] == '\n') pos += 2U;
        else return OFSN_ERR_INVALID_ARG;
      } else {
        ++pos;
      }
    }
    if (has_forbidden_ctrl_in_line(data + ls, le - ls)) return OFSN_ERR_INVALID_ARG;

    std::size_t s = ls;
    std::size_t e = le;
    trim_spaces(data, s, e);
    if (s == e || data[s] == '#' || data[s] == ';') continue;

    std::size_t eq = s;
    while (eq < e && data[eq] != '=') ++eq;
    if (eq >= e) return OFSN_ERR_INVALID_ARG;

    std::size_t ks = s;
    std::size_t ke = eq;
    trim_spaces(data, ks, ke);
    if (ks >= ke) return OFSN_ERR_INVALID_ARG;
    for (std::size_t i = ks; i < ke; ++i) {
      const unsigned char c = static_cast<unsigned char>(data[i]);
      if (c <= 0x20U || c == 0x7FU) return OFSN_ERR_INVALID_ARG;
    }

    TextStorage val;
    const ofsn_status_t vst = parse_kv_value(data, eq + 1U, e, val);
    if (vst != OFSN_OK) return vst;

    ValueStorage<TextStorage> segments;
    std::size_t cur = ks;
    while (cur < ke) {
      std::size_t dot = cur;
      while (dot < ke && data[dot] != '.') ++dot;
      if (dot == cur) return OFSN_ERR_INVALID_ARG;
      segments.push_back(TextStorage(data + cur, dot - cur));
      if (dot == ke) break;
      cur = dot + 1U;
      if (cur == ke) return OFSN_ERR_INVALID_ARG;
    }

    const ofsn_status_t ins_st = pool.insert_nested_string(segments, std::move(val), out_nodes, max_nodes, kMaxDepth);
    if (ins_st != OFSN_OK) return ins_st;
  }

  out_root = pool.to_sorted_json(0U);
  return OFSN_OK;
}

// 统一子树溯源更新器：is_erase=true 时按旧子树精确 O(|old|) 清除旧后代，否则 O(|new|) 写入新来源。
void visit_subtree_origins(
    detail::OriginHashTable& origins,
    const CanonicalJsonValue& node,
    const TextStorage& base_ptr,
    const bool is_erase,
    const TextStorage* const source_name,
    const ConfigSourceKind kind,
    const std::int32_t priority) {
  struct Item final {
    const CanonicalJsonValue* val = nullptr;
    TextStorage ptr;
  };
  ValueStorage<Item> stack;
  stack.push_back({&node, base_ptr});
  while (!stack.empty()) {
    Item cur = std::move(stack.back());
    stack.pop_back();
    if (is_erase) {
      origins.erase_key(cur.ptr);
    } else {
      origins.upsert(cur.ptr, *source_name, kind, priority);
    }
    if (cur.val->kind == CanonicalJsonValue::Kind::object) {
      for (const auto& m : cur.val->members) {
        stack.push_back({&m.second, append_pointer_segment(cur.ptr, m.first)});
      }
    } else if (cur.val->kind == CanonicalJsonValue::Kind::array) {
      for (std::size_t i = 0U; i < cur.val->elements.size(); ++i) {
        char num[24]{};
        const auto r = std::to_chars(num, num + sizeof(num), i);
        stack.push_back({&cur.val->elements[i],
                         append_pointer_segment(cur.ptr, TextStorage(num, static_cast<std::size_t>(r.ptr - num)))});
      }
    }
  }
}

// 有序双指针归并对象（O(|dst|+|src|)），同步维护哈希溯源表，受 kMaxDepth 与 kMaxTotalNodes 保护。
bool merge_layered_object(
    CanonicalJsonValue& dst_obj,
    const CanonicalJsonValue& src_obj,
    const TextStorage& base_ptr,
    const TextStorage& source_name,
    const ConfigSourceKind kind,
    const std::int32_t priority,
    const std::uint32_t depth,
    detail::OriginHashTable& origins) {
  if (depth > kMaxDepth) return false;
  origins.upsert(base_ptr, source_name, kind, priority);

  decltype(dst_obj.members) merged;
  merged.reserve(dst_obj.members.size() + src_obj.members.size());
  std::size_t di = 0U;
  std::size_t si = 0U;
  while (di < dst_obj.members.size() && si < src_obj.members.size()) {
    const auto& dk = dst_obj.members[di].first;
    const auto& sk = src_obj.members[si].first;
    if (less_utf8_text(dk, sk)) {
      merged.push_back(std::move(dst_obj.members[di++]));
    } else if (less_utf8_text(sk, dk)) {
      const TextStorage child_ptr = append_pointer_segment(base_ptr, sk);
      merged.emplace_back(sk, src_obj.members[si].second);
      visit_subtree_origins(origins, src_obj.members[si].second, child_ptr, false, &source_name, kind, priority);
      ++si;
    } else {
      const TextStorage child_ptr = append_pointer_segment(base_ptr, sk);
      if (dst_obj.members[di].second.kind == CanonicalJsonValue::Kind::object &&
          src_obj.members[si].second.kind == CanonicalJsonValue::Kind::object) {
        if (!merge_layered_object(dst_obj.members[di].second, src_obj.members[si].second,
                                  child_ptr, source_name, kind, priority, depth + 1U, origins)) {
          return false;
        }
        merged.push_back(std::move(dst_obj.members[di]));
      } else {
        visit_subtree_origins(origins, dst_obj.members[di].second, child_ptr, true, nullptr, kind, priority);
        merged.emplace_back(sk, src_obj.members[si].second);
        visit_subtree_origins(origins, src_obj.members[si].second, child_ptr, false, &source_name, kind, priority);
      }
      ++di;
      ++si;
    }
  }
  while (di < dst_obj.members.size()) {
    merged.push_back(std::move(dst_obj.members[di++]));
  }
  while (si < src_obj.members.size()) {
    const auto& m = src_obj.members[si++];
    const TextStorage child_ptr = append_pointer_segment(base_ptr, m.first);
    merged.emplace_back(m.first, m.second);
    visit_subtree_origins(origins, m.second, child_ptr, false, &source_name, kind, priority);
  }
  dst_obj.members = std::move(merged);
  return true;
}

bool count_tree_nodes_and_depth(
    const CanonicalJsonValue& root,
    std::uint64_t* const out_nodes,
    std::uint32_t* const out_depth) {
  struct Item final {
    const CanonicalJsonValue* node = nullptr;
    std::uint32_t depth = 0U;
  };
  ValueStorage<Item> stack;
  stack.push_back({&root, 0U});
  std::uint64_t count = 0ULL;
  std::uint32_t max_d = 0U;
  while (!stack.empty()) {
    const Item cur = stack.back();
    stack.pop_back();
    if (cur.depth > kMaxDepth) return false;
    if (cur.depth > max_d) max_d = cur.depth;
    if (++count > kMaxTotalNodes) return false;
    if (cur.node->kind == CanonicalJsonValue::Kind::object) {
      for (const auto& m : cur.node->members) stack.push_back({&m.second, cur.depth + 1U});
    } else if (cur.node->kind == CanonicalJsonValue::Kind::array) {
      for (const auto& e : cur.node->elements) stack.push_back({&e, cur.depth + 1U});
    }
  }
  *out_nodes = count;
  *out_depth = max_d;
  return true;
}

const detail::LayeredOriginEntry* find_origin_entry_zero_alloc(
    const detail::LayeredSnapshot& snap,
    const char* const path,
    const std::size_t path_len,
    const bool is_pointer) noexcept {
  std::size_t lo = 0U;
  std::size_t hi = snap.origins.size();
  while (lo < hi) {
    const std::size_t mid = lo + (hi - lo) / 2U;
    if (compare_origin_vs_path(snap.origins[mid].pointer, path, path_len, is_pointer) < 0) {
      lo = mid + 1U;
    } else {
      hi = mid;
    }
  }
  if (lo < snap.origins.size() &&
      compare_origin_vs_path(snap.origins[lo].pointer, path, path_len, is_pointer) == 0) {
    return &snap.origins[lo];
  }
  return nullptr;
}

ofsn_status_t copy_bytes_out(
    const char* const data,
    const std::size_t len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = static_cast<std::uint64_t>(len);
  if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
  if (out_buf == nullptr) return OFSN_ERR_NULL_PTR;
  if (out_cap < static_cast<std::uint64_t>(len)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (len > 0U) std::memcpy(out_buf, data, len);
  return OFSN_OK;
}

}  // namespace

namespace detail {

const ofsl::ofstd::TextStorage* findLayeredSourcePtr(
    const LayeredSnapshot& snapshot,
    const char* const path,
    const std::size_t path_len,
    const bool is_pointer) noexcept {
  const auto* const entry = find_origin_entry_zero_alloc(snapshot, path, path_len, is_pointer);
  return entry != nullptr ? &entry->sourceName : nullptr;
}

}  // namespace detail

ofsn_status_t replaceLayered(
    std::chrono::steady_clock::time_point entry_time,
    ofsn_config_t* const config,
    const ofsl::ofstd::CanonicalJsonValue& request,
    const std::uint64_t request_length) noexcept {
  static_cast<void>(entry_time);
  // 与 replace 一致：先核验代际句柄有效性，再解析请求载荷。
  if (!detail::isValidConfigHandle(config)) return OFSN_ERR_NOT_INITIALIZED;
  if (request_length > kMaxRequestBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

  const CanonicalJsonValue* sources_arr = nullptr;
  if (request.kind == CanonicalJsonValue::Kind::array) {
    sources_arr = &request;
  } else if (request.kind == CanonicalJsonValue::Kind::object) {
    sources_arr = request.findMember("sources");
    if (sources_arr == nullptr || sources_arr->kind != CanonicalJsonValue::Kind::array) {
      return OFSN_ERR_INVALID_ARG;
    }
  } else {
    return OFSN_ERR_INVALID_ARG;
  }
  if (sources_arr->elements.size() > kMaxLayeredSources) return OFSN_ERR_INVALID_ARG;

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    struct ParsedSource final {
      TextStorage name;
      ConfigSourceKind kind = ConfigSourceKind::JSON;
      std::int32_t priority = 0;
      std::size_t input_order = 0U;
      CanonicalJsonValue root;
    };

    ValueStorage<ParsedSource> parsed_list;
    parsed_list.reserve(sources_arr->elements.size());
    std::uint64_t aggregate_bytes = 0ULL;
    std::uint64_t total_parsed_nodes = 0ULL;

    for (std::size_t idx = 0U; idx < sources_arr->elements.size(); ++idx) {
      const auto& item = sources_arr->elements[idx];
      if (item.kind != CanonicalJsonValue::Kind::object) {
        inner_st = OFSN_ERR_INVALID_ARG;
        return;
      }
      const auto* const name_f = item.findMember("name");
      const auto* const kind_f = item.findMember("kind");
      const auto* const data_f = item.findMember("data");
      const auto* const prio_f = item.findMember("priority");
      const auto* const opt_f = item.findMember("optional");
      const auto* const prefix_f = item.findMember("envPrefix");
      const auto* const delim_f = item.findMember("nestedDelimiter");

      if (name_f == nullptr || name_f->kind != CanonicalJsonValue::Kind::string ||
          kind_f == nullptr || data_f == nullptr || data_f->kind != CanonicalJsonValue::Kind::bytes ||
          prio_f == nullptr || opt_f == nullptr || opt_f->kind != CanonicalJsonValue::Kind::boolean) {
        inner_st = OFSN_ERR_INVALID_ARG;
        return;
      }
      std::int64_t raw_kind = 0;
      if (kind_f->kind == CanonicalJsonValue::Kind::signed_integer) raw_kind = kind_f->signedValue;
      else if (kind_f->kind == CanonicalJsonValue::Kind::unsigned_integer) raw_kind = static_cast<std::int64_t>(kind_f->unsignedValue);
      else {
        inner_st = OFSN_ERR_INVALID_ARG;
        return;
      }
      if (raw_kind < 1 || raw_kind > 3) {
        inner_st = OFSN_ERR_INVALID_ARG;
        return;
      }

      std::int64_t raw_prio = 0;
      if (prio_f->kind == CanonicalJsonValue::Kind::signed_integer) raw_prio = prio_f->signedValue;
      else if (prio_f->kind == CanonicalJsonValue::Kind::unsigned_integer &&
               prio_f->unsignedValue <= static_cast<std::uint64_t>(std::numeric_limits<std::int32_t>::max())) {
        raw_prio = static_cast<std::int64_t>(prio_f->unsignedValue);
      } else {
        inner_st = OFSN_ERR_INVALID_ARG;
        return;
      }
      if (raw_prio < std::numeric_limits<std::int32_t>::min() ||
          raw_prio > std::numeric_limits<std::int32_t>::max()) {
        inner_st = OFSN_ERR_INVALID_ARG;
        return;
      }

      const TextStorage& name = name_f->stringValue;
      if (name.empty() || name.size() > 128U) {
        inner_st = OFSN_ERR_INVALID_ARG;
        return;
      }
      for (const auto& prev : parsed_list) {
        if (prev.name == name) {
          inner_st = OFSN_ERR_INVALID_ARG;
          return;
        }
      }

      TextStorage env_prefix;
      if (prefix_f != nullptr && prefix_f->kind != CanonicalJsonValue::Kind::null_value) {
        if (prefix_f->kind != CanonicalJsonValue::Kind::string) {
          inner_st = OFSN_ERR_INVALID_ARG;
          return;
        }
        env_prefix = prefix_f->stringValue;
      }
      TextStorage nested_delim;
      if (delim_f != nullptr && delim_f->kind != CanonicalJsonValue::Kind::null_value) {
        if (delim_f->kind != CanonicalJsonValue::Kind::string || delim_f->stringValue.empty()) {
          inner_st = OFSN_ERR_INVALID_ARG;
          return;
        }
        nested_delim = delim_f->stringValue;
      }

      const ByteStorage& bytes = data_f->bytesValue;
      const std::uint64_t src_bytes = static_cast<std::uint64_t>(bytes.size());
      if (src_bytes > kMaxSourceBytes || src_bytes > kMaxAggregateBytes - aggregate_bytes) {
        inner_st = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }
      aggregate_bytes += src_bytes;

      const auto kind = static_cast<ConfigSourceKind>(raw_kind);
      if (bytes.empty() && opt_f->booleanValue) {
        continue;
      }

      CanonicalJsonValue parsed_root = CanonicalJsonValue::emptyObject();
      std::uint64_t parsed_nodes = 0ULL;
      const std::uint64_t rem_nodes = kMaxTotalNodes > total_parsed_nodes ? (kMaxTotalNodes - total_parsed_nodes) : 0ULL;
      if (kind == ConfigSourceKind::JSON) {
        auto jres = ofsl::json::json_detail::parseRfc8259JsonView(
            bytes.empty() ? nullptr : bytes.data(), src_bytes, kMaxDepth, rem_nodes, kMaxSourceBytes);
        if (jres.error == ofsl::json::json_detail::JsonErrorKind::limit) {
          inner_st = OFSN_ERR_RESOURCE_EXHAUSTED;
          return;
        }
        if (jres.error != ofsl::json::json_detail::JsonErrorKind::none ||
            jres.guard.value.kind != CanonicalJsonValue::Kind::object) {
          inner_st = OFSN_ERR_INVALID_ARG;
          return;
        }
        parsed_root = std::move(jres.guard.value);
        parsed_nodes = jres.nodes;
      } else if (kind == ConfigSourceKind::KEY_VALUE_ENV) {
        const ofsn_status_t est = parse_env_source(bytes, env_prefix, nested_delim, rem_nodes, parsed_root, parsed_nodes);
        if (est != OFSN_OK) {
          inner_st = est;
          return;
        }
      } else {
        const ofsn_status_t pst = parse_flat_properties_source(bytes, rem_nodes, parsed_root, parsed_nodes);
        if (pst != OFSN_OK) {
          inner_st = pst;
          return;
        }
      }

      if (parsed_nodes > kMaxTotalNodes - total_parsed_nodes) {
        inner_st = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }
      total_parsed_nodes += parsed_nodes;
      parsed_list.push_back({name, kind, static_cast<std::int32_t>(raw_prio), idx, std::move(parsed_root)});
    }

    // 确定性按 priority 从低到高稳定排序（同优先级按输入顺序，后者覆盖前者）。
    std::sort(parsed_list.begin(), parsed_list.end(), [](const ParsedSource& a, const ParsedSource& b) noexcept {
      return a.priority != b.priority ? a.priority < b.priority : a.input_order < b.input_order;
    });

    auto snap = std::make_shared<detail::LayeredSnapshot>();
    snap->mergedRoot = CanonicalJsonValue::emptyObject();
    snap->active = true;

    detail::OriginHashTable origin_table;
    for (const auto& src : parsed_list) {
      if (!merge_layered_object(
              snap->mergedRoot, src.root, TextStorage{}, src.name, src.kind, src.priority, 0U, origin_table)) {
        inner_st = OFSN_ERR_RESOURCE_EXHAUSTED;
        return;
      }
    }
    origin_table.export_sorted(snap->origins);

    std::uint64_t final_nodes = 0ULL;
    std::uint32_t final_depth = 0U;
    if (!count_tree_nodes_and_depth(snap->mergedRoot, &final_nodes, &final_depth)) {
      inner_st = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }

    inner_st = detail::swapLayeredSnapshot(config, std::move(snap));
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

ofsn_status_t getValueSource(
    ofsn_config_t* const config,
    const char* const pointer,
    const std::uint64_t pointer_length,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) return OFSN_ERR_NULL_PTR;
  if (pointer == nullptr && pointer_length != 0ULL) return OFSN_ERR_NULL_PTR;
  if (pointer_length > kMaxPathBytes ||
      pointer_length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::size_t plen = static_cast<std::size_t>(pointer_length);
  if (!valid_rfc6901_pointer(pointer == nullptr ? "" : pointer, plen)) {
    return OFSN_ERR_INVALID_ARG;
  }

  ofsn_status_t inner_st = OFSN_OK;
  const ofsn_status_t ex_st = ofsl::runtime::invokeWithExceptionStatus([&] {
    std::shared_ptr<const detail::LayeredSnapshot> snap;
    TextStorage legacy_src;
    bool legacy_found = false;
    const ofsn_status_t load_st = detail::loadLayeredSnapshot(
        config, &snap, &legacy_src, pointer == nullptr ? "" : pointer, plen, &legacy_found);
    if (load_st != OFSN_OK) {
      inner_st = load_st;
      return;
    }

    // 锁已释放：在不可变快照 snap 上安全执行 O(log N) 零堆分配二分溯源。
    ConfigValueOrigin origin{};
    if (snap != nullptr && snap->active) {
      const auto* const entry = find_origin_entry_zero_alloc(*snap, pointer == nullptr ? "" : pointer, plen, true);
      if (entry != nullptr) {
        origin.found = true;
        origin.sourceName = entry->sourceName;
        origin.kind = entry->kind;
        origin.priority = entry->priority;
      }
    } else if (legacy_found) {
      origin.found = true;
      origin.sourceName = legacy_src;
      origin.kind = ConfigSourceKind::JSON;
      origin.priority = 0;
    }

    CanonicalJsonValue obj = CanonicalJsonValue::emptyObject();
    obj.setMember("found", CanonicalJsonValue::boolean(origin.found));
    obj.setMember("kind", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(origin.kind)));
    obj.setMember("priority", CanonicalJsonValue::signedInteger(static_cast<std::int64_t>(origin.priority)));
    obj.setMember("sourceName", CanonicalJsonValue::text(origin.sourceName.data(), origin.sourceName.size()));

    TextStorage encoded;
    if (!ofsl::ofstd::tryEncodeCanonicalJsonText(obj, encoded)) {
      inner_st = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    inner_st = copy_bytes_out(encoded.data(), encoded.size(), out_buf, out_cap, out_len);
  });
  return ex_st != OFSN_OK ? ex_st : inner_st;
}

}  // namespace ofsl::config
