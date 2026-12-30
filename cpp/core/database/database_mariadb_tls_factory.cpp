// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-database-expansion
// OFSL 自有 MariaDB 强 TLS backend_factory 与会话工厂实现（零修改 third_party/soci）。
#include "database_mariadb_tls_factory.hpp"
#include "database_mariadb_native.hpp"

#include <soci/blob.h>

#include <algorithm>
#include <cctype>
#include <charconv>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <limits>
#include <string_view>
#include <vector>

namespace ofsl::database {
namespace {

unsigned int timeoutSeconds(std::int32_t timeoutMs) noexcept {
  if (timeoutMs <= 0) return 1U;
  return static_cast<unsigned int>((static_cast<std::int64_t>(timeoutMs) + 999) / 1000);
}

std::string escapeConnectToken(std::string_view raw) {
  std::string out;
  out.reserve(raw.size() + 4);
  out.push_back('\'');
  for (const char ch : raw) {
    if (ch == '\'' || ch == '\\') out.push_back('\\');
    out.push_back(ch);
  }
  out.push_back('\'');
  return out;
}

#if defined(OFSL_DATABASE_ENABLE_MARIADB) && !defined(__EMSCRIPTEN__)
bool parseConnectKeyValues(std::string_view text, std::string& host, std::string& user,
    std::string& password, std::string& db, unsigned int& port) {
  auto skipWs = [&](std::size_t& pos) {
    while (pos < text.size() && (text[pos] == ' ' || text[pos] == '\t' || text[pos] == '\n' || text[pos] == '\r')) {
      ++pos;
    }
  };
  std::size_t pos = 0;
  while (pos < text.size()) {
    skipWs(pos);
    if (pos >= text.size()) break;
    const std::size_t keyStart = pos;
    while (pos < text.size() && text[pos] != '=' && text[pos] != ' ') ++pos;
    if (pos >= text.size() || text[pos] != '=') return false;
    const std::string_view key = text.substr(keyStart, pos - keyStart);
    ++pos;
    skipWs(pos);
    std::string val;
    if (pos < text.size() && text[pos] == '\'') {
      ++pos;
      while (pos < text.size()) {
        if (text[pos] == '\\' && pos + 1 < text.size()) {
          val.push_back(text[pos + 1]);
          pos += 2;
        } else if (text[pos] == '\'') {
          ++pos;
          break;
        } else {
          val.push_back(text[pos++]);
        }
      }
    } else {
      const std::size_t valStart = pos;
      while (pos < text.size() && text[pos] != ' ' && text[pos] != '\t') ++pos;
      val.assign(text.substr(valStart, pos - valStart));
    }
    if (key == "host") host = std::move(val);
    else if (key == "user") user = std::move(val);
    else if (key == "password") password = std::move(val);
    else if (key == "db") db = std::move(val);
    else if (key == "port") {
      unsigned long parsed = 0;
      for (char ch : val) {
        if (ch < '0' || ch > '9') return false;
        parsed = parsed * 10 + static_cast<unsigned long>(ch - '0');
        if (parsed > 65535UL) return false;
      }
      port = static_cast<unsigned int>(parsed);
    }
  }
  return true;
}

bool verifyNegotiatedTlsVersion(MYSQL* conn) {
  if (!conn) return false;
  const char* cipher = mysql_get_ssl_cipher(conn);
  if (!cipher || !*cipher) return false;
  if (mysql_real_query(conn, "SHOW SESSION STATUS LIKE 'Ssl_version'", 38) != 0) return false;
  MYSQL_RES* res = mysql_store_result(conn);
  if (!res) return false;
  bool ok = false;
  MYSQL_ROW row = mysql_fetch_row(res);
  if (row && row[1]) {
    const std::string_view ver(row[1]);
    ok = (ver == "TLSv1.3" || ver == "TLSv1.2");
  }
  mysql_free_result(res);
  return ok;
}

// 与 SOCI mysql_library 等价的单例初始化守护，确保首次调用 mysql_init 前完成库初始化。
class MariaDbLibraryInit final {
public:
  static void ensure() {
    static MariaDbLibraryInit instance;
    (void)instance;
  }

private:
  MariaDbLibraryInit() {
    if (mysql_library_init(0, nullptr, nullptr) != 0) {
      throw soci::soci_error("Failed to initialize MariaDB client library.");
    }
  }
  ~MariaDbLibraryInit() {
    mysql_library_end();
  }
};

void execMariaDbQuery(MYSQL* conn, std::string_view query) {
  if (!conn) throw soci::soci_error("MariaDB session is not connected.");
  if (mysql_real_query(conn, query.data(), static_cast<unsigned long>(query.size())) != 0) {
    throw soci::mysql_soci_error(mysql_error(conn), static_cast<int>(mysql_errno(conn)));
  }
}

char* quoteMariaDbText(MYSQL* conn, const char* s, std::size_t len) {
  char* buf = new char[2 * len + 3];
  buf[0] = '\'';
  const unsigned long escapedLen = mysql_real_escape_string(
      conn, buf + 1, s ? s : "", static_cast<unsigned long>(len));
  buf[escapedLen + 1] = '\'';
  buf[escapedLen + 2] = '\0';
  return buf;
}

template <typename T>
void parseIntegerText(const char* buf, T& out) {
  if (!buf || !*buf) throw soci::soci_error("Cannot convert empty data.");
  const char* first = buf;
  const char* last = buf + std::strlen(buf);
  const auto res = std::from_chars(first, last, out, 10);
  if (res.ec != std::errc{} || res.ptr != last) {
    throw soci::soci_error("Cannot convert integer data.");
  }
}

void parseDoubleText(const char* buf, double& out) {
  if (!buf || !*buf) throw soci::soci_error("Cannot convert empty double data.");
  const char* first = buf;
  const char* last = buf + std::strlen(buf);
  const auto res = std::from_chars(first, last, out);
  if (res.ec != std::errc{} || res.ptr != last || !std::isfinite(out)) {
    throw soci::soci_error("Cannot convert non-finite or invalid double data.");
  }
}

bool parseTwoDigits(const char* p, int& out) noexcept {
  if (p[0] < '0' || p[0] > '9' || p[1] < '0' || p[1] > '9') return false;
  out = (p[0] - '0') * 10 + (p[1] - '0');
  return true;
}

bool parseFourDigits(const char* p, int& out) noexcept {
  int hi = 0, lo = 0;
  if (!parseTwoDigits(p, hi) || !parseTwoDigits(p + 2, lo)) return false;
  out = hi * 100 + lo;
  return true;
}

void parseMariaDbTm(const char* buf, std::tm& out) {
  std::memset(&out, 0, sizeof(out));
  out.tm_isdst = -1;
  if (!buf) throw soci::soci_error("Null date/time value.");
  const std::string_view sv(buf);
  if (sv.size() >= 10 && sv[4] == '-' && sv[7] == '-') {
    int year = 0, month = 0, day = 0;
    if (!parseFourDigits(sv.data(), year) || !parseTwoDigits(sv.data() + 5, month)
        || !parseTwoDigits(sv.data() + 8, day)) {
      throw soci::soci_error("Invalid MariaDB date format.");
    }
    out.tm_year = year - 1900;
    out.tm_mon = month - 1;
    out.tm_mday = day;
    if (sv.size() >= 19 && (sv[10] == ' ' || sv[10] == 'T') && sv[13] == ':' && sv[16] == ':') {
      int hour = 0, min = 0, sec = 0;
      if (!parseTwoDigits(sv.data() + 11, hour) || !parseTwoDigits(sv.data() + 14, min)
          || !parseTwoDigits(sv.data() + 17, sec)) {
        throw soci::soci_error("Invalid MariaDB datetime format.");
      }
      out.tm_hour = hour;
      out.tm_min = min;
      out.tm_sec = sec;
    }
    return;
  }
  if (sv.size() >= 8 && sv[2] == ':' && sv[5] == ':') {
    int hour = 0, min = 0, sec = 0;
    if (!parseTwoDigits(sv.data(), hour) || !parseTwoDigits(sv.data() + 3, min)
        || !parseTwoDigits(sv.data() + 6, sec)) {
      throw soci::soci_error("Invalid MariaDB time format.");
    }
    out.tm_hour = hour;
    out.tm_min = min;
    out.tm_sec = sec;
    return;
  }
  throw soci::soci_error("Unrecognized MariaDB date/time format.");
}

class MariaDbTlsRowIdBackend final : public soci::details::rowid_backend {
public:
  MariaDbTlsRowIdBackend() { throw soci::soci_error("RowIDs are not supported."); }
};

class MariaDbTlsBlobBackend final : public soci::details::trivial_blob_backend {
public:
  explicit MariaDbTlsBlobBackend(MariaDbTlsSessionBackend& session)
      : soci::details::trivial_blob_backend(session) {}
};

class MariaDbTlsIntoBackend final : public soci::details::standard_into_type_backend {
public:
  explicit MariaDbTlsIntoBackend(MariaDbTlsStatementBackend& stmt) : statement_(stmt) {}
  void define_by_pos(int& position, void* data, soci::details::exchange_type type) override {
    data_ = data;
    type_ = type;
    position_ = position++;
  }
  void pre_fetch() override {}
  void post_fetch(bool gotData, bool calledFromFetch, soci::indicator* ind) override {
    if (calledFromFetch && !gotData) return;
    if (!gotData) return;
    const int pos = position_ - 1;
    MYSQL_RES* res = statement_.result();
    const auto rowIdx = static_cast<std::size_t>(statement_.currentRow());
    if (!res || pos < 0 || static_cast<unsigned int>(pos) >= mysql_num_fields(res)
        || rowIdx >= statement_.resultRowOffsets().size()) {
      throw soci::soci_error("Invalid MariaDB result row or column index.");
    }
    mysql_row_seek(res, statement_.resultRowOffsets()[rowIdx]);
    MYSQL_ROW row = mysql_fetch_row(res);
    if (!row) throw soci::soci_error("MariaDB mysql_fetch_row returned null.");
    if (row[pos] == nullptr) {
      if (!ind) throw soci::soci_error("Null value fetched and no indicator defined.");
      *ind = soci::i_null;
      return;
    }
    if (ind) *ind = soci::i_ok;
    const char* buf = row[pos];
    switch (type_) {
      case soci::details::x_char: *static_cast<char*>(data_) = *buf; break;
      case soci::details::x_stdstring: {
        unsigned long* lengths = mysql_fetch_lengths(res);
        const std::size_t len = lengths ? static_cast<std::size_t>(lengths[pos]) : std::strlen(buf);
        static_cast<std::string*>(data_)->assign(buf, len);
        break;
      }
      case soci::details::x_int8: parseIntegerText(buf, *static_cast<std::int8_t*>(data_)); break;
      case soci::details::x_uint8: parseIntegerText(buf, *static_cast<std::uint8_t*>(data_)); break;
      case soci::details::x_int16: parseIntegerText(buf, *static_cast<std::int16_t*>(data_)); break;
      case soci::details::x_uint16: parseIntegerText(buf, *static_cast<std::uint16_t*>(data_)); break;
      case soci::details::x_int32: parseIntegerText(buf, *static_cast<std::int32_t*>(data_)); break;
      case soci::details::x_uint32: parseIntegerText(buf, *static_cast<std::uint32_t*>(data_)); break;
      case soci::details::x_int64: parseIntegerText(buf, *static_cast<std::int64_t*>(data_)); break;
      case soci::details::x_uint64: parseIntegerText(buf, *static_cast<std::uint64_t*>(data_)); break;
      case soci::details::x_double: parseDoubleText(buf, *static_cast<double*>(data_)); break;
      case soci::details::x_stdtm: parseMariaDbTm(buf, *static_cast<std::tm*>(data_)); break;
      case soci::details::x_blob: {
        unsigned long* lengths = mysql_fetch_lengths(res);
        const std::size_t size = lengths ? static_cast<std::size_t>(lengths[pos]) : 0;
        auto* b = static_cast<soci::blob*>(data_);
        auto* bbe = static_cast<MariaDbTlsBlobBackend*>(b->get_backend());
        bbe->set_data(buf, size);
        break;
      }
      default:
        throw soci::soci_error("Into element used with non-supported type.");
    }
  }
  void clean_up() override {}

private:
  MariaDbTlsStatementBackend& statement_;
  void* data_ = nullptr;
  soci::details::exchange_type type_ = soci::details::x_char;
  int position_ = 0;
};

class MariaDbTlsUseBackend final : public soci::details::standard_use_type_backend {
public:
  explicit MariaDbTlsUseBackend(MariaDbTlsStatementBackend& stmt) : statement_(stmt) {}
  ~MariaDbTlsUseBackend() override { clean_up(); }

  void bind_by_pos(int& position, void* data, soci::details::exchange_type type, bool) override {
    data_ = data;
    type_ = type;
    position_ = position++;
  }
  void bind_by_name(std::string const& name, void* data, soci::details::exchange_type type, bool) override {
    data_ = data;
    type_ = type;
    name_ = name;
  }
  void pre_use(soci::indicator const* ind) override {
    clean_up();
    MYSQL* conn = statement_.session().conn();
    if (ind && *ind == soci::i_null) {
      buf_ = new char[5];
      std::memcpy(buf_, "NULL", 5);
    } else {
      switch (type_) {
        case soci::details::x_char: {
          const char ch = *static_cast<const char*>(data_);
          buf_ = quoteMariaDbText(conn, &ch, 1);
          break;
        }
        case soci::details::x_stdstring: {
          const auto& s = *static_cast<const std::string*>(data_);
          buf_ = quoteMariaDbText(conn, s.data(), s.size());
          break;
        }
        case soci::details::x_int8: formatSigned(*static_cast<const std::int8_t*>(data_)); break;
        case soci::details::x_uint8: formatUnsigned(*static_cast<const std::uint8_t*>(data_)); break;
        case soci::details::x_int16: formatSigned(*static_cast<const std::int16_t*>(data_)); break;
        case soci::details::x_uint16: formatUnsigned(*static_cast<const std::uint16_t*>(data_)); break;
        case soci::details::x_int32: formatSigned(*static_cast<const std::int32_t*>(data_)); break;
        case soci::details::x_uint32: formatUnsigned(*static_cast<const std::uint32_t*>(data_)); break;
        case soci::details::x_int64: formatSigned(*static_cast<const std::int64_t*>(data_)); break;
        case soci::details::x_uint64: formatUnsigned(*static_cast<const std::uint64_t*>(data_)); break;
        case soci::details::x_double: {
          const double d = *static_cast<const double*>(data_);
          if (!std::isfinite(d)) {
            throw soci::soci_error("Use element used with infinity or NaN.");
          }
          char tmp[64];
          const auto res = std::to_chars(tmp, tmp + sizeof(tmp) - 1, d);
          if (res.ec != std::errc{}) throw soci::soci_error("Failed to format double parameter.");
          const auto len = static_cast<std::size_t>(res.ptr - tmp);
          buf_ = new char[len + 1];
          std::memcpy(buf_, tmp, len);
          buf_[len] = '\0';
          break;
        }
        case soci::details::x_stdtm: {
          const auto& tmVal = *static_cast<const std::tm*>(data_);
          buf_ = new char[64];
          std::snprintf(buf_, 64, "'%04d-%02d-%02d %02d:%02d:%02d'",
              tmVal.tm_year + 1900, tmVal.tm_mon + 1, tmVal.tm_mday,
              tmVal.tm_hour, tmVal.tm_min, tmVal.tm_sec);
          break;
        }
        case soci::details::x_blob: {
          auto* b = static_cast<soci::blob*>(data_);
          auto* bbe = static_cast<MariaDbTlsBlobBackend*>(b->get_backend());
          const std::size_t len = bbe->get_len();
          if (len == 0) {
            buf_ = new char[3];
            std::memcpy(buf_, "''", 3);
          } else {
            static constexpr char kHex[] = "0123456789abcdef";
            const std::uint8_t* raw = bbe->get_buffer();
            buf_ = new char[2 + len * 2 + 1];
            buf_[0] = '0';
            buf_[1] = 'x';
            for (std::size_t i = 0; i < len; ++i) {
              buf_[2 + i * 2] = kHex[(raw[i] >> 4) & 0x0F];
              buf_[2 + i * 2 + 1] = kHex[raw[i] & 0x0F];
            }
            buf_[2 + len * 2] = '\0';
          }
          break;
        }
        default:
          throw soci::soci_error("Use element used with non-supported type.");
      }
    }
    if (position_ > 0) statement_.setUseByPosBuffer(position_, &buf_);
    else statement_.setUseByNameBuffer(name_, &buf_);
  }
  void post_use(bool, soci::indicator*) override { clean_up(); }
  void clean_up() override {
    if (buf_) {
      delete[] buf_;
      buf_ = nullptr;
    }
  }

private:
  template <typename T>
  void formatSigned(T val) {
    char tmp[32];
    const auto res = std::to_chars(tmp, tmp + sizeof(tmp), static_cast<long long>(val), 10);
    const auto len = static_cast<std::size_t>(res.ptr - tmp);
    buf_ = new char[len + 1];
    std::memcpy(buf_, tmp, len);
    buf_[len] = '\0';
  }
  template <typename T>
  void formatUnsigned(T val) {
    char tmp[32];
    const auto res = std::to_chars(tmp, tmp + sizeof(tmp), static_cast<unsigned long long>(val), 10);
    const auto len = static_cast<std::size_t>(res.ptr - tmp);
    buf_ = new char[len + 1];
    std::memcpy(buf_, tmp, len);
    buf_[len] = '\0';
  }

  MariaDbTlsStatementBackend& statement_;
  void* data_ = nullptr;
  soci::details::exchange_type type_ = soci::details::x_char;
  int position_ = 0;
  std::string name_;
  char* buf_ = nullptr;
};

class MariaDbTlsVectorIntoBackend final : public soci::details::vector_into_type_backend {
public:
  void define_by_pos(int&, void*, soci::details::exchange_type) override {
    throw soci::soci_error("Vector into is not supported by MariaDbTlsSessionBackend.");
  }
  void pre_fetch() override {}
  void post_fetch(bool, soci::indicator*) override {}
  void resize(std::size_t) override {}
  std::size_t size() const override { return 0; }
  void clean_up() override {}
};

class MariaDbTlsVectorUseBackend final : public soci::details::vector_use_type_backend {
public:
  void bind_by_pos(int&, void*, soci::details::exchange_type) override {
    throw soci::soci_error("Vector use is not supported by MariaDbTlsSessionBackend.");
  }
  void bind_by_name(std::string const&, void*, soci::details::exchange_type) override {
    throw soci::soci_error("Vector use is not supported by MariaDbTlsSessionBackend.");
  }
  void pre_use(soci::indicator const*) override {}
  std::size_t size() const override { return 0; }
  void clean_up() override {}
};
#endif

}  // namespace

bool isLoopbackOrUdsMariaDbHost(std::string_view host) noexcept {
  while (!host.empty() && (host.front() == ' ' || host.front() == '\t')) host.remove_prefix(1);
  while (!host.empty() && (host.back() == ' ' || host.back() == '\t')) host.remove_suffix(1);
  if (host.empty()) return false;
  if (host.front() == '/' || host.starts_with("unix:")) return true;
  if (host == "::1" || host == "[::1]") return true;
  if (host.starts_with("127.")) {
    int parts = 0;
    std::size_t idx = 0;
    while (idx < host.size()) {
      std::size_t dot = host.find('.', idx);
      if (dot == std::string_view::npos) dot = host.size();
      const auto seg = host.substr(idx, dot - idx);
      if (seg.empty() || seg.size() > 3) { parts = -1; break; }
      unsigned int val = 0;
      for (char ch : seg) {
        if (ch < '0' || ch > '9') { parts = -1; break; }
        val = val * 10U + static_cast<unsigned int>(ch - '0');
      }
      if (parts < 0 || val > 255U) { parts = -1; break; }
      ++parts;
      idx = dot + 1;
    }
    if (parts == 4) return true;
  }
  if (host.size() == 9) {
    constexpr std::string_view kLocalhost = "localhost";
    for (std::size_t i = 0; i < 9; ++i) {
      const char lc = (host[i] >= 'A' && host[i] <= 'Z')
          ? static_cast<char>(host[i] - 'A' + 'a') : host[i];
      if (lc != kLocalhost[i]) return false;
    }
    return true;
  }
  return false;
}

ofsn_status_t resolveMariaDbTlsOptions(const runtime::DatabaseMariaDbConfig& cfg,
    const Limits& limits, std::string_view tlsMode, MariaDbTlsOptions* outOpts) noexcept {
  if (!outOpts) return OFSN_ERR_NULL_PTR;
  MariaDbTlsOptions opts;
  opts.sslCa = cfg.sslCa;
  opts.sslCert = cfg.sslCert;
  opts.sslKey = cfg.sslKey;
  opts.charset = cfg.charset.empty() ? std::string("utf8mb4") : cfg.charset;
  opts.tlsVersion = "TLSv1.3,TLSv1.2";
  if (tlsMode == "disabled") {
    // 仅允许本地回环/UDS 显式关闭 TLS；非回环目标一律拒绝。
    if (!isLoopbackOrUdsMariaDbHost(cfg.host)) {
      return OFSN_ERR_INVALID_ARG;
    }
    opts.enforceTls = false;
    opts.verifyServerCert = false;
  } else if (tlsMode.empty() || tlsMode == "verify-full") {
    // 默认强制 verify-full：未传自定义 sslCa 时走系统信任库校验服务端证书。
    opts.enforceTls = true;
    opts.verifyServerCert = true;
  } else {
    return OFSN_ERR_INVALID_ARG;
  }
  const unsigned int sec = timeoutSeconds(limits.timeoutMs);
  opts.connectTimeoutSec = sec;
  opts.readTimeoutSec = sec;
  opts.writeTimeoutSec = sec;
  *outOpts = std::move(opts);
  return OFSN_OK;
}

MariaDbTlsOptions buildMariaDbTlsOptions(const runtime::DatabaseMariaDbConfig& cfg,
    const Limits& limits) noexcept {
  MariaDbTlsOptions opts;
  (void)resolveMariaDbTlsOptions(cfg, limits, "", &opts);
  return opts;
}

std::string buildMariaDbTlsConnectString(const runtime::DatabaseMariaDbConfig& cfg,
    const Limits& limits) {
  const auto sec = std::to_string(timeoutSeconds(limits.timeoutMs));
  std::string conn = "host=" + escapeConnectToken(cfg.host)
      + " port=" + std::to_string(cfg.port)
      + " db=" + escapeConnectToken(cfg.database)
      + " user=" + escapeConnectToken(cfg.user)
      + " password=" + escapeConnectToken(cfg.password)
      + " charset=" + escapeConnectToken(cfg.charset.empty() ? std::string_view("utf8mb4")
          : std::string_view(cfg.charset))
      + " local_infile=0"
      + " connect_timeout=" + sec
      + " read_timeout=" + sec
      + " write_timeout=" + sec;
  if (!cfg.sslCa.empty()) conn += " sslca=" + escapeConnectToken(cfg.sslCa);
  if (!cfg.sslCert.empty()) conn += " sslcert=" + escapeConnectToken(cfg.sslCert);
  if (!cfg.sslKey.empty()) conn += " sslkey=" + escapeConnectToken(cfg.sslKey);
  return conn;
}

#if defined(OFSL_DATABASE_ENABLE_MARIADB) && !defined(__EMSCRIPTEN__)

bool applyMariaDbTlsOptions(MYSQL* mysql, const MariaDbTlsOptions& opts, std::string* errorMessage) {
  auto fail = [&](const char* msg) {
    if (errorMessage) *errorMessage = msg;
    return false;
  };
  if (!mysql) return fail("null MYSQL handle");
  // libmariadb 以 *(unsigned int*) 读取 MYSQL_OPT_LOCAL_INFILE，必须传入 4 字节 unsigned int。
  const unsigned int localInfile = 0U;
  if (mysql_optionsv(mysql, MYSQL_OPT_LOCAL_INFILE, &localInfile) != 0) {
    return fail("mysql_optionsv(MYSQL_OPT_LOCAL_INFILE) failed");
  }
  if (!opts.charset.empty() && mysql_optionsv(mysql, MYSQL_SET_CHARSET_NAME, opts.charset.c_str()) != 0) {
    return fail("mysql_optionsv(MYSQL_SET_CHARSET_NAME) failed");
  }
  if (mysql_optionsv(mysql, MYSQL_OPT_CONNECT_TIMEOUT, &opts.connectTimeoutSec) != 0
      || mysql_optionsv(mysql, MYSQL_OPT_READ_TIMEOUT, &opts.readTimeoutSec) != 0
      || mysql_optionsv(mysql, MYSQL_OPT_WRITE_TIMEOUT, &opts.writeTimeoutSec) != 0) {
    return fail("mysql_optionsv(timeout) failed");
  }
  if (!opts.tlsVersion.empty()
      && mysql_optionsv(mysql, MARIADB_OPT_TLS_VERSION, opts.tlsVersion.c_str()) != 0) {
    return fail("mysql_optionsv(MARIADB_OPT_TLS_VERSION) failed");
  }
  if (!opts.sslCa.empty() && mysql_optionsv(mysql, MYSQL_OPT_SSL_CA, opts.sslCa.c_str()) != 0) {
    return fail("mysql_optionsv(MYSQL_OPT_SSL_CA) failed");
  }
  if (!opts.sslCert.empty() && mysql_optionsv(mysql, MYSQL_OPT_SSL_CERT, opts.sslCert.c_str()) != 0) {
    return fail("mysql_optionsv(MYSQL_OPT_SSL_CERT) failed");
  }
  if (!opts.sslKey.empty() && mysql_optionsv(mysql, MYSQL_OPT_SSL_KEY, opts.sslKey.c_str()) != 0) {
    return fail("mysql_optionsv(MYSQL_OPT_SSL_KEY) failed");
  }
  if (opts.enforceTls) {
    const my_bool enforce = 1;
    if (mysql_optionsv(mysql, MYSQL_OPT_SSL_ENFORCE, &enforce) != 0) {
      return fail("mysql_optionsv(MYSQL_OPT_SSL_ENFORCE) failed");
    }
  }
  if (opts.verifyServerCert) {
    const my_bool verifyCert = 1;
    if (mysql_optionsv(mysql, MYSQL_OPT_SSL_VERIFY_SERVER_CERT, &verifyCert) != 0) {
      return fail("mysql_optionsv(MYSQL_OPT_SSL_VERIFY_SERVER_CERT) failed");
    }
  }
  return true;
}

MariaDbTlsStatementBackend::MariaDbTlsStatementBackend(MariaDbTlsSessionBackend& session)
    : session_(session) {}

MariaDbTlsStatementBackend::~MariaDbTlsStatementBackend() {
  clean_up();
}

void MariaDbTlsStatementBackend::alloc() {}

void MariaDbTlsStatementBackend::clean_up() {
  rowsAffectedBulk_ = -1;
  if (result_) {
    mysql_free_result(result_);
    result_ = nullptr;
  }
  resultRowOffsets_.clear();
}

void MariaDbTlsStatementBackend::setUseByPosBuffer(int position, char** bufPtr) {
  for (auto& kv : useByPosBuffers_) {
    if (kv.first == position) { kv.second = bufPtr; return; }
  }
  useByPosBuffers_.emplace_back(position, bufPtr);
  std::sort(useByPosBuffers_.begin(), useByPosBuffers_.end(),
      [](const auto& a, const auto& b) { return a.first < b.first; });
}

void MariaDbTlsStatementBackend::setUseByNameBuffer(const std::string& name, char** bufPtr) {
  for (auto& kv : useByNameBuffers_) {
    if (kv.first == name) { kv.second = bufPtr; return; }
  }
  useByNameBuffers_.emplace_back(name, bufPtr);
}

void MariaDbTlsStatementBackend::prepare(std::string const& query, soci::details::statement_type) {
  queryChunks_.clear();
  names_.clear();
  enum { eNormal, eInQuotes, eInName } state = eNormal;
  std::string name;
  queryChunks_.emplace_back("");
  bool escaped = false;
  for (auto it = query.begin(), end = query.end(); it != end; ++it) {
    switch (state) {
      case eNormal:
        if (*it == '\'') {
          queryChunks_.back() += *it;
          state = eInQuotes;
        } else if (*it == ':') {
          const auto nextIt = it + 1;
          if (nextIt != end && *nextIt == '=') {
            queryChunks_.back() += ":=";
            ++it;
          } else {
            state = eInName;
          }
        } else {
          queryChunks_.back() += *it;
        }
        break;
      case eInQuotes:
        if (*it == '\'' && !escaped) {
          queryChunks_.back() += *it;
          state = eNormal;
        } else {
          queryChunks_.back() += *it;
        }
        escaped = (*it == '\\' && !escaped);
        break;
      case eInName:
        if (std::isalnum(static_cast<unsigned char>(*it)) || *it == '_') {
          name += *it;
        } else {
          names_.push_back(name);
          name.clear();
          queryChunks_.emplace_back("");
          queryChunks_.back() += *it;
          state = eNormal;
        }
        break;
    }
  }
  if (state == eInName) names_.push_back(name);
}

soci::details::statement_backend::exec_fetch_result MariaDbTlsStatementBackend::execute(int number) {
  MYSQL* conn = session_.conn();
  if (!conn) throw soci::soci_error("MariaDB session is not connected.");
  if (!justDescribed_) {
    clean_up();
    if (number > 1 && hasIntoElements_) {
      throw soci::soci_error("Bulk use with single into elements is not supported.");
    }
    int numberOfExecutions = 1;
    if (number > 0) numberOfExecutions = hasUseElements_ ? 1 : number;

    std::string query;
    if (!useByPosBuffers_.empty() || !useByNameBuffers_.empty()) {
      if (!useByPosBuffers_.empty() && !useByNameBuffers_.empty()) {
        throw soci::soci_error("Binding for use elements must be either by position or by name.");
      }
      long long rowsAffectedBulkTemp = -1;
      for (int i = 0; i < numberOfExecutions; ++i) {
        std::vector<char*> paramValues;
        if (!useByPosBuffers_.empty()) {
          for (const auto& kv : useByPosBuffers_) paramValues.push_back(kv.second[i]);
        } else {
          for (const auto& s : names_) {
            const auto found = std::find_if(useByNameBuffers_.begin(), useByNameBuffers_.end(),
                [&](const auto& kv) { return kv.first == s; });
            if (found == useByNameBuffers_.end()) {
              throw soci::soci_error("Missing use element for bind by name (" + s + ").");
            }
            paramValues.push_back(found->second[i]);
          }
        }
        if (queryChunks_.size() != paramValues.size() && queryChunks_.size() != paramValues.size() + 1) {
          throw soci::soci_error("Wrong number of parameters.");
        }
        auto ci = queryChunks_.begin();
        for (char* p : paramValues) {
          query += *ci++;
          query += p ? p : "NULL";
        }
        if (ci != queryChunks_.end()) query += *ci;
        if (numberOfExecutions > 1) {
          execMariaDbQuery(conn, query);
          if (rowsAffectedBulkTemp == -1) rowsAffectedBulkTemp = 0;
          rowsAffectedBulkTemp += static_cast<long long>(mysql_affected_rows(conn));
          if (mysql_field_count(conn) != 0) {
            throw soci::soci_error("Bulk query shouldn't have returned any data.");
          }
          query.clear();
        }
      }
      rowsAffectedBulk_ = rowsAffectedBulkTemp;
      if (numberOfExecutions > 1) return ef_no_data;
    } else {
      query = queryChunks_.empty() ? std::string() : queryChunks_.front();
    }

    execMariaDbQuery(conn, query);
    result_ = mysql_store_result(conn);
    if (!result_ && mysql_field_count(conn) != 0) {
      throw soci::mysql_soci_error(mysql_error(conn), static_cast<int>(mysql_errno(conn)));
    }
    if (result_) {
      const int numRows = static_cast<int>(mysql_num_rows(result_));
      resultRowOffsets_.resize(static_cast<std::size_t>(numRows));
      for (int i = 0; i < numRows; ++i) {
        resultRowOffsets_[static_cast<std::size_t>(i)] = mysql_row_tell(result_);
        mysql_fetch_row(result_);
      }
    }
  } else {
    justDescribed_ = false;
  }

  if (result_) {
    currentRow_ = 0;
    rowsToConsume_ = 0;
    numberOfRows_ = static_cast<int>(mysql_num_rows(result_));
    if (numberOfRows_ == 0) return ef_no_data;
    return number > 0 ? fetch(number) : ef_success;
  }
  numberOfRows_ = 0;
  return ef_no_data;
}

soci::details::statement_backend::exec_fetch_result MariaDbTlsStatementBackend::fetch(int number) {
  if (numberOfRows_ == 0) return ef_no_data;
  currentRow_ += rowsToConsume_;
  if (currentRow_ >= numberOfRows_) return ef_no_data;
  if (currentRow_ + number > numberOfRows_) {
    rowsToConsume_ = numberOfRows_ - currentRow_;
    return ef_no_data;
  }
  rowsToConsume_ = number;
  return ef_success;
}

long long MariaDbTlsStatementBackend::get_affected_rows() {
  if (rowsAffectedBulk_ >= 0) return rowsAffectedBulk_;
  return static_cast<long long>(mysql_affected_rows(session_.conn()));
}

int MariaDbTlsStatementBackend::get_number_of_rows() {
  return numberOfRows_ - currentRow_;
}

std::string MariaDbTlsStatementBackend::get_parameter_name(int index) const {
  return names_.at(static_cast<std::size_t>(index));
}

std::string MariaDbTlsStatementBackend::rewrite_for_procedure_call(std::string const& query) {
  return std::string("select ") + query;
}

int MariaDbTlsStatementBackend::prepare_for_describe() {
  execute(1);
  justDescribed_ = true;
  return static_cast<int>(mysql_field_count(session_.conn()));
}

void MariaDbTlsStatementBackend::describe_column(int colNum, soci::db_type& dbtype, std::string& columnName) {
  lastDescribedUnsignedMediumInt_ = false;
  if (!result_ || colNum < 1 || static_cast<unsigned int>(colNum) > mysql_num_fields(result_)) {
    throw soci::soci_error("Invalid MariaDB column index in describe_column.");
  }
  MYSQL_FIELD* field = mysql_fetch_field_direct(result_, static_cast<unsigned int>(colNum - 1));
  switch (field->type) {
    case FIELD_TYPE_CHAR:
      dbtype = (field->flags & UNSIGNED_FLAG) ? soci::db_uint8 : soci::db_int8;
      break;
    case FIELD_TYPE_SHORT:
      dbtype = (field->flags & UNSIGNED_FLAG) ? soci::db_uint16 : soci::db_int16;
      break;
    case FIELD_TYPE_INT24:
      dbtype = (field->flags & UNSIGNED_FLAG) ? soci::db_uint32 : soci::db_int32;
      if (dbtype == soci::db_uint32) lastDescribedUnsignedMediumInt_ = true;
      break;
    case FIELD_TYPE_LONG:
      dbtype = (field->flags & UNSIGNED_FLAG) ? soci::db_uint32 : soci::db_int32;
      break;
    case FIELD_TYPE_LONGLONG:
      dbtype = (field->flags & UNSIGNED_FLAG) ? soci::db_uint64 : soci::db_int64;
      break;
    case FIELD_TYPE_FLOAT:
    case FIELD_TYPE_DOUBLE:
    case FIELD_TYPE_DECIMAL:
    case 246:
      dbtype = soci::db_double;
      break;
    case FIELD_TYPE_TIMESTAMP:
    case FIELD_TYPE_DATE:
    case FIELD_TYPE_TIME:
    case FIELD_TYPE_DATETIME:
    case FIELD_TYPE_YEAR:
    case FIELD_TYPE_NEWDATE:
      dbtype = soci::db_date;
      break;
    case 245:
    case FIELD_TYPE_VAR_STRING:
    case FIELD_TYPE_STRING:
      dbtype = soci::db_string;
      break;
    case FIELD_TYPE_BLOB:
    case FIELD_TYPE_TINY_BLOB:
    case FIELD_TYPE_MEDIUM_BLOB:
    case FIELD_TYPE_LONG_BLOB:
      dbtype = (field->charsetnr == 63) ? soci::db_blob : soci::db_string;
      break;
    default:
      throw soci::soci_error("Unknown MariaDB column data type.");
  }
  columnName = field->name ? field->name : "";
}

soci::data_type MariaDbTlsStatementBackend::to_data_type(soci::db_type dbt) const {
  if (lastDescribedUnsignedMediumInt_ && dbt == soci::db_uint32) return soci::dt_integer;
  return soci::details::statement_backend::to_data_type(dbt);
}

soci::details::standard_into_type_backend* MariaDbTlsStatementBackend::make_into_type_backend() {
  return new MariaDbTlsIntoBackend(*this);
}

soci::details::standard_use_type_backend* MariaDbTlsStatementBackend::make_use_type_backend() {
  return new MariaDbTlsUseBackend(*this);
}

soci::details::vector_into_type_backend* MariaDbTlsStatementBackend::make_vector_into_type_backend() {
  return new MariaDbTlsVectorIntoBackend();
}

soci::details::vector_use_type_backend* MariaDbTlsStatementBackend::make_vector_use_type_backend() {
  return new MariaDbTlsVectorUseBackend();
}

MariaDbTlsSessionBackend::MariaDbTlsSessionBackend(MYSQL* hardenedConn) noexcept
    : conn_(hardenedConn) {}

MariaDbTlsSessionBackend::~MariaDbTlsSessionBackend() {
  clean_up();
}

void MariaDbTlsSessionBackend::clean_up() noexcept {
  if (conn_) {
    mysql_close(conn_);
    conn_ = nullptr;
  }
}

bool MariaDbTlsSessionBackend::is_connected() {
  return conn_ && mysql_ping(conn_) == 0;
}

void MariaDbTlsSessionBackend::begin() {
  execMariaDbQuery(conn_, "BEGIN");
}

void MariaDbTlsSessionBackend::commit() {
  execMariaDbQuery(conn_, "COMMIT");
}

void MariaDbTlsSessionBackend::rollback() {
  execMariaDbQuery(conn_, "ROLLBACK");
}

bool MariaDbTlsSessionBackend::get_last_insert_id(soci::session&, std::string const&, long long& value) {
  value = conn_ ? static_cast<long long>(mysql_insert_id(conn_)) : 0LL;
  return true;
}

soci::details::statement_backend* MariaDbTlsSessionBackend::make_statement_backend() {
  return new MariaDbTlsStatementBackend(*this);
}

soci::details::rowid_backend* MariaDbTlsSessionBackend::make_rowid_backend() {
  return new MariaDbTlsRowIdBackend();
}

soci::details::blob_backend* MariaDbTlsSessionBackend::make_blob_backend() {
  return new MariaDbTlsBlobBackend(*this);
}

std::string MariaDbTlsSessionBackend::get_table_names_query() const {
  return R"delim(SELECT LOWER(table_name) AS 'TABLE_NAME' FROM information_schema.tables WHERE table_schema = DATABASE())delim";
}

std::string MariaDbTlsSessionBackend::get_column_descriptions_query() const {
  return R"delim(SELECT column_name as "COLUMN_NAME",
            data_type as "DATA_TYPE",
            character_maximum_length as "CHARACTER_MAXIMUM_LENGTH",
            numeric_precision as "NUMERIC_PRECISION",
            numeric_scale as "NUMERIC_SCALE",
            is_nullable as "IS_NULLABLE"
            from information_schema.columns
            where
            case
            when :s is not NULL THEN table_schema = :s
            else table_schema = DATABASE()
            end
            and UPPER(table_name) = UPPER(:t))delim";
}

MariaDbTlsBackendFactory::MariaDbTlsBackendFactory(MariaDbTlsOptions options)
    : options_(std::move(options)) {}

soci::details::session_backend* MariaDbTlsBackendFactory::make_session(
    const soci::connection_parameters& parameters) const {
  MariaDbLibraryInit::ensure();
  std::string host, user, password, db;
  unsigned int port = 0;
  if (!parseConnectKeyValues(parameters.get_connect_string(), host, user, password, db, port)) {
    throw soci::soci_error("Malformed MariaDB TLS connection string");
  }
  MYSQL* hardened = mysql_init(nullptr);
  if (!hardened) {
    throw soci::soci_error("mysql_init() failed for OFSL MariaDB TLS backend");
  }
  std::string optErr;
  if (!applyMariaDbTlsOptions(hardened, options_, &optErr)) {
    mysql_close(hardened);
    throw soci::soci_error(optErr);
  }
  unsigned long clientFlags = CLIENT_FOUND_ROWS;
#ifdef CLIENT_MULTI_RESULTS
  clientFlags |= CLIENT_MULTI_RESULTS;
#endif
  // 全生命周期仅此一次调用 mysql_real_connect，且必然已完成 applyMariaDbTlsOptions 加固。
  if (!mysql_real_connect(hardened,
          host.empty() ? nullptr : host.c_str(),
          user.empty() ? nullptr : user.c_str(),
          password.empty() ? nullptr : password.c_str(),
          db.empty() ? nullptr : db.c_str(),
          port, nullptr, clientFlags)) {
    const std::string errMsg = mysql_error(hardened);
    const unsigned int errNum = mysql_errno(hardened);
    mysql_close(hardened);
    throw soci::mysql_soci_error(errMsg, static_cast<int>(errNum));
  }
  if (options_.enforceTls && !verifyNegotiatedTlsVersion(hardened)) {
    mysql_close(hardened);
    throw soci::mysql_soci_error("MariaDB TLS verification failed: TLSv1.2/TLSv1.3 required", 2026);
  }
  try {
    return new MariaDbTlsSessionBackend(hardened);
  } catch (...) {
    mysql_close(hardened);
    throw;
  }
}

ofsn_status_t openSessionWithMariaDbTls(const runtime::DatabaseMariaDbConfig& cfg,
    const Limits& limits, const Deadline& deadline,
    std::unique_ptr<MariaDbTlsBackendFactory>* outFactory,
    std::unique_ptr<soci::session>* outSession) noexcept {
  if (!outFactory || !outSession) return OFSN_ERR_NULL_PTR;
  if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
  try {
    const std::string_view tlsMode = limits.mariadbTlsDisabled
        ? std::string_view("disabled") : std::string_view("verify-full");
    MariaDbTlsOptions opts;
    const ofsn_status_t tlsStatus = resolveMariaDbTlsOptions(cfg, limits, tlsMode, &opts);
    if (tlsStatus != OFSN_OK) return tlsStatus;
    auto factory = std::make_unique<MariaDbTlsBackendFactory>(std::move(opts));
    const std::string connectStr = buildMariaDbTlsConnectString(cfg, limits);
    auto sess = std::make_unique<soci::session>(*factory, connectStr);
    *outFactory = std::move(factory);
    *outSession = std::move(sess);
    return OFSN_OK;
  } catch (const soci::mysql_soci_error& error) {
    return mapMariaDbErrno(static_cast<unsigned int>(error.get_backend_error_code()), deadline);
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
  }
}

#endif

}  // namespace ofsl::database
