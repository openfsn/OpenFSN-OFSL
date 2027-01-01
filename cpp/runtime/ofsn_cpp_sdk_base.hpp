// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/header-only-zero-stl-cpp-sdk
// OFSL v3 零异常、零 STL 容器、100% Header-Only C++20 SDK 共享底座（严守 P6，全 noexcept）。
#ifndef OPENFSN_OFSL_CPP_SDK_BASE_HPP
#define OPENFSN_OFSL_CPP_SDK_BASE_HPP

#include "ofsn_runtime.h"

#ifdef __cplusplus

#include <initializer_list>
#include <limits.h>
#include <new>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <type_traits>

#if defined(_WIN32)
#if !defined(_WINBASE_) && !defined(_SYNCHAPI_H_)
extern "C" __declspec(dllimport) void __stdcall Sleep(unsigned long ms);
#endif
#if !defined(_WINBASE_) && !defined(_PROCESSTHREADSAPI_H_)
extern "C" __declspec(dllimport) int __stdcall SwitchToThread(void);
#endif
#elif !defined(__EMSCRIPTEN__) && !defined(__wasm__)
#include <sched.h>
#include <time.h>
#endif

namespace openfsn {

namespace detail {

template <class T> using InitList = ::std::initializer_list<T>;
template <class T> struct IsRecursiveCopyable : ::std::false_type {};
template <class T> inline constexpr bool kCopy = ::std::is_copy_constructible_v<T>;
template <class T> inline constexpr bool kDef = ::std::is_default_constructible_v<T>;
template <class T> inline constexpr bool kArrayCopy = ::std::disjunction<IsRecursiveCopyable<T>, ::std::is_copy_constructible<T>>::value;
template <class T> inline constexpr bool kArrayDef = ::std::disjunction<IsRecursiveCopyable<T>, ::std::is_default_constructible<T>>::value;
template <class T> using RmRef = typename ::std::remove_reference<T>::type;
template <class T> using Dec = typename ::std::decay<T>::type;
template <class T, class U> inline constexpr bool kSame = ::std::is_same_v<T, U>;

template <class T> constexpr RmRef<T>&& mv(T&& v) noexcept { return static_cast<RmRef<T>&&>(v); }
template <class T> constexpr T&& fw(RmRef<T>& v) noexcept { return static_cast<T&&>(v); }
template <class T> constexpr T&& fw(RmRef<T>&& v) noexcept {
  static_assert(!::std::is_lvalue_reference_v<T>); return static_cast<T&&>(v);
}
template <class T, class U = T> constexpr T xchg(T& d, U&& n) noexcept { T p = mv(d); d = fw<U>(n); return p; }
template <class T> constexpr T zero(T& d) noexcept { return xchg(d, T{}); }
template <class T, class... A> inline void putAt(T* p, A&&... a) noexcept { ::new (static_cast<void*>(p)) T(fw<A>(a)...); }
constexpr uint64_t u64(size_t n) noexcept { return static_cast<uint64_t>(n); }
constexpr size_t sz(uint64_t n) noexcept { return static_cast<size_t>(n); }
inline const uint8_t* u8p(const char* p) noexcept { return reinterpret_cast<const uint8_t*>(p); }
inline const char* cp(const uint8_t* p) noexcept { return reinterpret_cast<const char*>(p); }

inline constexpr size_t cstrLen(const char* s) noexcept {
  if (!s) return 0U;
  if (!::std::is_constant_evaluated()) return strlen(s);
  size_t n = 0U; while (s[n]) ++n; return n;
}
inline bool addSz(size_t a, size_t b, size_t* o) noexcept { if (!o || a > SIZE_MAX - b) return false; *o = a + b; return true; }
inline bool mulSz(size_t a, size_t b, size_t* o) noexcept { if (!o || (a && b > SIZE_MAX / a)) return false; *o = a * b; return true; }
inline size_t growCap(size_t cur, size_t need, size_t init) noexcept {
  size_t n = cur ? cur : init; while (n < need) { if (n > SIZE_MAX / 2U) return need; n *= 2U; } return n;
}
inline void cpy(void* d, const void* s, size_t n) noexcept { if (n) memcpy(d, s, n); }
inline void mov(void* d, const void* s, size_t n) noexcept { if (n) memmove(d, s, n); }
inline int cmpU8(const uint8_t* a, size_t an, const uint8_t* b, size_t bn) noexcept {
  const size_t n = an < bn ? an : bn;
  if (n) { const int c = memcmp(a, b, n); if (c) return c; }
  return an < bn ? -1 : (an > bn ? 1 : 0);
}

// 跨平台轮询退避：零线程/时钟库依赖，与 Windows <windows.h> 任意包含顺序零冲突。
inline void pollYield(uint32_t us) noexcept {
#if defined(_WIN32)
  if (!us) (void)::SwitchToThread();
  else ::Sleep(us < 1000U ? 1UL : static_cast<unsigned long>(us / 1000U));
#elif defined(__EMSCRIPTEN__) || defined(__wasm__)
  (void)us;
#else
  if (!us) (void)::sched_yield();
  else { struct timespec ts{static_cast<time_t>(us / 1000000U), static_cast<long>((us % 1000000U) * 1000U)}; (void)::nanosleep(&ts, nullptr); }
#endif
}

struct CallbackScopeAccess;

}  // namespace detail
namespace d_ = detail;

// 纯值错误载体（非异常类），全方法 noexcept。
struct Error final {
  ofsn_status_t code = OFSN_OK; const char* module = "";
  constexpr bool ok() const noexcept { return code == OFSN_OK; }
  constexpr bool isError() const noexcept { return code != OFSN_OK; }
  const char* name() const noexcept { return ofsn_status_name_get(code); }
  const char* message() const noexcept { return ofsn_status_message_get(code); }
  bool operator==(const Error& o) const noexcept { return code == o.code && strcmp(module ? module : "", o.module ? o.module : "") == 0; }
};

// 零 STL 可选值类型。
struct NullOptTag final { explicit constexpr NullOptTag() noexcept = default; };
using NullOpt = NullOptTag;
inline constexpr NullOptTag nullopt{};

template <class T> class Optional final {
public:
  constexpr Optional() noexcept = default;
  constexpr Optional(NullOptTag) noexcept {}
  Optional(const T& v) noexcept requires d_::kCopy<T> : on_(true) { d_::putAt(&s_.v, v); }
  Optional(T&& v) noexcept : on_(true) { d_::putAt(&s_.v, d_::mv(v)); }
  ~Optional() noexcept { reset(); }
  Optional(const Optional& o) noexcept requires d_::kCopy<T> : on_(o.on_) { if (on_) d_::putAt(&s_.v, o.s_.v); }
  Optional& operator=(const Optional& o) noexcept requires d_::kCopy<T> { if (this != &o) { reset(); if (o.on_) { d_::putAt(&s_.v, o.s_.v); on_ = true; } } return *this; }
  Optional(Optional&& o) noexcept : on_(o.on_) { if (on_) d_::putAt(&s_.v, d_::mv(o.s_.v)); }
  Optional& operator=(Optional&& o) noexcept { if (this != &o) { reset(); if (o.on_) { d_::putAt(&s_.v, d_::mv(o.s_.v)); on_ = true; } } return *this; }
  Optional& operator=(NullOptTag) noexcept { reset(); return *this; }
  bool has_value() const noexcept { return on_; }
  explicit operator bool() const noexcept { return on_; }
  T& value() & noexcept { return s_.v; } const T& value() const& noexcept { return s_.v; } T&& value() && noexcept { return d_::mv(s_.v); }
  T valueOr(T fb) const& noexcept requires d_::kCopy<T> { return on_ ? s_.v : d_::mv(fb); }
  T valueOr(T fb) && noexcept { return on_ ? d_::mv(s_.v) : d_::mv(fb); }
  T& operator*() & noexcept { return s_.v; } const T& operator*() const& noexcept { return s_.v; } T&& operator*() && noexcept { return d_::mv(s_.v); }
  T* operator->() noexcept { return &s_.v; } const T* operator->() const noexcept { return &s_.v; }
  void reset() noexcept { if (on_) { s_.v.~T(); on_ = false; } }
  template <class... A> T& emplace(A&&... a) noexcept { reset(); d_::putAt(&s_.v, d_::fw<A>(a)...); on_ = true; return s_.v; }
  bool operator==(const Optional& o) const noexcept { return on_ == o.on_ && (!on_ || s_.v == o.s_.v); }
  bool operator==(NullOptTag) const noexcept { return !on_; }
private:
  union Store { uint8_t d; T v; constexpr Store() noexcept : d(0U) {} ~Store() noexcept {} } s_;
  bool on_ = false;
};

// 零异常结果模板（基于 Optional<T> 自动支持只移资源与不可默认构造类型）。
template <class T> class Result final {
public:
  Result() noexcept = default;
  static Result success(T v) noexcept { Result r; r.err_ = {OFSN_OK, ""}; r.val_.emplace(d_::mv(v)); return r; }
  static Result failure(const char* m, ofsn_status_t c) noexcept { Result r; r.err_ = {c == OFSN_OK ? OFSN_ERR_INTERNAL : c, m ? m : ""}; return r; }
  static Result failure(const Error& e) noexcept { return failure(e.module, e.code); }
  bool ok() const noexcept { return val_.has_value(); }
  explicit operator bool() const noexcept { return ok(); }
  ofsn_status_t code() const noexcept { return ok() ? OFSN_OK : err_.code; }
  ofsn_status_t status() const noexcept { return code(); }
  const Error& error() const noexcept { return err_; }
  const char* name() const noexcept { return err_.name(); }
  const char* message() const noexcept { return err_.message(); }
  T& value() & noexcept { return val_.value(); } const T& value() const& noexcept { return val_.value(); } T&& value() && noexcept { return d_::mv(val_).value(); }
  T valueOr(T fb) const& noexcept requires d_::kCopy<T> { return val_.valueOr(d_::mv(fb)); }
  T valueOr(T fb) && noexcept { return d_::mv(val_).valueOr(d_::mv(fb)); }
  T& operator*() & noexcept { return *val_; } const T& operator*() const& noexcept { return *val_; } T&& operator*() && noexcept { return *d_::mv(val_); }
  T* operator->() noexcept { return val_.operator->(); } const T* operator->() const noexcept { return val_.operator->(); }
private:
  Optional<T> val_; Error err_{OFSN_ERR_NOT_INITIALIZED, ""};
};

template <> class Result<void> final {
public:
  constexpr Result() noexcept = default;
  static constexpr Result success() noexcept { return Result(Error{OFSN_OK, ""}); }
  static constexpr Result failure(const char* m, ofsn_status_t c) noexcept { return Result(Error{c == OFSN_OK ? OFSN_ERR_INTERNAL : c, m ? m : ""}); }
  static constexpr Result failure(const Error& e) noexcept { return failure(e.module, e.code); }
  constexpr bool ok() const noexcept { return err_.code == OFSN_OK; }
  constexpr explicit operator bool() const noexcept { return ok(); }
  constexpr ofsn_status_t code() const noexcept { return err_.code; }
  constexpr ofsn_status_t status() const noexcept { return err_.code; }
  constexpr const Error& error() const noexcept { return err_; }
  const char* name() const noexcept { return err_.name(); }
  const char* message() const noexcept { return err_.message(); }
private:
  constexpr explicit Result(Error e) noexcept : err_(e) {}
  Error err_{OFSN_OK, ""};
};
using Status = Result<void>;

// 非拥有 UTF-8 字符串视图与只读字节视图。
class StringView final {
public:
  constexpr StringView() noexcept = default;
  constexpr StringView(const char* p, size_t n) noexcept : p_(p), n_(n) {}
  constexpr StringView(const char* s) noexcept : p_(s), n_(d_::cstrLen(s)) {}
  constexpr const char* data() const noexcept { return p_; }
  constexpr size_t size() const noexcept { return n_; }
  constexpr bool empty() const noexcept { return !n_; }
  constexpr char operator[](size_t i) const noexcept { return p_[i]; }
  constexpr const char* begin() const noexcept { return p_; }
  constexpr const char* end() const noexcept { return p_ ? p_ + n_ : nullptr; }
  constexpr StringView substr(size_t o, size_t c = SIZE_MAX) const noexcept { return o >= n_ ? StringView() : StringView(p_ + o, c < n_ - o ? c : n_ - o); }
  friend bool operator==(StringView a, StringView b) noexcept { return a.n_ == b.n_ && d_::cmpU8(d_::u8p(a.p_), a.n_, d_::u8p(b.p_), b.n_) == 0; }
private:
  const char* p_ = nullptr; size_t n_ = 0U;
};
inline bool operator<(StringView a, StringView b) noexcept { return d_::cmpU8(d_::u8p(a.data()), a.size(), d_::u8p(b.data()), b.size()) < 0; }

class ByteSpan final {
public:
  constexpr ByteSpan() noexcept = default;
  constexpr ByteSpan(const uint8_t* p, size_t n) noexcept : p_(p), n_(n) {}
  ByteSpan(StringView sv) noexcept : p_(d_::u8p(sv.data())), n_(sv.size()) {}
  template <size_t N> constexpr ByteSpan(const uint8_t (&a)[N]) noexcept : p_(a), n_(N) {}
  constexpr const uint8_t* data() const noexcept { return p_; }
  constexpr size_t size() const noexcept { return n_; }
  constexpr bool empty() const noexcept { return !n_; }
  constexpr uint8_t operator[](size_t i) const noexcept { return p_[i]; }
  constexpr const uint8_t* begin() const noexcept { return p_; }
  constexpr const uint8_t* end() const noexcept { return p_ ? p_ + n_ : nullptr; }
  constexpr ByteSpan subspan(size_t o, size_t c = SIZE_MAX) const noexcept { return o >= n_ ? ByteSpan() : ByteSpan(p_ + o, c < n_ - o ? c : n_ - o); }
  friend bool operator==(ByteSpan a, ByteSpan b) noexcept { return a.n_ == b.n_ && d_::cmpU8(a.p_, a.n_, b.p_, b.n_) == 0; }
private:
  const uint8_t* p_ = nullptr; size_t n_ = 0U;
};

// 底层 RAII 字节缓冲（严格走 P6 ofsn_alloc/ofsn_free，只移不可拷贝）。
class RawBuffer final {
public:
  constexpr RawBuffer() noexcept = default;
  ~RawBuffer() noexcept { reset(); }
  RawBuffer(const RawBuffer&) = delete; RawBuffer& operator=(const RawBuffer&) = delete;
  RawBuffer(RawBuffer&& o) noexcept : p_(d_::zero(o.p_)), n_(d_::zero(o.n_)), c_(d_::zero(o.c_)) {}
  RawBuffer& operator=(RawBuffer&& o) noexcept { if (this != &o) { reset(); p_ = d_::zero(o.p_); n_ = d_::zero(o.n_); c_ = d_::zero(o.c_); } return *this; }
  static RawBuffer adopt(uint8_t* p, size_t n, size_t c) noexcept { RawBuffer b; b.p_ = p; b.n_ = n; b.c_ = c; return b; }
  uint8_t* data() noexcept { return p_; } const uint8_t* data() const noexcept { return p_; }
  size_t size() const noexcept { return n_; } size_t capacity() const noexcept { return c_; } bool empty() const noexcept { return !n_; }
  bool reserve(size_t need) noexcept {
    if (need <= c_) return true;
    size_t nxt = d_::growCap(c_, need, 32U);
    for (int k = 0; k < 2; ++k) {
      void* m = ofsn_alloc(d_::u64(nxt));
      if (m) {
        if (p_) { if (n_) d_::cpy(m, p_, n_); ofsn_free(p_); }
        p_ = static_cast<uint8_t*>(m); c_ = nxt; return true;
      }
      if (nxt == need) break;
      nxt = need;
    }
    return false;
  }
  bool resize(size_t n) noexcept { if (n > c_ && !reserve(n)) return false; if (n > n_) memset(p_ + n_, 0, n - n_); n_ = n; return true; }
  bool append(const uint8_t* src, size_t n) noexcept {
    if (!n) return true;
    size_t nxt = 0U; if (!src || !d_::addSz(n_, n, &nxt)) return false;
    const bool alias = p_ && src >= p_ && src < p_ + n_; const size_t off = alias ? static_cast<size_t>(src - p_) : 0U;
    if (!reserve(nxt)) return false;
    if (alias) d_::mov(p_ + n_, p_ + off, n); else d_::cpy(p_ + n_, src, n);
    n_ = nxt; return true;
  }
  bool push(uint8_t b) noexcept { size_t nxt = 0U; if (n_ == c_ && (!d_::addSz(n_, 1U, &nxt) || !reserve(nxt))) return false; p_[n_++] = b; return true; }
  void clear() noexcept { n_ = 0U; }
  void reset() noexcept { if (p_) { ofsn_free(p_); p_ = nullptr; } n_ = 0U; c_ = 0U; }
  uint8_t* release(size_t* os = nullptr, size_t* oc = nullptr) noexcept { if (os) *os = n_; if (oc) *oc = c_; n_ = 0U; c_ = 0U; return d_::zero(p_); }
private:
  uint8_t* p_ = nullptr; size_t n_ = 0U, c_ = 0U;
};

// 拥有字节数组（OOM 经 valid() 与返回 bool 显式暴露）。
class Bytes final {
public:
  constexpr Bytes() noexcept = default;
  Bytes(d_::InitList<uint8_t> init) noexcept { if (init.size()) ok_ = b_.append(init.begin(), init.size()); }
  Bytes(const Bytes& o) noexcept : ok_(o.ok_) { if (ok_ && !o.empty()) ok_ = b_.append(o.data(), o.size()); }
  Bytes& operator=(const Bytes& o) noexcept { if (this != &o) { b_.clear(); ok_ = o.ok_; if (ok_ && !o.empty()) ok_ = b_.append(o.data(), o.size()); } return *this; }
  Bytes(Bytes&& o) noexcept : b_(d_::mv(o.b_)), ok_(d_::xchg(o.ok_, true)) {}
  Bytes& operator=(Bytes&& o) noexcept { if (this != &o) { b_ = d_::mv(o.b_); ok_ = d_::xchg(o.ok_, true); } return *this; }
  static Bytes fromCopy(const uint8_t* p, size_t n) noexcept { Bytes r; if (n) r.ok_ = p && r.b_.append(p, n); return r; }
  static Bytes fromSpan(ByteSpan s) noexcept { return fromCopy(s.data(), s.size()); }
  static Bytes adopt(RawBuffer&& r) noexcept { Bytes o; o.b_ = d_::mv(r); return o; }
  bool valid() const noexcept { return ok_; }
  uint8_t* data() noexcept { return b_.data(); } const uint8_t* data() const noexcept { return b_.data(); }
  size_t size() const noexcept { return b_.size(); } size_t capacity() const noexcept { return b_.capacity(); } bool empty() const noexcept { return b_.empty(); }
  bool reserve(size_t n) noexcept { return b_.reserve(n); } bool resize(size_t n) noexcept { return b_.resize(n); }
  bool push(uint8_t v) noexcept { return b_.push(v); } bool append(const uint8_t* p, size_t n) noexcept { return b_.append(p, n); }
  bool append(ByteSpan s) noexcept { return b_.append(s.data(), s.size()); } void clear() noexcept { b_.clear(); ok_ = true; }
  uint8_t& operator[](size_t i) noexcept { return data()[i]; } const uint8_t& operator[](size_t i) const noexcept { return data()[i]; }
  uint8_t* begin() noexcept { return data(); } uint8_t* end() noexcept { return data() ? data() + size() : nullptr; }
  const uint8_t* begin() const noexcept { return data(); } const uint8_t* end() const noexcept { return data() ? data() + size() : nullptr; }
  ByteSpan view() const noexcept { return {data(), size()}; } operator ByteSpan() const noexcept { return view(); }
  bool operator==(const Bytes& o) const noexcept { return view() == o.view(); }
private:
  RawBuffer b_; bool ok_ = true;
};

// 拥有 UTF-8 字符串：始终维护末尾 '\0' 以便 .c_str()，空构造零堆分配。
class String final {
public:
  constexpr String() noexcept = default;
  String(const char* s) noexcept { if (s) ok_ = append(s, strlen(s)); }
  String(const char* p, size_t n) noexcept { if (n) ok_ = p && append(p, n); }
  String(StringView sv) noexcept { if (!sv.empty()) ok_ = sv.data() && append(sv.data(), sv.size()); }
  String(const String& o) noexcept : ok_(o.ok_) { if (ok_ && !o.empty()) ok_ = append(o.data(), o.size()); }
  String& operator=(const String& o) noexcept { if (this != &o) { clear(); ok_ = o.ok_; if (ok_ && !o.empty()) ok_ = append(o.data(), o.size()); } return *this; }
  String(String&& o) noexcept : b_(d_::mv(o.b_)), ok_(d_::xchg(o.ok_, true)) {}
  String& operator=(String&& o) noexcept { if (this != &o) { b_ = d_::mv(o.b_); ok_ = d_::xchg(o.ok_, true); } return *this; }
  bool valid() const noexcept { return ok_; }
  const char* c_str() const noexcept { return b_.size() ? d_::cp(b_.data()) : ""; } const char* data() const noexcept { return c_str(); }
  size_t size() const noexcept { return b_.size() ? b_.size() - 1U : 0U; } size_t capacity() const noexcept { return b_.capacity() ? b_.capacity() - 1U : 0U; }
  bool empty() const noexcept { return !size(); } bool reserve(size_t n) noexcept { size_t w = 0U; return !n || (d_::addSz(n, 1U, &w) && b_.reserve(w)); }
  bool append(const char* src, size_t n) noexcept {
    if (!n) return true;
    const size_t cur = size(); size_t nl = 0U, nb = 0U;
    if (!src || !d_::addSz(cur, n, &nl) || !d_::addSz(nl, 1U, &nb)) return false;
    const uint8_t* raw = d_::u8p(src); const bool alias = b_.data() && raw >= b_.data() && raw < b_.data() + cur;
    const size_t off = alias ? static_cast<size_t>(raw - b_.data()) : 0U;
    if (!b_.resize(nb)) return false;
    if (alias) d_::mov(b_.data() + cur, b_.data() + off, n); else d_::cpy(b_.data() + cur, raw, n);
    b_.data()[nl] = 0U; return true;
  }
  bool append(StringView sv) noexcept { return append(sv.data(), sv.size()); } bool push(char ch) noexcept { return append(&ch, 1U); }
  void clear() noexcept { b_.clear(); if (b_.data()) b_.data()[0] = 0U; ok_ = true; }
  StringView view() const noexcept { return {data(), size()}; } operator StringView() const noexcept { return view(); }
  const char* begin() const noexcept { return data(); } const char* end() const noexcept { return data() + size(); }
  char operator[](size_t i) const noexcept { return data()[i]; }
  friend bool operator==(const String& a, const String& b) noexcept { return a.view() == b.view(); }
  friend bool operator==(const String& a, StringView b) noexcept { return a.view() == b; }
  friend bool operator==(const String& a, const char* b) noexcept { return a.view() == StringView(b); }
private:
  RawBuffer b_; bool ok_ = true;
};

// 零 STL 动态数组（ofsn_alloc/ofsn_free + placement-new，支持只移资源类型）。
template <class T> class Array final {
public:
  constexpr Array() noexcept = default;
  ~Array() noexcept { reset(); }
  Array(d_::InitList<T> init) noexcept requires d_::kArrayCopy<T> { copyFrom(init.begin(), init.size()); }
  Array(const Array& o) noexcept requires d_::kArrayCopy<T> : ok_(o.ok_) { if (ok_) copyFrom(o.p_, o.n_); }
  Array& operator=(const Array& o) noexcept requires d_::kArrayCopy<T> { if (this != &o) { clear(); ok_ = o.ok_; if (ok_) copyFrom(o.p_, o.n_); } return *this; }
  Array(Array&& o) noexcept : p_(d_::zero(o.p_)), n_(d_::zero(o.n_)), c_(d_::zero(o.c_)), ok_(d_::xchg(o.ok_, true)) {}
  Array& operator=(Array&& o) noexcept { if (this != &o) { reset(); p_ = d_::zero(o.p_); n_ = d_::zero(o.n_); c_ = d_::zero(o.c_); ok_ = d_::xchg(o.ok_, true); } return *this; }
  bool valid() const noexcept { return ok_; }
  T* data() noexcept { return p_; } const T* data() const noexcept { return p_; }
  size_t size() const noexcept { return n_; } size_t capacity() const noexcept { return c_; } bool empty() const noexcept { return !n_; }
  bool reserve(size_t need) noexcept {
    static_assert(alignof(T) <= alignof(max_align_t));
    if (need <= c_) return true;
    size_t nxt = d_::growCap(c_, need, 4U), bytes = 0U; void* raw = nullptr;
    for (int k = 0; k < 2; ++k) { if (d_::mulSz(nxt, sizeof(T), &bytes)) raw = ofsn_alloc(d_::u64(bytes)); if (raw || nxt == need) break; nxt = need; }
    if (!raw) return false;
    T* np = static_cast<T*>(raw);
    for (size_t i = 0U; i < n_; ++i) { d_::putAt(np + i, d_::mv(p_[i])); p_[i].~T(); }
    if (p_) ofsn_free(p_);
    p_ = np; c_ = nxt; return true;
  }
  bool resize(size_t n) noexcept requires d_::kArrayDef<T> {
    if (n > c_ && !reserve(n)) return false;
    while (n_ < n) { d_::putAt(p_ + n_); ++n_; }
    while (n_ > n) { --n_; p_[n_].~T(); }
    return true;
  }
  bool push(const T& v) noexcept requires d_::kArrayCopy<T> { return pushRef(v); }
  bool push(T&& v) noexcept { return pushRef(d_::mv(v)); }
  template <class... A> bool emplace(A&&... a) noexcept { if (!growOne()) return false; d_::putAt(p_ + n_, d_::fw<A>(a)...); ++n_; return true; }
  bool insertAt(size_t idx, T&& v) noexcept {
    if (idx > n_) return false;
    if (idx == n_) return push(d_::mv(v));
    const size_t o = aliasOff(v);
    if (!growOne()) return false;
    d_::putAt(p_ + n_, d_::mv(p_[n_ - 1U]));
    for (size_t i = n_ - 1U; i > idx; --i) p_[i] = d_::mv(p_[i - 1U]);
    p_[idx] = d_::mv(o != SIZE_MAX ? p_[o + (o >= idx ? 1U : 0U)] : v);
    ++n_;
    return true;
  }
  void eraseAt(size_t idx) noexcept { if (idx >= n_) return; for (size_t i = idx; i + 1U < n_; ++i) p_[i] = d_::mv(p_[i + 1U]); --n_; p_[n_].~T(); }
  void popBack() noexcept { if (n_) { --n_; p_[n_].~T(); } }
  void clear() noexcept { while (n_) { --n_; p_[n_].~T(); } ok_ = true; }
  void reset() noexcept { clear(); if (p_) { ofsn_free(p_); p_ = nullptr; } c_ = 0U; }
  T& operator[](size_t i) noexcept { return p_[i]; } const T& operator[](size_t i) const noexcept { return p_[i]; }
  T* begin() noexcept { return p_; } T* end() noexcept { return p_ ? p_ + n_ : nullptr; }
  const T* begin() const noexcept { return p_; } const T* end() const noexcept { return p_ ? p_ + n_ : nullptr; }
  bool operator==(const Array& o) const noexcept { if (n_ != o.n_) return false; for (size_t i = 0U; i < n_; ++i) if (!(p_[i] == o.p_[i])) return false; return true; }
private:
  bool growOne() noexcept { size_t nxt = 0U; return n_ < c_ || (d_::addSz(n_, 1U, &nxt) && reserve(nxt)); }
  size_t aliasOff(const T& v) const noexcept { return (p_ && &v >= p_ && &v < p_ + n_) ? static_cast<size_t>(&v - p_) : SIZE_MAX; }
  template <class U> bool pushRef(U&& v) noexcept {
    const size_t o = aliasOff(v);
    if (!growOne()) return false;
    if constexpr (::std::is_lvalue_reference_v<U>) d_::putAt(p_ + n_, o != SIZE_MAX ? p_[o] : v);
    else d_::putAt(p_ + n_, d_::mv(o != SIZE_MAX ? p_[o] : v));
    ++n_;
    return true;
  }
  void copyFrom(const T* s, size_t n) noexcept requires d_::kArrayCopy<T> {
    if (!n) return;
    if (!reserve(n)) { ok_ = false; return; }
    for (size_t i = 0U; i < n; ++i) { d_::putAt(p_ + i, s[i]); ++n_; }
  }
  T* p_ = nullptr; size_t n_ = 0U, c_ = 0U; bool ok_ = true;
};

// 按 UTF-8 无符号字节序严格递增的零 STL 字符串映射。
template <class V> struct MapEntry final { String key; V value; bool operator==(const MapEntry& o) const noexcept { return key == o.key && value == o.value; } };

template <class V> class Map final {
public:
  constexpr Map() noexcept = default;
  bool set(StringView k, V v) noexcept {
    const size_t p = lb(k);
    if (p < e_.size() && e_[p].key.view() == k) { e_[p].value = d_::mv(v); return true; }
    String owned(k); return owned.valid() && e_.insertAt(p, MapEntry<V>{d_::mv(owned), d_::mv(v)});
  }
  const V* find(StringView k) const noexcept { const size_t p = lb(k); return (p < e_.size() && e_[p].key.view() == k) ? &e_[p].value : nullptr; }
  V* find(StringView k) noexcept { return const_cast<V*>(const_cast<const Map*>(this)->find(k)); }
  bool contains(StringView k) const noexcept { return find(k) != nullptr; }
  bool erase(StringView k) noexcept { const size_t p = lb(k); if (p >= e_.size() || e_[p].key.view() != k) return false; e_.eraseAt(p); return true; }
  size_t size() const noexcept { return e_.size(); } bool empty() const noexcept { return e_.empty(); }
  bool valid() const noexcept { return e_.valid(); } void clear() noexcept { e_.clear(); }
  MapEntry<V>* begin() noexcept { return e_.begin(); } MapEntry<V>* end() noexcept { return e_.end(); }
  const MapEntry<V>* begin() const noexcept { return e_.begin(); } const MapEntry<V>* end() const noexcept { return e_.end(); }
  bool operator==(const Map& o) const noexcept { return e_ == o.e_; }
private:
  size_t lb(StringView k) const noexcept {
    size_t lo = 0U, hi = e_.size();
    while (lo < hi) { const size_t m = lo + (hi - lo) / 2U; if (e_[m].key.view() < k) lo = m + 1U; else hi = m; }
    return lo;
  }
  Array<MapEntry<V>> e_;
};

namespace detail {

template <class X, class... Ts> struct TIdx { static constexpr size_t val = SIZE_MAX, cnt = 0U; };
template <class X, class H, class... T> struct TIdx<X, H, T...> {
  static constexpr size_t cnt = (kSame<X, H> ? 1U : 0U) + TIdx<X, T...>::cnt, tail = TIdx<X, T...>::val;
  static constexpr size_t val = kSame<X, H> ? 0U : (tail == SIZE_MAX ? SIZE_MAX : 1U + tail);
};
template <class... Ts> union VarU { uint8_t d; constexpr VarU() noexcept : d(0U) {} ~VarU() noexcept {} };
template <class H, class... T> union VarU<H, T...> { H h; VarU<T...> t; constexpr VarU() noexcept : t() {} ~VarU() noexcept {} };
template <size_t I, class... Ts> struct VarOps {
  static void destroy(size_t, VarU<>&) noexcept {} static void copy(size_t, VarU<>&, const VarU<>&) noexcept {}
  static void move(size_t, VarU<>&, VarU<>&) noexcept {} static bool eq(size_t, const VarU<>&, const VarU<>&) noexcept { return true; }
};
template <size_t I, class H, class... T> struct VarOps<I, H, T...> {
  using U = VarU<H, T...>;
  template <class X, class... A> static X& emplace(U& u, A&&... a) noexcept {
    if constexpr (kSame<X, H>) { putAt(&u.h, fw<A>(a)...); return u.h; } else return VarOps<I + 1U, T...>::template emplace<X>(u.t, fw<A>(a)...);
  }
  template <class X, class CV> static auto* ptr(CV& u) noexcept {
    if constexpr (kSame<X, H>) return &u.h; else return VarOps<I + 1U, T...>::template ptr<X>(u.t);
  }
  static void destroy(size_t i, U& u) noexcept { if (i == I) u.h.~H(); else VarOps<I + 1U, T...>::destroy(i, u.t); }
  static void copy(size_t i, U& d, const U& s) noexcept requires (kCopy<H> && (kCopy<T> && ...)) { if (i == I) putAt(&d.h, s.h); else VarOps<I + 1U, T...>::copy(i, d.t, s.t); }
  static void move(size_t i, U& d, U& s) noexcept { if (i == I) putAt(&d.h, mv(s.h)); else VarOps<I + 1U, T...>::move(i, d.t, s.t); }
  static bool eq(size_t i, const U& a, const U& b) noexcept { return i == I ? (a.h == b.h) : VarOps<I + 1U, T...>::eq(i, a.t, b.t); }
};
template <class H, class... T> struct HeadT { using type = H; };

}  // namespace detail

// 零 STL 类型安全变体（支持 2~8+ 变体，满足 NetworkMessage / NetworkServerFrame）。
template <class... Ts> class Variant final {
  static_assert(sizeof...(Ts) >= 1U && sizeof...(Ts) <= 16U);
  using First = typename d_::HeadT<Ts...>::type;
  using Ops = d_::VarOps<0U, Ts...>;
public:
  Variant() noexcept requires d_::kDef<First> : idx_(0U) { Ops::template emplace<First>(u_); }
  template <class U, class D = d_::Dec<U>> requires (!d_::kSame<D, Variant> && d_::TIdx<D, Ts...>::cnt == 1U)
  Variant(U&& v) noexcept : idx_(d_::TIdx<D, Ts...>::val) { Ops::template emplace<D>(u_, d_::fw<U>(v)); }
  ~Variant() noexcept { drop(); }
  Variant(const Variant& o) noexcept requires (d_::kCopy<Ts> && ...) : idx_(o.idx_) { Ops::copy(idx_, u_, o.u_); }
  Variant& operator=(const Variant& o) noexcept requires (d_::kCopy<Ts> && ...) { if (this != &o) { drop(); idx_ = o.idx_; Ops::copy(idx_, u_, o.u_); } return *this; }
  Variant(Variant&& o) noexcept : idx_(o.idx_) { Ops::move(idx_, u_, o.u_); }
  Variant& operator=(Variant&& o) noexcept { if (this != &o) { drop(); idx_ = o.idx_; Ops::move(idx_, u_, o.u_); } return *this; }
  size_t index() const noexcept { return idx_; }
  template <class T> bool holds() const noexcept { static_assert(d_::TIdx<T, Ts...>::cnt == 1U); return idx_ == d_::TIdx<T, Ts...>::val; }
  template <class T> T* get_if() noexcept { return holds<T>() ? Ops::template ptr<T>(u_) : nullptr; }
  template <class T> const T* get_if() const noexcept { return holds<T>() ? Ops::template ptr<T>(u_) : nullptr; }
  template <class T, class... A> T& emplace(A&&... a) noexcept {
    static_assert(d_::TIdx<T, Ts...>::cnt == 1U); drop(); idx_ = d_::TIdx<T, Ts...>::val; return Ops::template emplace<T>(u_, d_::fw<A>(a)...);
  }
  bool operator==(const Variant& o) const noexcept { return idx_ == o.idx_ && Ops::eq(idx_, u_, o.u_); }
private:
  void drop() noexcept { if (idx_ < sizeof...(Ts)) { Ops::destroy(idx_, u_); idx_ = SIZE_MAX; } }
  d_::VarU<Ts...> u_; size_t idx_ = SIZE_MAX;
};
template <class T, class... Ts> inline T* get_if(Variant<Ts...>* v) noexcept { return v ? v->template get_if<T>() : nullptr; }
template <class T, class... Ts> inline const T* get_if(const Variant<Ts...>* v) noexcept { return v ? v->template get_if<T>() : nullptr; }

// 全局统一 Zero Trust 权限上下文与延迟回调作用域令牌。
class OfslContext final {
public:
  constexpr OfslContext() noexcept = default;
  explicit constexpr OfslContext(const ofsn_context_t* h) noexcept : h_(h) {}
  constexpr const ofsn_context_t* nativeHandle() const noexcept { return h_; }
  constexpr bool valid() const noexcept { return h_ != nullptr; }
private:
  const ofsn_context_t* h_ = nullptr;
};

class CallbackScope final {
public:
  CallbackScope(const CallbackScope&) noexcept = default; CallbackScope& operator=(const CallbackScope&) noexcept = default;
  CallbackScope(CallbackScope&&) noexcept = default; CallbackScope& operator=(CallbackScope&&) noexcept = default;
  ~CallbackScope() noexcept = default;
  Bytes requestBytes;
private:
  CallbackScope() noexcept = default;
  CallbackScope(uint64_t o, uint64_t g, uint64_t r, uint64_t c, Bytes&& b) noexcept
      : requestBytes(d_::mv(b)), owner_(o), gen_(g), req_(r), causal_(c) {}
  uint64_t owner_ = 0U, gen_ = 0U, req_ = 0U, causal_ = 0U;
  friend struct d_::CallbackScopeAccess;
};

namespace detail {

struct CallbackScopeAccess final {
  static CallbackScope create(uint64_t o, uint64_t g, uint64_t r, uint64_t c, Bytes b) noexcept { return {o, g, r, c, mv(b)}; }
  static uint64_t ownerToken(const CallbackScope& s) noexcept { return s.owner_; }
  static uint64_t generation(const CallbackScope& s) noexcept { return s.gen_; }
  static uint64_t requestToken(const CallbackScope& s) noexcept { return s.req_; }
  static uint64_t causalToken(const CallbackScope& s) noexcept { return s.causal_; }
};

// P6 跨边界堆指针守卫与两阶段 C ABI 缓冲辅助。
class OfsnAllocGuard final {
public:
  constexpr OfsnAllocGuard() noexcept = default;
  explicit constexpr OfsnAllocGuard(void* p) noexcept : p_(p) {}
  ~OfsnAllocGuard() noexcept { reset(); }
  OfsnAllocGuard(const OfsnAllocGuard&) = delete; OfsnAllocGuard& operator=(const OfsnAllocGuard&) = delete;
  OfsnAllocGuard(OfsnAllocGuard&& o) noexcept : p_(zero(o.p_)) {}
  OfsnAllocGuard& operator=(OfsnAllocGuard&& o) noexcept { if (this != &o) { reset(); p_ = zero(o.p_); } return *this; }
  void* get() const noexcept { return p_; }
  template <class T> T* as() const noexcept { return static_cast<T*>(p_); }
  void* release() noexcept { return zero(p_); }
  void reset(void* n = nullptr) noexcept { if (p_) ofsn_free(p_); p_ = n; }
private:
  void* p_ = nullptr;
};

inline ofsn_status_t copyInRaw(const void* src, size_t n, bool nul, void** op, uint64_t* ol) noexcept {
  if (!op || !ol) return OFSN_ERR_NULL_PTR;
  *op = nullptr; *ol = 0U;
  if (!n) return OFSN_OK;
  if (!src) return OFSN_ERR_NULL_PTR;
  size_t total = n;
  if (nul && !addSz(n, 1U, &total)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  void* m = ofsn_alloc(u64(total)); if (!m) return OFSN_ERR_RESOURCE_EXHAUSTED;
  cpy(m, src, n); if (nul) static_cast<uint8_t*>(m)[n] = 0U;
  *op = m; *ol = u64(n); return OFSN_OK;
}
template <class P> inline ofsn_status_t copyInT(const void* s, size_t n, bool z, P** op, uint64_t* ol) noexcept {
  void* m = nullptr;
  const auto st = copyInRaw(s, n, z, &m, ol);
  if (op) *op = static_cast<P*>(m);
  return st;
}
inline ofsn_status_t copyInBytes(ByteSpan s, uint8_t** op, uint64_t* ol) noexcept { return copyInT(s.data(), s.size(), false, op, ol); }
inline ofsn_status_t copyInString(StringView s, char** op, uint64_t* ol) noexcept { return copyInT(s.data(), s.size(), true, op, ol); }
inline ofsn_status_t copyInString(StringView s, uint8_t** op, uint64_t* ol) noexcept { return copyInT(s.data(), s.size(), true, op, ol); }
inline ofsn_status_t allocExact(uint64_t n, OfsnAllocGuard& g) noexcept {
  if (n > u64(SIZE_MAX)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!n) return OFSN_OK;
  g.reset(ofsn_alloc(n));
  return g.get() ? OFSN_OK : OFSN_ERR_RESOURCE_EXHAUSTED;
}
inline Bytes adoptGuard(OfsnAllocGuard& g, uint64_t len, uint64_t cap) noexcept {
  return len ? Bytes::adopt(RawBuffer::adopt(static_cast<uint8_t*>(g.release()), sz(len), sz(cap))) : Bytes{};
}
template <class F> inline ofsn_status_t runTwoPhase(uint64_t& len, uint64_t& cap, OfsnAllocGuard& g, F&& fn) noexcept {
  uint8_t d = 0U;
  ofsn_status_t st = OFSN_ERR_BUFFER_TOO_SMALL;
  for (int i = 0; i < 2 && st == OFSN_ERR_BUFFER_TOO_SMALL; ++i) {
    if (i) g.reset();
    cap = len;
    if ((st = allocExact(cap, g)) != OFSN_OK) return st;
    st = fn(cap ? g.as<uint8_t>() : &d, cap, &len);
  }
  return (st == OFSN_OK && len > cap) ? OFSN_ERR_INTERNAL : st;
}
template <class F> inline Result<Bytes> callBytesOutput(const char* mod, F&& fn) noexcept {
  using R = Result<Bytes>; uint64_t len = 0U, cap = 0U;
  ofsn_status_t st = fn(nullptr, 0U, &len);
  if (st != OFSN_OK && st != OFSN_ERR_BUFFER_TOO_SMALL) return R::failure(mod, st);
  OfsnAllocGuard g;
  return (st = runTwoPhase(len, cap, g, fn)) == OFSN_OK ? R::success(adoptGuard(g, len, cap)) : R::failure(mod, st);
}
template <class F> inline Result<String> callStringOutput(const char* mod, F&& fn) noexcept {
  using R = Result<String>;
  auto r = callBytesOutput(mod, [&](uint8_t* b, uint64_t c, uint64_t* l) noexcept {
    if constexpr (::std::is_invocable_r_v<ofsn_status_t, F&, char*, uint64_t, uint64_t*>) return fn(reinterpret_cast<char*>(b), c, l);
    else return fn(b, c, l);
  });
  if (!r.ok()) return R::failure(r.error());
  if (r->empty()) return R::success(String{});
  String s(cp(r->data()), r->size());
  return s.valid() ? R::success(mv(s)) : R::failure(mod, OFSN_ERR_RESOURCE_EXHAUSTED);
}
template <class F> inline Result<Optional<Bytes>> callOptionalBytesOutput(const char* mod, F&& fn) noexcept {
  using R = Result<Optional<Bytes>>; int32_t p = 0; uint64_t len = 0U, cap = 0U;
  ofsn_status_t st = fn(&p, nullptr, 0U, &len);
  if (st != OFSN_OK && st != OFSN_ERR_BUFFER_TOO_SMALL) return R::failure(mod, st);
  if (p != 0 && p != 1) return R::failure(mod, OFSN_ERR_INTERNAL);
  if (!p) return R::success(nullopt);
  OfsnAllocGuard g;
  st = runTwoPhase(len, cap, g, [&](uint8_t* b, uint64_t c, uint64_t* l) noexcept { return fn(&p, b, c, l); });
  if (st != OFSN_OK) return R::failure(mod, st);
  if (p != 0 && p != 1) return R::failure(mod, OFSN_ERR_INTERNAL);
  return p ? R::success(Optional<Bytes>(adoptGuard(g, len, cap))) : R::success(nullopt);
}
template <class F, class Op>
inline Result<Bytes> callOperationTakeBuffer(const char* mod, F&& fn, Op op) noexcept {
  return callBytesOutput(mod, [&](uint8_t* b, uint64_t c, uint64_t* l) noexcept { return fn(op, b, c, l); });
}

}  // namespace detail
}  // namespace openfsn

#endif
#endif
