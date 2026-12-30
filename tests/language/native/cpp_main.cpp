// C++ SDK Native V2 语义检查；matrix 协议复用唯一生成驱动。
#include "Language.hpp"
#define main languageGeneratedMatrixMain
#include "MatrixMain.cpp"
#undef main

#include <cstdio>
#include <stdexcept>
#include <string_view>

namespace {
using openfsn::JsonValue;
using openfsn::language::Language;
using openfsn::language::OFSLError;

JsonValue object(std::initializer_list<std::pair<std::string, JsonValue>> members) {
  return JsonValue::object(std::vector<std::pair<std::string, JsonValue>>(members));
}

JsonValue catalog(const char* translation) {
  return object({{"catalogs", JsonValue::array({object({
      {"schemaVersion", JsonValue::unsignedInteger(1)},
      {"sourceLocale", JsonValue::string("en")},
      {"targetLocale", JsonValue::string("en-US")},
      {"revision", JsonValue{}},
      {"entries", JsonValue::array({object({
          {"source", JsonValue::string("Hello :name")},
          {"context", JsonValue::string("")},
          {"translation", JsonValue::string(translation)},
      })})},
  })})}});
}

JsonValue options() {
  return object({
      {"sourceLocale", JsonValue::string("en")},
      {"targetLocale", JsonValue::string("en-US")},
      {"params", object({{"name", JsonValue::string("World")}})},
      {"onMissing", JsonValue::string("error")},
  });
}

void check(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
  std::printf("通过：%s\n", message);
}

void checkText(const JsonValue& value, const char* expected, const char* message) {
  check(value.kind == JsonValue::Kind::string && value.stringValue == expected, message);
}

void checkError(ofsn_status_t code, const auto& action, const char* message) {
  try {
    action();
  } catch (const OFSLError& error) {
    check(error.code == code, message);
    return;
  }
  throw std::runtime_error(message);
}

int runNativeSmoke() {
  const auto input = JsonValue::string("Hello :name");
  const auto callOptions = options();
  auto language = Language::create();
  language.configure(catalog("Hello :name"));
  checkText(language.trans(input, callOptions), "Hello World", "同步翻译保留精确占位符语义");
  checkText(language.transAsync(input, callOptions), "Hello World", "无 process 的异步翻译即时完成且结果一致");
  checkError(OFSN_LANGUAGE_ERR_KEY_NOT_FOUND,
      [&] { (void)language.trans(JsonValue::string("missing"), callOptions); },
      "缺失词条返回 KEY_NOT_FOUND");

  auto isolated = Language::create();
  checkError(OFSN_LANGUAGE_ERR_KEY_NOT_FOUND,
      [&] { (void)isolated.trans(input, callOptions); },
      "新实例不继承其他实例词典");
  isolated.configure(catalog("Welcome :name"));
  checkText(isolated.trans(input, callOptions), "Welcome World", "隔离实例使用自己的词典");
  checkText(language.trans(input, callOptions), "Hello World", "隔离配置不改变原实例");

  checkError(OFSN_LANGUAGE_ERR_INVALID_OPTIONS,
      [&] { language.configure(object({{"process", JsonValue{}}})); },
      "当前未支持的 process 配置明确拒绝");
  checkText(language.trans(input, callOptions), "Hello World", "配置失败保留既有词典");

  language.dispose();
  language.dispose();
  checkError(OFSN_ERR_NOT_INITIALIZED,
      [&] { (void)language.trans(input, callOptions); }, "dispose 后同步调用拒绝");
  checkError(OFSN_ERR_NOT_INITIALIZED,
      [&] { (void)language.transAsync(input, callOptions); }, "dispose 后异步调用拒绝");
  checkError(OFSN_ERR_NOT_INITIALIZED,
      [&] { language.configure(catalog("Hello :name")); }, "dispose 后配置拒绝");
  checkText(isolated.trans(input, callOptions), "Welcome World", "销毁一个实例不影响其他实例");
  isolated.dispose();
  std::printf("Language C++ SDK Native V2 检查通过\n");
  return 0;
}
} // namespace

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--matrix") {
    return languageGeneratedMatrixMain(argc, argv);
  }
  try {
    return runNativeSmoke();
  } catch (const std::exception& error) {
    std::printf("Language C++ SDK 检查失败：%s\n", error.what());
    return 1;
  }
}
