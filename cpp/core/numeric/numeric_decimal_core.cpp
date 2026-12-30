// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// 有界十进制小数核心实现（零新增三方库、零 STL 容器、定长数字数组，prec <= 1024，|exp| <= 999999）。

#include "numeric_core.h"

#include "../../c_api/ofsn_numeric.h"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <new>

namespace ofsl::numeric {
namespace {

constexpr std::uint32_t kMaxPrec =
    static_cast<std::uint32_t>(OFSN_LIMIT_BIG_DECIMAL_MAX_PREC_HARD_MAX);
constexpr std::int64_t kMaxExp =
    static_cast<std::int64_t>(OFSN_LIMIT_BIG_DECIMAL_MAX_EXP_HARD_MAX);
constexpr std::uint32_t kMaxInputDigits = kMaxPrec * 2U + 8U;
constexpr std::uint32_t kMaxWorkDigits = kMaxInputDigits * 2U + 32U;
constexpr std::uint64_t kMaxInputTextBytes = 8192ULL;

enum class DiscardRel : std::uint8_t { Zero = 0, LtHalf = 1, EqHalf = 2, GtHalf = 3 };

// 定长堆上 RAII 守卫，避免 64 KiB WASM 栈溢出，同时保持零 STL 与零异常。
template <typename T>
struct ScopedAlloc final {
  T* ptr = nullptr;
  ScopedAlloc() noexcept : ptr(new (std::nothrow) T{}) {}
  ScopedAlloc(const ScopedAlloc&) = delete;
  ScopedAlloc& operator=(const ScopedAlloc&) = delete;
  ~ScopedAlloc() noexcept { delete ptr; }
  explicit operator bool() const noexcept { return ptr != nullptr; }
  T* operator->() noexcept { return ptr; }
  const T* operator->() const noexcept { return ptr; }
  T& operator*() noexcept { return *ptr; }
  const T& operator*() const noexcept { return *ptr; }
};

struct BoundedDecimal final {
  bool negative = false;
  bool zero = true;
  bool sticky = false;
  std::int64_t exp = 0;
  std::uint32_t len = 1;
  std::uint8_t digits[kMaxWorkDigits]{};

  void setZero() noexcept {
    negative = false;
    zero = true;
    sticky = false;
    exp = 0;
    len = 1;
    digits[0] = 0;
  }

  std::int64_t adjExp() const noexcept { return exp + static_cast<std::int64_t>(len) - 1; }
};

struct FormatBuffer final {
  char data[kMaxWorkDigits + 64U]{};
  std::size_t size = 0;

  bool pushChar(char ch) noexcept {
    if (size >= sizeof(data)) return false;
    data[size++] = ch;
    return true;
  }

  bool pushRepeat(char ch, std::size_t count) noexcept {
    if (count > sizeof(data) - size) return false;
    if (count != 0U) {
      std::memset(data + size, static_cast<unsigned char>(ch), count);
      size += count;
    }
    return true;
  }

  bool pushInt64(std::int64_t val) noexcept {
    char tmp[32];
    std::size_t n = 0U;
    std::uint64_t u = 0U;
    if (val < 0) {
      if (!pushChar('-')) return false;
      u = static_cast<std::uint64_t>(-(val + 1)) + 1ULL;
    } else {
      u = static_cast<std::uint64_t>(val);
    }
    do {
      tmp[n++] = static_cast<char>('0' + (u % 10ULL));
      u /= 10ULL;
    } while (u != 0U);
    while (n > 0U) {
      if (!pushChar(tmp[--n])) return false;
    }
    return true;
  }
};

bool isValidRoundingMode(std::int32_t mode) noexcept {
  return mode >= OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_EVEN
      && mode <= OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_ODD;
}

bool isValidPrecision(std::uint32_t precision) noexcept {
  return precision >= 1U && precision <= kMaxPrec;
}

std::int32_t writeTwoPhaseText(
    const char* text, std::size_t length,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (output == nullptr && capacity != 0U) return OFSN_ERR_NULL_PTR;
  *requiredLength = static_cast<std::uint64_t>(length);
  if (output == nullptr && capacity == 0U) return OFSN_OK;
  if (capacity < static_cast<std::uint64_t>(length)) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (length != 0U) std::memcpy(output, text, length);
  return OFSN_OK;
}

void stripTrailingZeros(BoundedDecimal& dec) noexcept {
  if (dec.zero || dec.sticky) return;
  while (dec.len > 1U && dec.digits[dec.len - 1U] == 0U) {
    --dec.len;
    ++dec.exp;
  }
  if (dec.len == 1U && dec.digits[0] == 0U) dec.setZero();
}

void normalizeLeadingZeros(BoundedDecimal& dec) noexcept {
  std::uint32_t first = 0U;
  while (first < dec.len && dec.digits[first] == 0U) ++first;
  if (first >= dec.len) {
    dec.setZero();
    return;
  }
  if (first > 0U) {
    const std::uint32_t remain = dec.len - first;
    std::memmove(dec.digits, dec.digits + first, remain);
    dec.len = remain;
  }
  dec.zero = false;
}

bool shouldRoundUp(std::int32_t mode, bool neg, bool lastOdd, DiscardRel rel) noexcept {
  if (rel == DiscardRel::Zero) return false;
  switch (mode) {
    case OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_EVEN:
      return rel == DiscardRel::GtHalf || (rel == DiscardRel::EqHalf && lastOdd);
    case OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_UP:
      return rel == DiscardRel::GtHalf || rel == DiscardRel::EqHalf;
    case OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_DOWN:
      return rel == DiscardRel::GtHalf;
    case OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_UP:
      return true;
    case OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_DOWN:
      return false;
    case OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_CEILING:
      return !neg;
    case OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_FLOOR:
      return neg;
    case OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_ODD:
      return rel == DiscardRel::GtHalf || (rel == DiscardRel::EqHalf && !lastOdd);
    default:
      return false;
  }
}

bool checkExponentBounds(const BoundedDecimal& dec) noexcept {
  if (dec.zero) return true;
  const std::int64_t adj = dec.adjExp();
  return adj >= -kMaxExp && adj <= kMaxExp && dec.exp >= -kMaxExp && dec.exp <= kMaxExp;
}

std::int32_t roundToPrecision(
    BoundedDecimal& dec, std::uint32_t precision, std::int32_t roundingMode) noexcept {
  if (!isValidPrecision(precision) || !isValidRoundingMode(roundingMode)) return OFSN_ERR_INVALID_ARG;
  normalizeLeadingZeros(dec);
  if (dec.zero) {
    dec.setZero();
    return OFSN_OK;
  }

  DiscardRel rel = DiscardRel::Zero;
  if (dec.len > precision) {
    const std::uint8_t firstDrop = dec.digits[precision];
    bool tailNonZero = dec.sticky;
    for (std::uint32_t i = precision + 1U; i < dec.len; ++i) {
      if (dec.digits[i] != 0U) { tailNonZero = true; break; }
    }
    if (firstDrop == 0U && !tailNonZero) rel = DiscardRel::Zero;
    else if (firstDrop < 5U) rel = DiscardRel::LtHalf;
    else if (firstDrop == 5U && !tailNonZero) rel = DiscardRel::EqHalf;
    else rel = DiscardRel::GtHalf;
    dec.exp += static_cast<std::int64_t>(dec.len - precision);
    dec.len = precision;
  } else if (dec.sticky) {
    rel = DiscardRel::LtHalf;
  }

  dec.sticky = false;
  const bool lastOdd = (dec.digits[dec.len - 1U] & 1U) != 0U;
  if (shouldRoundUp(roundingMode, dec.negative, lastOdd, rel)) {
    std::uint32_t carry = 1U;
    for (std::uint32_t i = dec.len; i > 0U && carry != 0U; --i) {
      const std::uint32_t sum = static_cast<std::uint32_t>(dec.digits[i - 1U]) + carry;
      dec.digits[i - 1U] = static_cast<std::uint8_t>(sum >= 10U ? sum - 10U : sum);
      carry = sum >= 10U ? 1U : 0U;
    }
    if (carry != 0U) {
      dec.digits[0] = 1U;
      if (dec.len > 1U) std::memset(dec.digits + 1U, 0, dec.len - 1U);
      ++dec.exp;
    }
  }

  stripTrailingZeros(dec);
  return checkExponentBounds(dec) ? OFSN_OK : OFSN_ERR_INVALID_ARG;
}

// 严格解析十进制文本（拒绝空白、NaN、Infinity、非法字符与指数越界）。
std::int32_t parseDecimal(
    const char* text, std::uint64_t textLength, BoundedDecimal& out) noexcept {
  out.setZero();
  if (text == nullptr || textLength == 0U || textLength > kMaxInputTextBytes) return OFSN_ERR_INVALID_ARG;
  const std::size_t n = static_cast<std::size_t>(textLength);
  std::size_t pos = 0U;
  bool neg = false;
  if (text[pos] == '+' || text[pos] == '-') {
    neg = (text[pos++] == '-');
  }
  if (pos >= n) return OFSN_ERR_INVALID_ARG;

  bool seenDot = false;
  bool seenNonZero = false;
  bool sticky = false;
  std::size_t totalDigits = 0U;
  std::size_t intDigits = 0U;
  std::size_t firstNonZeroPos = 0U;
  std::uint32_t stored = 0U;

  while (pos < n) {
    const char ch = text[pos];
    if (ch >= '0' && ch <= '9') {
      const std::uint8_t d = static_cast<std::uint8_t>(ch - '0');
      if (!seenDot) ++intDigits;
      if (!seenNonZero) {
        if (d != 0U) {
          seenNonZero = true;
          firstNonZeroPos = totalDigits;
          out.digits[stored++] = d;
        }
      } else if (stored < kMaxInputDigits) {
        out.digits[stored++] = d;
      } else if (d != 0U) {
        sticky = true;
      }
      ++totalDigits;
      ++pos;
    } else if (ch == '.' && !seenDot) {
      seenDot = true;
      ++pos;
    } else {
      break;
    }
  }
  if (totalDigits == 0U) return OFSN_ERR_INVALID_ARG;

  std::int64_t parsedExp = 0;
  if (pos < n && (text[pos] == 'e' || text[pos] == 'E')) {
    ++pos;
    bool expNeg = false;
    if (pos < n && (text[pos] == '+' || text[pos] == '-')) {
      expNeg = (text[pos++] == '-');
    }
    if (pos >= n || text[pos] < '0' || text[pos] > '9') return OFSN_ERR_INVALID_ARG;
    std::int64_t acc = 0;
    while (pos < n && text[pos] >= '0' && text[pos] <= '9') {
      if (acc <= kMaxExp * 10) acc = acc * 10 + static_cast<std::int64_t>(text[pos] - '0');
      ++pos;
    }
    if (acc > kMaxExp) return OFSN_ERR_INVALID_ARG;
    parsedExp = expNeg ? -acc : acc;
  }
  if (pos != n) return OFSN_ERR_INVALID_ARG;

  if (!seenNonZero) {
    out.setZero();
    return OFSN_OK;
  }
  const std::int64_t adj = static_cast<std::int64_t>(intDigits) - 1
      - static_cast<std::int64_t>(firstNonZeroPos) + parsedExp;
  out.negative = neg;
  out.zero = false;
  out.sticky = sticky;
  out.len = stored;
  out.exp = adj - static_cast<std::int64_t>(stored) + 1;
  stripTrailingZeros(out);
  if (out.adjExp() < -kMaxExp || out.adjExp() > kMaxExp) return OFSN_ERR_INVALID_ARG;
  if (!out.sticky && (out.exp < -kMaxExp - static_cast<std::int64_t>(kMaxInputDigits) || out.exp > kMaxExp)) {
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}

std::int32_t compareAbs(const BoundedDecimal& a, const BoundedDecimal& b) noexcept {
  if (a.zero && b.zero) return 0;
  if (a.zero) return -1;
  if (b.zero) return 1;
  const std::int64_t adjA = a.adjExp();
  const std::int64_t adjB = b.adjExp();
  if (adjA != adjB) return adjA < adjB ? -1 : 1;
  const std::uint32_t maxLen = a.len > b.len ? a.len : b.len;
  for (std::uint32_t i = 0U; i < maxLen; ++i) {
    const std::uint8_t da = i < a.len ? a.digits[i] : 0U;
    const std::uint8_t db = i < b.len ? b.digits[i] : 0U;
    if (da != db) return da < db ? -1 : 1;
  }
  if (a.sticky != b.sticky) return a.sticky ? 1 : -1;
  return 0;
}

std::int32_t compareSigned(const BoundedDecimal& a, const BoundedDecimal& b) noexcept {
  if (a.zero && b.zero) return 0;
  if (a.negative != b.negative) return a.negative ? -1 : 1;
  const std::int32_t mag = compareAbs(a, b);
  return a.negative ? -mag : mag;
}

std::int32_t formatDecimalNormal(const BoundedDecimal& dec, FormatBuffer& out) noexcept {
  out.size = 0U;
  if (dec.zero) return out.pushChar('0') ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  if (dec.negative && !out.pushChar('-')) return OFSN_ERR_INVALID_ARG;

  const std::int64_t adj = dec.adjExp();
  const bool usePlain = (dec.exp >= 0 && (static_cast<std::int64_t>(dec.len) + dec.exp) <= static_cast<std::int64_t>(kMaxPrec))
      || (dec.exp < 0 && adj >= -6);

  if (usePlain) {
    if (dec.exp >= 0) {
      for (std::uint32_t i = 0U; i < dec.len; ++i) {
        if (!out.pushChar(static_cast<char>('0' + dec.digits[i]))) return OFSN_ERR_INVALID_ARG;
      }
      return out.pushRepeat('0', static_cast<std::size_t>(dec.exp)) ? OFSN_OK : OFSN_ERR_INVALID_ARG;
    }
    if (adj >= 0) {
      const std::uint32_t intCount = static_cast<std::uint32_t>(adj + 1);
      for (std::uint32_t i = 0U; i < intCount; ++i) {
        const std::uint8_t d = i < dec.len ? dec.digits[i] : 0U;
        if (!out.pushChar(static_cast<char>('0' + d))) return OFSN_ERR_INVALID_ARG;
      }
      if (intCount < dec.len) {
        if (!out.pushChar('.')) return OFSN_ERR_INVALID_ARG;
        for (std::uint32_t i = intCount; i < dec.len; ++i) {
          if (!out.pushChar(static_cast<char>('0' + dec.digits[i]))) return OFSN_ERR_INVALID_ARG;
        }
      }
      return OFSN_OK;
    }
    if (!out.pushChar('0') || !out.pushChar('.') || !out.pushRepeat('0', static_cast<std::size_t>(-adj - 1))) {
      return OFSN_ERR_INVALID_ARG;
    }
    for (std::uint32_t i = 0U; i < dec.len; ++i) {
      if (!out.pushChar(static_cast<char>('0' + dec.digits[i]))) return OFSN_ERR_INVALID_ARG;
    }
    return OFSN_OK;
  }

  if (!out.pushChar(static_cast<char>('0' + dec.digits[0]))) return OFSN_ERR_INVALID_ARG;
  if (dec.len > 1U) {
    if (!out.pushChar('.')) return OFSN_ERR_INVALID_ARG;
    for (std::uint32_t i = 1U; i < dec.len; ++i) {
      if (!out.pushChar(static_cast<char>('0' + dec.digits[i]))) return OFSN_ERR_INVALID_ARG;
    }
  }
  if (!out.pushChar('e')) return OFSN_ERR_INVALID_ARG;
  if (adj >= 0 && !out.pushChar('+')) return OFSN_ERR_INVALID_ARG;
  return out.pushInt64(adj) ? OFSN_OK : OFSN_ERR_INVALID_ARG;
}

std::int32_t addOrSubCore(
    const BoundedDecimal& left, const BoundedDecimal& right, bool subtractRight,
    std::uint32_t precision, std::int32_t roundingMode, BoundedDecimal& out) noexcept {
  out.setZero();
  if (!isValidPrecision(precision) || !isValidRoundingMode(roundingMode)) return OFSN_ERR_INVALID_ARG;
  const bool rNeg = right.zero ? false : (subtractRight ? !right.negative : right.negative);
  if (left.zero && right.zero) return OFSN_OK;
  if (left.zero) {
    out = right;
    out.negative = rNeg;
    return roundToPrecision(out, precision, roundingMode);
  }
  if (right.zero) {
    out = left;
    return roundToPrecision(out, precision, roundingMode);
  }

  const std::int32_t cmp = compareAbs(left, right);
  const bool sameSign = (left.negative == rNeg);
  if (!sameSign && cmp == 0) return OFSN_OK;

  const BoundedDecimal* hi = (cmp < 0) ? &right : &left;
  const BoundedDecimal* lo = (cmp < 0) ? &left : &right;
  const bool resultNeg = (cmp < 0) ? rNeg : left.negative;

  const std::int64_t hiAdj = hi->adjExp();
  const std::int64_t shift = hiAdj - lo->adjExp();
  const std::uint32_t guardSpan = (hi->len > precision ? hi->len : precision) + 4U;

  if (shift > static_cast<std::int64_t>(guardSpan)) {
    const std::uint32_t copyLen = guardSpan < (kMaxWorkDigits - 4U) ? guardSpan : (kMaxWorkDigits - 4U);
    out.negative = resultNeg;
    out.zero = false;
    out.len = copyLen;
    out.exp = hiAdj - static_cast<std::int64_t>(copyLen) + 1;
    std::memset(out.digits, 0, copyLen);
    std::memcpy(out.digits, hi->digits, hi->len < copyLen ? hi->len : copyLen);
    if (!sameSign) {
      std::uint32_t borrow = 1U;
      for (std::uint32_t i = copyLen; i > 0U && borrow != 0U; --i) {
        if (out.digits[i - 1U] >= borrow) {
          out.digits[i - 1U] = static_cast<std::uint8_t>(out.digits[i - 1U] - borrow);
          borrow = 0U;
        } else {
          out.digits[i - 1U] = static_cast<std::uint8_t>(out.digits[i - 1U] + 10U - borrow);
        }
      }
    }
    out.sticky = true;
    return roundToPrecision(out, precision, roundingMode);
  }

  const std::uint32_t shiftU = static_cast<std::uint32_t>(shift);
  std::uint32_t alignedLen = hi->len > (shiftU + lo->len) ? hi->len : (shiftU + lo->len);
  bool extraSticky = hi->sticky || lo->sticky;
  if (alignedLen > kMaxWorkDigits - 2U) {
    alignedLen = kMaxWorkDigits - 2U;
    extraSticky = true;
  }
  out.negative = resultNeg;
  out.zero = false;
  out.exp = hiAdj - static_cast<std::int64_t>(alignedLen) + 1;
  out.sticky = extraSticky;

  if (sameSign) {
    std::uint32_t carry = 0U;
    for (std::uint32_t idx = alignedLen; idx > 0U; --idx) {
      const std::uint32_t p = idx - 1U;
      const std::uint32_t dh = p < hi->len ? hi->digits[p] : 0U;
      const std::uint32_t dl = (p >= shiftU && (p - shiftU) < lo->len) ? lo->digits[p - shiftU] : 0U;
      const std::uint32_t sum = dh + dl + carry;
      out.digits[p + 1U] = static_cast<std::uint8_t>(sum % 10U);
      carry = sum / 10U;
    }
    if (carry != 0U) {
      out.digits[0] = static_cast<std::uint8_t>(carry);
      out.len = alignedLen + 1U;
    } else {
      std::memmove(out.digits, out.digits + 1U, alignedLen);
      out.len = alignedLen;
    }
  } else {
    std::int32_t borrow = 0;
    for (std::uint32_t idx = alignedLen; idx > 0U; --idx) {
      const std::uint32_t p = idx - 1U;
      const std::int32_t dh = p < hi->len ? static_cast<std::int32_t>(hi->digits[p]) : 0;
      const std::int32_t dl = (p >= shiftU && (p - shiftU) < lo->len)
          ? static_cast<std::int32_t>(lo->digits[p - shiftU]) : 0;
      std::int32_t diff = dh - dl - borrow;
      borrow = diff < 0 ? 1 : 0;
      if (diff < 0) diff += 10;
      out.digits[p] = static_cast<std::uint8_t>(diff);
    }
    out.len = alignedLen;
  }
  return roundToPrecision(out, precision, roundingMode);
}

std::int32_t multiplyCore(
    const BoundedDecimal& left, const BoundedDecimal& right,
    std::uint32_t precision, std::int32_t roundingMode, BoundedDecimal& out) noexcept {
  out.setZero();
  if (!isValidPrecision(precision) || !isValidRoundingMode(roundingMode)) return OFSN_ERR_INVALID_ARG;
  if (left.zero || right.zero) return OFSN_OK;

  const std::uint32_t prodLen = left.len + right.len;
  if (prodLen > kMaxWorkDigits) return OFSN_ERR_INVALID_ARG;
  std::memset(out.digits, 0, prodLen);
  for (std::uint32_t i = left.len; i > 0U; --i) {
    const std::uint32_t a = left.digits[i - 1U];
    std::uint32_t carry = 0U;
    for (std::uint32_t j = right.len; j > 0U; --j) {
      const std::uint32_t idx = (i - 1U) + j;
      const std::uint32_t cur = static_cast<std::uint32_t>(out.digits[idx])
          + a * static_cast<std::uint32_t>(right.digits[j - 1U]) + carry;
      out.digits[idx] = static_cast<std::uint8_t>(cur % 10U);
      carry = cur / 10U;
    }
    out.digits[i - 1U] = static_cast<std::uint8_t>(out.digits[i - 1U] + carry);
  }
  out.negative = (left.negative != right.negative);
  out.zero = false;
  out.len = prodLen;
  out.exp = left.exp + right.exp;
  out.sticky = left.sticky || right.sticky;
  return roundToPrecision(out, precision, roundingMode);
}

std::int32_t cmpRaw(const std::uint8_t* a, const std::uint8_t* b, std::uint32_t len) noexcept {
  for (std::uint32_t i = 0U; i < len; ++i) {
    if (a[i] != b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

void subRawInPlace(std::uint8_t* a, const std::uint8_t* b, std::uint32_t len) noexcept {
  std::int32_t borrow = 0;
  for (std::uint32_t i = len; i > 0U; --i) {
    std::int32_t diff = static_cast<std::int32_t>(a[i - 1U])
        - static_cast<std::int32_t>(b[i - 1U]) - borrow;
    borrow = diff < 0 ? 1 : 0;
    if (diff < 0) diff += 10;
    a[i - 1U] = static_cast<std::uint8_t>(diff);
  }
}

bool isAllZeroRaw(const std::uint8_t* a, std::uint32_t len) noexcept {
  for (std::uint32_t i = 0U; i < len; ++i) {
    if (a[i] != 0U) return false;
  }
  return true;
}

struct DivWork final {
  std::uint8_t rem[kMaxWorkDigits]{};
  std::uint8_t divBuf[kMaxWorkDigits]{};
};

std::int32_t divideCore(
    const BoundedDecimal& left, const BoundedDecimal& right,
    std::uint32_t precision, std::int32_t roundingMode, BoundedDecimal& out) noexcept {
  out.setZero();
  if (!isValidPrecision(precision) || !isValidRoundingMode(roundingMode) || right.zero) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (left.zero) return OFSN_OK;

  ScopedAlloc<DivWork> work;
  if (!work) return OFSN_ERR_RESOURCE_EXHAUSTED;

  const std::uint32_t bufLen = (left.len > right.len ? left.len : right.len) + 1U;
  if (bufLen > kMaxWorkDigits) return OFSN_ERR_INVALID_ARG;
  std::memcpy(work->rem + 1U, left.digits, left.len);
  std::memcpy(work->divBuf + 1U, right.digits, right.len);

  std::int64_t qExp = left.adjExp() - right.adjExp();
  if (cmpRaw(work->rem, work->divBuf, bufLen) < 0) {
    std::memmove(work->rem, work->rem + 1U, bufLen - 1U);
    work->rem[bufLen - 1U] = 0U;
    --qExp;
  }

  const std::uint32_t targetDigits = precision + 1U;
  std::uint32_t qLen = 0U;
  for (std::uint32_t step = 0U; step < targetDigits; ++step) {
    std::uint8_t qDigit = 0U;
    while (cmpRaw(work->rem, work->divBuf, bufLen) >= 0) {
      subRawInPlace(work->rem, work->divBuf, bufLen);
      ++qDigit;
    }
    out.digits[qLen++] = qDigit;
    if (isAllZeroRaw(work->rem, bufLen)) break;
    if (step + 1U < targetDigits) {
      std::memmove(work->rem, work->rem + 1U, bufLen - 1U);
      work->rem[bufLen - 1U] = 0U;
    }
  }

  out.negative = (left.negative != right.negative);
  out.zero = false;
  out.len = qLen;
  out.exp = qExp - static_cast<std::int64_t>(qLen) + 1;
  out.sticky = !isAllZeroRaw(work->rem, bufLen);
  return roundToPrecision(out, precision, roundingMode);
}

std::int32_t moduloCore(
    const BoundedDecimal& left, const BoundedDecimal& right,
    std::uint32_t precision, std::int32_t roundingMode, BoundedDecimal& out) noexcept {
  out.setZero();
  if (!isValidPrecision(precision) || !isValidRoundingMode(roundingMode) || right.zero) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (left.zero) return OFSN_OK;

  const std::int32_t cmp = compareAbs(left, right);
  if (cmp == 0) return OFSN_OK;
  if (cmp < 0) {
    out = left;
    return roundToPrecision(out, precision, roundingMode);
  }

  const std::int64_t qShift = left.adjExp() - right.adjExp();
  const std::int64_t minExp = left.exp < right.exp ? left.exp : right.exp;
  const std::int64_t totalSpan = left.adjExp() - minExp + 1;
  if (qShift > static_cast<std::int64_t>(kMaxPrec)
      || totalSpan <= 0 || totalSpan > static_cast<std::int64_t>(kMaxWorkDigits - 2U)) {
    return OFSN_ERR_INVALID_ARG;
  }

  ScopedAlloc<DivWork> work;
  if (!work) return OFSN_ERR_RESOURCE_EXHAUSTED;

  const std::uint32_t width = static_cast<std::uint32_t>(totalSpan) + 1U;
  std::memcpy(work->rem + 1U, left.digits, left.len);
  for (std::int64_t k = qShift; k >= 0; --k) {
    const std::int64_t topOff = left.adjExp() - (right.adjExp() + k);
    if (topOff < 0) continue;
    const std::uint32_t off = static_cast<std::uint32_t>(topOff) + 1U;
    if (off + right.len > width) return OFSN_ERR_INVALID_ARG;
    std::memset(work->divBuf, 0, width);
    std::memcpy(work->divBuf + off, right.digits, right.len);
    while (cmpRaw(work->rem, work->divBuf, width) >= 0) {
      subRawInPlace(work->rem, work->divBuf, width);
    }
  }

  out.negative = left.negative;
  out.zero = false;
  out.sticky = false;
  out.len = width;
  out.exp = minExp;
  std::memcpy(out.digits, work->rem, width);
  normalizeLeadingZeros(out);
  return out.zero ? OFSN_OK : roundToPrecision(out, precision, roundingMode);
}

std::int32_t quantizeCore(
    const BoundedDecimal& input, std::int32_t scale, std::int32_t roundingMode,
    FormatBuffer& out) noexcept {
  out.size = 0U;
  if (!isValidRoundingMode(roundingMode)) return OFSN_ERR_INVALID_ARG;
  const std::int64_t targetExp = -static_cast<std::int64_t>(scale);
  if (targetExp < -kMaxExp || targetExp > kMaxExp
      || scale > static_cast<std::int32_t>(kMaxPrec) || scale < -static_cast<std::int32_t>(kMaxPrec)) {
    return OFSN_ERR_INVALID_ARG;
  }

  ScopedAlloc<BoundedDecimal> work;
  if (!work) return OFSN_ERR_RESOURCE_EXHAUSTED;

  if (!input.zero) {
    const std::int64_t keepDigits = input.adjExp() - targetExp + 1;
    if (keepDigits > static_cast<std::int64_t>(kMaxPrec)) return OFSN_ERR_INVALID_ARG;
    if (keepDigits > 0) {
      *work = input;
      const std::int32_t st = roundToPrecision(*work, static_cast<std::uint32_t>(keepDigits), roundingMode);
      if (st != OFSN_OK) return st;
      if (!work->zero && (work->adjExp() - targetExp + 1) > static_cast<std::int64_t>(kMaxPrec)) {
        return OFSN_ERR_INVALID_ARG;
      }
    } else {
      DiscardRel rel = DiscardRel::LtHalf;
      if (keepDigits == 0) {
        bool tailNonZero = input.sticky;
        for (std::uint32_t i = 1U; i < input.len; ++i) {
          if (input.digits[i] != 0U) { tailNonZero = true; break; }
        }
        if (input.digits[0] < 5U) rel = DiscardRel::LtHalf;
        else if (input.digits[0] == 5U && !tailNonZero) rel = DiscardRel::EqHalf;
        else rel = DiscardRel::GtHalf;
      }
      if (shouldRoundUp(roundingMode, input.negative, false, rel)) {
        work->negative = input.negative;
        work->zero = false;
        work->sticky = false;
        work->len = 1U;
        work->digits[0] = 1U;
        work->exp = targetExp;
      }
    }
  }

  if (work->zero) {
    if (!out.pushChar('0')) return OFSN_ERR_INVALID_ARG;
    if (scale > 0 && (!out.pushChar('.') || !out.pushRepeat('0', static_cast<std::size_t>(scale)))) {
      return OFSN_ERR_INVALID_ARG;
    }
    return OFSN_OK;
  }
  if (work->negative && !out.pushChar('-')) return OFSN_ERR_INVALID_ARG;

  const std::int64_t totalUnits = work->adjExp() - targetExp + 1;
  if (totalUnits <= 0 || totalUnits > static_cast<std::int64_t>(kMaxPrec)) return OFSN_ERR_INVALID_ARG;
  const std::uint32_t unitLen = static_cast<std::uint32_t>(totalUnits);

  if (scale <= 0) {
    for (std::uint32_t i = 0U; i < unitLen; ++i) {
      const std::uint8_t d = i < work->len ? work->digits[i] : 0U;
      if (!out.pushChar(static_cast<char>('0' + d))) return OFSN_ERR_INVALID_ARG;
    }
    if (scale < 0 && !out.pushRepeat('0', static_cast<std::size_t>(-static_cast<std::int64_t>(scale)))) {
      return OFSN_ERR_INVALID_ARG;
    }
    return OFSN_OK;
  }

  const std::uint32_t scaleU = static_cast<std::uint32_t>(scale);
  if (unitLen <= scaleU) {
    if (!out.pushChar('0') || !out.pushChar('.') || !out.pushRepeat('0', static_cast<std::size_t>(scaleU - unitLen))) {
      return OFSN_ERR_INVALID_ARG;
    }
    for (std::uint32_t i = 0U; i < unitLen; ++i) {
      const std::uint8_t d = i < work->len ? work->digits[i] : 0U;
      if (!out.pushChar(static_cast<char>('0' + d))) return OFSN_ERR_INVALID_ARG;
    }
    return OFSN_OK;
  }

  const std::uint32_t intCount = unitLen - scaleU;
  for (std::uint32_t i = 0U; i < intCount; ++i) {
    const std::uint8_t d = i < work->len ? work->digits[i] : 0U;
    if (!out.pushChar(static_cast<char>('0' + d))) return OFSN_ERR_INVALID_ARG;
  }
  if (!out.pushChar('.')) return OFSN_ERR_INVALID_ARG;
  for (std::uint32_t i = intCount; i < unitLen; ++i) {
    const std::uint8_t d = i < work->len ? work->digits[i] : 0U;
    if (!out.pushChar(static_cast<char>('0' + d))) return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}

template <typename OpFn>
std::int32_t runBinaryDecimalOp(
    NumericCore* context,
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength,
    std::uint32_t precision, std::int32_t roundingMode,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength,
    OpFn op) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  ScopedAlloc<BoundedDecimal> a;
  ScopedAlloc<BoundedDecimal> b;
  ScopedAlloc<BoundedDecimal> res;
  ScopedAlloc<FormatBuffer> buf;
  if (!a || !b || !res || !buf) return OFSN_ERR_RESOURCE_EXHAUSTED;

  std::int32_t st = parseDecimal(left, leftLength, *a);
  if (st != OFSN_OK) return st;
  st = parseDecimal(right, rightLength, *b);
  if (st != OFSN_OK) return st;
  st = op(*a, *b, precision, roundingMode, *res);
  if (st != OFSN_OK) return st;
  st = formatDecimalNormal(*res, *buf);
  if (st != OFSN_OK) return st;
  return writeTwoPhaseText(buf->data, buf->size, output, capacity, requiredLength);
}

}  // namespace

std::int32_t decimalNormalize(
    NumericCore* context,
    const char* value, std::uint64_t valueLength,
    std::uint32_t precision, std::int32_t roundingMode,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  if (!isValidPrecision(precision) || !isValidRoundingMode(roundingMode)) return OFSN_ERR_INVALID_ARG;
  ScopedAlloc<BoundedDecimal> dec;
  ScopedAlloc<FormatBuffer> buf;
  if (!dec || !buf) return OFSN_ERR_RESOURCE_EXHAUSTED;

  std::int32_t st = parseDecimal(value, valueLength, *dec);
  if (st != OFSN_OK) return st;
  st = roundToPrecision(*dec, precision, roundingMode);
  if (st != OFSN_OK) return st;
  st = formatDecimalNormal(*dec, *buf);
  if (st != OFSN_OK) return st;
  return writeTwoPhaseText(buf->data, buf->size, output, capacity, requiredLength);
}

std::int32_t decimalAdd(
    NumericCore* context,
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength,
    std::uint32_t precision, std::int32_t roundingMode,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return runBinaryDecimalOp(context, left, leftLength, right, rightLength, precision, roundingMode,
      output, capacity, requiredLength,
      [](const BoundedDecimal& a, const BoundedDecimal& b, std::uint32_t p, std::int32_t m, BoundedDecimal& r) noexcept {
        return addOrSubCore(a, b, false, p, m, r);
      });
}

std::int32_t decimalSubtract(
    NumericCore* context,
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength,
    std::uint32_t precision, std::int32_t roundingMode,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return runBinaryDecimalOp(context, left, leftLength, right, rightLength, precision, roundingMode,
      output, capacity, requiredLength,
      [](const BoundedDecimal& a, const BoundedDecimal& b, std::uint32_t p, std::int32_t m, BoundedDecimal& r) noexcept {
        return addOrSubCore(a, b, true, p, m, r);
      });
}

std::int32_t decimalMultiply(
    NumericCore* context,
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength,
    std::uint32_t precision, std::int32_t roundingMode,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return runBinaryDecimalOp(context, left, leftLength, right, rightLength, precision, roundingMode,
      output, capacity, requiredLength, multiplyCore);
}

std::int32_t decimalDivide(
    NumericCore* context,
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength,
    std::uint32_t precision, std::int32_t roundingMode,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return runBinaryDecimalOp(context, left, leftLength, right, rightLength, precision, roundingMode,
      output, capacity, requiredLength, divideCore);
}

std::int32_t decimalModulo(
    NumericCore* context,
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength,
    std::uint32_t precision, std::int32_t roundingMode,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return runBinaryDecimalOp(context, left, leftLength, right, rightLength, precision, roundingMode,
      output, capacity, requiredLength, moduloCore);
}

std::int32_t decimalCompare(
    NumericCore* context,
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength,
    std::int32_t* order) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (order == nullptr) return OFSN_ERR_NULL_PTR;
  ScopedAlloc<BoundedDecimal> a;
  ScopedAlloc<BoundedDecimal> b;
  if (!a || !b) return OFSN_ERR_RESOURCE_EXHAUSTED;

  std::int32_t st = parseDecimal(left, leftLength, *a);
  if (st != OFSN_OK) return st;
  st = parseDecimal(right, rightLength, *b);
  if (st != OFSN_OK) return st;
  *order = compareSigned(*a, *b);
  return OFSN_OK;
}

std::int32_t decimalQuantize(
    NumericCore* context,
    const char* value, std::uint64_t valueLength,
    std::int32_t scale, std::int32_t roundingMode,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  if (context == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (requiredLength == nullptr) return OFSN_ERR_NULL_PTR;
  ScopedAlloc<BoundedDecimal> dec;
  ScopedAlloc<FormatBuffer> buf;
  if (!dec || !buf) return OFSN_ERR_RESOURCE_EXHAUSTED;

  std::int32_t st = parseDecimal(value, valueLength, *dec);
  if (st != OFSN_OK) return st;
  st = quantizeCore(*dec, scale, roundingMode, *buf);
  if (st != OFSN_OK) return st;
  return writeTwoPhaseText(buf->data, buf->size, output, capacity, requiredLength);
}

}  // namespace ofsl::numeric
