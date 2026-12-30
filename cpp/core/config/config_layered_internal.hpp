// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// Config 多源分层不可变快照与溯源内部声明（零未授权 STL、零异常，供 config_core 与 config_layered_core 共享）。
#ifndef OPENFSN_OFSL_CPP_CORE_CONFIG_CONFIG_LAYERED_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_CONFIG_CONFIG_LAYERED_INTERNAL_HPP_

#include "config_core.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <utility>

namespace ofsl::config::detail {

// 单条 RFC 6901 路径的配置来源溯源记录。
struct LayeredOriginEntry final {
  ofsl::ofstd::TextStorage pointer;
  ofsl::ofstd::TextStorage sourceName;
  ConfigSourceKind kind = ConfigSourceKind::JSON;
  std::int32_t priority = 0;
};

// 不可变多源合并快照：所有并发读线程通过 shared_ptr<const LayeredSnapshot> 无锁/微锁读取，0 UAF。
struct LayeredSnapshot final {
  ofsl::ofstd::CanonicalJsonValue mergedRoot;
  ofsl::ofstd::ValueStorage<LayeredOriginEntry> origins;
  bool active = false;
};

inline bool less_utf8_text_slice(const ofsl::ofstd::TextStorage& a, const ofsl::ofstd::TextStorage& b) noexcept {
  const std::size_t n = a.size() < b.size() ? a.size() : b.size();
  for (std::size_t i = 0U; i < n; ++i) {
    const unsigned char ca = static_cast<unsigned char>(a[i]);
    const unsigned char cb = static_cast<unsigned char>(b[i]);
    if (ca != cb) return ca < cb;
  }
  return a.size() < b.size();
}

inline std::uint64_t hash_text_fnv1a(const ofsl::ofstd::TextStorage& s) noexcept {
  std::uint64_t h = 14695981039346656037ULL;
  for (const char c : s) {
    h ^= static_cast<std::uint8_t>(c);
    h *= 1099511628211ULL;
  }
  return h;
}

// 轻量平面 KV 树池（内置开放寻址哈希桶），消除 ENV/PROPERTIES 构树 O(N^2) 并精确区分资源超限与参数错误。
struct KvNode final {
  bool is_object = true;
  ofsl::ofstd::TextStorage str_val;
  ofsl::ofstd::ValueStorage<std::pair<ofsl::ofstd::TextStorage, std::uint32_t>> members;
  ofsl::ofstd::ValueStorage<std::uint32_t> buckets;
};

struct KvTreePool final {
  ofsl::ofstd::ValueStorage<KvNode> nodes;

  KvTreePool() { nodes.push_back(KvNode{}); }

  std::uint32_t find_child(const std::uint32_t obj_idx, const ofsl::ofstd::TextStorage& key) const noexcept {
    const auto& n = nodes[obj_idx];
    if (n.buckets.empty()) {
      for (const auto& m : n.members) {
        if (m.first == key) return m.second;
      }
      return UINT32_MAX;
    }
    const std::size_t mask = n.buckets.size() - 1U;
    std::size_t slot = static_cast<std::size_t>(hash_text_fnv1a(key)) & mask;
    while (n.buckets[slot] != 0U) {
      const auto& m = n.members[static_cast<std::size_t>(n.buckets[slot] - 1U)];
      if (m.first == key) return m.second;
      slot = (slot + 1U) & mask;
    }
    return UINT32_MAX;
  }

  void add_child(const std::uint32_t obj_idx, ofsl::ofstd::TextStorage key, const std::uint32_t child_idx) {
    auto& n = nodes[obj_idx];
    const std::size_t pos = n.members.size();
    n.members.emplace_back(std::move(key), child_idx);
    if (n.members.size() < 8U && n.buckets.empty()) return;
    if (n.buckets.empty() || n.members.size() * 2U >= n.buckets.size()) {
      std::size_t cap = n.buckets.empty() ? 16U : (n.buckets.size() * 2U);
      while (cap < n.members.size() * 2U) cap *= 2U;
      n.buckets.assign(cap, 0U);
      const std::size_t mask = cap - 1U;
      for (std::size_t i = 0U; i < n.members.size(); ++i) {
        std::size_t slot = static_cast<std::size_t>(hash_text_fnv1a(n.members[i].first)) & mask;
        while (n.buckets[slot] != 0U) slot = (slot + 1U) & mask;
        n.buckets[slot] = static_cast<std::uint32_t>(i + 1U);
      }
      return;
    }
    const std::size_t mask = n.buckets.size() - 1U;
    std::size_t slot = static_cast<std::size_t>(hash_text_fnv1a(n.members[pos].first)) & mask;
    while (n.buckets[slot] != 0U) slot = (slot + 1U) & mask;
    n.buckets[slot] = static_cast<std::uint32_t>(pos + 1U);
  }

  ofsn_status_t insert_nested_string(
      const ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>& segments,
      ofsl::ofstd::TextStorage value,
      std::uint64_t& node_count,
      const std::uint64_t max_nodes,
      const std::uint32_t max_depth) {
    if (segments.empty()) return OFSN_ERR_INVALID_ARG;
    if (segments.size() > max_depth) return OFSN_ERR_RESOURCE_EXHAUSTED;
    std::uint32_t cur = 0U;
    for (std::size_t i = 0U; i + 1U < segments.size(); ++i) {
      const std::uint32_t existing = find_child(cur, segments[i]);
      if (existing == UINT32_MAX) {
        if (node_count >= max_nodes) return OFSN_ERR_RESOURCE_EXHAUSTED;
        ++node_count;
        const std::uint32_t child = static_cast<std::uint32_t>(nodes.size());
        nodes.push_back(KvNode{});
        add_child(cur, segments[i], child);
        cur = child;
      } else {
        if (!nodes[existing].is_object) return OFSN_ERR_INVALID_ARG;
        cur = existing;
      }
    }
    if (find_child(cur, segments.back()) != UINT32_MAX) return OFSN_ERR_INVALID_ARG;
    if (node_count >= max_nodes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    ++node_count;
    const std::uint32_t leaf = static_cast<std::uint32_t>(nodes.size());
    KvNode leaf_node{};
    leaf_node.is_object = false;
    leaf_node.str_val = std::move(value);
    nodes.push_back(std::move(leaf_node));
    add_child(cur, segments.back(), leaf);
    return OFSN_OK;
  }

  ofsl::ofstd::CanonicalJsonValue to_sorted_json(const std::uint32_t idx) const {
    const auto& n = nodes[idx];
    if (!n.is_object) {
      return ofsl::ofstd::CanonicalJsonValue::text(n.str_val.data(), n.str_val.size());
    }
    ofsl::ofstd::CanonicalJsonValue obj = ofsl::ofstd::CanonicalJsonValue::emptyObject();
    obj.members.reserve(n.members.size());
    ofsl::ofstd::ValueStorage<std::size_t> order;
    order.reserve(n.members.size());
    for (std::size_t i = 0U; i < n.members.size(); ++i) order.push_back(i);
    std::sort(order.begin(), order.end(), [&](const std::size_t a, const std::size_t b) noexcept {
      return less_utf8_text_slice(n.members[a].first, n.members[b].first);
    });
    for (const std::size_t i : order) {
      obj.members.emplace_back(n.members[i].first, to_sorted_json(n.members[i].second));
    }
    return obj;
  }
};

// 开放寻址哈希溯源表（零未授权 STL）：均摊 O(1) upsert / erase，彻底消除来源表覆盖 O(N^2)。
class OriginHashTable final {
 public:
  void upsert(
      const ofsl::ofstd::TextStorage& ptr,
      const ofsl::ofstd::TextStorage& source_name,
      const ConfigSourceKind kind,
      const std::int32_t priority) {
    if (buckets_.empty() || (entries_.size() + 1U) * 2U >= buckets_.size()) {
      rehash(buckets_.empty() ? 32U : (buckets_.size() * 2U));
    }
    const std::size_t mask = buckets_.size() - 1U;
    std::size_t slot = static_cast<std::size_t>(hash_text_fnv1a(ptr)) & mask;
    while (buckets_[slot] != 0U) {
      const std::size_t idx = static_cast<std::size_t>(buckets_[slot] - 1U);
      if (entries_[idx].pointer == ptr) {
        entries_[idx].sourceName = source_name;
        entries_[idx].kind = kind;
        entries_[idx].priority = priority;
        alive_[idx] = 1U;
        return;
      }
      slot = (slot + 1U) & mask;
    }
    const std::size_t idx = entries_.size();
    entries_.push_back({ptr, source_name, kind, priority});
    alive_.push_back(1U);
    buckets_[slot] = static_cast<std::uint32_t>(idx + 1U);
  }

  void erase_key(const ofsl::ofstd::TextStorage& ptr) noexcept {
    if (buckets_.empty()) return;
    const std::size_t mask = buckets_.size() - 1U;
    std::size_t slot = static_cast<std::size_t>(hash_text_fnv1a(ptr)) & mask;
    while (buckets_[slot] != 0U) {
      const std::size_t idx = static_cast<std::size_t>(buckets_[slot] - 1U);
      if (entries_[idx].pointer == ptr) {
        alive_[idx] = 0U;
        return;
      }
      slot = (slot + 1U) & mask;
    }
  }

  void export_sorted(ofsl::ofstd::ValueStorage<LayeredOriginEntry>& out) {
    out.clear();
    out.reserve(entries_.size());
    for (std::size_t i = 0U; i < entries_.size(); ++i) {
      if (alive_[i] != 0U) out.push_back(std::move(entries_[i]));
    }
    std::sort(out.begin(), out.end(),
              [](const LayeredOriginEntry& a, const LayeredOriginEntry& b) noexcept {
                return less_utf8_text_slice(a.pointer, b.pointer);
              });
  }

 private:
  void rehash(std::size_t next_cap) {
    ofsl::ofstd::ValueStorage<LayeredOriginEntry> compacted;
    compacted.reserve(entries_.size());
    for (std::size_t i = 0U; i < entries_.size(); ++i) {
      if (alive_[i] != 0U) compacted.push_back(std::move(entries_[i]));
    }
    while (next_cap < (compacted.size() + 1U) * 2U) next_cap *= 2U;
    entries_ = std::move(compacted);
    alive_.assign(entries_.size(), 1U);
    buckets_.assign(next_cap, 0U);
    const std::size_t mask = next_cap - 1U;
    for (std::size_t i = 0U; i < entries_.size(); ++i) {
      std::size_t slot = static_cast<std::size_t>(hash_text_fnv1a(entries_[i].pointer)) & mask;
      while (buckets_[slot] != 0U) slot = (slot + 1U) & mask;
      buckets_[slot] = static_cast<std::uint32_t>(i + 1U);
    }
  }

  ofsl::ofstd::ValueStorage<LayeredOriginEntry> entries_;
  ofsl::ofstd::ValueStorage<std::uint8_t> alive_;
  ofsl::ofstd::ValueStorage<std::uint32_t> buckets_;
};

// 在 LayeredSnapshot 中根据点路径或 RFC 6901 指针查找对应源名称指针（供 config_core::locate 复用）。
const ofsl::ofstd::TextStorage* findLayeredSourcePtr(
    const LayeredSnapshot& snapshot,
    const char* path,
    std::size_t path_len,
    bool is_pointer) noexcept;

// config_core 提供的代际句柄表微锁桥接（实现位于 config_core.cpp 末尾，不偏移历史 allowlist 行号）。
bool isValidConfigHandle(const ofsn_config_t* config) noexcept;

ofsn_status_t swapLayeredSnapshot(
    ofsn_config_t* config,
    std::shared_ptr<const LayeredSnapshot> next_snapshot) noexcept;

ofsn_status_t loadLayeredSnapshot(
    const ofsn_config_t* config,
    std::shared_ptr<const LayeredSnapshot>* out_snapshot,
    ofsl::ofstd::TextStorage* out_legacy_source_name,
    const char* pointer,
    std::size_t pointer_len,
    bool* out_legacy_found);

}  // namespace ofsl::config::detail

#endif  // OPENFSN_OFSL_CPP_CORE_CONFIG_CONFIG_LAYERED_INTERNAL_HPP_
