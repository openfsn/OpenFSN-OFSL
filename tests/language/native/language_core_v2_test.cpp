#include "language_core.h"

#include <atomic>
#include <cstdint>
#include <cstdlib>
#include <cstdio>
#include <new>
#include <stdexcept>
#include <string>
#include <thread>
#include <utility>
#include <vector>

extern "C" void* ofsn_alloc(std::uint64_t size) {
  return size == 0 ? nullptr : std::malloc(static_cast<std::size_t>(size));
}

extern "C" void ofsn_free(void* pointer) { std::free(pointer); }

namespace {
std::atomic_bool g_trackAllocations{false};
std::atomic_size_t g_largestAllocation{0};

void recordAllocation(std::size_t size) noexcept {
  if (!g_trackAllocations.load(std::memory_order_relaxed)) return;
  auto largest = g_largestAllocation.load(std::memory_order_relaxed);
  while (largest < size && !g_largestAllocation.compare_exchange_weak(
      largest, size, std::memory_order_relaxed, std::memory_order_relaxed)) {}
}
} // namespace

void* operator new(std::size_t size) {
  recordAllocation(size);
  if (void* memory = std::malloc(size == 0 ? 1 : size)) return memory;
  throw std::bad_alloc();
}

void* operator new[](std::size_t size) {
  return ::operator new(size);
}

void operator delete(void* memory) noexcept { std::free(memory); }
void operator delete(void* memory, std::size_t) noexcept { std::free(memory); }
void operator delete[](void* memory) noexcept { std::free(memory); }
void operator delete[](void* memory, std::size_t) noexcept { std::free(memory); }

using ofsl::language::ErrorCode;
using ofsl::language::LanguageCore;
using ofsl::ofstd::CanonicalJsonValue;

namespace {

using Value = CanonicalJsonValue;

Value object(std::initializer_list<std::pair<std::string, Value>> members) {
  return Value::object(std::vector<std::pair<std::string, Value>>(members));
}

Value array(std::initializer_list<Value> values) {
  return Value::array(std::vector<Value>(values));
}

Value string(const char* value) { return Value::string(value); }
Value number(std::uint64_t value) { return Value::unsignedInteger(value); }

Value entry(const char* source, const char* context, const char* translation) {
  return object({{"source", string(source)}, {"context", string(context)}, {"translation", string(translation)}});
}

Value catalog(const char* sourceLocale, const char* targetLocale, Value entries) {
  return object({{"schemaVersion", number(1)},
                 {"sourceLocale", string(sourceLocale)},
                 {"targetLocale", string(targetLocale)},
                 {"revision", Value{}},
                 {"entries", std::move(entries)}});
}

Value config(Value catalogs) {
  return object({{"catalogs", std::move(catalogs)}});
}

Value text(std::string value) { return Value::string(std::move(value)); }

const Value& member(const Value& value, const char* key) {
  for (const auto& item : value.members) {
    if (item.first == key) return item.second;
  }
  throw std::runtime_error("missing object member");
}

void configureOrFail(LanguageCore& core, const Value& configValue) {
  ErrorCode error = ErrorCode::invalid_data;
  if (!core.configure(configValue, error)) throw std::runtime_error("LanguageCore configure failed");
}

Value translateOrFail(LanguageCore& core, const Value& value, const Value* options = nullptr) {
  Value output;
  ErrorCode error = ErrorCode::invalid_data;
  if (!core.trans(value, options, output, error)) throw std::runtime_error("LanguageCore trans failed");
  return output;
}

bool expectCode(ErrorCode expected, const auto& action) {
  ErrorCode actual = ErrorCode::invalid_data;
  return !action(actual) && actual == expected;
}

void installCatalog(LanguageCore& core) {
  configureOrFail(core, config(array({
      catalog("en", "fr", array({
          entry("Hello :name, {count}", "", "Bonjour :name, {count}"),
          entry("welcome", "menu", "bienvenue"),
          entry("welcome", "", "accueil"),
          entry("path/a~b", "", "chemin"),
          entry("tokens :name {name}", "", ":{name} / \\:name / \\\\:name / foo:name"),
          entry("fallback", "", "secours"),
          entry("https://example.test/path", "", "url-traduite"),
      })),
      catalog("en", "de", array({entry("fallback", "", "hilfe")})),
  })));
}

int run() {
  int failures = 0;
  const auto check = [&](bool condition, const char* label) {
    if (!condition) {
      std::printf("FAIL: %s\n", label);
      failures += 1;
    }
  };

  LanguageCore core;
  check(core.configGeneration() == 0, "new instance starts at configuration generation zero");
  installCatalog(core);
  check(core.configGeneration() == 1, "successful configure advances generation");

  const auto options = object({
      {"sourceLocale", string("en")},
      {"targetLocale", string("fr")},
      {"params", object({{"name", string("Ada")}, {"count", number(2)}})},
  });
  const auto nested = translateOrFail(core, array({
      string("Hello :name, {count}"),
      object({{"label", string("welcome")}, {"unchanged", Value::boolean(true)}}),
  }), &options);
  check(nested.kind == Value::Kind::array && nested.elements.size() == 2, "recursive array result shape");
  check(nested.elements[0].stringValue == "Bonjour Ada, 2", "template params use canonical values");
  check(member(nested.elements[1], "label").stringValue == "accueil", "object string leaf translated");
  check(member(nested.elements[1], "unchanged").booleanValue, "non-string leaf preserved");
  check(translateOrFail(core, string("tokens :name {name}"), &options).stringValue == ":Ada / :name / \\Ada / foo:name",
        "token grammar, escaping, and single-pass substitution");

  LanguageCore tokenValidation;
  installCatalog(tokenValidation);
  const auto generationBeforeTokenErrors = tokenValidation.configGeneration();
  const auto wrongTokenName = config(array({catalog("en", "fr", array({entry("{name}", "", "{user}")}))}));
  check(expectCode(ErrorCode::invalid_data, [&](ErrorCode& error) { return tokenValidation.configure(wrongTokenName, error); }),
        "catalog rejects a different active token name");
  const auto wrongTokenCount = config(array({catalog("en", "fr", array({entry("{name} {name}", "", "{name}")}))}));
  check(expectCode(ErrorCode::invalid_data, [&](ErrorCode& error) { return tokenValidation.configure(wrongTokenCount, error); }),
        "catalog rejects a different active token count");
  check(tokenValidation.configGeneration() == generationBeforeTokenErrors &&
        translateOrFail(tokenValidation, string("welcome"), &options).stringValue == "accueil",
        "invalid catalog tokens do not partially replace configuration");

  LanguageCore escapedTokens;
  auto escapedEntry = entry("\\:ignored :name", "", "\\:other {name}");
  auto escapedCatalog = catalog("en", "fr", array({std::move(escapedEntry)}));
  configureOrFail(escapedTokens, config(array({std::move(escapedCatalog)})));
  const auto escapedTokenOptions = object({{"sourceLocale", string("en")},
                                            {"targetLocale", string("fr")},
                                            {"params", object({{"name", string("Ada")}})}});
  check(translateOrFail(escapedTokens, string("\\:ignored :name"), &escapedTokenOptions).stringValue == ":other Ada",
        "escaped token spellings are ignored while active names match across token forms");

  const auto contextOptions = object({{"sourceLocale", string("en")},
                                      {"targetLocale", string("fr")},
                                      {"context", string("menu")}});
  check(translateOrFail(core, string("welcome"), &contextOptions).stringValue == "bienvenue", "context-specific identity");

  const auto fallbackOptions = object({{"sourceLocale", string("en")},
                                       {"targetLocale", string("it")},
                                       {"fallbackLocales", array({string("de")})}});
  check(translateOrFail(core, string("fallback"), &fallbackOptions).stringValue == "hilfe", "explicit fallback locale");

  const auto selectedOptions = object({{"sourceLocale", string("en")},
                                       {"targetLocale", string("fr")},
                                       {"fields", array({string("/label")})},
                                       {"excludeFields", array({string("/label/skip")})}});
  const auto selected = translateOrFail(core, object({
      {"label", object({{"skip", string("welcome")}, {"keep", string("welcome")}})},
      {"other", string("welcome")},
  }), &selectedOptions);
  check(member(member(selected, "label"), "skip").stringValue == "welcome", "excluded pointer wins");
  check(member(member(selected, "label"), "keep").stringValue == "accueil", "selected pointer translated");
  check(member(selected, "other").stringValue == "welcome", "unselected pointer preserved");

  const auto escapedPointerOptions = object({{"sourceLocale", string("en")},
                                             {"targetLocale", string("fr")},
                                             {"fields", array({string("/path~1a~0b")})}});
  const auto escapedPointer = translateOrFail(core, object({{"path/a~b", string("path/a~b")}}), &escapedPointerOptions);
  check(member(escapedPointer, "path/a~b").stringValue == "chemin", "RFC6901 escaped object member");

  const auto preserveOptions = object({{"sourceLocale", string("en")},
                                       {"targetLocale", string("fr")},
                                       {"preserveRules", array({
                                           object({{"kind", string("wholeUrl")}}),
                                           object({{"kind", string("exact")}, {"value", string("welcome")}}),
                                       })}});
  const auto preserved = translateOrFail(core, array({string("https://example.test/path"), string("welcome")}), &preserveOptions);
  check(preserved.elements[0].stringValue == "https://example.test/path", "whole URL preserved");
  check(preserved.elements[1].stringValue == "welcome", "exact preserve rule wins over lookup");

  const auto missingErrorOptions = object({{"sourceLocale", string("en")},
                                           {"targetLocale", string("fr")},
                                           {"onMissing", string("error")}});
  check(expectCode(ErrorCode::key_not_found, [&](ErrorCode& error) {
          Value output;
          return core.trans(string("absent"), &missingErrorOptions, output, error);
        }),
        "onMissing error returns key-not-found");

  const auto unknownOptions = object({{"sourceLocale", string("en")},
                                      {"targetLocale", string("fr")},
                                      {"typo", Value::boolean(true)}});
  check(expectCode(ErrorCode::invalid_options, [&](ErrorCode& error) {
          Value output;
          return core.trans(string("welcome"), &unknownOptions, output, error);
        }), "unknown options rejected");

  const auto unchangedGeneration = core.configGeneration();
  const auto expectRejectedConfigWithoutPollution = [&](const Value& inputBytes, const char* label) {
    ErrorCode error = ErrorCode::invalid_data;
    const bool rejected = !core.configure(object({{"limits", object({{"inputBytes", inputBytes}})}}), error);
    check(rejected, label);
    check(core.configGeneration() == unchangedGeneration, "invalid numeric config preserves generation");
    check(translateOrFail(core, string("welcome"), &options).stringValue == "accueil",
          "invalid numeric config preserves prior catalog");
  };
  expectRejectedConfigWithoutPollution(Value::number(1.5), "fractional input budget rejected");
  expectRejectedConfigWithoutPollution(Value::signedInteger(-1), "negative input budget rejected");
  expectRejectedConfigWithoutPollution(
      Value::unsignedInteger(static_cast<std::uint64_t>(::ofsl::ofstd::kMaxSafeJsonInteger) + 1),
      "integer above canonical JSON safe range rejected");

  const auto safeIntegerBoundaryOptions = object({
      {"sourceLocale", string("en")},
      {"targetLocale", string("fr")},
      {"params", object({
          {"maximum", Value::unsignedInteger(static_cast<std::uint64_t>(::ofsl::ofstd::kMaxSafeJsonInteger))},
          {"minimum", Value::signedInteger(-::ofsl::ofstd::kMaxSafeJsonInteger)},
      })},
  });
  check(translateOrFail(core, string(":maximum / {minimum}"), &safeIntegerBoundaryOptions).stringValue ==
            "9007199254740991 / -9007199254740991",
        "positive and negative safe integer boundaries remain valid");

  check(expectCode(ErrorCode::invalid_options, [&](ErrorCode& error) {
          return core.configure(object({{"process", object({{"enabled", Value::boolean(true)}})}}), error);
        }), "unfrozen process shape rejected");
  check(translateOrFail(core, string("welcome"), &options).stringValue == "accueil", "failed configure preserves old state");

  for (const auto* field : {"load", "save", "pendingWrites", "storageNamespace", "idempotencyRetentionMs"}) {
    const auto nextConfig = object({{field, Value{}}});
    check(expectCode(ErrorCode::invalid_options, [&](ErrorCode& error) { return core.configure(nextConfig, error); }),
          "v2.1 management field rejected");
    check(translateOrFail(core, string("welcome"), &options).stringValue == "accueil", "v2.1 rejection is atomic");
  }

  check(expectCode(ErrorCode::invalid_data, [&](ErrorCode& error) {
          return core.configure(config(array({catalog("en", "fr", array({entry("x", "", "one"), entry("x", "", "two")}))})), error);
        }), "duplicate catalog identity rejected");
  check(translateOrFail(core, string("welcome"), &options).stringValue == "accueil", "invalid catalog keeps prior state");

  check(expectCode(ErrorCode::invalid_options, [&](ErrorCode& error) {
          return core.configure(object({{"scheduling", object({{"processConcurrency", number(65)}})}}), error);
        }), "scheduling hard cap enforced");
  check(expectCode(ErrorCode::invalid_options, [&](ErrorCode& error) {
          return core.configure(object({{"limits", object({{"maxDepth", number(257)}})}}), error);
        }), "limits hard cap enforced");
  const auto invalidPointerOptions = object({{"sourceLocale", string("en")},
                                             {"targetLocale", string("fr")},
                                             {"fields", array({string("invalid")})}});
  check(expectCode(ErrorCode::invalid_options, [&](ErrorCode& error) {
          Value output;
          return core.trans(string("welcome"), &invalidPointerOptions, output, error);
        }), "invalid pointer syntax rejected before traversal");
  const auto invalidExternalPolicy = object({{"sourceLocale", string("en")},
                                             {"targetLocale", string("fr")},
                                             {"onExternalError", string("source")}});
  check(expectCode(ErrorCode::invalid_options, [&](ErrorCode& error) {
          Value output;
          return core.trans(string("welcome"), &invalidExternalPolicy, output, error);
        }), "external error policy is closed");
  const auto invalidArrayPointerOptions = object({{"sourceLocale", string("en")},
                                                  {"targetLocale", string("fr")},
                                                  {"fields", array({string("/01")})}});
  check(expectCode(ErrorCode::invalid_options, [&](ErrorCode& error) {
          Value output;
          return core.trans(array({string("welcome")}), &invalidArrayPointerOptions, output, error);
        }), "noncanonical array index rejected");
  check(core.configGeneration() == 1, "failed configure does not advance generation");

  LanguageCore isolated;
  configureOrFail(isolated, config(array({})));
  check(translateOrFail(isolated, string("welcome"), &options).stringValue == "welcome", "catalogs are instance-local");
  check(translateOrFail(core, string("welcome"), &options).stringValue == "accueil", "one instance cannot replace another catalog");

  LanguageCore limited;
  configureOrFail(limited, object({{"limits", object({{"maxLeafBytes", number(4)}})}}));
  check(expectCode(ErrorCode::limit_exceeded, [&](ErrorCode& error) {
          Value output;
          return limited.trans(string("12345"), nullptr, output, error);
        }),
        "configured leaf budget enforced");
  LanguageCore shallow;
  configureOrFail(shallow, object({{"limits", object({{"maxDepth", number(1)}})}}));
  check(expectCode(ErrorCode::limit_exceeded, [&](ErrorCode& error) {
          Value output;
          return shallow.trans(array({object({{"nested", string("x")}})}), nullptr, output, error);
        }), "configured depth budget enforced");

  LanguageCore boundedOutput;
  std::string repeatedTemplate;
  repeatedTemplate.reserve(1'500);
  for (std::size_t index = 0; index < 500; ++index) repeatedTemplate += "{x}";
  configureOrFail(boundedOutput, object({
      {"catalogs", array({catalog("en", "fr", array({entry(repeatedTemplate.c_str(), "", repeatedTemplate.c_str())}))})},
      {"limits", object({{"maxBatchResponseBytes", number(256)}, {"maxLeafBytes", number(1'000'000)}})},
  }));
  const std::string repeatedParam(64, 'z');
  const auto expansionOptions = object({{"sourceLocale", string("en")},
                                        {"targetLocale", string("fr")},
                                        {"params", object({{"x", string(repeatedParam.c_str())}})}});
  const auto expansionInput = text(repeatedTemplate);
  g_largestAllocation.store(0, std::memory_order_relaxed);
  g_trackAllocations.store(true, std::memory_order_relaxed);
  const bool expansionRejected = expectCode(ErrorCode::limit_exceeded, [&](ErrorCode& error) {
    Value output;
    return boundedOutput.trans(expansionInput, &expansionOptions, output, error);
  });
  g_trackAllocations.store(false, std::memory_order_relaxed);
  const auto largestExpansionAllocation = g_largestAllocation.load(std::memory_order_relaxed);
  check(expansionRejected, "expanded result respects the response byte budget");
  check(largestExpansionAllocation < 4'096,
        "over-budget token expansion is rejected before a large output allocation");

  LanguageCore concurrent;
  const auto configureConcurrent = [&](const char* translation) {
    configureOrFail(concurrent, config(array({catalog("en", "fr", array({entry("flip", "", translation)}))})));
  };
  configureConcurrent("first");
  std::vector<Value> leaves;
  leaves.reserve(20'000);
  for (std::size_t index = 0; index < 20'000; ++index) leaves.push_back(string("flip"));
  const auto concurrentInput = Value::array(std::move(leaves));
  const auto concurrentOptions = object({{"sourceLocale", string("en")}, {"targetLocale", string("fr")}});
  std::atomic_bool startConcurrent{false};
  std::atomic_bool mixedSnapshot{false};
  std::thread reader([&] {
    while (!startConcurrent.load(std::memory_order_acquire)) std::this_thread::yield();
    try {
      for (int iteration = 0; iteration < 24; ++iteration) {
        const auto translated = translateOrFail(concurrent, concurrentInput, &concurrentOptions);
        if (translated.kind != Value::Kind::array || translated.elements.empty()) {
          mixedSnapshot.store(true, std::memory_order_relaxed);
          break;
        }
        const auto& first = translated.elements.front().stringValue;
        if (first != "first" && first != "second") {
          mixedSnapshot.store(true, std::memory_order_relaxed);
          break;
        }
        for (const auto& item : translated.elements) {
          if (item.kind != Value::Kind::string || item.stringValue != first) {
            mixedSnapshot.store(true, std::memory_order_relaxed);
            break;
          }
        }
        if (mixedSnapshot.load(std::memory_order_relaxed)) break;
      }
    } catch (...) {
      mixedSnapshot.store(true, std::memory_order_relaxed);
    }
  });
  std::thread writer([&] {
    startConcurrent.store(true, std::memory_order_release);
    try {
      for (int iteration = 0; iteration < 500; ++iteration) {
        configureConcurrent((iteration & 1) == 0 ? "second" : "first");
        std::this_thread::yield();
      }
    } catch (...) {
      mixedSnapshot.store(true, std::memory_order_relaxed);
    }
  });
  reader.join();
  writer.join();
  check(!mixedSnapshot.load(std::memory_order_relaxed),
        "concurrent configure and trans use one immutable configuration snapshot per call");

  return failures == 0 ? 0 : 1;
}

} // namespace

int main() {
  try {
    const int failures = run();
    std::printf(failures == 0 ? "language v2 core checks passed\n" : "language v2 core checks failed (%d)\n", failures);
    return failures;
  } catch (const std::exception& error) {
    std::printf("FATAL: %s\n", error.what());
    return 2;
  }
}
