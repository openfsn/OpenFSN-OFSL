/** @aiaudit-scaffold-version: 5
 * 合并顺序（后者优先）：引擎内置基线 → 宿主默认 → 本项目覆盖。 */

const { sourceAcceptanceCommands, PLAN0038_SCOPE_FILES, FULL_CI_SCOPE_FILES, installSmoke } = require('../../config/ofslAcceptanceCommands.cjs');

const CODE_EXTENSIONS = ['.c', '.cc', '.cpp', '.cjs', '.h', '.js', '.mjs', '.mts', '.py', '.sh', '.ts', '.tsx'];
const TEXT_EXTENSIONS = [...CODE_EXTENSIONS, '.css', '.html', '.json', '.md', '.ps1', '.txt', '.yaml', '.yml'];

const TP_NET_RE = /^third_party[\\/](libuv|libcurl|civetweb|aws-lc|llhttp|nghttp2|ngtcp2|nghttp3|brotli|zstd)[\\/]/;
const TP_VENDOR_RE = /^third_party[\\/](botan|bzip2|mariadb-connector-c|soci|sqlite3|xz|zlib|libuv|libcurl|civetweb|libregexp|lexbor-encoding|musl-libm|cctz|iana-tzdata|aws-lc|llhttp|nghttp2|ngtcp2|nghttp3|brotli|zstd)[\\/]/;
const TP_DOC_EX_RE = /^third_party[\\/](botan|bzip2|mariadb-connector-c|mariadb-server|sqlite3|xz|zlib|libuv|libcurl|civetweb|libregexp|lexbor-encoding|musl-libm|cctz|iana-tzdata|aws-lc|llhttp|nghttp2|ngtcp2|nghttp3|brotli|zstd)[\\/]/;

module.exports = {
  strictCorePaths: [
    /^ofsl\//,
    /^cpp\/core\//,
    /^generator\//,
  ],
  fallbackRuleLevel: 'warning',
  codeExtensions: CODE_EXTENSIONS,
  textExtensions: TEXT_EXTENSIONS,
  maxChangedFilesWithoutPlan: 8,
  maxTopLevelDirsWithoutPlan: 2,

  // 仓库结构白名单
  // 根目录白名单整体覆盖默认值；省略则沿用引擎基线。
  // 需收窄/扩展时，基于基线值整体重写：
  allowedRootDirs: ['.openfsn', '.claude', '.codex', '.cursor', '.github', '.openfsn-ai', 'apps', 'baseline', 'build', 'ci', 'cmake', 'config', 'cpp', 'dist', 'docs', 'examples', 'generator', 'lib', 'ofsl', 'output', 'packages', 'reports', 'runtime', 'scripts', 'sdk', 'src', 'test', 'tests', 'third_party', 'wasm'],
  allowedRootFiles: ['.gitattributes', '.gitignore', '.nvmrc', '.semgrepignore', 'AGENTS.md', 'CLAUDE.md', 'CMakeLists.txt', 'CODE_OF_CONDUCT.md', 'CONTRIBUTING.md', 'LICENSE', 'NOTICE', 'OPENFSN-AI.md', 'README.md', 'README.zh-CN.md', 'SECURITY.md', 'THIRD_PARTY_NOTICES', 'eslint.config.js', 'llms.txt', 'openfsn.package.json', 'package-lock.json', 'package.json', 'tsconfig.packages.base.json'],

  sourceCodeSize: {
    exclude: [
      /^dist[\\/]/,
      TP_VENDOR_RE,
    ],
  },

  // 变更规模阈值（无方案文档时）
  // 单次变更文件数 / 顶层目录数超过阈值且无 plan 文档时提示补方案。留空沿用基线（8 / 2）。

  // 受保护目录
  // 这些目录的源码变更若无对应文档变更会被提示；可配套 protectedChangeApprovals 要求联动目录。
  // OFSL：契约承载面、Generator 与 C++ Core 变更应有文档侧说明。
  protectedDirs: ['ofsl/', 'generator/', 'cpp/core/'],
  protectedChangeApprovals: [
  ],

  // 外部受管包（managed packages）
  // 由 @openfsn/docs CLI 写入；AIAudit 只做通用 packageRoot/exposeAs/manifest/lock 只读校验。
  managedPackages: [
    {
      id: 'openfsn-docs',
      name: '@openfsn/docs',
      packageRoot: 'packages/docs',
      exposeAs: 'packages/docs',
      manifest: 'manifests/openfsn-docs.manifest.json',
      lockFile: '.openfsn/openfsn-docs.lock.json',
      requiredFiles: [
        'LICENSE',
        'README.md',
        '治理规则.md',
        'AI执行总指引.md'
      ],
      entryReferences: [
        'AGENTS.md'
      ],
      level: 'failure'
    }
  ],
  // 协同变更（cochange）
  // 当任一改动命中 whenAnyChanged，则至少一个改动须命中 requireAnyChanged，否则按 level 处理。
  // 仅「受管文档路径」可满足 requireAnyChanged；README 不充当实现/规范证据。
  cochangeRules: [
    // OFSL 契约面（JSON Schema / VerifyIR 与错误注册表 / idlc schema 映射）是架构 SSOT 的
    // 机器可执行投影；变更时应同步 docs/architecture 下对应 SPEC（详见 SPEC-Executable-Contracts）。
    {
      id: 'ofsl-contract-requires-spec',
      whenAnyChanged: [/^ofsl\/(schema|registry)\//, /^generator\/src\/idlc-schema-map\.json$/],
      requireAnyChanged: [/^docs\/architecture\/(?!.*\/README\.md$).*\.md$/],
      level: 'warning',
      message: '契约面（ofsl/schema、ofsl/registry、idlc-schema-map）变更应同步 docs/architecture 对应 SPEC 文档。',
    },
    {
      id: 'ofsl-core-change-requires-spec',
      whenAnyChanged: [
        /^ofsl\/dsl\//,
        /^ofsl\/idl\//,
        /^ofsl\/ir\//,
        /^cpp\/core\//,
      ],
      requireAnyChanged: [
        /^docs\/architecture\/(?!.*\/README\.md$).*(spec|architecture|plan).*\.md$/i,
        /^docs\/development\/(?!.*\/README\.md$).*\.md$/i,
        // 模块开发执行卡已从 docs/development/modules/<m>/ 迁至 docs/<m>/plan/（如 crypto）；
        // 同步纳入新位置，使核心实现变更可由对应模块 plan 卡满足同步要求。
        /^docs\/(?!.*\/README\.md$)[^/]+\/plan\/.*\.md$/i,
        /^ofsl\/(?!.*\/README\.md$).*\.md$/,
      ],
      level: 'failure',
      message: 'OFSL 核心契约/核心实现变更，必须同步 Spec/Architecture/Plan 或开发执行文档。',
    },
    {
      id: 'ofsl-generator-change-requires-doc',
      whenAnyChanged: [
        /^dist\//,
        /^generator\//,
        /^scripts\/generator\//,
        /^scripts\/sdk\//,
        /^packages\/ofsl-runtime\//,
        /^sdk\//,
      ],
      requireAnyChanged: [
        /^docs[\\/]_tooling[\\/]plan[\\/]0003-clean-generated-before-generation\.md$/,
        /^docs[\\/](?!.*[\\/]README\.md$).*\.md$/,
        /^ofsl[\\/](?!.*[\\/]README\.md$).*\.md$/,
      ],
      level: 'failure',
      message: 'Generator/SDK/Runtime 变更必须同步实现说明、架构 SPEC 或方案文档。',
    },
    {
      id: 'ofsl-core-crypto-module-doc-binding',
      whenAnyChanged: [
        /^cpp\/core\/crypto\//,
        /^generator\/.*crypto/i,
        /^scripts\/(wasm|native|sdk)\/.*crypto/i,
        /^tests\/crypto\//,
      ],
      requireAnyChanged: [
        /^docs\/_cross-module\/plan\/0005-filesystem-original-chain-cross-platform-plan\.md$/,
        /^docs\/(?!.*\/README\.md$).*crypto.*\.md$/i,
        /^ofsl\/(?!.*\/README\.md$).*crypto.*\.md$/i,
      ],
      level: 'failure',
      message: 'Crypto 模块实现、生成、构建或测试变更必须同步对应 crypto 受管文档。',
    },
    {
      id: 'generic-code-change-requires-doc',
      whenAnyChanged: [/\.(ts|js|mjs|cjs|cpp|cc|c|h|hpp)$/i],
      requireAnyChanged: [
        /^docs\/(?!.*\/README\.md$).*\.md$/,
        /^ofsl\/(?!.*\/README\.md$).*\.md$/,
      ],
      level: 'warning',
      message: '代码变更建议同步受管文档（docs/ofsl），且不以 README 充当实现说明。',
    },
  ],

  // 代码锚点（源码注解 ←→ 受管文档 feature）
  docAnchor: {
    enabled: true,
    includePatterns: [
      /^ofsl\/.*\.(js|mjs|cjs|ts|mts|tsx|cpp|cc|c|h|hpp|php)$/,
      /^cpp\/.*\.(js|mjs|cjs|ts|mts|tsx|cpp|cc|c|h|hpp|php)$/,
      /^generator\/.*\.(js|mjs|cjs|ts|mts|tsx|cpp|cc|c|h|hpp|php)$/,
      /^scripts\/generator\/lib\/emit-context-(c-abi-body|resource-lifecycle)\.mjs$/,
      /^tests\/generator\/canonicalContextPublicSurface\.test\.mjs$/,
      /^packages\/ofsl-runtime\/src\/deferredRuntime\.(?:js|ts)$/,
    ],
    excludePatterns: [
      /^dist\//,
      /^tests\/(?!generator\/canonicalContextPublicSurface\.test\.mjs$)/,
      /^node_modules\//,
      /^cpp\/c_api\//, // Generator 直出公开头，不承载手写源码锚点
    ],
  },
  docAnchorPolicy: { maxAnchorsPerFile: 4, enforceDoneFeatureHasAnchor: true, enforceEachFileHasAnchor: true, enforceSingleDocIdPerFile: true, enforceAnchoredFeatureUpdateOnCodeChange: true },

  // Document Gate（受管 Markdown 门禁）
  documentGate: {
    docWorkflow: { enabled: true, requireTaskInit: true, requireDocOpForCreateUpdate: true, requireCloseEvidence: true, unsupportedEditMode: 'requireFallbackReason' },
    includePatterns: [/^AGENTS\.md$/, /^docs\/.*\.md$/],
    excludePatterns: [/^temp(?:[\\/]|$)/, /^\.cursor\/agents\//, TP_DOC_EX_RE],
    requireManagedMarkdown: true,
    acceptanceCommands: {
      enabled: false, autoRun: false, requiredCommandIds: [],
      commands: { 'verify.fast': { command: 'aiaudit verify --fast', scope: 'changed-set', reason: '默认快速收口。' } },
    },
    commandProfile: {
      enabled: true, profile: 'javascript',
      commands: {
        'verify.fast': { command: 'aiaudit verify --fast', scope: 'changed-set', reason: '按 changed-set 输出 focused 验证建议，不运行全量 CI。' },
        'audit.changed': { command: 'aiaudit audit', scope: 'changed-set', reason: '审计当前 changed-set 作为受管文档关闭证据。' },
        'ofsl.plan0038-models': { command: 'node --test tests/migration/v2/contractReceiptSourceRoot.test.mjs tests/release/buildAllFoundationStages.test.mjs tests/migration/v2/finalCandidateModel.test.mjs tests/migration/v2/finalCandidateDecision.test.mjs', timeoutMs: 900000, scope: 'changed-set', scopeFiles: PLAN0038_SCOPE_FILES, reason: 'Plan0038四精确模型测试证明；不替代四profile或正式交付。' },
        'ofsl.install-smoke-crypto': { command: installSmoke('crypto'), timeoutMs: 120000, scope: 'changed-set', scopeFiles: PLAN0038_SCOPE_FILES, reason: '当前crypto开发产物的原独立安装语义测试；不替代新Source验收。' },
        'ofsl.install-smoke-ofstd': { command: installSmoke('ofstd'), timeoutMs: 120000, scope: 'changed-set', scopeFiles: PLAN0038_SCOPE_FILES, reason: '当前ofstd开发产物的原独立安装语义测试；不替代新Source验收。' },
        'ofsl.install-smoke-filesystem': { command: installSmoke('filesystem'), timeoutMs: 120000, scope: 'changed-set', scopeFiles: PLAN0038_SCOPE_FILES, reason: '当前filesystem开发产物的原独立安装语义测试；不替代新Source验收。' },
        'ofsl.install-smoke-logger': { command: installSmoke('logger'), timeoutMs: 120000, scope: 'changed-set', scopeFiles: PLAN0038_SCOPE_FILES, reason: '当前logger开发产物的原独立安装语义测试；不替代新Source验收。' },
        'ofsl.full-ci': { command: 'node -e "require(process.execPath+\'/../node_modules/npm/bin/npm-cli.js\')" npm run ci -- --verify-recorded-execution', timeoutMs: 300_000, scopeFiles: FULL_CI_SCOPE_FILES },
        ...sourceAcceptanceCommands,
      },
    },
    profileFallbackEnabled: false,
    planPatternFallbackEnabled: false,
  },

  templateDirs: [],
  documentTemplates: {},
  documentProfiles: [],

  // 文档命名规范（硬约束）
  // 启用后，受管文档目录内的文件名 / front matter id / type 须符合命名规范。
  documentNaming: {
    enabled: true,
    roots: [
      'docs/',
    ],
    enforceAllUnderRoots: false,
    typeStripPrefix: 'doc.',
    seqWidth: 4,
    // filenameCharset：文件名「描述段」允许的字符集档位——'ascii' | 'cjk'（默认，ASCII 小写 + 中日韩）|
    // 'unicode'（任意 Unicode 字母/数字，规范化/同形字/RTL/大小写冲突风险自担）。非法值 fail-fast。
    // 结构骨架（编号-描述-.md、连字符、禁空格/路径分隔符/控制字符）三档通用、不可配置。
    filenameCharset: 'cjk',
    level: 'warning',
  },
  documentTypeTaxonomy: {
    extraTypes: ['doc.rfc', 'universal'],
  },
  dslIdlLinkage: {
    enabled: false,
    level: 'warning',
  },

  // 必需方案文档章节
  // plan 类文档要求出现的章节标题；留空沿用基线（背景/当前目标/最小实现方案/修改范围/验收标准/风险）。
  requiredPlanSections: [],

  requiredPaths: [
  ],

  // 路径与安全规则
  // 禁止 / 敏感 / 高风险路径模式；与基线 concat 合并（基线已含 node_modules、构建产物、密钥文件等）。
  forbiddenPathPatterns: [
  ],
  sensitiveFilePatterns: [],
  riskyFileNamePatterns: [],
  migrationPatterns: [
    {
      label: '破坏性 ABI 变更',
      pattern: new RegExp('\\b(breaking ABI|remove ofsn_|删除.*ofsn_)', 'i'),
    },
    {
      label: '绕过 DSL/IDL',
      pattern: new RegExp('(手写|直接修改).*(ofsl/idl/.*\\.json)', 'i'),
    },
  ],
  staleReferencePatterns: [
    { label: '旧 hygiene 命令', pattern: /scripts\/check-code-hygiene\.mjs|scripts\\check-code-hygiene\.mjs/ },
    { label: '旧 hygiene 配置路径', pattern: /scripts\/devspec-code-roots\.json|scripts\\devspec-code-roots\.json/ },
    { label: '旧 DSL 校验命令', pattern: /scripts\/validate-ofsl-dsl\.mjs|scripts\\validate-ofsl-dsl\.mjs/ },
    { label: '旧 DSL 发射命令', pattern: /scripts\/emit-idl-from-ofsl\.mjs|scripts\\emit-idl-from-ofsl\.mjs/ },
    { label: '旧 IDL 校验命令', pattern: /scripts\/validate_idl\.py|scripts\\validate_idl\.py/ },
    { label: '旧 schema 生成命令', pattern: /scripts\/generate_module_schemas\.py|scripts\\generate_module_schemas\.py/ },
    { label: '旧 IDL 迁移命令', pattern: /scripts\/migrate_idl_to_modules\.py|scripts\\migrate_idl_to_modules\.py/ },
    { label: '旧 Windows 环境脚本路径', pattern: /scripts\/apply-ofsl-windows-user-env\.ps1|scripts\\apply-ofsl-windows-user-env\.ps1/ },
    { label: '旧 DSL 共享库路径', pattern: /scripts\/lib\/ofsl-dsl-header\.mjs|scripts\\lib\\ofsl-dsl-header\.mjs/ },
  ],
  discouragedPatterns: [
    { label: '业务层直连 crypto', pattern: /\b(require|import).*(crypto-js|node:crypto|crypto)\b/ },
    { label: '业务层裸网络', pattern: /\b(fetch|XMLHttpRequest|axios)\b/ },
    { label: '业务层裸存储', pattern: /\b(localStorage|sessionStorage|indexedDB|sqlite3|better-sqlite3)\b/ },
    { label: '主机画像绕过 OFSL', pattern: /\b(os\.hostname|os\.networkInterfaces|navigator\.userAgent|process\.platform)\b/ },
    { label: '当前阶段扩展 database/cache/ORM', pattern: /\b(database|cache|ORM|typeorm|sequelize|prisma)\b/i },
  ],
  directDependencyRules: [],

  // 规则级别覆盖
  // 将具体规则 id 的级别提升 / 降低（'failure' | 'warning' | 'info'）。
  // immutableRuleLevels 列出「禁止在评审 / CI 中降级」的规则 id（团队治理用，不改变引擎行为）。
  ruleLevels: {
    'sensitive-files': 'warning',
    'ofsl-generator-change-requires-doc': 'warning',
    'aiep-cochange.ofsl-generator-change-requires-doc': 'warning',
  },
  immutableRuleLevels: [
    'ofsl-core-change-requires-spec',
  ],

  // 外部工具（默认全部关闭）
  externalTools: {
  },
  eslintCheck: { enabled: false },

  // 安全例外清单（ruleAllowlist）
  // 为特定路径豁免某规则（如测试夹具含伪造密钥）。必须写明 reason 与 expires。
  ruleAllowlist: [
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^scripts\/release\/lib\/current-v2-baseline\.mjs$/,
        /^tests\/release\/(?:artifactManifestCoverage|baselineOutputLayout)\.test\.mjs$/,
        /^tests\/build\/policyCatalogEmbedding\.test\.mjs$/,
        /^tests\/runtime\/browserAuthorizationHost\.test\.mjs$/,
        /^tests\/runtime\/browserAuthorization(?:HostSupport|Window)\.mjs$/,
        /^tests\/runtime\/browserAuthorizationHostSupport\.test\.mjs$/,
        /^tests\/generator\/(cppSdkErrorContract|nativeExportSurface)\.test\.mjs$/,
        /^tests\/generator\/foundationPublicSdk\.test\.mjs$/,
        /^tests\/release\/candidateFormalCommandOutput\.test\.mjs$/,
        /^tests\/sdk\/support\/foundationCatalogAssertions\.mjs$/,
        /^scripts\/ci\/ofsl-ci-(evidence|identity|impact)\.mjs$/,
        /^scripts\/native\/native-(compile-inputs|library-plan)\.mjs$/,
        /^scripts\/release\/lib\/npm-package-metadata\.mjs$/,
        /^tests\/build\/(ci-impact-evidence|ci-production-identity|ci-reuse-integration|ci-wrapper-boundary|independentInstallSurface|nativeCompileInputs|nativeLibraryGroups|nativePrivateHarnessConsumption|networkAuthorizationNativePlan|networkNativeObjectConsumption)\.test\.mjs$/,
        /^tests\/migration\/v2\/migrationCaseEvidence(?:\.test)?\.mjs$/,
        /^tests\/release\/independentPackageReadback\.test\.mjs$/,
        /^tests\/sdk\/(?:nativeStaticDependencies|versioned(Build)?Delivery)\.test\.mjs$/,
      ],
      reason: 'Plan0042逐项复核：固定测试/工具/argv/仓内cwd-temp，spawn为shell:false；MSVC helper仅受管vcvars/CMake/编译，部分无timeout或输出界；RegExp/AST仅解析，TOKEN无权限合成、AsyncFunction仅固定smoke；Ninja经原resolver绑定并拒cache不匹配。新增三路径仅只读Git与temp合成Git/tar/Node。仅精确路径受控命中，禁不可信载荷/真实凭据/任意shell。Plan0049三例仅受管编译/产物、CIM只读与本仓EM_JS；浏览器限新temp和loopback，自有HWND同PID/birth并恢复。',
      expires: '2027-06-30',
    },
    {id:'security-critical-keywords',pathPatterns:[/^tests\/(?:crypto\/nativeRunnerSupport|filesystem\/trustedProvider\.test)\.mjs$/,/^tests\/crypto\/nativeRunnerSupport\.test\.mjs$/],
      reason:'Node/argv固定；新测仓内preload固定mock；无shell',expires:'2027-06-30'},
    {id:'security-critical-keywords',pathPatterns:[/^tests\/database\/native\/runMariaDbG4\.mjs$/],
      reason:'MariaDB G4固定调用仓内cmake/dumpbin/mariadbd，全量shell:false且cwd/temp受控并自动清理；仅受控spawn误报',expires:'2027-06-30'},
    { id: 'security-critical-keywords', pathPatterns: [/^docs\/root\/progress\/0000-index-progress-original-20261008\.raw\.txt$/], reason: '旧CI原文L250 spawnSync.timeout误报;不可变rawSHA256=f56178ebae589bc6d6ad8480d5aa9b1e35b05a006348c4c3dd3b6328e01017ee;39935B;纯文本不执行;Root人工复核', expires: '2027-06-30' },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^tests\/build\/nativeGeneratorPlan\.test\.mjs$/,
        /^tests\/compiler\/languageRfc0024SourceContract\.test\.mjs$/,
        /^tests\/executable-contracts\/checkActiveCompositePublicSdkRuntime\.mjs$/,
        /^tests\/generator\/currentIdlGenerationScope\.test\.mjs$/,
        /^tests\/generator\/v2ResourceCSymbolNamespace\.test\.mjs$/,
        /^tests\/release\/cmakeVersionReadback\.test\.mjs$/,
      ],
      reason: '六条精确测试仅用固定Node/CMake/C参数、shell:false、仓内cwd/temp、短超时/输出界并清理。仅受控spawn误报，禁真实凭据/任意shell。',
      expires: '2027-06-30',
      targetPlan: 'ofsl-cross-module-plan-0006-canonical-context-c-abi-cutover',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^tests\/migration\/v2\/checkBatchAOutputRoot\.test\.mjs$/,
        /^tests\/migration\/v2\/freshReceiptRunnerOutputRoot\.test\.mjs$/,
        /^tests\/migration\/v2\/runFinalCandidateOutputRoot\.test\.mjs$/,
        /^tests\/sdk\/materialize-delivery-scope\.test\.mjs$/,
        /^tests\/executable-contracts\/check-executable-contracts\.mjs$/,
      ],
      reason: '固定Node参数、shell:false、仓库cwd/temp；输出有界、超时沿原门禁；人工复核，拒绝非法外根。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^tests\/migration\/v2\/candidateMaterializationTestFixture\.mjs$/,
        /^tests\/migration\/v2\/sourceTargetBindingIntegration\.test\.mjs$/,
      ],
      reason: 'Plan0042两精确测试仅固定Node/argv、shell:false、仓内cwd/temp；timeout/maxBuffer及信任过滤已复核。仅受控spawn误报，禁真实凭据/生产载荷/任意shell。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^scripts\/examples\/ofstd-v2\/(build-cpp|build-typescript|run-cpp)\.mjs$/,
        /^tests\/examples\/ofstd-v2\/exampleParity\.test\.mjs$/,
      ],
      reason: 'OFSTD V2示例仅用固定Node/CMake/MSVC/npm、受管manifest/argv、仓内temp与shell:false；vcvars仅已核绝对路径/固定CMake参数。仅受控spawn误报。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^scripts\/wasm\/build-crypto-wasm\.mjs$/,
        /^scripts\/wasm\/build-module-wasm\.mjs$/,
        /^tests\/crypto\/check-crypto-wasm\.mjs$/,
        /^tests\/crypto\/check-crypto-wasm-browser\.mjs$/,
        /^scripts\/native\/(?:build-(?:crypto|module)-native|resolve-native-tools|native-cmake-toolchain|run-with-vcvars)\.mjs$/,
        /^tests\/native\/runWithVcvarsEnvironment\.test\.mjs$/,
        /^tests\/crypto\/check-crypto-native\.mjs$/,
        /^scripts\/sdk\/sdk-packages\.mjs$/,
        /^scripts\/sdk\/(?:pack|versioned-delivery)\.mjs$/,
        /^scripts\/release\/lib\/release-utils\.mjs$/,
        /^scripts\/release\/coverage-cpp\.mjs$/,
        /^scripts\/release\/coverage-ts\.mjs$/,
        /^scripts\/release\/sanitizerOfstdCpp\.mjs$/,
        /^scripts\/release\/lib\/emsdk-toolchain\.mjs$/,
        /^scripts\/release\/lib\/llvm-toolchain\.mjs$/,
        /^scripts\/build\/build-all\.mjs$/,
        /^scripts\/build\/build-active-profiles\.mjs$/,
        /^scripts\/build\/candidate-dirty-state\.mjs$/,
        /^tests\/build\/build-active-profiles\.test\.mjs$/,
        /^tests\/build\/frozen-sdk-policy\.test\.mjs$/,
        /^tests\/build\/check-independent-install\.mjs$/,
        /^tests\/browser\/check-crypto-wasm-chromium\.mjs$/,
        /^scripts\/cmake\/resolve-cmake-tools\.mjs$/,
        /^tests\/framework\//,
        /^tests\/modules\//,
        /^tests\/ofstd\//,
        /^tests\/executable-contracts\/checkOfstdNumericArtifacts\.mjs$/,
        /^scripts\/matrix\//,
        /^scripts\/ci\/ofsl-ci\.mjs$/,
        /^scripts\/tooling\/pack-codegen-kit\.mjs$/,
        /^scripts\/quality\/run-pre-commit-audit\.mjs$/,
        /^scripts\/git-hooks\//,
        /^packages\/codegen-kit\/src\/ci\/index\.(?:js|ts)$/,
        /^packages\/codegen-kit\/src\/process\/index\.(?:js|ts)$/,
        /^packages\/codegen-kit\/test\/codegenKit\.test\.mjs$/,
        /^tests\/generator\/scalarArtifactLowering\.test\.mjs$/,
        /^tests\/generator\/scalarResourceAndAcquisition\.test\.mjs$/,
        /^tests\/generator\/directStringRealRuntimeFixture\.mjs$/,
        /^tests\/generator\/resourceLifecycleLowering\.test\.mjs$/,
        /^tests\/generator\/resourceLifecycleRuntime\.test\.mjs$/,
        /^tests\/generator\/resourceLifecycleSixTargetRuntimeFixture\.mjs$/,
        /^tests\/release\/candidateDirtyState\.test\.mjs$/,
        /^tests\/execution\/checkRuntime\.mjs$/,
        /^tests\/execution\/checkSanitizer\.mjs$/,
      ],
      reason: '精确runner仅用固定工具/argv、仓内cwd/temp、shell:false并清理；所列async夹具另有deadline/进程树清理。三份filesystem.wasm.js为已验Emscripten确定产物。仅受控spawn误报。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^scripts\/quality\/check-ofstd-usage\.mjs$/,
        /^scripts\/release\/create-archive-receipt\.mjs$/,
        /^scripts\/release\/create-source-declaration\.mjs$/,
        /^scripts\/release\/lib\/release-baseline\.mjs$/,
        /^scripts\/release\/lib\/release-(?:binding|archive-layout)\.mjs$/,
        /^scripts\/release\/lib\/sdk-package-artifacts\.mjs$/,
        /^scripts\/release\/lib\/tool-versions\.mjs$/,
        /^tests\/release\/fixtures\/release-archive-fixture\.mjs$/,
        /^tests\/release\/(?:releaseBinding|formalCiReceiptBinding|archiveUnchangedDocuments)\.test\.mjs$/,
      ],
      reason: '固定 release/quality/test 入口：shell:false、固定 argv、受控 cwd、仓内/temp 路径校验；仅受控 spawn 误报。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^scripts\/release\/coverageFilesystemCpp\.mjs$/,
        /^scripts\/release\/coverageFilesystemTs\.mjs$/,
        /^scripts\/release\/sanitizerFilesystemCpp\.mjs$/,
        /^tests\/filesystem\/resource-abi\/runCppSdkFixture\.mjs$/,
      ],
      reason: 'filesystem coverage/sanitizer及真实C++双resource夹具仅用显式/平台工具链、固定argv、仓内cwd/输入与shell:false。仅受控spawn误报。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^ofsl\/dsl\/modules\/crypto_primitives\/crypto_primitives\.ofsl\.ts$/,
        /^cpp\/core\/crypto_primitives\/crypto_primitives_digest\.cpp$/,
        /^cpp\/core\/crypto_primitives\/crypto_primitives_internal\.cpp$/,
        /^cpp\/core\/crypto_primitives\/crypto_primitives_internal\.h$/,
        /^tests\/crypto\/native\/cpp_core_suite\.cpp$/,
        /^ofsl\/(?:dsl\/modules|idl|ir)\/crypto_otp\/crypto_otp\.(?:ofsl\.ts|json|ir\.json)$/,
        /^tests\/archive\/stdlibAndArchiveWasmParity\.test\.mjs$/,
      ],
      reason: 'v2.20 crypto_primitives MD5与v2.22 crypto_otp(RFC4226/6238 SHA1枚举)；后端Botan3.7.1(Plan0012/0014)。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        TP_NET_RE,
      ],
      reason: '受管上游 Network Provider 源码保留协议、TLS、解析器与兼容术语，以保持源码同源和后续可比对性。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^third_party[\\/]libregexp[\\/]/,
      ],
      reason: '受管上游 QuickJS-ng libregexp v0.18.0（MIT）源码保留原始正则解析与兼容术语，以保持源码同源和后续可比对性。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^cpp\/core\/network_server\/network_server_core\.cpp$/,
        /^packages\/ofsl-network-gateway\/src\/websocket-server\.(?:js|ts)$/,
        /^scripts\/examples\/network-v2\/loopback-fixture\.mjs$/,
        /^cpp\/pal\/network\/network_websocket_provider\.cpp$/,
        /^tests\/browser\/check-network-v2-standard-web\.mjs$/,
        /^tests\/runtime\/browser-network-websocket\.test\.mjs$/,
      ],
      reason: 'RFC 6455 WebSocket 握手要求 SHA-1 + Base64 计算 Sec-WebSocket-Accept；这些精确路径只实现协议兼容计算，不将 SHA-1 用于密码、签名或安全性哈希。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^scripts\/examples\/network-v2\/(run-consumers|run-server-gateway-consumers)\.mjs$/,
        /^scripts\/examples\/network-v2\/family-run-receipt\.mjs$/,
        /^scripts\/examples\/network-v2\/chat-asset-server\.mjs$/,
        /^scripts\/examples\/network-v2\/chat-process-lifecycle\.mjs$/,
        /^scripts\/examples\/network-v2\/run-chat-consumers\.mjs$/,
        /^tests\/build\/network-native-build-wiring\.test\.mjs$/,
        /^tests\/build\/moduleFamilySourcePlan\.test\.mjs$/,
        /^tests\/compiler\/(mixed-profile-check|networkMessageUnionContract)\.test\.mjs$/,
        /^tests\/examples\/network-v2-consumer-contract\.test\.mjs$/,
        /^tests\/examples\/network-v2-https-consumer-contract\.test\.mjs$/,
        /^tests\/examples\/network-v2-generated-sdk-typecheck\.test\.mjs$/,
        /^tests\/browser\/check-network-v2-firefox-tls\.mjs$/,
        /^tests\/generator\/(async-operation-generator|async-operation-resource|cppSdkCmakeSourceManifest|cppSdkImplementationSharding|httpExecuteProjection|serverFrameUnionProjection|udpDatagramMetadataPayload)\.test\.mjs$/,
        /^tests\/quality\/check-sdk-target-registry\.test\.mjs$/,
        /^tests\/sdk\/network-composition-package\.test\.mjs$/,
      ],
      reason: 'Network V2仅用固定Git/Node/CMake/MSVC/Playwright/EXE与manifest参数、仓内cwd/temp、shell:false；cmd仅固定vcvars/CMake；Gateway token仅loopback夹具。仅受控spawn误报。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^third_party[\\/]botan[\\/]/,
      ],
      reason: 'Vendored upstream Botan sources intentionally retain upstream crypto algorithm identifiers, compatibility strings, test fixtures, and parser surfaces for source parity and future diffability.',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^third_party[\\/](bzip2|sqlite3|xz|zlib)[\\/]/,
        /^third_party[\\/]soci[\\/]src[\\/]CMakeLists\.txt$/,
        /^third_party[\\/]mariadb-connector-c[\\/](?:include[\\/]ma_tls\.h|libmariadb[\\/]ma_password\.c|libmariadb[\\/]secure[\\/]schannel\.c|plugins[\\/]auth[\\/]my_auth\.c|unittest[\\/]libmariadb[\\/]ssl\.c)$/,
      ],
      reason: '上游兼容术语；SOCI CMake 的 MD5 仅见于换行注释；MariaDB Connector/C 5个文件仅保留上游协议认证/TLS兼容符号以维持源码同源。',
      expires: '2027-06-30',
    },
    {
      id: 'security-critical-keywords',
      pathPatterns: [
        /^tests\/runtime\/linux-d05\/(?:acceptanceRunner|interactiveBridge)\.mjs$/,
        /^tests\/native\/botanConfigureCache\.test\.mjs$/,
      ],
      reason: 'Linux D05受控VM验收runner与Botan配置缓存回归均固定参数与shell:false、受控cwd/temp与日志脱敏；仅受控spawn/spawnSync误报。',
      expires: '2027-06-30',
    },
    {
      id: 'sensitive-files',
      pathPatterns: [
        /^third_party[\\/]botan[\\/]src[\\/]tests[\\/]data[\\/].*\.(pem|crt|crl|key)$/i,
        /^third_party[\\/]aws-lc[\\/](?:crypto|ssl)[\\/].*test.*\.(pem|crt|crl|key|p12)$/i,
        /^third_party[\\/]nghttp2[\\/](?:integration-tests|src|tests)[\\/].*\.(pem|crt|crl|key|p12)$/i,
      ],
      reason: 'Vendored upstream Botan/AWS-LC/nghttp2 test suites include public sample certificates and keys; not OFSL credentials and must remain source-parity.',
      expires: '2027-06-30',
    },
    {
      id: 'document-gate.missing-front-matter',
      pathPatterns: [
        /^third_party[\\/]botan[\\/]/,
      ],
      reason: 'Vendored upstream Botan markdown files are third-party source artifacts and must not be rewritten to satisfy OFSL document front matter contracts.',
      expires: '2027-06-30',
    },
    {
      id: 'document-gate.missing-front-matter',
      pathPatterns: [
        /^third_party[\\/](bzip2|mariadb-connector-c|sqlite3|xz|zlib|aws-lc|llhttp|nghttp2|ngtcp2|nghttp3|brotli|zstd)[\\/]/,
      ],
      reason: 'Restored vendored upstream documentation files are third-party source artifacts and must not be rewritten to satisfy OFSL document front matter contracts.',
      expires: '2027-06-30',
    },
    {
      id: 'source-code-size.failure',
      pathPatterns: [
        TP_VENDOR_RE,
      ],
      reason: 'Vendored upstream third_party source files keep upstream file boundaries for source parity and future diffability.',
      expires: '2027-06-30',
    },
    {
      id: 'source-code-size',
      pathPatterns: [
        TP_VENDOR_RE,
      ],
      reason: 'Vendored upstream third_party source files keep upstream file boundaries for source parity and future diffability.',
      expires: '2027-06-30',
    },
    {
      id: 'source-code-size.warning',
      pathPatterns: [
        TP_VENDOR_RE,
      ],
      reason: 'Vendored upstream third_party source files keep upstream file boundaries for source parity and future diffability.',
      expires: '2027-06-30',
    },
    {
      id: 'large-files',
      pathPatterns: [
        /^third_party[\\/](bzip2|sqlite3|xz|zlib|libregexp|lexbor-encoding|aws-lc|llhttp|nghttp2|ngtcp2|nghttp3|brotli|zstd)[\\/]/,
      ],
      reason: 'Vendored upstream release artifacts must remain byte-for-byte diffable: large canonical amalgamation/fixture files and the generated Unicode tables are preserved at upstream boundaries.',
      expires: '2027-06-30',
    },
    {
      id: 'discouraged-keywords',
      pathPatterns: [
        /^third_party[\\/]botan[\\/]/,
      ],
      reason: 'Vendored upstream Botan sources include optional TLS, storage, database, and benchmark surfaces; OFSL build integration will decide enabled modules separately.',
      expires: '2027-06-30',
    },
    {
      id: 'discouraged-keywords',
      pathPatterns: [
        /^third_party[\\/](bzip2|sqlite3|xz|zlib|aws-lc|llhttp|nghttp2|ngtcp2|nghttp3|brotli|zstd)[\\/]/,
      ],
      reason: 'Restored vendored upstream compression and database sources include upstream examples, platform scripts, and optional surfaces; OFSL integration decides enabled usage separately.',
      expires: '2027-06-30',
    },
    {
      id: 'source-file-naming',
      pathPatterns: [
        /^tests\/crypto\/check-crypto-wasm\.mjs$/,
        /^tests\/crypto\/check-crypto-wasm-browser\.mjs$/,
        /^tests\/crypto\/check-crypto-native\.mjs$/,
        /^tests\/runtime\/check-ofsl-runtime\.mjs$/,
        /^tests\/build\/check-independent-install\.mjs$/,
        /^tests\/sdk\/materialize-delivery-scope\.test\.mjs$/,
        /^tests\/browser\/check-crypto-wasm-chromium\.mjs$/,
        /^tests\/browser\/check-ofstd-wasm-chromium\.mjs$/,
        /^tests\/framework\//,
        /^tests\/modules\//,
        /^tests\/ofstd\//,
        /^tests\/fuzz\/check-security-fuzz\.mjs$/,
        /^scripts\/matrix\//,
      ],
      reason: 'Crypto/runtime/matrix test files use check-* / kebab-case runner naming for package script parity.',
      expires: '2027-06-30',
    },
    {
      id: 'source-file-naming',
      pathPatterns: [
        /^tests\/runtime\/browser-network-server\.test\.mjs$/,
        /^tests\/sdk\/materialize-package-manifest\.test\.mjs$/,
      ],
      reason: 'Browser Network 的 server 用例与 http/websocket 同组保留既有 kebab-case 子路径命名；SDK manifest 测试与对应 materialize-package-manifest 实现同名配对，均为两个精确测试路径。',
      expires: '2027-06-30',
    },
    {
      id: 'source-file-naming',
      pathPatterns: [
        /^ofsl[\\/]dsl[\\/]modules[\\/]([a-z][a-z0-9]*(?:_[a-z0-9]+)*)[\\/]\1\.ofsl\.ts$/,
        /^ofsl[\\/]dsl[\\/]modules[\\/](crypto|database|filesystem|platform)[\\/]\1\.ofsl-types\.ts$/,
      ],
      reason: 'H1 要求 DSL 单元用 canonical snake_case 同名 .ofsl.ts；RFC-0055/Plan0012 规定共享纯值类型用 <domain>.ofsl-types.ts（仅 type-only import）。',
      expires: '2027-08-15',
    },
    {
      id: 'source-file-naming',
      pathPatterns: [
        /^third_party[\\/]botan[\\/]/,
      ],
      reason: 'Vendored upstream Botan files keep upstream names for source parity and future diffability.',
      expires: '2027-06-30',
    },
    {
      id: 'source-file-naming',
      pathPatterns: [
        /^third_party[\\/](bzip2|mariadb-connector-c|soci|sqlite3|xz|zlib|libregexp)[\\/]/,
      ],
      reason: 'Restored vendored upstream files keep upstream names for source parity and future diffability.',
      expires: '2027-06-30',
    },
    {
      id: 'source-file-naming',
      pathPatterns: [
        TP_NET_RE,
      ],
      reason: '受管上游 Network Provider 文件保留上游命名，以保持源码同源和后续可比对性。',
      expires: '2027-06-30',
    },
    {
      id: 'source-file-naming',
      pathPatterns: [
        /^ofsl[\\/]dsl[\\/]modules[\\/]network_(capability|dns|http|server|tcp|udp|websocket)[\\/]network_\1\.ofsl\.ts$/,
      ],
      reason: 'Network 契约单元文件名必须与 canonical snake_case 单元名一致，保持 DSL、IR、IDL 与 registry 路径同源。',
      expires: '2027-06-30',
    },
    {
      id: 'source-file-naming',
      pathPatterns: [
        /^packages\/ofsl-network-gateway\/src\/websocket-server\.(?:js|ts)$/,
        /^packages\/ofsl-runtime\/src\/browser-network-(http|server|websocket)\.(?:js|ts)$/,
        /^packages\/ofsl-runtime\/src\/network-provider\.(?:d\.ts|js|ts)$/,
        /^tests\/browser\/check-network-v2-firefox-tls\.mjs$/,
        /^tests\/browser\/check-network-v2-standard-web\.mjs$/,
        /^tests\/compiler\/(async-operation-projection|mixed-profile-check)\.test\.mjs$/,
        /^tests\/examples\/network-v2-(consumer-contract|generated-sdk-typecheck|https-consumer-contract|lanes-contract)\.test\.mjs$/,
        /^tests\/generator\/(async-operation-generator|async-operation-resource)\.test\.mjs$/,
        /^tests\/quality\/check-sdk-target-registry\.test\.mjs$/,
        /^tests\/runtime\/browser-network-(http|websocket)\.test\.mjs$/,
        /^tests\/sdk\/network-(composition-package|consumer-manifest)\.test\.mjs$/,
      ],
      reason: 'Network Runtime/Gateway 的 kebab-case 文件与现有公开子路径同源；Network V2 验收 runner 保留既有 test/package script 命名以避免双重入口。',
      expires: '2027-06-30',
    },
    { id: 'security-critical-keywords', pathPatterns: [/^tests\/build\/uriMixedStaticClosure\.test\.mjs$/, /^tests\/build\/uriRuntimeSourcePlan\.test\.mjs$/], reason: 'Mixed固定Node/CMake argv;Win受管vcvars→cmd+quoteNativeCmdArg,POSIX argv;Plan固定argv/shell:false;可信工具;仓内普通temp+mkdtemp;不称realpath守卫', expires: '2027-06-30' },
    { id: 'security-critical-keywords', subtype: 'dangerous-shell-execution', path: 'packages/codegen-kit/src/process/index.ts', rawSha256: 'f940d2090e22d7f974e30e9029d42715a01c8053d115bbae69f511aa29a2eee0', reason: 'P51-CD codegen-kit子进程TS迁移(shell:false固定JSON契约)', expires: '2027-06-30', targetPlan: 'docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md' },
    { id: 'security-critical-keywords', subtype: 'dangerous-shell-execution', path: 'packages/codegen-kit/src/ci/index.ts', rawSha256: '7ca7ba992a50ebd0a257cff4e71cb448543400b058cff707467f2b11f0142a76', reason: 'P51-CD codegen-kit CI运行器TS迁移(shell:false固定stage)', expires: '2027-06-30', targetPlan: 'docs/_tooling/plan/0051-pure-sdk-ts-packages-and-python-removal-plan.md' },
    { id: 'security-critical-keywords', subtype: 'dangerous-shell-execution', path: 'scripts/quality/check-clang-tidy.mjs', rawSha256: 'b967987e768eba9556a542335b5154cb93e9746abef1de1dfc470bdda995cc9f', reason: 'Plan0012 G2 Win增量clang-tidy(shell:false固定argv)', expires: '2027-06-30', targetPlan: 'docs/_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md' },
    { id: 'security-critical-keywords', subtype: 'dangerous-shell-execution', path: 'scripts/release/lib/cpp-instrumented-build.mjs', rawSha256: '9b7ba3074f461bff303edc194f9fe6a6a0eeee9821896cf8d4291a6d4fe12a14', reason: 'Plan0012 G2插桩编译公共库(shell:false固定工具链argv)', expires: '2027-06-30', targetPlan: 'docs/_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md' },
    { id: 'security-critical-keywords', subtype: 'dangerous-shell-execution', path: 'scripts/release/sanitizer-cpp.mjs', rawSha256: '4804e26562b1a7415acb062ff9bd8ca558db474672af4ac8d9ea6a9f4c1d7398', reason: 'Plan0012 G2三轨ASan+UBSan门禁(shell:false固定argv)', expires: '2027-06-30', targetPlan: 'docs/_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md' },
    { id: 'security-critical-keywords', subtype: 'dangerous-shell-execution', path: 'scripts/release/security-fuzz.mjs', rawSha256: 'ff4cc49979c778c8bcbf82297ca8facbafb21a316daf9db1bff02933863c1f93', reason: 'Plan0012 G2双轨8解析器Fuzz runner(shell:false固定argv)', expires: '2027-06-30', targetPlan: 'docs/_cross-module/plan/0012-ofsl-v2-20-module-split-and-platform-matrix-plan.md' },
  ],

  // 提交信息规范
  // Conventional Commits 判据；留空沿用基线（feat|fix|docs|...）。--commit-msg 审计与 commit-msg hook 共用此正则。

  // 文档来源索引（sources）
  // 供报告引用的权威文档路径（架构 / 安全 / 目录等），按需填写。
  sources: {},
};
