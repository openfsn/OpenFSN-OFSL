// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
/**
 * @ofsl.file.module ofsl.uri
 * @ofsl.file.idlModule uri
 * @ofsl.file.generated_core_anchor_namespace ofsl::uri
 * @ofsl.file.version 1.0.0
 * @ofsl.error INVALID_PATH 1
 * @ofsl.error INVALID_FILE_URI 2
 * @ofsl.error RELATIVE_PATH_NOT_ALLOWED 3
 */

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner uri.URIReference
 */
export interface URIReference {
  scheme: string | null;
  authority: string | null;
  path: string;
  query: string | null;
  fragment: string | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner uri.URLParts
 */
export interface URLParts {
  scheme: string;
  username: string | null;
  password: string | null;
  host: string;
  port: uint16 | null;
  path: string;
  query: string | null;
  fragment: string | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner uri.QueryEntry
 */
export interface QueryEntry {
  key: string;
  value: string;
}

/**
 * 路径解析结构化结果，对齐 PosixPath 与 Win32Path 的纯值拆解视图。
 *
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner uri.ParsedPath
 */
export interface ParsedPath {
  root: string;
  dir: string;
  base: string;
  ext: string;
  name: string;
}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
 */
export default abstract class Uri {
  /**
   * 解析绝对层级 URI 或相对引用，保留原始转义分量。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.URI
   * @ofsl.public_subject uri
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_uri_parse
   * @ofsl.public_method parse
   * @ofsl.generated_core_anchor ofsl::uri::uriParse
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract uriParse(input: string): URIReference;

  /**
   * 按 URIReference 中的明确分量严格组装 URI。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.URI
   * @ofsl.public_subject uri
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_uri_format
   * @ofsl.public_method format
   * @ofsl.generated_core_anchor ofsl::uri::uriFormat
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract uriFormat(reference: URIReference): string;

  /**
   * 按 RFC 3986 §5 将引用与绝对基址合成。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.URI
   * @ofsl.public_subject uri
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_uri_resolve
   * @ofsl.public_method resolve
   * @ofsl.generated_core_anchor ofsl::uri::uriResolve
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract uriResolve(base: string, reference: string): string;

  /**
   * 仅小写 scheme 并大写合法 percent triplet 的十六进制字母。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.URI
   * @ofsl.public_subject uri
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_uri_normalize
   * @ofsl.public_method normalize
   * @ofsl.generated_core_anchor ofsl::uri::uriNormalize
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract uriNormalize(input: string): string;

  /**
   * 解析既有绝对 URL 兼容视图。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.URL
   * @ofsl.public_subject url
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_url_parse
   * @ofsl.public_method parse
   * @ofsl.generated_core_anchor ofsl::uri::urlParse
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract urlParse(input: string): URLParts;

  /**
   * 按既有绝对 URL 兼容规则格式化。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.URL
   * @ofsl.public_subject url
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_url_format
   * @ofsl.public_method format
   * @ofsl.generated_core_anchor ofsl::uri::urlFormat
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract urlFormat(parts: URLParts): string;

  /**
   * 按既有 application/x-www-form-urlencoded 规则解析查询串。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.FormQuery
   * @ofsl.public_subject form_query
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_form_query_parse
   * @ofsl.public_method parse
   * @ofsl.generated_core_anchor ofsl::uri::formQueryParse
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract formQueryParse(query: string): QueryEntry[];

  /**
   * 按既有 application/x-www-form-urlencoded 规则编码有序查询项。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.FormQuery
   * @ofsl.public_subject form_query
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_form_query_format
   * @ofsl.public_method format
   * @ofsl.generated_core_anchor ofsl::uri::formQueryFormat
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract formQueryFormat(entries: QueryEntry[]): string;

  /**
   * 规范化 POSIX 路径（处理 `.`、`..` 与连续 `/`），纯值计算不读取 OS cwd。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.PosixPath
   * @ofsl.public_subject posix_path
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_posix_path_normalize
   * @ofsl.public_method normalize
   * @ofsl.generated_core_anchor ofsl::uri::posixPathNormalize
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract posixPathNormalize(path: string): string;

  /**
   * 按 POSIX 规则拼接多个路径片段并规范化结果。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.PosixPath
   * @ofsl.public_subject posix_path
   * @ofsl.public_verb join
   * @ofsl.c_symbol ofsn_posix_path_join
   * @ofsl.public_method join
   * @ofsl.generated_core_anchor ofsl::uri::posixPathJoin
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract posixPathJoin(paths: string[]): string;

  /**
   * 返回 POSIX 路径的父目录部分。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.PosixPath
   * @ofsl.public_subject posix_path_dirname
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_posix_path_dirname_query
   * @ofsl.public_method dirname
   * @ofsl.generated_core_anchor ofsl::uri::posixPathDirname
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract posixPathDirname(path: string): string;

  /**
   * 返回 POSIX 路径的末级文件名，可选剥离给定后缀。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.PosixPath
   * @ofsl.public_subject posix_path_basename
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_posix_path_basename_query
   * @ofsl.public_method basename
   * @ofsl.generated_core_anchor ofsl::uri::posixPathBasename
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract posixPathBasename(path: string, suffix: string | null): string;

  /**
   * 返回 POSIX 路径的扩展名。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.PosixPath
   * @ofsl.public_subject posix_path_extname
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_posix_path_extname_query
   * @ofsl.public_method extname
   * @ofsl.generated_core_anchor ofsl::uri::posixPathExtname
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract posixPathExtname(path: string): string;

  /**
   * 判断 POSIX 路径是否为绝对路径（以 `/` 开头）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.PosixPath
   * @ofsl.public_subject posix_path_absolute
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_posix_path_absolute_query
   * @ofsl.public_method isAbsolute
   * @ofsl.generated_core_anchor ofsl::uri::posixPathIsAbsolute
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract posixPathIsAbsolute(path: string): boolean;

  /**
   * 计算 POSIX 绝对路径 `from` 到 `to` 的相对路径（严禁读取 OS cwd）。
   *
   * @ofsl.throws INVALID_PATH,RELATIVE_PATH_NOT_ALLOWED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.PosixPath
   * @ofsl.public_subject posix_path_relative
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_posix_path_relative_convert
   * @ofsl.public_method relative
   * @ofsl.generated_core_anchor ofsl::uri::posixPathRelative
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract posixPathRelative(from: string, to: string): string;

  /**
   * 将 POSIX 路径解析为 ParsedPath 结构体。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.PosixPath
   * @ofsl.public_subject posix_path
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_posix_path_parse
   * @ofsl.public_method parse
   * @ofsl.generated_core_anchor ofsl::uri::posixPathParse
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract posixPathParse(path: string): ParsedPath;

  /**
   * 将 ParsedPath 结构体格式化为 POSIX 路径字符串。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.PosixPath
   * @ofsl.public_subject posix_path
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_posix_path_format
   * @ofsl.public_method format
   * @ofsl.generated_core_anchor ofsl::uri::posixPathFormat
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract posixPathFormat(parsed: ParsedPath): string;

  /**
   * 按 RFC 8089 将 POSIX 绝对路径转换为 `file://` URI（将 `\` 编码为 `%5C`，拒绝相对路径与 NUL）。
   *
   * @ofsl.throws INVALID_PATH,RELATIVE_PATH_NOT_ALLOWED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.PosixPath
   * @ofsl.public_subject posix_path_file_uri
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_posix_path_file_uri_convert
   * @ofsl.public_method toFileUri
   * @ofsl.generated_core_anchor ofsl::uri::posixPathToFileUri
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract posixPathToFileUri(path: string): string;

  /**
   * 按 RFC 8089 将 `file://` URI 转换为 POSIX 绝对路径（拒绝 `%00`/NUL 与非本地 host）。
   *
   * @ofsl.throws INVALID_FILE_URI
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.PosixPath
   * @ofsl.public_subject posix_path_from_file_uri
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_posix_path_from_file_uri_convert
   * @ofsl.public_method fromFileUri
   * @ofsl.generated_core_anchor ofsl::uri::posixPathFromFileUri
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract posixPathFromFileUri(uri: string): string;

  /**
   * 规范化 Win32 路径（处理盘符、UNC、`.`、`..` 与分隔符），纯值计算不读取 OS cwd。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.Win32Path
   * @ofsl.public_subject win32_path
   * @ofsl.public_verb normalize
   * @ofsl.c_symbol ofsn_win32_path_normalize
   * @ofsl.public_method normalize
   * @ofsl.generated_core_anchor ofsl::uri::win32PathNormalize
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract win32PathNormalize(path: string): string;

  /**
   * 按 Win32 规则拼接多个路径片段并规范化结果。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.Win32Path
   * @ofsl.public_subject win32_path
   * @ofsl.public_verb join
   * @ofsl.c_symbol ofsn_win32_path_join
   * @ofsl.public_method join
   * @ofsl.generated_core_anchor ofsl::uri::win32PathJoin
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract win32PathJoin(paths: string[]): string;

  /**
   * 返回 Win32 路径的父目录部分。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.Win32Path
   * @ofsl.public_subject win32_path_dirname
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_win32_path_dirname_query
   * @ofsl.public_method dirname
   * @ofsl.generated_core_anchor ofsl::uri::win32PathDirname
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract win32PathDirname(path: string): string;

  /**
   * 返回 Win32 路径的末级文件名，可选剥离给定后缀。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.Win32Path
   * @ofsl.public_subject win32_path_basename
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_win32_path_basename_query
   * @ofsl.public_method basename
   * @ofsl.generated_core_anchor ofsl::uri::win32PathBasename
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract win32PathBasename(path: string, suffix: string | null): string;

  /**
   * 返回 Win32 路径的扩展名。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.Win32Path
   * @ofsl.public_subject win32_path_extname
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_win32_path_extname_query
   * @ofsl.public_method extname
   * @ofsl.generated_core_anchor ofsl::uri::win32PathExtname
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract win32PathExtname(path: string): string;

  /**
   * 判断 Win32 路径是否为绝对路径（含盘符根、UNC 或根斜杠）。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.Win32Path
   * @ofsl.public_subject win32_path_absolute
   * @ofsl.public_verb query
   * @ofsl.c_symbol ofsn_win32_path_absolute_query
   * @ofsl.public_method isAbsolute
   * @ofsl.generated_core_anchor ofsl::uri::win32PathIsAbsolute
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract win32PathIsAbsolute(path: string): boolean;

  /**
   * 计算 Win32 绝对路径 `from` 到 `to` 的相对路径（严禁读取 OS cwd）。
   *
   * @ofsl.throws INVALID_PATH,RELATIVE_PATH_NOT_ALLOWED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.Win32Path
   * @ofsl.public_subject win32_path_relative
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_win32_path_relative_convert
   * @ofsl.public_method relative
   * @ofsl.generated_core_anchor ofsl::uri::win32PathRelative
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract win32PathRelative(from: string, to: string): string;

  /**
   * 将 Win32 路径解析为 ParsedPath 结构体。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.Win32Path
   * @ofsl.public_subject win32_path
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_win32_path_parse
   * @ofsl.public_method parse
   * @ofsl.generated_core_anchor ofsl::uri::win32PathParse
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract win32PathParse(path: string): ParsedPath;

  /**
   * 将 ParsedPath 结构体格式化为 Win32 路径字符串。
   *
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.Win32Path
   * @ofsl.public_subject win32_path
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_win32_path_format
   * @ofsl.public_method format
   * @ofsl.generated_core_anchor ofsl::uri::win32PathFormat
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract win32PathFormat(parsed: ParsedPath): string;

  /**
   * 按 RFC 8089 将 Win32 盘符/UNC 路径转换为 `file://` URI（拒绝相对路径、NUL 与非法盘符）。
   *
   * @ofsl.throws INVALID_PATH,RELATIVE_PATH_NOT_ALLOWED
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.Win32Path
   * @ofsl.public_subject win32_path_file_uri
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_win32_path_file_uri_convert
   * @ofsl.public_method toFileUri
   * @ofsl.generated_core_anchor ofsl::uri::win32PathToFileUri
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract win32PathToFileUri(path: string): string;

  /**
   * 按 RFC 8089 将 `file://` URI 转换为 Win32 盘符或 UNC 路径（拒绝 `%00`/NUL 与非法盘符）。
   *
   * @ofsl.throws INVALID_FILE_URI
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner uri.Win32Path
   * @ofsl.public_subject win32_path_from_file_uri
   * @ofsl.public_verb convert
   * @ofsl.c_symbol ofsn_win32_path_from_file_uri_convert
   * @ofsl.public_method fromFileUri
   * @ofsl.generated_core_anchor ofsl::uri::win32PathFromFileUri
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract win32PathFromFileUri(uri: string): string;
}
