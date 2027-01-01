// @aiep ofsl-uri-url-module-development-plan#feature/uri-core

#include "../../modules/uri/native/uri_public_c_abi_fixture.hpp"
#include "URI.hpp"

#include <cstdio>
#include <exception>
#include <stdexcept>
#include <string>
#include <string_view>

namespace {

template <typename T>
T unwrapOrThrow(openfsn::Result<T>&& res, const char* label) {
  if (!res.ok()) {
    throw std::runtime_error(std::string(label) + ": " + res.name() + " (" + res.message() + ")");
  }
  if constexpr (!std::is_void_v<T>) return std::move(res.value());
}

openfsn::Array<openfsn::String> strArray(std::initializer_list<const char*> items) {
  openfsn::Array<openfsn::String> out;
  for (const char* item : items) {
    if (!out.push(openfsn::String(item))) throw std::runtime_error("String array push OOM");
  }
  return out;
}

template <typename Res>
void expectUriSdkError(const Res& res, ofsn_status_t expectedCode, const char* expectedName, const char* label) {
  if (res.ok() || res.code() != expectedCode || std::string_view(res.name()) != expectedName) {
    throw std::runtime_error(std::string("URI C++ SDK 未触发预期错误: ") + label);
  }
}

void verifyUriTypedSdk() {
  using openfsn::uri::FormQuery;
  using openfsn::uri::URI;
  using openfsn::uri::URL;

  const auto parsedReference = unwrapOrThrow(URI::parse("../g"), "URI::parse");
  if (parsedReference.scheme.has_value() || parsedReference.path != "../g") {
    throw std::runtime_error("URI C++ SDK 未保留 path-relative 引用");
  }
  if (unwrapOrThrow(URI::resolve("http://a/b/c/d;p?q", "../g"), "URI::resolve") != "http://a/b/g") {
    throw std::runtime_error("URI C++ SDK RFC 3986 resolve 结果错误");
  }
  if (unwrapOrThrow(URI::normalize("HTTPS://EXAMPLE.COM:443/a/../b?x=%2f"), "URI::normalize")
      != "https://EXAMPLE.COM:443/a/../b?x=%2F") {
    throw std::runtime_error("URI C++ SDK 保守归一化结果错误");
  }

  const auto parsedUrl = unwrapOrThrow(URL::parse("HTTPS://EXAMPLE.COM:443/a/b/../c/./d?k=1#frag"), "URL::parse");
  if (parsedUrl.scheme != "https" || parsedUrl.host != "example.com"
      || parsedUrl.port.has_value() || parsedUrl.path != "/a/c/d"
      || unwrapOrThrow(URL::format(parsedUrl), "URL::format") != "https://example.com/a/c/d?k=1#frag") {
    throw std::runtime_error("URL C++ SDK 兼容视图与格式化结果错误");
  }

  const auto entries = unwrapOrThrow(FormQuery::parse("?q=hello+world&tag=c%2B%2B&flag"), "FormQuery::parse");
  if (entries.size() != 3U || entries[0].key != "q" || entries[0].value != "hello world"
      || entries[1].key != "tag" || entries[1].value != "c++"
      || entries[2].key != "flag" || !entries[2].value.empty()
      || unwrapOrThrow(FormQuery::format(entries), "FormQuery::format") != "q=hello%20world&tag=c%2B%2B&flag=") {
    throw std::runtime_error("FormQuery C++ SDK 有序值编解码结果错误");
  }

  expectUriSdkError(FormQuery::parse("q=%00"), OFSN_ERR_INVALID_ARG, "OFSN_ERR_INVALID_ARG", "FormQuery::parse %00");
}

void verifyPathTypedSdk() {
  using openfsn::uri::ParsedPath;
  using openfsn::uri::PosixPath;
  using openfsn::uri::Win32Path;

  // PosixPath 全 11 方法校验
  if (unwrapOrThrow(PosixPath::normalize("/a/b/../c/"), "PosixPath::normalize") != "/a/c/") {
    throw std::runtime_error("PosixPath::normalize 结果错误");
  }
  if (unwrapOrThrow(PosixPath::join(strArray({"/a", "b", "..", "c"})), "PosixPath::join") != "/a/c") {
    throw std::runtime_error("PosixPath::join 结果错误");
  }
  if (unwrapOrThrow(PosixPath::dirname("/a/b/"), "PosixPath::dirname") != "/a") {
    throw std::runtime_error("PosixPath::dirname 结果错误");
  }
  if (unwrapOrThrow(PosixPath::basename("/a/b.txt/", openfsn::String(".txt")), "PosixPath::basename(ext)") != "b"
      || unwrapOrThrow(PosixPath::basename("/a/b.txt", openfsn::nullopt), "PosixPath::basename") != "b.txt") {
    throw std::runtime_error("PosixPath::basename 结果错误");
  }
  if (unwrapOrThrow(PosixPath::extname("/dir/.hidden.tar.gz"), "PosixPath::extname") != ".gz") {
    throw std::runtime_error("PosixPath::extname 结果错误");
  }
  if (!unwrapOrThrow(PosixPath::isAbsolute("/a"), "PosixPath::isAbsolute(/a)")
      || unwrapOrThrow(PosixPath::isAbsolute("a"), "PosixPath::isAbsolute(a)")) {
    throw std::runtime_error("PosixPath::isAbsolute 结果错误");
  }
  if (unwrapOrThrow(PosixPath::relative("/a/b/c", "/a/d/e"), "PosixPath::relative") != "../../d/e") {
    throw std::runtime_error("PosixPath::relative 结果错误");
  }
  const ParsedPath posixParsed = unwrapOrThrow(PosixPath::parse("/home/user/dir/file.txt"), "PosixPath::parse");
  if (posixParsed.root != "/" || posixParsed.dir != "/home/user/dir"
      || posixParsed.base != "file.txt" || posixParsed.ext != ".txt"
      || posixParsed.name != "file"
      || unwrapOrThrow(PosixPath::format(posixParsed), "PosixPath::format") != "/home/user/dir/file.txt") {
    throw std::runtime_error("PosixPath::parse/format 往返结果错误");
  }
  const openfsn::String posixFileUri = unwrapOrThrow(PosixPath::toFileUri("/a b/中?x#y%z\\w"), "PosixPath::toFileUri");
  if (posixFileUri != "file:///a%20b/%E4%B8%AD%3Fx%23y%25z%5Cw"
      || unwrapOrThrow(PosixPath::fromFileUri(posixFileUri), "PosixPath::fromFileUri") != "/a b/中?x#y%z\\w") {
    throw std::runtime_error("PosixPath::toFileUri/fromFileUri 往返结果错误");
  }

  expectUriSdkError(
      PosixPath::toFileUri("a/b"),
      OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED, "OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED",
      "PosixPath::toFileUri relative");
  expectUriSdkError(
      PosixPath::fromFileUri("file:///a%00b"),
      OFSN_URI_ERR_INVALID_FILE_URI, "OFSN_URI_ERR_INVALID_FILE_URI",
      "PosixPath::fromFileUri %00");
  expectUriSdkError(
      PosixPath::relative(openfsn::StringView("/a\0b", 4), "/c"),
      OFSN_URI_ERR_INVALID_PATH, "OFSN_URI_ERR_INVALID_PATH",
      "PosixPath::relative NUL");

  // Win32Path 全 11 方法校验
  if (unwrapOrThrow(Win32Path::normalize("c:/a//b/../d/"), "Win32Path::normalize") != "c:\\a\\d\\") {
    throw std::runtime_error("Win32Path::normalize 结果错误");
  }
  if (unwrapOrThrow(Win32Path::join(strArray({"C:", "foo", "bar\\.."})), "Win32Path::join") != "C:\\foo") {
    throw std::runtime_error("Win32Path::join 结果错误");
  }
  if (unwrapOrThrow(Win32Path::dirname("\\\\server\\share\\a"), "Win32Path::dirname") != "\\\\server\\share\\") {
    throw std::runtime_error("Win32Path::dirname 结果错误");
  }
  if (unwrapOrThrow(Win32Path::basename("C:\\dir\\note.md\\", openfsn::String(".md")), "Win32Path::basename(ext)") != "note"
      || unwrapOrThrow(Win32Path::basename("C:\\dir\\note.md", openfsn::nullopt), "Win32Path::basename") != "note.md") {
    throw std::runtime_error("Win32Path::basename 结果错误");
  }
  if (unwrapOrThrow(Win32Path::extname("C:.env"), "Win32Path::extname(.env)") != ""
      || unwrapOrThrow(Win32Path::extname("C:\\a\\b.txt"), "Win32Path::extname(.txt)") != ".txt") {
    throw std::runtime_error("Win32Path::extname 结果错误");
  }
  if (!unwrapOrThrow(Win32Path::isAbsolute("C:\\foo"), "Win32Path::isAbsolute(drive)")
      || !unwrapOrThrow(Win32Path::isAbsolute("\\\\server\\share\\dir"), "Win32Path::isAbsolute(unc)")
      || unwrapOrThrow(Win32Path::isAbsolute("C:foo"), "Win32Path::isAbsolute(rel)")) {
    throw std::runtime_error("Win32Path::isAbsolute 结果错误");
  }
  if (unwrapOrThrow(Win32Path::relative("c:\\Foo\\a", "C:\\foo\\Bar"), "Win32Path::relative") != "..\\Bar") {
    throw std::runtime_error("Win32Path::relative 结果错误");
  }
  const ParsedPath win32Parsed = unwrapOrThrow(Win32Path::parse("\\\\server\\share\\dir\\app.exe"), "Win32Path::parse");
  if (win32Parsed.root != "\\\\server\\share\\" || win32Parsed.dir != "\\\\server\\share\\dir"
      || win32Parsed.base != "app.exe" || win32Parsed.ext != ".exe"
      || win32Parsed.name != "app"
      || unwrapOrThrow(Win32Path::format(win32Parsed), "Win32Path::format") != "\\\\server\\share\\dir\\app.exe") {
    throw std::runtime_error("Win32Path::parse/format 往返结果错误");
  }
  const openfsn::String win32DriveUri = unwrapOrThrow(Win32Path::toFileUri("C:\\a b\\中?x#y%z\\file.txt"), "Win32Path::toFileUri(drive)");
  if (win32DriveUri != "file:///C:/a%20b/%E4%B8%AD%3Fx%23y%25z/file.txt"
      || unwrapOrThrow(Win32Path::fromFileUri(win32DriveUri), "Win32Path::fromFileUri(drive)") != "C:\\a b\\中?x#y%z\\file.txt") {
    throw std::runtime_error("Win32Path::toFileUri/fromFileUri 盘符往返结果错误");
  }
  const openfsn::String win32UncUri = unwrapOrThrow(Win32Path::toFileUri("\\\\SERVER\\share\\a\\..\\b\\f.txt"), "Win32Path::toFileUri(unc)");
  if (win32UncUri != "file://server/share/b/f.txt"
      || unwrapOrThrow(Win32Path::fromFileUri(win32UncUri), "Win32Path::fromFileUri(unc)") != "\\\\server\\share\\b\\f.txt") {
    throw std::runtime_error("Win32Path::toFileUri/fromFileUri UNC 往返结果错误");
  }

  expectUriSdkError(
      Win32Path::toFileUri("C:foo\\bar"),
      OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED, "OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED",
      "Win32Path::toFileUri drive-relative");
  expectUriSdkError(
      Win32Path::toFileUri("1:\\foo"),
      OFSN_URI_ERR_INVALID_PATH, "OFSN_URI_ERR_INVALID_PATH",
      "Win32Path::toFileUri invalid drive");
  expectUriSdkError(
      Win32Path::fromFileUri("file:///C:/a%5Cb"),
      OFSN_URI_ERR_INVALID_FILE_URI, "OFSN_URI_ERR_INVALID_FILE_URI",
      "Win32Path::fromFileUri %5C");
}

}  // namespace

int main() {
  try {
    ofsl::uri::test::verifyUriPublicCAbi();
    verifyUriTypedSdk();
    verifyPathTypedSdk();
    std::puts("URI_C_ABI_TYPED_SDK checks=passed failures=0");
    return 0;
  } catch (const std::exception& error) {
    std::fprintf(stderr, "URI_C_ABI 失败: %s\n", error.what());
    return 1;
  } catch (...) {
    std::fputs("URI_C_ABI 失败: 未知异常\n", stderr);
    return 1;
  }
}
