#include <soci/soci.h>
#include <soci/sqlite3/soci-sqlite3.h>
#include <soci/transaction.h>
#include <soci/values.h>
#include "../../../third_party/sqlite3/sqlite3.h"

#include <stdexcept>
#include <string>

namespace {
void expect(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

void insertBoundRecord(soci::session& sql, long long id, const std::string& value,
    const std::string& nullableValue, soci::indicator& nullableIndicator) {
  soci::statement insert = (sql.prepare
      << "INSERT INTO soci_g0_preflight (record_id, text_value, nullable_value) "
         "VALUES (:record_id, :text_value, :nullable_value)",
      soci::use(id, "record_id"),
      soci::use(value, "text_value"),
      soci::use(nullableValue, nullableIndicator, "nullable_value"));
  insert.execute(true);
}
}  // namespace

void verifySociG0SqlitePreflight() {
  // G0 仅核实固定 SOCI 的真实 SQLite 绑定/读回和事务，不代表生产 ORM 已切换。
  soci::session sql(soci::sqlite3, "dbname=:memory: nocreate");
  sql << "CREATE TABLE soci_g0_preflight ("
         "record_id INTEGER PRIMARY KEY, text_value TEXT NOT NULL, nullable_value TEXT)";

  bool unknownTableRejected = false;
  try {
    soci::statement missing = (sql.prepare << "SELECT record_id FROM soci_g0_preflight_missing");
    missing.execute();
  } catch (const soci::sqlite3_soci_error& error) {
    const std::string message(error.what());
    unknownTableRejected = error.result() == SQLITE_ERROR
        && message.find("no such table: soci_g0_preflight_missing") != std::string::npos;
  }
  expect(unknownTableRejected, "SOCI 必须以 SQLITE_ERROR 拒绝不存在的表");

  const long long recordId = 9007199254740993LL;
  std::string textValue = "O'Reilly\\; DROP TABLE soci_g0_preflight; --";
  textValue.push_back('\0');
  textValue += "tail";
  const std::string nullableValue = "must remain NULL";
  soci::indicator nullableIndicator = soci::i_null;

  {
    soci::transaction transaction(sql);
    insertBoundRecord(sql, recordId, textValue, nullableValue, nullableIndicator);
    transaction.rollback();
  }
  long long rowCount = -1;
  sql << "SELECT COUNT(*) FROM soci_g0_preflight", soci::into(rowCount);
  expect(rowCount == 0, "SOCI 回滚后不得保留写入行");

  {
    soci::transaction transaction(sql);
    insertBoundRecord(sql, recordId, textValue, nullableValue, nullableIndicator);
    transaction.commit();
  }

  soci::values row;
  soci::statement select = (sql.prepare
      << "SELECT record_id, text_value, nullable_value FROM soci_g0_preflight "
         "WHERE record_id = :record_id",
      soci::use(recordId, "record_id"),
      soci::into(row));
  select.execute();
  expect(select.fetch(), "SOCI 查询必须返回已提交记录");
  expect(row.get<long long>("record_id") == recordId, "SOCI 必须保留 64 位整数精度");
  expect(row.get<std::string>("text_value") == textValue, "SOCI 必须原样绑定并读回含引号与 NUL 的文本");
  expect(row.get_indicator("nullable_value") == soci::i_null, "SOCI 必须保留 SQL NULL 指示值");
  expect(!select.fetch(), "SOCI 查询不得返回额外记录");
}
