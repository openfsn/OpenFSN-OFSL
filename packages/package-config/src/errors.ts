// OpenFSN 产品配置与 API catalog 校验诊断类型及错误载体。

export interface PackageConfigDiagnostic {
  code: string;
  path: string;
  message: string;
}

export class PackageConfigError extends Error {
  readonly diagnostics: PackageConfigDiagnostic[];

  constructor(diagnostics: readonly PackageConfigDiagnostic[], message = '产品配置无效') {
    super(message);
    this.name = 'PackageConfigError';
    this.diagnostics = diagnostics.map((item) => ({
      code: item.code,
      path: item.path,
      message: item.message,
    }));
  }
}
