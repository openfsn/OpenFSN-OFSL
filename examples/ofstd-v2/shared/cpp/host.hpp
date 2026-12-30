#pragma once

#include <cstdint>
#include <iostream>
#include <optional>
#include <string>
#include <string_view>

namespace ofstd_example_host {

struct PublicErrorCode final {
  std::int32_t code;
  std::string name;
};

struct CaseResult final {
  std::string caseId;
  std::string unit;
  std::string status;
  std::string summary;
  std::string normalizedObservation;
  std::optional<PublicErrorCode> errorCode;
};

inline std::string escapeJson(std::string_view value) {
  std::string escaped;
  escaped.reserve(value.size());
  for (const char character : value) {
    if (character == '\\' || character == '"') escaped.push_back('\\');
    if (character == '\n') {
      escaped += "\\n";
    } else if (character == '\r') {
      escaped += "\\r";
    } else if (character == '\t') {
      escaped += "\\t";
    } else {
      escaped.push_back(character);
    }
  }
  return escaped;
}

inline void printResult(const CaseResult& result) {
  std::cout << "{\"results\":[{\"caseId\":\"" << escapeJson(result.caseId)
            << "\",\"unit\":\"" << escapeJson(result.unit)
            << "\",\"status\":\"" << escapeJson(result.status)
            << "\",\"summary\":\"" << escapeJson(result.summary)
            << "\",\"normalizedObservation\":" << result.normalizedObservation
            << ",\"errorCode\":";
  if (result.errorCode.has_value()) {
    std::cout << "{\"code\":" << result.errorCode->code
              << ",\"name\":\"" << escapeJson(result.errorCode->name) << "\"}";
  } else {
    std::cout << "null";
  }
  std::cout << "}]}\n";
}

inline void printCaseList(std::string_view caseId, std::string_view unit, std::string_view summary) {
  std::cout << "{\"cases\":[{\"caseId\":\"" << escapeJson(caseId)
            << "\",\"unit\":\"" << escapeJson(unit)
            << "\",\"title\":\"" << escapeJson(summary) << "\"}]}\n";
}

inline int resultExitCode(const CaseResult& result) {
  if (result.status != "PASS" && result.status != "UNSUPPORTED") return 1;
  return 0;
}

} // namespace ofstd_example_host
