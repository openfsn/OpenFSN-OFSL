// @aiep ofsl-uri-url-module-development-plan#feature/uri-core

#include "../../modules/uri/native/uri_public_c_abi_fixture.hpp"
#include "URI.hpp"

#include <cstdio>
#include <exception>
#include <stdexcept>
#include <string>

namespace {

void verifyUriTypedSdk() {
  using openfsn::uri::FormQuery;
  using openfsn::uri::URI;
  using openfsn::uri::URL;

  const auto parsedReference = URI::parse("../g");
  if (parsedReference.scheme.has_value() || parsedReference.path != "../g") {
    throw std::runtime_error("URI C++ SDK 未保留 path-relative 引用");
  }
  if (URI::resolve("http://a/b/c/d;p?q", "../g") != "http://a/b/g") {
    throw std::runtime_error("URI C++ SDK RFC 3986 resolve 结果错误");
  }
  if (URI::normalize("HTTPS://EXAMPLE.COM:443/a/../b?x=%2f")
      != "https://EXAMPLE.COM:443/a/../b?x=%2F") {
    throw std::runtime_error("URI C++ SDK 保守归一化结果错误");
  }

  const auto parsedUrl = URL::parse("HTTPS://EXAMPLE.COM:443/a/b/../c/./d?k=1#frag");
  if (parsedUrl.scheme != "https" || parsedUrl.host != "example.com"
      || parsedUrl.port.has_value() || parsedUrl.path != "/a/c/d"
      || URL::format(parsedUrl) != "https://example.com/a/c/d?k=1#frag") {
    throw std::runtime_error("URL C++ SDK 兼容视图与格式化结果错误");
  }

  const auto entries = FormQuery::parse("?q=hello+world&tag=c%2B%2B&flag");
  if (entries.size() != 3U || entries[0].key != "q" || entries[0].value != "hello world"
      || entries[1].key != "tag" || entries[1].value != "c++"
      || entries[2].key != "flag" || !entries[2].value.empty()
      || FormQuery::format(entries) != "q=hello%20world&tag=c%2B%2B&flag=") {
    throw std::runtime_error("FormQuery C++ SDK 有序值编解码结果错误");
  }

  bool rejectedDecodedNul = false;
  try {
    static_cast<void>(FormQuery::parse("q=%00"));
  } catch (const openfsn::uri::OFSLError& error) {
    rejectedDecodedNul = error.code == OFSN_ERR_INVALID_ARG
        && error.name == "OFSN_ERR_INVALID_ARG";
  }
  if (!rejectedDecodedNul) throw std::runtime_error("FormQuery C++ SDK 未传播 q=%00 错误");
}

template <typename Fn>
void expectUriSdkError(Fn&& fn, ofsn_status_t expectedCode, const char* expectedName, const char* label) {
  bool caught = false;
  try {
    fn();
  } catch (const openfsn::uri::OFSLError& error) {
    caught = error.code == expectedCode && error.name == expectedName;
  }
  if (!caught) {
    throw std::runtime_error(std::string("URI C++ SDK 未触发预期错误: ") + label);
  }
}

void verifyPathTypedSdk() {
  using openfsn::uri::ParsedPath;
  using openfsn::uri::PosixPath;
  using openfsn::uri::Win32Path;

  // PosixPath 全 11 方法校验
  if (PosixPath::normalize("/a/b/../c/") != "/a/c/") {
    throw std::runtime_error("PosixPath::normalize 结果错误");
  }
  if (PosixPath::join({"/a", "b", "..", "c"}) != "/a/c") {
    throw std::runtime_error("PosixPath::join 结果错误");
  }
  if (PosixPath::dirname("/a/b/") != "/a") {
    throw std::runtime_error("PosixPath::dirname 结果错误");
  }
  if (PosixPath::basename("/a/b.txt/", ".txt") != "b"
      || PosixPath::basename("/a/b.txt", std::nullopt) != "b.txt") {
    throw std::runtime_error("PosixPath::basename 结果错误");
  }
  if (PosixPath::extname("/dir/.hidden.tar.gz") != ".gz") {
    throw std::runtime_error("PosixPath::extname 结果错误");
  }
  if (!PosixPath::isAbsolute("/a") || PosixPath::isAbsolute("a")) {
    throw std::runtime_error("PosixPath::isAbsolute 结果错误");
  }
  if (PosixPath::relative("/a/b/c", "/a/d/e") != "../../d/e") {
    throw std::runtime_error("PosixPath::relative 结果错误");
  }
  const ParsedPath posixParsed = PosixPath::parse("/home/user/dir/file.txt");
  if (posixParsed.root != "/" || posixParsed.dir != "/home/user/dir"
      || posixParsed.base != "file.txt" || posixParsed.ext != ".txt"
      || posixParsed.name != "file"
      || PosixPath::format(posixParsed) != "/home/user/dir/file.txt") {
    throw std::runtime_error("PosixPath::parse/format 往返结果错误");
  }
  const std::string posixFileUri = PosixPath::toFileUri("/a b/中?x#y%z\\w");
  if (posixFileUri != "file:///a%20b/%E4%B8%AD%3Fx%23y%25z%5Cw"
      || PosixPath::fromFileUri(posixFileUri) != "/a b/中?x#y%z\\w") {
    throw std::runtime_error("PosixPath::toFileUri/fromFileUri 往返结果错误");
  }

  expectUriSdkError(
      [] { static_cast<void>(PosixPath::toFileUri("a/b")); },
      OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED, "OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED",
      "PosixPath::toFileUri relative");
  expectUriSdkError(
      [] { static_cast<void>(PosixPath::fromFileUri("file:///a%00b")); },
      OFSN_URI_ERR_INVALID_FILE_URI, "OFSN_URI_ERR_INVALID_FILE_URI",
      "PosixPath::fromFileUri %00");
  expectUriSdkError(
      [] { static_cast<void>(PosixPath::relative(std::string("/a\0b", 4), "/c")); },
      OFSN_URI_ERR_INVALID_PATH, "OFSN_URI_ERR_INVALID_PATH",
      "PosixPath::relative NUL");

  // Win32Path 全 11 方法校验
  if (Win32Path::normalize("c:/a//b/../d/") != "c:\\a\\d\\") {
    throw std::runtime_error("Win32Path::normalize 结果错误");
  }
  if (Win32Path::join({"C:", "foo", "bar\\.."}) != "C:\\foo") {
    throw std::runtime_error("Win32Path::join 结果错误");
  }
  if (Win32Path::dirname("\\\\server\\share\\a") != "\\\\server\\share\\") {
    throw std::runtime_error("Win32Path::dirname 结果错误");
  }
  if (Win32Path::basename("C:\\dir\\note.md\\", ".md") != "note"
      || Win32Path::basename("C:\\dir\\note.md", std::nullopt) != "note.md") {
    throw std::runtime_error("Win32Path::basename 结果错误");
  }
  if (Win32Path::extname("C:.env") != "" || Win32Path::extname("C:\\a\\b.txt") != ".txt") {
    throw std::runtime_error("Win32Path::extname 结果错误");
  }
  if (!Win32Path::isAbsolute("C:\\foo") || !Win32Path::isAbsolute("\\\\server\\share\\dir")
      || Win32Path::isAbsolute("C:foo")) {
    throw std::runtime_error("Win32Path::isAbsolute 结果错误");
  }
  if (Win32Path::relative("c:\\Foo\\a", "C:\\foo\\Bar") != "..\\Bar") {
    throw std::runtime_error("Win32Path::relative 结果错误");
  }
  const ParsedPath win32Parsed = Win32Path::parse("\\\\server\\share\\dir\\app.exe");
  if (win32Parsed.root != "\\\\server\\share\\" || win32Parsed.dir != "\\\\server\\share\\dir"
      || win32Parsed.base != "app.exe" || win32Parsed.ext != ".exe"
      || win32Parsed.name != "app"
      || Win32Path::format(win32Parsed) != "\\\\server\\share\\dir\\app.exe") {
    throw std::runtime_error("Win32Path::parse/format 往返结果错误");
  }
  const std::string win32DriveUri = Win32Path::toFileUri("C:\\a b\\中?x#y%z\\file.txt");
  if (win32DriveUri != "file:///C:/a%20b/%E4%B8%AD%3Fx%23y%25z/file.txt"
      || Win32Path::fromFileUri(win32DriveUri) != "C:\\a b\\中?x#y%z\\file.txt") {
    throw std::runtime_error("Win32Path::toFileUri/fromFileUri 盘符往返结果错误");
  }
  const std::string win32UncUri = Win32Path::toFileUri("\\\\SERVER\\share\\a\\..\\b\\f.txt");
  if (win32UncUri != "file://server/share/b/f.txt"
      || Win32Path::fromFileUri(win32UncUri) != "\\\\server\\share\\b\\f.txt") {
    throw std::runtime_error("Win32Path::toFileUri/fromFileUri UNC 往返结果错误");
  }

  expectUriSdkError(
      [] { static_cast<void>(Win32Path::toFileUri("C:foo\\bar")); },
      OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED, "OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED",
      "Win32Path::toFileUri drive-relative");
  expectUriSdkError(
      [] { static_cast<void>(Win32Path::toFileUri("1:\\foo")); },
      OFSN_URI_ERR_INVALID_PATH, "OFSN_URI_ERR_INVALID_PATH",
      "Win32Path::toFileUri invalid drive");
  expectUriSdkError(
      [] { static_cast<void>(Win32Path::fromFileUri("file:///C:/a%5Cb")); },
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
