// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-database-expansion
#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_MARIADB_TLS_FACTORY_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_MARIADB_TLS_FACTORY_HPP_

// OFSL 自有 MariaDB 强 TLS backend_factory：不修改 third_party/soci，通过 mysql_optionsv 强制注入 TLSv1.3/1.2 与证书校验。
#include "database_internal.h"

#include <memory>
#include <string>
#include <string_view>

#if defined(OFSL_DATABASE_ENABLE_MARIADB) && !defined(__EMSCRIPTEN__)
#include <soci/connection-parameters.h>
#include <soci/mysql/soci-mysql.h>
#include <soci/soci-backend.h>
#include <soci/trivial-blob-backend.h>

#include <utility>
#include <vector>
#endif

namespace ofsl::database {

struct MariaDbTlsOptions final {
  std::string sslCa;
  std::string sslCert;
  std::string sslKey;
  std::string tlsVersion = "TLSv1.3,TLSv1.2";
  std::string charset = "utf8mb4";
  bool enforceTls = true;
  bool verifyServerCert = true;
  unsigned int connectTimeoutSec = 5;
  unsigned int readTimeoutSec = 30;
  unsigned int writeTimeoutSec = 30;
};

bool isLoopbackOrUdsMariaDbHost(std::string_view host) noexcept;

ofsn_status_t resolveMariaDbTlsOptions(const runtime::DatabaseMariaDbConfig& cfg,
    const Limits& limits, std::string_view tlsMode, MariaDbTlsOptions* outOpts) noexcept;

MariaDbTlsOptions buildMariaDbTlsOptions(const runtime::DatabaseMariaDbConfig& cfg,
    const Limits& limits) noexcept;

std::string buildMariaDbTlsConnectString(const runtime::DatabaseMariaDbConfig& cfg,
    const Limits& limits);

#if defined(OFSL_DATABASE_ENABLE_MARIADB) && !defined(__EMSCRIPTEN__)
// 直接对 libmariadb MYSQL* 句柄应用 TLSv1.3/1.2、证书路径、主机名校验及超时选项。
bool applyMariaDbTlsOptions(MYSQL* mysql, const MariaDbTlsOptions& opts, std::string* errorMessage);

class MariaDbTlsSessionBackend;

// 直接基于 libmariadb 与 soci::details::statement_backend 实现，避免经过 soci::mysql_session_backend 触发二次连接。
class MariaDbTlsStatementBackend final : public soci::details::statement_backend {
public:
  explicit MariaDbTlsStatementBackend(MariaDbTlsSessionBackend& session);
  ~MariaDbTlsStatementBackend() override;

  void alloc() override;
  void clean_up() override;
  void prepare(std::string const& query, soci::details::statement_type eType) override;
  exec_fetch_result execute(int number) override;
  exec_fetch_result fetch(int number) override;
  long long get_affected_rows() override;
  int get_number_of_rows() override;
  std::string get_parameter_name(int index) const override;
  std::string rewrite_for_procedure_call(std::string const& query) override;
  int prepare_for_describe() override;
  void describe_column(int colNum, soci::db_type& dbtype, std::string& columnName) override;
  soci::data_type to_data_type(soci::db_type dbt) const override;

  soci::details::standard_into_type_backend* make_into_type_backend() override;
  soci::details::standard_use_type_backend* make_use_type_backend() override;
  soci::details::vector_into_type_backend* make_vector_into_type_backend() override;
  soci::details::vector_use_type_backend* make_vector_use_type_backend() override;

  MariaDbTlsSessionBackend& session() noexcept { return session_; }
  MYSQL_RES* result() const noexcept { return result_; }
  int currentRow() const noexcept { return currentRow_; }
  const std::vector<MYSQL_ROW_OFFSET>& resultRowOffsets() const noexcept { return resultRowOffsets_; }
  void setUseByPosBuffer(int position, char** bufPtr);
  void setUseByNameBuffer(const std::string& name, char** bufPtr);

private:
  MariaDbTlsSessionBackend& session_;
  MYSQL_RES* result_ = nullptr;
  std::vector<std::string> queryChunks_;
  std::vector<std::string> names_;
  long long rowsAffectedBulk_ = -1;
  int numberOfRows_ = 0;
  int currentRow_ = 0;
  int rowsToConsume_ = 0;
  bool justDescribed_ = false;
  bool lastDescribedUnsignedMediumInt_ = false;
  std::vector<MYSQL_ROW_OFFSET> resultRowOffsets_;
  std::vector<std::pair<int, char**>> useByPosBuffers_;
  std::vector<std::pair<std::string, char**>> useByNameBuffers_;
};

// 直接接管单次加固后的 MYSQL* 句柄，全程不调用 soci::mysql_session_backend 构造函数。
class MariaDbTlsSessionBackend final : public soci::details::session_backend {
public:
  explicit MariaDbTlsSessionBackend(MYSQL* hardenedConn) noexcept;
  ~MariaDbTlsSessionBackend() override;

  MYSQL* conn() const noexcept { return conn_; }
  void clean_up() noexcept;

  bool is_connected() override;
  void begin() override;
  void commit() override;
  void rollback() override;
  bool get_last_insert_id(soci::session&, std::string const&, long long&) override;
  std::string get_dummy_from_table() const override { return {}; }
  std::string get_backend_name() const override { return "mysql"; }

  soci::details::statement_backend* make_statement_backend() override;
  soci::details::rowid_backend* make_rowid_backend() override;
  soci::details::blob_backend* make_blob_backend() override;

  std::string get_table_names_query() const override;
  std::string get_column_descriptions_query() const override;

private:
  MYSQL* conn_ = nullptr;
};

class MariaDbTlsBackendFactory final : public soci::backend_factory {
public:
  explicit MariaDbTlsBackendFactory(MariaDbTlsOptions options);
  soci::details::session_backend* make_session(
      const soci::connection_parameters& parameters) const override;
  const MariaDbTlsOptions& options() const noexcept { return options_; }

private:
  MariaDbTlsOptions options_;
};

ofsn_status_t openSessionWithMariaDbTls(const runtime::DatabaseMariaDbConfig& cfg,
    const Limits& limits, const Deadline& deadline,
    std::unique_ptr<MariaDbTlsBackendFactory>* outFactory,
    std::unique_ptr<soci::session>* outSession) noexcept;
#else
class MariaDbTlsBackendFactory final {};
#endif

}  // namespace ofsl::database

#endif
