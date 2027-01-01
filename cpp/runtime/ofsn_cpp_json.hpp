// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/header-only-zero-stl-cpp-sdk
// OFSL v3 零异常、零 STL 容器 Canonical JSON v2 编解码底座与公开 JsonValue（与 ofstd_canonical_json.h 字节级一致）。
#ifndef OPENFSN_OFSL_CPP_JSON_HPP
#define OPENFSN_OFSL_CPP_JSON_HPP

#include "ofsn_cpp_sdk_base.hpp"

#ifdef __cplusplus

#include <charconv>
#include <math.h>

namespace openfsn {

inline constexpr int64_t kMaxSafeJsonInteger = INT64_C(9007199254740991);

// 调用方可控的 Canonical JSON 安全预算限额。
struct JsonBudget final { uint64_t maxTotalBytes = UINT64_MAX, maxStringBytes = UINT64_MAX; uint32_t maxDepth = 64U; uint64_t maxNodes = 65536U; };
inline constexpr JsonBudget kDefaultJsonBudget{UINT64_MAX, UINT64_MAX, 64U, 65536U};
inline constexpr JsonBudget kSafeJsonBudget{1048576ULL, 1048576ULL, 64U, 65536U};

struct JsonValue;
struct JsonMember;
namespace detail {
template <> struct IsRecursiveCopyable<JsonValue> : ::std::true_type {};
template <> struct IsRecursiveCopyable<JsonMember> : ::std::true_type {};
}

// 公开零 STL 动态 JSON 值（供 config / language 直接消费）。
struct JsonValue final {
  enum class Kind { null_value, boolean, signed_integer, unsigned_integer, number, string, bytes, array, object };
  Kind kind = Kind::null_value; bool booleanValue = false; int64_t signedValue = 0; uint64_t unsignedValue = 0U; double numberValue = 0.0;
  String stringValue; Bytes bytesValue; Array<JsonValue> elements; Array<JsonMember> members;

  JsonValue() noexcept = default;
  explicit JsonValue(Kind k) noexcept : kind(k) {}
  inline ~JsonValue() noexcept; inline JsonValue(const JsonValue&) noexcept; inline JsonValue& operator=(const JsonValue&) noexcept;
  inline JsonValue(JsonValue&&) noexcept; inline JsonValue& operator=(JsonValue&&) noexcept;

  static JsonValue null() noexcept { return {}; }
  static JsonValue boolean(bool v) noexcept { JsonValue r(Kind::boolean); r.booleanValue = v; return r; }
  static JsonValue signedInteger(int64_t v) noexcept { JsonValue r(Kind::signed_integer); r.signedValue = v; return r; }
  static JsonValue unsignedInteger(uint64_t v) noexcept { JsonValue r(Kind::unsigned_integer); r.unsignedValue = v; return r; }
  static JsonValue number(double v) noexcept { JsonValue r(Kind::number); r.numberValue = v; return r; }
  static JsonValue string(StringView v) noexcept { JsonValue r(Kind::string); r.stringValue = String(v); return r; }
  static JsonValue bytes(ByteSpan v) noexcept { JsonValue r(Kind::bytes); r.bytesValue = Bytes::fromSpan(v); return r; }
  static JsonValue array(Array<JsonValue> v) noexcept { JsonValue r(Kind::array); r.elements = d_::mv(v); return r; }
  static inline JsonValue object(Array<JsonMember> v) noexcept;
  static JsonValue emptyArray() noexcept { return JsonValue(Kind::array); }
  static JsonValue emptyObject() noexcept { return JsonValue(Kind::object); }
  static JsonValue text(const char* p, size_t n) noexcept { return string(p ? StringView(p, n) : StringView()); }
  static JsonValue text(const char* s) noexcept { return string(s ? StringView(s) : StringView()); }

  inline bool pushElement(JsonValue v) noexcept;
  inline bool setMember(StringView k, JsonValue v) noexcept;
  inline bool setMember(const char* k, size_t n, JsonValue v) noexcept;
  inline const JsonValue* findMember(StringView k) const noexcept;
  JsonValue* findMember(StringView k) noexcept { return const_cast<JsonValue*>(const_cast<const JsonValue*>(this)->findMember(k)); }
  inline bool operator==(const JsonValue& o) const noexcept;
  static inline Result<JsonValue> parse(StringView json, const JsonBudget& b = kDefaultJsonBudget) noexcept;
  inline Result<String> stringify(const JsonBudget& b = kDefaultJsonBudget) const noexcept;
};

struct JsonMember final { String key; JsonValue value; bool operator==(const JsonMember& o) const noexcept { return key == o.key && value == o.value; } };
inline JsonValue::~JsonValue() noexcept = default; inline JsonValue::JsonValue(const JsonValue&) noexcept = default;
inline JsonValue& JsonValue::operator=(const JsonValue&) noexcept = default; inline JsonValue::JsonValue(JsonValue&&) noexcept = default;
inline JsonValue& JsonValue::operator=(JsonValue&&) noexcept = default;
inline JsonValue JsonValue::object(Array<JsonMember> v) noexcept { JsonValue r(Kind::object); r.members = d_::mv(v); return r; }
inline bool JsonValue::pushElement(JsonValue v) noexcept { if (kind != Kind::array) *this = emptyArray(); return elements.push(d_::mv(v)); }
inline bool JsonValue::setMember(StringView k, JsonValue v) noexcept {
  if (kind != Kind::object) *this = emptyObject();
  for (size_t i = 0U; i < members.size(); ++i) if (members[i].key.view() == k) { members[i].value = d_::mv(v); return true; }
  String key(k); return key.valid() && members.push(JsonMember{d_::mv(key), d_::mv(v)});
}
inline bool JsonValue::setMember(const char* k, size_t n, JsonValue v) noexcept { return setMember(k ? StringView(k, n) : StringView(), d_::mv(v)); }
inline const JsonValue* JsonValue::findMember(StringView k) const noexcept {
  if (kind != Kind::object) return nullptr;
  for (size_t i = 0U; i < members.size(); ++i) if (members[i].key.view() == k) return &members[i].value;
  return nullptr;
}
inline bool JsonValue::operator==(const JsonValue& o) const noexcept {
  if (kind != o.kind) return false;
  using K = Kind;
  switch (kind) {
    case K::null_value: return true; case K::boolean: return booleanValue == o.booleanValue;
    case K::signed_integer: return signedValue == o.signedValue; case K::unsigned_integer: return unsignedValue == o.unsignedValue;
    case K::number: return numberValue == o.numberValue; case K::string: return stringValue == o.stringValue;
    case K::bytes: return bytesValue == o.bytesValue; case K::array: return elements == o.elements;
    case K::object: return members == o.members;
  }
  return false;
}

namespace detail {

using St = ofsn_status_t;
inline constexpr St kOk = OFSN_OK, kNull = OFSN_ERR_NULL_PTR, kInv = OFSN_ERR_INVALID_ARG;
inline constexpr St kSmall = OFSN_ERR_BUFFER_TOO_SMALL, kOom = OFSN_ERR_RESOURCE_EXHAUSTED, kInt = OFSN_ERR_INTERNAL;
inline constexpr auto kGen = ::std::chars_format::general;
inline constexpr ::std::errc kNoErr{};
inline bool isCont(uint8_t b) noexcept { return (b & 0xc0U) == 0x80U; }

// 严格 UTF-8 校验：与 ofstd_utf8.h 一致（拒绝过长编码、代理项与越界码点，可选拒绝 NUL）。
inline St validateUtf8(const uint8_t* p, size_t n, bool rejectNul) noexcept {
  if (!p) return n ? kNull : kOk;
  for (size_t i = 0U; i < n;) {
    const uint8_t b0 = p[i];
    if (b0 <= 0x7fU) { if (rejectNul && !b0) return kInv; i += 1U; }
    else if (b0 >= 0xc2U && b0 <= 0xdfU) { if (i + 1U >= n || !isCont(p[i + 1U])) return kInv; i += 2U; }
    else if (b0 >= 0xe0U && b0 <= 0xefU) {
      if (i + 2U >= n || !isCont(p[i + 1U]) || !isCont(p[i + 2U])
          || (b0 == 0xe0U && p[i + 1U] < 0xa0U) || (b0 == 0xedU && p[i + 1U] > 0x9fU)) return kInv;
      i += 3U;
    } else if (b0 >= 0xf0U && b0 <= 0xf4U) {
      if (i + 3U >= n || !isCont(p[i + 1U]) || !isCont(p[i + 2U]) || !isCont(p[i + 3U])
          || (b0 == 0xf0U && p[i + 1U] < 0x90U) || (b0 == 0xf4U && p[i + 1U] > 0x8fU)) return kInv;
      i += 4U;
    } else return kInv;
  }
  return kOk;
}

// 无填充 Base64URL 编解码（拒绝 '=' 与尾部非零未用比特）。
inline St encodeBase64Url(ByteSpan in, RawBuffer& out) noexcept {
  static constexpr char kA[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  if (in.empty()) return kOk;
  if (!in.data()) return kNull;
  size_t el = 0U, need = 0U; const size_t rem = in.size() % 3U;
  if (!mulSz(in.size() / 3U, 4U, &el) || !addSz(el, rem ? rem + 1U : 0U, &el) || !addSz(out.size(), el, &need) || !out.reserve(need)) return kOom;
  for (size_t i = 0U; i < in.size(); i += 3U) {
    const uint32_t v = (uint32_t(in[i]) << 16U) | (i + 1U < in.size() ? uint32_t(in[i + 1U]) << 8U : 0U) | (i + 2U < in.size() ? uint32_t(in[i + 2U]) : 0U);
    if (!out.push(uint8_t(kA[(v >> 18U) & 63U])) || !out.push(uint8_t(kA[(v >> 12U) & 63U]))
        || (i + 1U < in.size() && !out.push(uint8_t(kA[(v >> 6U) & 63U])))
        || (i + 2U < in.size() && !out.push(uint8_t(kA[v & 63U])))) return kOom;
  }
  return kOk;
}
inline St encodeBase64Url(ByteSpan in, String& out) noexcept {
  RawBuffer raw; const St s = encodeBase64Url(in, raw); if (s != kOk) return s;
  out.clear(); return out.append(cp(raw.data()), raw.size()) ? kOk : kOom;
}
inline int b64Val(char c) noexcept {
  return (c >= 'A' && c <= 'Z') ? (c - 'A') : (c >= 'a' && c <= 'z') ? (26 + c - 'a')
      : (c >= '0' && c <= '9') ? (52 + c - '0') : (c == '-' ? 62 : (c == '_' ? 63 : -1));
}
inline St decodeBase64Url(StringView in, Bytes& out) noexcept {
  if (in.size() % 4U == 1U) return kInv;
  if (!in.empty() && !in.data()) return kNull;
  RawBuffer dec; const size_t est = (in.size() / 4U) * 3U + (in.size() % 4U ? (in.size() % 4U) - 1U : 0U);
  if (est && !dec.reserve(est)) return kOom;
  for (size_t i = 0U; i < in.size(); i += 4U) {
    const size_t rem = in.size() - i;
    const int d0 = b64Val(in[i]), d1 = b64Val(in[i + 1U]), d2 = rem > 2U ? b64Val(in[i + 2U]) : 0, d3 = rem > 3U ? b64Val(in[i + 3U]) : 0;
    if (d0 < 0 || d1 < 0 || d2 < 0 || d3 < 0 || (rem == 2U && (d1 & 15)) || (rem == 3U && (d2 & 3))) return kInv;
    const uint32_t v = (uint32_t(d0) << 18U) | (uint32_t(d1) << 12U) | (uint32_t(d2) << 6U) | uint32_t(d3);
    if (!dec.push(uint8_t((v >> 16U) & 255U)) || (rem > 2U && !dec.push(uint8_t((v >> 8U) & 255U)))
        || (rem > 3U && !dec.push(uint8_t(v & 255U)))) return kOom;
  }
  out = Bytes::adopt(mv(dec)); return kOk;
}

// 规范浮点指数窗口 [-6, 20] 归一化与严格解析（与 ofstd_canonical_json.h 字节级一致）。
inline bool parseDoubleStrict(const char* p, size_t n, double& out) noexcept {
  const auto r = ::std::from_chars(p, p + n, out, kGen);
  return r.ec == kNoErr && r.ptr == p + n && isfinite(out);
}
inline St normalizeNumberText(const char* raw, size_t rn, char* out, size_t cap, size_t* outLen) noexcept {
  if (!raw || !out || !outLen) return kNull;
  size_t ePos = SIZE_MAX; for (size_t i = 0U; i < rn; ++i) if (raw[i] == 'e') { ePos = i; break; }
  if (ePos == SIZE_MAX) { if (rn > cap) return kSmall; cpy(out, raw, rn); *outLen = rn; return kOk; }
  size_t ei = ePos + 1U; bool negE = false;
  if (ei < rn && (raw[ei] == '+' || raw[ei] == '-')) { negE = raw[ei] == '-'; ++ei; }
  int exp = 0;
  for (; ei < rn; ++ei) { if (raw[ei] < '0' || raw[ei] > '9' || exp > 1000) return kInv; exp = exp * 10 + (raw[ei] - '0'); }
  if (negE) exp = -exp;
  const bool neg = ePos && raw[0] == '-';
  char digs[64]{}; size_t dn = 0U, id = 0U; bool dot = false;
  for (size_t i = neg ? 1U : 0U; i < ePos; ++i) {
    if (raw[i] == '.') { dot = true; continue; }
    if (dn >= sizeof(digs)) return kInv;
    digs[dn++] = raw[i]; if (!dot) ++id;
  }
  if (!dn) return kInv;
  size_t pos = 0U; bool ok = true;
  auto pc = [&](char c) noexcept { if (pos < cap) out[pos++] = c; else ok = false; };
  auto ps = [&](const char* s, size_t n) noexcept { if (n <= cap - pos) { cpy(out + pos, s, n); pos += n; } else ok = false; };
  if (neg) pc('-');
  const int idI = static_cast<int>(id), adj = exp + idI - 1;
  if (adj >= -6 && adj < 21) {
    const int di = idI + exp;
    if (di <= 0) { ps("0.", 2U); for (int z = 0; z < -di; ++z) pc('0'); ps(digs, dn); }
    else if (size_t(di) >= dn) { ps(digs, dn); for (size_t z = dn; z < size_t(di); ++z) pc('0'); }
    else { ps(digs, size_t(di)); pc('.'); ps(digs + size_t(di), dn - size_t(di)); }
  } else {
    pc(digs[0]);
    if (dn > 1U) {
      pc('.');
      ps(digs + 1U, dn - 1U);
    }
    pc('e');
    pc(adj < 0 ? '-' : '+');
    char eb[16]{};
    const auto er = ::std::to_chars(eb, eb + sizeof(eb), adj < 0 ? -adj : adj, 10);
    if (er.ec != kNoErr) return kSmall;
    ps(eb, size_t(er.ptr - eb));
  }
  if (!ok) return kSmall;
  *outLen = pos; return kOk;
}
template <class F> inline St fmtFloatImpl(F v, char* out, size_t cap, size_t* outLen) noexcept {
  if (!out || !outLen) return kNull;
  if (!isfinite(v)) return kInv;
  if (v == F(0)) { if (!cap) return kSmall; out[0] = '0'; *outLen = 1U; return kOk; }
  char raw[128]{};
  if constexpr (kSame<F, float>) {
    char cand[128]{};
    for (int p = 1; p <= 9; ++p) {
      const auto r = ::std::to_chars(raw, raw + sizeof(raw), v, kGen, p);
      if (r.ec != kNoErr) continue;
      size_t cn = 0U; float back = 0.0f;
      if (normalizeNumberText(raw, size_t(r.ptr - raw), cand, sizeof(cand), &cn) != kOk) continue;
      const auto d = ::std::from_chars(cand, cand + cn, back, kGen);
      if (d.ec == kNoErr && d.ptr == cand + cn && back == v) {
        if (cn > cap) return kSmall;
        cpy(out, cand, cn); *outLen = cn; return kOk;
      }
    }
  }
  const auto r = ::std::to_chars(raw, raw + sizeof(raw), v, kGen);
  return r.ec == kNoErr ? normalizeNumberText(raw, size_t(r.ptr - raw), out, cap, outLen) : kInv;
}
inline St formatCanonicalNumber(float v, char* o, size_t c, size_t* n) noexcept { return fmtFloatImpl<float>(v, o, c, n); }
inline St formatCanonicalNumber(double v, char* o, size_t c, size_t* n) noexcept { return fmtFloatImpl<double>(v, o, c, n); }
template <class F> inline St formatCanonicalNumber(F v, String& out) noexcept {
  char b[128]{}; size_t n = 0U; const St s = fmtFloatImpl<F>(v, b, sizeof(b), &n);
  if (s != kOk) return s;
  out.clear(); return out.append(b, n) ? kOk : kOom;
}

// 零 STL 规范 JSON 写入器：向 RawBuffer 输出并实时执行 JsonBudget 限额。
class JsonWriter final {
public:
  JsonWriter(RawBuffer& out, const JsonBudget& b = kDefaultJsonBudget) noexcept : out_(out), b_(b) {}
  St checkBudgetReady() const noexcept { return (!b_.maxDepth || !b_.maxNodes) ? kInv : kOk; }
  St writeNull() noexcept { const St s = enter(); return s == kOk ? writeRaw("null", 4U) : s; }
  St writeBool(bool v) noexcept { const St s = enter(); return s == kOk ? (v ? writeRaw("true", 4U) : writeRaw("false", 5U)) : s; }
  St writeInt8(int8_t v) noexcept { return writeInt(v); } St writeUint8(uint8_t v) noexcept { return writeInt(v); }
  St writeInt16(int16_t v) noexcept { return writeInt(v); } St writeUint16(uint16_t v) noexcept { return writeInt(v); }
  St writeInt32(int32_t v) noexcept { return writeInt(v); } St writeUint32(uint32_t v) noexcept { return writeInt(v); }
  St writeInt64(int64_t v) noexcept { return writeQInt(v); } St writeUint64(uint64_t v) noexcept { return writeQInt(v); }
  St writeFloat32(float v) noexcept { return writeFlt(v); } St writeFloat64(double v) noexcept { return writeFlt(v); }
  St writeString(StringView s) noexcept { const St st = enter(); return st == kOk ? writeQStr(s) : st; }

  St writeBytes(ByteSpan v) noexcept {
    St s = enter(); if (s != kOk) return s;
    RawBuffer b64; if ((s = encodeBase64Url(v, b64)) != kOk) return s;
    if (u64(b64.size()) > b_.maxStringBytes) return kInv;
    if ((s = writeRawByte('"')) != kOk || (s = writeRaw(cp(b64.data()), b64.size())) != kOk) return s;
    return writeRawByte('"');
  }
  St beginArray() noexcept { const St s = enter(); if (s != kOk) return s; ++depth_; return writeRawByte('['); }
  St writeArraySeparator(size_t i) noexcept { return i ? writeRawByte(',') : kOk; }
  St endArray() noexcept { if (!depth_) return kInt; --depth_; return writeRawByte(']'); }
  St beginObject() noexcept { const St s = enter(); if (s != kOk) return s; ++depth_; return writeRawByte('{'); }
  St writeObjectKey(StringView k, size_t i) noexcept { St s = i ? writeRawByte(',') : kOk; return (s == kOk && (s = writeQStr(k)) == kOk) ? writeRawByte(':') : s; }
  St endObject() noexcept { if (!depth_) return kInt; --depth_; return writeRawByte('}'); }

  St writeJsonValue(const JsonValue& v) noexcept {
    using K = JsonValue::Kind;
    switch (v.kind) {
      case K::null_value: return writeNull();
      case K::boolean: return writeBool(v.booleanValue);
      case K::signed_integer: return (v.signedValue < -kMaxSafeJsonInteger || v.signedValue > kMaxSafeJsonInteger) ? kInv : writeInt(v.signedValue);
      case K::unsigned_integer: return v.unsignedValue > static_cast<uint64_t>(kMaxSafeJsonInteger) ? kInv : writeInt(v.unsignedValue);
      case K::number:
        if (!isfinite(v.numberValue) || (trunc(v.numberValue) == v.numberValue && fabs(v.numberValue) > static_cast<double>(kMaxSafeJsonInteger))) return kInv;
        return writeFloat64(v.numberValue);
      case K::string: return v.stringValue.valid() ? writeString(v.stringValue.view()) : kOom;
      case K::bytes: return kInv;
      case K::array: {
        if (!v.elements.valid()) return kOom;
        St s = beginArray();
        for (size_t i = 0U; s == kOk && i < v.elements.size(); ++i) if ((s = writeArraySeparator(i)) == kOk) s = writeJsonValue(v.elements[i]);
        return s == kOk ? endArray() : s;
      }
      case K::object: {
        if (!v.members.valid()) return kOom;
        const size_t n = v.members.size(); Array<size_t> ord;
        if (n && !ord.reserve(n)) return kOom;
        for (size_t i = 0U; i < n; ++i) if (!v.members[i].key.valid() || !ord.push(i)) return kOom;
        for (size_t i = 1U; i < n; ++i) {
          const size_t cur = ord[i]; const StringView ck = v.members[cur].key.view(); size_t j = i;
          while (j && ck < v.members[ord[j - 1U]].key.view()) { ord[j] = ord[j - 1U]; --j; } ord[j] = cur;
        }
        St s = beginObject();
        for (size_t i = 0U; s == kOk && i < n; ++i) {
          const JsonMember& m = v.members[ord[i]];
          if (i && !(v.members[ord[i - 1U]].key.view() < m.key.view())) return kInv;
          if ((s = writeObjectKey(m.key.view(), i)) == kOk) s = writeJsonValue(m.value);
        }
        return s == kOk ? endObject() : s;
      }
    }
    return kInv;
  }

  St writeRaw(const char* p, size_t n) noexcept {
    if (!n) return kOk;
    if (!p) return kNull;
    if (u64(n) > b_.maxTotalBytes || u64(out_.size()) > b_.maxTotalBytes - u64(n)) return kInv;
    return out_.append(u8p(p), n) ? kOk : kOom;
  }
  St writeRawByte(char c) noexcept { return u64(out_.size()) >= b_.maxTotalBytes ? kInv : (out_.push(static_cast<uint8_t>(c)) ? kOk : kOom); }

private:
  St enter() noexcept { return (!b_.maxDepth || !b_.maxNodes || depth_ > b_.maxDepth || ++nodes_ > b_.maxNodes) ? kInv : kOk; }
  template <class I> St writeInt(I v) noexcept {
    const St s = enter(); if (s != kOk) return s;
    char b[32]{}; const auto r = ::std::to_chars(b, b + sizeof(b), v, 10);
    return r.ec == kNoErr ? writeRaw(b, size_t(r.ptr - b)) : kInt;
  }
  template <class I> St writeQInt(I v) noexcept {
    char b[32]{}; const auto r = ::std::to_chars(b, b + sizeof(b), v, 10);
    return r.ec == kNoErr ? writeString(StringView(b, size_t(r.ptr - b))) : kInt;
  }
  template <class F> St writeFlt(F v) noexcept {
    St s = enter(); if (s != kOk) return s;
    char b[128]{}; size_t n = 0U; return (s = fmtFloatImpl<F>(v, b, sizeof(b), &n)) == kOk ? writeRaw(b, n) : s;
  }
  St writeQStr(StringView s) noexcept {
    if (u64(s.size()) > b_.maxStringBytes) return kInv;
    St st = validateUtf8(u8p(s.data()), s.size(), true);
    if (st != kOk || (st = writeRawByte('"')) != kOk) return st;
    static constexpr char kH[] = "0123456789abcdef";
    for (size_t i = 0U; i < s.size(); ++i) {
      const uint8_t c = static_cast<uint8_t>(s[i]);
      const char* esc = c == '"' ? "\\\"" : c == '\\' ? "\\\\" : c == '\b' ? "\\b" : c == '\f' ? "\\f" : c == '\n' ? "\\n" : c == '\r' ? "\\r" : c == '\t' ? "\\t" : nullptr;
      if (esc) st = writeRaw(esc, 2U);
      else if (c < 0x20U) { const char e[6] = {'\\', 'u', '0', '0', kH[c >> 4U], kH[c & 0x0fU]}; st = writeRaw(e, 6U); }
      else st = writeRawByte(static_cast<char>(c));
      if (st != kOk) return st;
    }
    return writeRawByte('"');
  }
  RawBuffer& out_; JsonBudget b_; uint32_t depth_ = 0U; uint64_t nodes_ = 0U;
};

struct ParsedJson;
struct ParsedJsonMember;
template <> struct IsRecursiveCopyable<ParsedJson> : ::std::true_type {};
template <> struct IsRecursiveCopyable<ParsedJsonMember> : ::std::true_type {};

// 已校验 Canonical JSON 语法树（对象键严格递增，支持二分查找）。
struct ParsedJson final {
  enum class Kind { null_value, boolean, number, string, array, object };
  Kind kind = Kind::null_value; bool booleanValue = false; String text; Array<ParsedJson> elements; Array<ParsedJsonMember> members;
  ParsedJson() noexcept = default; inline ~ParsedJson() noexcept; inline ParsedJson(const ParsedJson&) noexcept;
  inline ParsedJson& operator=(const ParsedJson&) noexcept; inline ParsedJson(ParsedJson&&) noexcept; inline ParsedJson& operator=(ParsedJson&&) noexcept;
  inline const ParsedJson* findMember(StringView k) const noexcept;
};
struct ParsedJsonMember final { String key; ParsedJson value; };
inline ParsedJson::~ParsedJson() noexcept = default; inline ParsedJson::ParsedJson(const ParsedJson&) noexcept = default;
inline ParsedJson& ParsedJson::operator=(const ParsedJson&) noexcept = default; inline ParsedJson::ParsedJson(ParsedJson&&) noexcept = default;
inline ParsedJson& ParsedJson::operator=(ParsedJson&&) noexcept = default;

inline const ParsedJson* ParsedJson::findMember(StringView k) const noexcept {
  if (kind != Kind::object) return nullptr;
  size_t lo = 0U, hi = members.size();
  while (lo < hi) { const size_t m = lo + (hi - lo) / 2U; if (members[m].key.view() < k) lo = m + 1U; else hi = m; }
  return (lo < members.size() && members[lo].key.view() == k) ? &members[lo].value : nullptr;
}

// 单遍严格 Canonical JSON v2 校验与解析器。
class JsonParser final {
  using K = ParsedJson::Kind;
public:
  JsonParser(ByteSpan in, const JsonBudget& b = kDefaultJsonBudget) noexcept : in_(in), b_(b) {}
  St parse(ParsedJson& out) noexcept {
    if (!b_.maxDepth || !b_.maxNodes || u64(in_.size()) > b_.maxTotalBytes) return kInv;
    St s = validateUtf8(in_.data(), in_.size(), true); if (s != kOk) return s;
    out = ParsedJson{}; return ((s = parseVal(0U, out)) == kOk) ? (pos_ == in_.size() ? kOk : kInv) : s;
  }
private:
  char peek() const noexcept { return pos_ < in_.size() ? static_cast<char>(in_[pos_]) : '\0'; }
  bool take(char* c) noexcept { if (pos_ >= in_.size()) return false; *c = static_cast<char>(in_[pos_++]); return true; }
  bool expect(char e) noexcept { char c = 0; return take(&c) && c == e; }
  bool match(const char* s, size_t n) noexcept { if (in_.size() - pos_ < n || memcmp(in_.data() + pos_, s, n) != 0) return false; pos_ += n; return true; }
  static int hexLow(char c) noexcept { return (c >= '0' && c <= '9') ? (c - '0') : ((c >= 'a' && c <= 'f') ? (10 + c - 'a') : -1); }

  St parseVal(uint32_t d, ParsedJson& out) noexcept {
    if (d > b_.maxDepth || ++nodes_ > b_.maxNodes || pos_ >= in_.size()) return kInv;
    switch (peek()) {
      case '[': return parseArr(d, out);
      case '{': return parseObj(d, out);
      case '"': out.kind = K::string; return parseStr(out.text);
      case 't': if (!match("true", 4U)) return kInv; out.kind = K::boolean; out.booleanValue = true; return kOk;
      case 'f': if (!match("false", 5U)) return kInv; out.kind = K::boolean; out.booleanValue = false; return kOk;
      case 'n': if (!match("null", 4U)) return kInv; out.kind = K::null_value; return kOk;
      default: return parseNum(out);
    }
  }
  St parseArr(uint32_t d, ParsedJson& out) noexcept {
    if (!expect('[')) return kInv;
    out.kind = K::array;
    if (peek() == ']') { ++pos_; return kOk; }
    for (;;) {
      ParsedJson it; const St s = parseVal(d + 1U, it); if (s != kOk) return s;
      if (!out.elements.push(mv(it))) return kOom;
      if (peek() == ',') { ++pos_; continue; }
      return expect(']') ? kOk : kInv;
    }
  }
  St parseObj(uint32_t d, ParsedJson& out) noexcept {
    if (!expect('{')) return kInv;
    out.kind = K::object;
    if (peek() == '}') { ++pos_; return kOk; }
    for (;;) {
      if (peek() != '"') return kInv;
      String k; St s = parseStr(k); if (s != kOk) return s;
      if (!out.members.empty() && !(out.members[out.members.size() - 1U].key.view() < k.view())) return kInv;
      if (!expect(':')) return kInv;
      ParsedJson v; if ((s = parseVal(d + 1U, v)) != kOk) return s;
      if (!out.members.push(ParsedJsonMember{mv(k), mv(v)})) return kOom;
      if (peek() == ',') { ++pos_; continue; }
      return expect('}') ? kOk : kInv;
    }
  }
  St parseStr(String& out) noexcept {
    if (!expect('"')) return kInv;
    out.clear();
    for (;;) {
      char c = 0; if (!take(&c)) return kInv;
      const uint8_t b = static_cast<uint8_t>(c);
      if (b == '"') return kOk;
      if (b < 0x20U) return kInv;
      uint8_t dec = b;
      if (b == '\\') {
        char e = 0; if (!take(&e)) return kInv;
        if (e == '"' || e == '\\') dec = static_cast<uint8_t>(e);
        else if (e == 'b') dec = '\b'; else if (e == 'f') dec = '\f'; else if (e == 'n') dec = '\n';
        else if (e == 'r') dec = '\r'; else if (e == 't') dec = '\t';
        else if (e == 'u') {
          char u0 = 0, u1 = 0, hi = 0, lo = 0;
          if (!take(&u0) || !take(&u1) || !take(&hi) || !take(&lo) || u0 != '0' || u1 != '0') return kInv;
          const int h = hexLow(hi), l = hexLow(lo); if (h < 0 || l < 0) return kInv;
          const unsigned v = static_cast<unsigned>(h * 16 + l);
          if (!v || v >= 0x20U || v == 0x08U || v == 0x09U || v == 0x0aU || v == 0x0cU || v == 0x0dU) return kInv;
          dec = static_cast<uint8_t>(v);
        } else return kInv;
      }
      if (u64(out.size()) >= b_.maxStringBytes) return kInv;
      if (!out.push(static_cast<char>(dec))) return kOom;
    }
  }
  St parseNum(ParsedJson& out) noexcept {
    const size_t s = pos_;
    if (peek() == '-') ++pos_;
    if (peek() == '0') { ++pos_; if (peek() >= '0' && peek() <= '9') return kInv; }
    else { if (peek() < '1' || peek() > '9') return kInv; while (peek() >= '0' && peek() <= '9') ++pos_; }
    if (peek() == '.') { ++pos_; const size_t fs = pos_; while (peek() >= '0' && peek() <= '9') ++pos_; if (fs == pos_ || in_[pos_ - 1U] == '0') return kInv; }
    if (peek() == 'e') { ++pos_; if (peek() != '+' && peek() != '-') return kInv; ++pos_; if (peek() < '1' || peek() > '9') return kInv; while (peek() >= '0' && peek() <= '9') ++pos_; }
    const size_t n = pos_ - s; const char* tok = cp(in_.data() + s); double v = 0.0; char canon[128]{}; size_t cn = 0U;
    if (!parseDoubleStrict(tok, n, v) || fmtFloatImpl<double>(v, canon, sizeof(canon), &cn) != kOk || cn != n || memcmp(canon, tok, n) != 0) return kInv;
    out.kind = K::number; out.text = String(tok, n); return out.text.valid() ? kOk : kOom;
  }
  ByteSpan in_; JsonBudget b_; size_t pos_ = 0U; uint64_t nodes_ = 0U;
};

template <class I> inline St parseCanonInt(StringView t, I& out) noexcept {
  if (t.empty() || !t.data()) return kInv;
  I v{}; const auto p = ::std::from_chars(t.data(), t.data() + t.size(), v, 10);
  if (p.ec != kNoErr || p.ptr != t.data() + t.size()) return kInv;
  char b[32]{}; const auto e = ::std::to_chars(b, b + sizeof(b), v, 10);
  const size_t n = size_t(e.ptr - b);
  if (e.ec != kNoErr || n != t.size() || memcmp(b, t.data(), n) != 0) return kInv;
  out = v; return kOk;
}

inline St lowerToJsonValue(const ParsedJson& in, JsonValue& out) noexcept {
  using K = ParsedJson::Kind;
  switch (in.kind) {
    case K::null_value: out = JsonValue::null(); return kOk;
    case K::boolean: out = JsonValue::boolean(in.booleanValue); return kOk;
    case K::string: out = JsonValue::string(in.text.view()); return out.stringValue.valid() ? kOk : kOom;
    case K::number: {
      double v = 0.0;
      if (!parseDoubleStrict(in.text.data(), in.text.size(), v) || (trunc(v) == v && fabs(v) > static_cast<double>(kMaxSafeJsonInteger))) return kInv;
      out = JsonValue::number(v); return kOk;
    }
    case K::array: {
      Array<JsonValue> items; if (!in.elements.empty() && !items.reserve(in.elements.size())) return kOom;
      for (size_t i = 0U; i < in.elements.size(); ++i) {
        JsonValue it; const St s = lowerToJsonValue(in.elements[i], it); if (s != kOk) return s;
        if (!items.push(mv(it))) return kOom;
      }
      out = JsonValue::array(mv(items)); return kOk;
    }
    case K::object: {
      Array<JsonMember> ms; if (!in.members.empty() && !ms.reserve(in.members.size())) return kOom;
      for (size_t i = 0U; i < in.members.size(); ++i) {
        String k(in.members[i].key.view()); JsonValue v; if (!k.valid()) return kOom;
        const St s = lowerToJsonValue(in.members[i].value, v); if (s != kOk) return s;
        if (!ms.push(JsonMember{mv(k), mv(v)})) return kOom;
      }
      out = JsonValue::object(mv(ms)); return kOk;
    }
  }
  return kInv;
}

// 规范 JSON 类型特化框架：生成 struct/enum 只需特化 encodeTo(writer, val) 与 decodeFrom(parsed, outVal)。
using PK = ParsedJson::Kind;
template <class T, class Enable = void> struct JsonTraits;

template <> struct JsonTraits<bool> {
  static St encodeTo(JsonWriter& w, bool v) noexcept { return w.writeBool(v); }
  static St decodeFrom(const ParsedJson& p, bool& o) noexcept { if (p.kind != PK::boolean) return kInv; o = p.booleanValue; return kOk; }
};
template <class I> requires (::std::is_integral_v<I> && !kSame<I, bool> && sizeof(I) <= 4U)
struct JsonTraits<I> {
  static St encodeTo(JsonWriter& w, I v) noexcept { if constexpr (::std::is_signed_v<I>) return w.writeInt32(int32_t(v)); else return w.writeUint32(uint32_t(v)); }
  static St decodeFrom(const ParsedJson& p, I& o) noexcept { return p.kind == PK::number ? parseCanonInt<I>(p.text.view(), o) : kInv; }
};
template <class I> requires (::std::is_integral_v<I> && sizeof(I) == 8U)
struct JsonTraits<I> {
  static St encodeTo(JsonWriter& w, I v) noexcept { if constexpr (::std::is_signed_v<I>) return w.writeInt64(int64_t(v)); else return w.writeUint64(uint64_t(v)); }
  static St decodeFrom(const ParsedJson& p, I& o) noexcept { return p.kind == PK::string ? parseCanonInt<I>(p.text.view(), o) : kInv; }
};
template <class F> requires (kSame<F, float> || kSame<F, double>)
struct JsonTraits<F> {
  static St encodeTo(JsonWriter& w, F v) noexcept { if constexpr (kSame<F, float>) return w.writeFloat32(v); else return w.writeFloat64(v); }
  static St decodeFrom(const ParsedJson& p, F& o) noexcept {
    double raw = 0.0; char c[128]{}; size_t cn = 0U;
    if (p.kind != PK::number || !parseDoubleStrict(p.text.data(), p.text.size(), raw)) return kInv;
    const F v = F(raw);
    if (fmtFloatImpl<F>(v, c, sizeof(c), &cn) != kOk || cn != p.text.size() || memcmp(c, p.text.data(), cn) != 0) return kInv;
    o = v; return kOk;
  }
};
template <> struct JsonTraits<String> {
  static St encodeTo(JsonWriter& w, const String& v) noexcept { return v.valid() ? w.writeString(v.view()) : kOom; }
  static St decodeFrom(const ParsedJson& p, String& o) noexcept { if (p.kind != PK::string) return kInv; o = p.text; return o.valid() ? kOk : kOom; }
};
template <> struct JsonTraits<Bytes> {
  static St encodeTo(JsonWriter& w, const Bytes& v) noexcept { return v.valid() ? w.writeBytes(v.view()) : kOom; }
  static St decodeFrom(const ParsedJson& p, Bytes& o) noexcept { return p.kind == PK::string ? decodeBase64Url(p.text.view(), o) : kInv; }
};
template <> struct JsonTraits<JsonValue> {
  static St encodeTo(JsonWriter& w, const JsonValue& v) noexcept { return w.writeJsonValue(v); }
  static St decodeFrom(const ParsedJson& p, JsonValue& o) noexcept { return lowerToJsonValue(p, o); }
};
template <class T> struct JsonTraits<Array<T>> {
  static St encodeTo(JsonWriter& w, const Array<T>& v) noexcept {
    if (!v.valid()) return kOom;
    St s = w.beginArray();
    for (size_t i = 0U; s == kOk && i < v.size(); ++i) if ((s = w.writeArraySeparator(i)) == kOk) s = JsonTraits<T>::encodeTo(w, v[i]);
    return s == kOk ? w.endArray() : s;
  }
  static St decodeFrom(const ParsedJson& p, Array<T>& o) noexcept {
    if (p.kind != PK::array) return kInv;
    Array<T> res; if (!p.elements.empty() && !res.reserve(p.elements.size())) return kOom;
    for (size_t i = 0U; i < p.elements.size(); ++i) {
      T it{}; const St s = JsonTraits<T>::decodeFrom(p.elements[i], it); if (s != kOk) return s;
      if (!res.push(mv(it))) return kOom;
    }
    o = mv(res); return kOk;
  }
};
template <class V> struct JsonTraits<Map<V>> {
  static St encodeTo(JsonWriter& w, const Map<V>& v) noexcept {
    if (!v.valid()) return kOom;
    St s = w.beginObject(); size_t i = 0U;
    for (const MapEntry<V>& e : v) { if (s != kOk) return s; if ((s = w.writeObjectKey(e.key.view(), i++)) == kOk) s = JsonTraits<V>::encodeTo(w, e.value); }
    return s == kOk ? w.endObject() : s;
  }
  static St decodeFrom(const ParsedJson& p, Map<V>& o) noexcept {
    if (p.kind != PK::object) return kInv;
    Map<V> res;
    for (size_t i = 0U; i < p.members.size(); ++i) {
      V it{}; const St s = JsonTraits<V>::decodeFrom(p.members[i].value, it); if (s != kOk) return s;
      if (!res.set(p.members[i].key.view(), mv(it))) return kOom;
    }
    o = mv(res); return kOk;
  }
};
template <class T> struct JsonTraits<Optional<T>> {
  static St encodeTo(JsonWriter& w, const Optional<T>& v) noexcept { return v.has_value() ? JsonTraits<T>::encodeTo(w, *v) : w.writeNull(); }
  static St decodeFrom(const ParsedJson& p, Optional<T>& o) noexcept {
    if (p.kind == PK::null_value) { o.reset(); return kOk; }
    T it{}; const St s = JsonTraits<T>::decodeFrom(p, it); if (s != kOk) return s;
    o.emplace(mv(it)); return kOk;
  }
};

// 生成 struct / enum 特化字段与枚举校验辅助。
template <class T> inline St encodeStructField(JsonWriter& w, StringView k, const T& v, size_t i) noexcept {
  const St s = w.writeObjectKey(k, i); return s == kOk ? JsonTraits<T>::encodeTo(w, v) : s;
}
template <class T> inline St decodeStructField(const ParsedJson& o, StringView k, T& out) noexcept {
  if (o.kind != PK::object) return kInv;
  const ParsedJson* f = o.findMember(k); return f ? JsonTraits<T>::decodeFrom(*f, out) : kInv;
}
inline St verifyClosedStruct(const ParsedJson& o, size_t n) noexcept { return (o.kind == PK::object && o.members.size() == n) ? kOk : kInv; }
template <class E> inline St encodeEnumValue(JsonWriter& w, E v, const int64_t* a, size_t n) noexcept {
  const int64_t r = int64_t(v); for (size_t i = 0U; i < n; ++i) if (a[i] == r) return w.writeInt32(int32_t(r)); return kInv;
}
template <class E> inline St decodeEnumValue(const ParsedJson& p, const int64_t* a, size_t n, E& out) noexcept {
  int32_t r = 0; const St s = JsonTraits<int32_t>::decodeFrom(p, r); if (s != kOk) return s;
  for (size_t i = 0U; i < n; ++i) if (a[i] == int64_t(r)) { out = static_cast<E>(r); return kOk; }
  return kInv;
}

// 顶层 Canonical JSON v2 编解码入口。
template <class T> inline St encodeCanonicalJson(const T& v, Bytes& out, const JsonBudget& b = kDefaultJsonBudget) noexcept {
  RawBuffer buf; JsonWriter w(buf, b); St s = w.checkBudgetReady();
  if (s != kOk || (s = JsonTraits<T>::encodeTo(w, v)) != kOk) return s;
  out = Bytes::adopt(mv(buf)); return kOk;
}
template <class T> inline St decodeCanonicalJson(ByteSpan bytes, T& out, const JsonBudget& b = kDefaultJsonBudget) noexcept {
  ParsedJson root; JsonParser p(bytes, b); const St s = p.parse(root);
  return s == kOk ? JsonTraits<T>::decodeFrom(root, out) : s;
}
template <class T> inline St decodeCanonicalJson(StringView text, T& out, const JsonBudget& b = kDefaultJsonBudget) noexcept {
  return decodeCanonicalJson<T>(ByteSpan(text), out, b);
}

}  // namespace detail

using detail::decodeCanonicalJson;
using detail::encodeCanonicalJson;

inline Result<JsonValue> JsonValue::parse(StringView json, const JsonBudget& b) noexcept {
  JsonValue out; const ofsn_status_t s = d_::decodeCanonicalJson<JsonValue>(ByteSpan(json), out, b);
  return s == OFSN_OK ? Result<JsonValue>::success(d_::mv(out)) : Result<JsonValue>::failure("json", s);
}
inline Result<String> JsonValue::stringify(const JsonBudget& b) const noexcept {
  Bytes enc; const ofsn_status_t s = d_::encodeCanonicalJson<JsonValue>(*this, enc, b);
  if (s != OFSN_OK) return Result<String>::failure("json", s);
  String t(d_::cp(enc.data()), enc.size());
  return t.valid() ? Result<String>::success(d_::mv(t)) : Result<String>::failure("json", OFSN_ERR_RESOURCE_EXHAUSTED);
}

}  // namespace openfsn

#endif /* __cplusplus */
#endif /* OPENFSN_OFSL_CPP_JSON_HPP */
