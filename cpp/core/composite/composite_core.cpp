// @aiep ofsl-low-risk-ts-contract-closure-plan#feature/typed-sdk-targets
// composite product-delivery probe：复用 Plan 0017 fixture 的确定性 roundtrip 语义，供真实 Node delivery 验收。
#include "composite_core.h"

#include <cstddef>
#include <stdexcept>

namespace ofsl::composite {
namespace {

std::size_t skipJsonString(const std::string& json, std::size_t start) {
  std::size_t index = start + 1;
  while (index < json.size()) {
    if (json[index] == '\\') {
      index += 2;
      continue;
    }
    if (json[index] == '"') {
      return index + 1;
    }
    index += 1;
  }
  throw std::invalid_argument("unterminated JSON string");
}

std::size_t skipJsonValue(const std::string& json, std::size_t start) {
  if (start >= json.size()) {
    throw std::invalid_argument("missing JSON value");
  }
  if (json[start] == '"') {
    return skipJsonString(json, start);
  }
  if (json[start] == '{' || json[start] == '[') {
    const char open = json[start];
    const char close = open == '{' ? '}' : ']';
    std::size_t depth = 0;
    std::size_t index = start;
    while (index < json.size()) {
      if (json[index] == '"') {
        index = skipJsonString(json, index);
        continue;
      }
      if (json[index] == open) {
        depth += 1;
      } else if (json[index] == close) {
        depth -= 1;
        if (depth == 0) {
          return index + 1;
        }
      }
      index += 1;
    }
    throw std::invalid_argument("unterminated JSON container");
  }
  std::size_t index = start;
  while (index < json.size() && json[index] != ',' && json[index] != '}' && json[index] != ']') {
    index += 1;
  }
  return index;
}

std::string joinTagArray(const std::string& tagsJson, const std::string& extraJson) {
  if (tagsJson == "[]") {
    return "[" + extraJson + "]";
  }
  return tagsJson.substr(0, tagsJson.size() - 1) + "," + extraJson + "]";
}

std::string laneArray(const std::string& noteJson) {
  return "[" + noteJson + "]";
}

} // namespace

std::string CompositeCore::projectProfile(
  const std::vector<std::uint8_t>& profile,
  const std::vector<std::uint8_t>& tags,
  const std::vector<std::uint8_t>& note
) {
  const std::string profileJson = toString(profile);
  const std::string tagsJson = toString(tags);
  const std::string noteJson = toString(note);
  const std::string nameJson = extractField(profileJson, "name");
  const std::string blobJson = extractField(profileJson, "blob");
  const std::string scoresJson = appendObjectField(
    extractField(profileJson, "scores"),
    "tagCount",
    "\"" + std::to_string(countTopLevelArrayItems(tagsJson)) + "\""
  );
  const std::string labelsJson = appendObjectField(extractField(profileJson, "labels"), "lane", laneArray(noteJson));
  const std::string ratioJson = isNullLiteral(noteJson) ? "0" : extractField(profileJson, "ratio");
  return "{"
    "\"blob\":" + blobJson + ","
    "\"labels\":" + labelsJson + ","
    "\"name\":" + nameJson.substr(0, nameJson.size() - 1) + ":harness\","
    "\"note\":" + noteJson + ","
    "\"ratio\":" + ratioJson + ","
    "\"scores\":" + scoresJson + ","
    "\"tags\":" + joinTagArray(tagsJson, "\"harness\"") +
    "}";
}

std::optional<std::string> CompositeCore::maybeProfile(const std::vector<std::uint8_t>& profile) {
  const std::string profileJson = toString(profile);
  const std::string noteJson = extractField(profileJson, "note");
  if (isNullLiteral(noteJson)) {
    return std::nullopt;
  }
  const std::string nameJson = extractField(profileJson, "name");
  const std::string blobJson = extractField(profileJson, "blob");
  const std::string scoresJson = extractField(profileJson, "scores");
  const std::string tagsJson = extractField(profileJson, "tags");
  const std::string labelsJson = appendObjectField(extractField(profileJson, "labels"), "lane", laneArray(noteJson));
  return "{"
    "\"blob\":" + blobJson + ","
    "\"labels\":" + labelsJson + ","
    "\"name\":" + nameJson.substr(0, nameJson.size() - 1) + ":harness\","
    "\"note\":" + noteJson + ","
    "\"ratio\":0,"
    "\"scores\":" + scoresJson + ","
    "\"tags\":" + joinTagArray(tagsJson, "\"harness\"") +
    "}";
}

std::string CompositeCore::toString(const std::vector<std::uint8_t>& bytes) {
  return std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size());
}

std::string CompositeCore::extractField(const std::string& json, const std::string& field) {
  const std::string needle = "\"" + field + "\":";
  const std::size_t start = json.find(needle);
  if (start == std::string::npos) {
    throw std::invalid_argument("missing field: " + field);
  }
  const std::size_t valueStart = start + needle.size();
  const std::size_t valueEnd = skipJsonValue(json, valueStart);
  return json.substr(valueStart, valueEnd - valueStart);
}

std::string CompositeCore::appendObjectField(const std::string& objectJson, const std::string& key, const std::string& valueJson) {
  if (objectJson == "{}") {
    return "{\"" + key + "\":" + valueJson + "}";
  }
  return objectJson.substr(0, objectJson.size() - 1) + ",\"" + key + "\":" + valueJson + "}";
}

std::size_t CompositeCore::countTopLevelArrayItems(const std::string& arrayJson) {
  if (arrayJson == "[]") {
    return 0;
  }
  std::size_t count = 0;
  std::size_t index = 1;
  while (index < arrayJson.size() - 1) {
    index = skipJsonValue(arrayJson, index);
    count += 1;
    if (index < arrayJson.size() - 1 && arrayJson[index] == ',') {
      index += 1;
    }
  }
  return count;
}

bool CompositeCore::isNullLiteral(const std::string& valueJson) {
  return valueJson == "null";
}

} // namespace ofsl::composite
