---
id: ofsl-cross-module-plan-0003-independent-modules-v2-0-0-breaking-upgrade
protocol: aiep@1.0
template: PlanV1
type: doc.plan
status: accepted
module: _cross-module
version: "1.8"
datetime: "2026-08-27T23:16:45+08:00"
---

# title [OFSL 独立模块 v2.0.0 不兼容升级、职责矩阵与模块门禁交接实施计划]
> 要求：用一句话概括方案核心内容。H1 左段固定为 title，方括号内填写简短、可读的本地化标题。

规划独立模块 v2 升级、职责分工与交付门禁。

## tableOfContents [目录]
> 要求：列出本文档所有 ## 节标题，每节配一句话简要说明。必须使用 Markdown 表格格式。

| 章节 | 内容 |
|---|---|
| `parent` | OFSTD v2 公共基础前置计划 |
| `overview` | 独立模块目标、现状、读者与阻塞边界 |
| `scope` | `crypto`/`filesystem`/`logger` 的职责、文件面和非目标 |
| `implementationPlan` | 消费双 GREEN 后批量实现三模块并签发 `MODULES_GREEN` |
| `timeline` | 串行前置和可并行模块 lane |
| `risks` | 资源跨 unit、权限、密码学与迁移风险 |
| `structuredRules` | 模块职责和单一生成链硬约束 |
| `featureList` | blocked/pending 交付条目 |
| `acceptanceRecords` | 尚未执行的技术验收记录 |
| `currentStatus` | active/blocked 状态和声明上限 |
| `versionHistory` | 文档版本记录 |

## parent [父级文档]
> 要求：声明本文档的上级受管文档，写单行 Markdown 链接指向父文档；路径示例请用代码样式（例如 `../plan/0001-example.md`），避免把示例当作真实链接。本类文档一律非根，不得写「无」。

[OFSTD v2.0.0 不兼容公共表面升级计划](../../ofstd/plan/0036-ofstd-v2-0-0-breaking-public-surface-upgrade-plan.md)

## overview [概述]
> 要求：概述本文档的目的、背景、目标读者、范围与边界。

### purpose [目的]
> 要求：说明本文档为何存在，需要解决、记录或约束什么问题。

消费同digest CONTRACT_GREEN(Plan0037)/OFSTD_GREEN(Plan0036)，将crypto68/filesystem11/logger1历史skeleton接入唯一Core。仅各focused及一次aggregate readback；MODULES_GREEN交Plan0038 cutover/final，禁重复generate/full/profile/pack。

### background [背景]
> 要求：说明文档产生的上下文、触发条件或已有事实基础。

历史crypto service68；filesystem11方法/11 value-resource，File/Directory同owner；logger仅logWrite。各一DSL/IDL/WASM；候选产物不证明v2 owner拆分。

Commons Hash/Kdf/Symmetric/Asymmetric/EllipticCurve/KeyGeneration/Utils仅作职责参考；复用OFSL DSL/IDL/Core/Generator，禁复制bridge/Client/算法/目录形成第二真源。

### targetAudience [目标读者]
> 要求：说明谁应该阅读本文档，以及读者需要从文档中获得什么信息。

面向三模块Core/双轨/SDK/safety/provider/profile维护者；Plan0037冻结Schema/Compiler/Generator/C ABI，Plan0038负责cutover/full/package/release。

### scopeBoundary [范围与边界]
> 要求：说明本文档覆盖什么、不覆盖什么，以及需要遵守的边界。

仅覆盖crypto/filesystem/logger active独立profile；排除storage/network/platform/language。历史Node/PHP/Java/Python frozen资产不更新/生成/测试/验收；Commons Client/设备指纹/数据库字段加密/锁屏业务编排禁入OFSL。

exposure/logical value/allocator/resource lifecycle/命名/carrier仅消费RFC0020、Spec0001/0002、Plan0037及OFSTD_GREEN。DSL/IDL/C ABI、新依赖边、Runtime/PAL public面或跨unit resource变化MUST使双GREEN失效并返Plan0037/RFC，禁模块内扩围。

## scope [范围]
> 要求：列出预计修改或新增的文件、目录和配置项，避免混入无关改动。

### moduleResponsibility [模块职责]

| profile | v2 SDK 认知 owner | contract unit/物理拆分规则 | 旧面处理 | 论证 |
|---|---|---|---|---|
|`crypto`|`crypto::hash/mac/kdf/symmetric/asymmetric/key/random/utils`，具体算法用同名PascalCase class|单crypto unit/DSL/IDL/WASM，metadata生成SDK owners|删除Crypto God Class、encrypt/decrypt alias、冗长ofsn_crypto_*|value/bytes共享provider/RNG/secret buffer，目录不制造多WASM|
|`filesystem`|`filesystem::File/Directory`，path/metadata为value|provider/context/resource lifecycle独立才拆unit，否则同unit两owner|删除混合Filesystem owner及旧双名|目录职责独立不等于跨WASM resource|
|`logger`|`logger::Logger.write(LogRecord)`及LogLevel/LogRecord values|单unit/small owner；ofsn_log_emit为独立runtime ABI|删除packed logWrite，禁alias|portable API与runtime sink分层，禁Sink/Formatter|

### cryptoHashMatrix [Crypto Hash 12 个方法对照]

| 当前方法 | v2 category/class | C ABI subject/verb |
|---|---|---|
| `sha256` | `hash/SHA256`；RFC-0025 增补 `SHA256Context` | one-shot `sha256/—` 不变；context `create/update/digest_hex`，destroy 仅 Native ABI |
| `sha1Legacy` | `hash/SHA1Legacy` | `sha1_legacy/—` |
| `sha224` | `hash/SHA224` | `sha224/—` |
| `sha384` | `hash/SHA384` | `sha384/—` |
| `sha512` | `hash/SHA512` | `sha512/—` |
| `md5Legacy` | `hash/MD5Legacy` | `md5_legacy/—` |
| `ripemd160Legacy` | `hash/RIPEMD160Legacy` | `ripemd160_legacy/—` |
| `fipsSha3224` | `hash/SHA3_224` | `sha3_224/—` |
| `fipsSha3256` | `hash/SHA3_256` | `sha3_256/—` |
| `fipsSha3384` | `hash/SHA3_384` | `sha3_384/—` |
| `fipsSha3512` | `hash/SHA3_512` | `sha3_512/—` |
| `keccak256` | `hash/Keccak256` | `keccak256/—` |

### cryptoMacKdfUtilsMatrix [Crypto MAC/KDF/Utils 11 个方法对照]

| 当前方法 | v2 category/class | C ABI subject/verb |
|---|---|---|
| `hmacSha256` | `mac/HMACSHA256` | `hmac_sha256/—` |
| `hmacSha512` | `mac/HMACSHA512` | `hmac_sha512/—` |
| `cmacAes128` | `mac/AES128CMAC` | `cmac_aes128/—` |
| `cmacAes256` | `mac/AES256CMAC` | `cmac_aes256/—` |
| `poly1305Mac` | `mac/Poly1305` | `poly1305/—` |
| `constantTimeEqual` | `utils/ConstantTime` | `constant_time_equal/—` |
| `hkdfSha256` | `kdf/HKDFSHA256` | `hkdf_sha256/—` |
| `hkdfSha512` | `kdf/HKDFSHA512` | `hkdf_sha512/—` |
| `pbkdf2Sha256` | `kdf/PBKDF2SHA256` | `pbkdf2_sha256/—` |
| `pbkdf2Sha512` | `kdf/PBKDF2SHA512` | `pbkdf2_sha512/—` |
| `argon2idDerive` | `kdf/Argon2id` | `argon2id/—` |

### cryptoSymmetricMatrix [Crypto Symmetric 23 个方法对照]

| 当前方法 | v2 category/class | C ABI subject/verb |
|---|---|---|
| `encrypt` | 取消 alias，映射 `symmetric/AES256GCM.encrypt` | 停止发射 `ofsn_crypto_encrypt`，不生成第二 symbol |
| `decrypt` | 取消 alias，映射 `symmetric/AES256GCM.decrypt` | 停止发射 `ofsn_crypto_decrypt`，不生成第二 symbol |
| `aes256GcmEncrypt` | `symmetric/AES256GCM.encrypt` | `aes256gcm/encrypt` |
| `aes256GcmDecrypt` | `symmetric/AES256GCM.decrypt` | `aes256gcm/decrypt` |
| `aes256CbcEncrypt` | `symmetric/AES256CBC.encrypt` | `aes256cbc/encrypt` |
| `aes256CbcDecrypt` | `symmetric/AES256CBC.decrypt` | `aes256cbc/decrypt` |
| `aes128GcmEncrypt` | `symmetric/AES128GCM.encrypt` | `aes128gcm/encrypt` |
| `aes128GcmDecrypt` | `symmetric/AES128GCM.decrypt` | `aes128gcm/decrypt` |
| `aes128CbcEncrypt` | `symmetric/AES128CBC.encrypt` | `aes128cbc/encrypt` |
| `aes128CbcDecrypt` | `symmetric/AES128CBC.decrypt` | `aes128cbc/decrypt` |
| `aes192GcmEncrypt` | `symmetric/AES192GCM.encrypt` | `aes192gcm/encrypt` |
| `aes192GcmDecrypt` | `symmetric/AES192GCM.decrypt` | `aes192gcm/decrypt` |
| `aes192CbcEncrypt` | `symmetric/AES192CBC.encrypt` | `aes192cbc/encrypt` |
| `aes192CbcDecrypt` | `symmetric/AES192CBC.decrypt` | `aes192cbc/decrypt` |
| `aes128CtrCrypt` | `symmetric/AES128CTR` | `aes128ctr/—` |
| `aes256CtrCrypt` | `symmetric/AES256CTR` | `aes256ctr/—` |
| `aes128CcmEncrypt` | `symmetric/AES128CCM.encrypt` | `aes128ccm/encrypt` |
| `aes128CcmDecrypt` | `symmetric/AES128CCM.decrypt` | `aes128ccm/decrypt` |
| `aes256CcmEncrypt` | `symmetric/AES256CCM.encrypt` | `aes256ccm/encrypt` |
| `aes256CcmDecrypt` | `symmetric/AES256CCM.decrypt` | `aes256ccm/decrypt` |
| `chacha20Crypt` | `symmetric/ChaCha20` | `chacha20/—` |
| `chacha20Poly1305Encrypt` | `symmetric/ChaCha20Poly1305.encrypt` | `chacha20_poly1305/encrypt` |
| `chacha20Poly1305Decrypt` | `symmetric/ChaCha20Poly1305.decrypt` | `chacha20_poly1305/decrypt` |

### cryptoAsymmetricKeyRandomMatrix [Crypto Asymmetric/Key/Random 22 个方法对照]

| 当前方法 | v2 category/class | C ABI subject/verb |
|---|---|---|
| `rsaGenerateKeyPair` | `key/RSAKey` | `rsa_key/create` |
| `rsaOaepEncrypt` | `asymmetric/RSAOAEP.encrypt` | `rsa_oaep/encrypt` |
| `rsaOaepDecrypt` | `asymmetric/RSAOAEP.decrypt` | `rsa_oaep/decrypt` |
| `rsaPkcs1v15Encrypt` | `asymmetric/RSAPKCS1v15.encrypt` | `rsa_pkcs1v15/encrypt` |
| `rsaPkcs1v15Decrypt` | `asymmetric/RSAPKCS1v15.decrypt` | `rsa_pkcs1v15/decrypt` |
| `rsaPkcs1v15Sign` | `asymmetric/RSAPKCS1v15.sign` | `rsa_pkcs1v15/sign` |
| `rsaPkcs1v15Verify` | `asymmetric/RSAPKCS1v15.verify` | `rsa_pkcs1v15/verify` |
| `rsaPssSign` | `asymmetric/RSAPSS.sign` | `rsa_pss/sign` |
| `rsaPssVerify` | `asymmetric/RSAPSS.verify` | `rsa_pss/verify` |
| `ecGenerateKeyPair` | `key/ECKey` | `ec_key/create` |
| `ecdsaSign` | `asymmetric/ECDSA.sign` | `ecdsa/sign` |
| `ecdsaVerify` | `asymmetric/ECDSA.verify` | `ecdsa/verify` |
| `ecdhDeriveSharedSecret` | `asymmetric/ECDH` | `ecdh/—` |
| `ed25519GenerateKeyPair` | `key/Ed25519Key` | `ed25519_key/create` |
| `ed25519PublicFromPrivate` | `key/Ed25519Key` | `ed25519_public/get` |
| `ed25519Sign` | `asymmetric/Ed25519.sign` | `ed25519/sign` |
| `ed25519Verify` | `asymmetric/Ed25519.verify` | `ed25519/verify` |
| `x25519GenerateKeyPair` | `key/X25519Key` | `x25519_key/create` |
| `x25519DeriveSharedSecret` | `asymmetric/X25519` | `x25519/—` |
| `eciesEncrypt` | `asymmetric/ECIES.encrypt` | `ecies/encrypt` |
| `eciesDecrypt` | `asymmetric/ECIES.decrypt` | `ecies/decrypt` |
| `randomBytes` | 取消 crypto owner，改由 Foundation Runtime CSPRNG 提供 | 复用既有 `ofsn_random_bytes`，不生成第二 symbol/SDK Core |

### cryptoMatrixRules [Crypto 矩阵闭合规则]

68个历史declaration冻结为65 active与3迁移项：删除encrypt/decrypt alias，randomBytes归Foundation CSPRNG。`—`均为ledger批准的subject-only one-shot，禁Generator猜测；MAC/KDF/CTR/ChaCha20/ECDH/X25519仍无digest/update/finalize/derive/crypt/destroy公开动词。RFC-0025仅增补crypto-owned SHA256Context bytes resource，SDK无destroy；新实施与验收走Plan0005，不复用旧GREEN。

### filesystemValueMatrix [Filesystem 数据声明对照]

| 当前 declaration | v2 owner/type | C ABI subject/verb | 动作/约束 |
|---|---|---|---|
| `PathRequest` | `value_type/filesystem::PathRequest` | canonical JSON | URI/path normalization与scheme规则冻结 |
| `ReadFileOptions` | `value_type/filesystem::File.ReadOptions` | canonical JSON | encoding固定域、默认值和unknown-field拒绝 |
| `ReadFileRequest` | `value_type/filesystem::File.ReadRequest` | canonical JSON | path/options owned value；permission仍由method metadata拥有 |
| `WriteFileRequest` | `value_type/filesystem::File.WriteRequest` | canonical JSON | content字段中的nested bytes用base64url；Core接收owned bytes |
| `CopyRequest` | `value_type/filesystem::Path.CopyRequest` | canonical JSON | source/destination与partial-failure规则冻结 |
| `MoveOptions` | `value_type/filesystem::Path.MoveOptions` | canonical JSON | atomic/cross-scheme选项与默认值冻结 |
| `MoveRequest` | `value_type/filesystem::Path.MoveRequest` | canonical JSON | source/destination/options一体校验 |
| `OpenFileRequest` | `value_type/filesystem::File.OpenRequest` | canonical JSON | mode/grant/path字段冻结；resource result另行声明 |
| `FileHandleRef` | `portable_api/filesystem::FileHandle` | opaque handle | open创建、close销毁；同unit/WASM owner与dependency readback |
| `FileStat` | `value_type/filesystem::Metadata.FileStat` | canonical JSON | `size:int64`→TS `bigint`，`kind`固定域 |
| `DirectoryEntry` | `value_type/filesystem::Directory.Entry` | canonical JSON | name/path/kind字段和排序语义冻结 |

### filesystemMethodMatrix [Filesystem 11 个方法对照]

| 当前 declaration | v2 owner/type | C ABI subject/verb | 动作/约束 |
|---|---|---|---|
| `open` | `filesystem::File.open` | `file/open` | 复用 grant/read requires，创建 FileHandle |
| `read` | `filesystem::File.read` | `file/read` | handle owner/WASM instance 校验 |
| `close` | `filesystem::File.close` | `file/close` | resource lifecycle 线性化 |
| `readFile` | `filesystem::File.readAll` | `file_contents/read` | 与 handle `file/read` 不得 collision |
| `writeFile` | `filesystem::File.write` | `file/write` | owned bytes 输入 |
| `exists` | `filesystem::Metadata.exists` | `path/exists` | 复用 stat permission |
| `stat` | `filesystem::Metadata.stat` | `path/stat` | verb ledger 必须包含 `stat` |
| `listDirectory` | `filesystem::Directory.list` | `directory/list` | 补独立 Directory owner/interface |
| `remove` | `filesystem::Path.remove` | `path/remove` | permission=`filesystem.delete`；只删除file或empty directory，不递归 |
| `copy` | `filesystem::Path.copy` | `path/copy` | verb ledger 包含 copy；owner freeze 后不可漂移 |
| `move` | `filesystem::Path.move` | `path/move` | verb ledger 包含 move；atomic/cross-scheme 语义冻结 |

### loggerDslUpgradeMatrix [Logger 1 个方法对照]

| 当前 declaration | v2 owner/type | C ABI subject/verb | 动作/约束 |
|---|---|---|---|
| `logWrite(payload: Uint8Array): Uint8Array` | `logger::Logger.write(record: LogRecord): void` | `log/write`→`ofsn_log_write(record_json,record_len)` | breaking删除packed bytes与回显结果；`@ofsl.requires logger.write`、thread-safe=true |

Logger 同批新增且只新增两个 value declaration：`LogLevel={ERROR:0,WARN:1,INFO:2,DEBUG:3}`，与 Runtime `ofsn_log_level_t` 同值；`LogRecord={level:LogLevel,message:string,context?:map<string,string>}` 走 canonical JSON。`Logger.write` 先严格校验、secret redaction 与规范化，再把完整 `LogRecord` canonical JSON UTF-8 作为 `ofsn_log_emit(record.level,json,json_len)` 的 `msg` 提交，保证 Runtime sink 可观察 `context` 且不新增第二结构化 sink ABI；只传原始 `message` 视为错误。sink 默认缺失仍为成功 no-op、sink 必须非阻塞且其内部结果不反向形成第二 error channel；同一调用原子提交，不承诺跨线程全局顺序。`ofsn_log_set_sink/ofsn_log_emit` 的唯一 Runtime 实现与 active SDK bridge 由 Plan0037 `CONTRACT_GREEN` 提供，本计划不得在 logger Core 自建 sink registry/API。禁止 `critical=4`、opaque bytes、Handler链、FileHandler、`Sink`/`Formatter` public owner。当前 filesystem 没有 `createDirectory`、权限管理、recursive remove 或 metadata 修改 API；本计划不得把它们写成迁移项。

### changeSurface [拟议改动面]

| 层级 | 路径 | 计划改动 | 禁止事项 |
|---|---|---|---|
| 契约 | `ofsl/dsl/modules/{crypto,filesystem,logger}/**` | 显式 exposure/public owner/subject/verb、职责拆分、目录接口、线程安全/权限 | 多文件隐式合并同一 unit、手写 namespace |
| IR/IDL | `ofsl/{ir,idl}/{crypto,filesystem,logger}/**` | 只由 Compiler 重新发射 | 手改 JSON、二轮 validator |
| Core/C ABI | `cpp/{core,c_api}/{crypto,filesystem,logger}/**` | 复用算法/provider 实现，按新 IDL 适配一次 C ABI | 语言分叉算法、跨 unit C ABI 调用、跨实例 handle |
| Generator/SDK | `scripts/generator/**`、`generator/templates/**`、`dist/**` | 消费 Plan0036 已闭合的通用投影，不加模块专用 façade | module-name/目录 special case、手写 SDK |
| 测试 | `tests/{crypto,filesystem,logger,generator,sdk,build}/**` | characterization、共享向量、负例、真实 consumer、性能/安全 | 只测 generated text 或单一宿主 |
| 文档/发布 | `docs/**`、`baseline/**`、`reports/**` | API reference、示例、migration/changelog、2.0 baseline/receipts | 改写历史 RFC/receipt、局部 GREEN 宣称 release GO |

### explicitNonGoals [明确非目标]

| 非目标 | 理由 |
|---|---|
| 不把每个算法强制拆成独立 `.wasm` | contract unit 由 resource/provider/生命周期决定，不由文件美观决定 |
| 不扩大算法专用 Stream | 仅 RFC-0025 的 SHA256Context 例外；SHA256Stream 及其他算法 update/finalize/destroy 仍禁止 |
| 不提供 file-source Hash 或其他算法分块 | RFC-0025 仅允许 SHA256Context bytes resource；文件仅按值组合，禁 Provider/跨模块 resource/第二 backend/Node target |
| 不把 Commons 业务类迁入 OFSL | OFSL 只提供基础能力，不承载 Client/数据库/设备策略 |
| 不为 v1 保留 alias/fallback | 本计划是新 major 一次切换，旧新并行会形成第二真源 |

### prerequisites [启动前置]

| 前置 | 必须证据 | 未满足动作 |
|---|---|---|
| 契约基础 | Plan0037 `CONTRACT_GREEN`，canonical JSON/bytes-only Hash/major与active SSOT已闭合 | blocked |
| OFSTD | Plan0036 `OFSTD_GREEN` 与 `CONTRACT_GREEN` 的 source/IDL/run digest完全一致 | blocked |
| machine inventory | 三 profile全部methods/types/service/resource与C/C++/TS/JS symbols、permissions、vectors、commands/readback闭合 | 不允许实施Core |
| Commons 参考边界 | 只记录可借鉴分类和禁止迁移的业务/bridge 边界 | 发现复制实现或双真源即停止 |
| 工作树/链接 | 精确 HEAD/status，确认任何跨仓/Junction/link owner | owner 不明或 dirty overlap 即停止 |

## implementationPlan [实施方案]
> 要求：描述实现路径，按步骤或里程碑组织。每步应可独立验证。 每个可执行步骤用 GFM 复选框 `- [ ]` 单列，完成后改为 `- [x]`。

### batchAConsumeReceipts [Batch A：消费 CONTRACT_GREEN + OFSTD_GREEN]

- [x] 历史65/11/1唯一anchor/binding、零NOT_SUPPORTED和四modules cases经r1→r2→同run OFSTD r3交接。
- [x] 历史双receipt的canonical maps/aggregate/generation/ABI digest同源；65/11/1及全部type/container/resource经target readback可达。
- [x] 历史readback核对C++ owner、C ABI symbol/signature/auth/ownership、TS path、WASM export及permission/resource graph；anchor只证明skeleton/path/symbol。
- [x] 历史冻结Foundation CSPRNG重定向、bytes-only Hash、Path.remove/LogRecord及deletion ledger；A不改实现/跑profile/full。

### batchBSingleModuleRedCorpus [Batch B：一次建立三模块 RED corpus]

- [x] 仅case-allocation四modules developmentOwnerStage原case：crypto KAT/misuse/constant-time/zeroization；filesystem provider/permission/URI/resource；logger record/redaction/thread safety；旧面absence；禁第二case table。
- [x] 现有Core characterization证明算法/provider复用；RED限v2 adapter/owner/行为缺失，禁错误测试/生成漂移。
- [x] discovery/RED仅一次，禁逐算法/class测试或ci:fast/ci/build:profiles/pack/release。

### batchCModuleCoreWave [Batch C：三模块批量实现]

- [x] crypto历史65方法复用唯一Core；Hash/MAC/KDF/CTR/ChaCha20/ECDH/X25519 one-shot共享bytes validation/dispatch，禁Stream/file Provider；3迁移项只进deletion/re-owner，random归Foundation CSPRNG。
- [x] filesystem 11方法/11数据声明接线File/Directory/Metadata/Path；单unit保留FileHandle/provider/grant/URI，闭合read/readAll collision、Path.remove、copy/move/stat、permission/symlink/atomic/partial failure。
- [x] Logger.write(LogRecord)→ofsn_log_emit(record.level,完整record canonical JSON)；level0..3/context/redaction/no-sink no-op/thread safety闭合；sink/bridge归Plan0037，禁第二registry/API及Handler/Sink/Formatter/FileHandler。
- [x] 三lane只改自有cpp/core/<module>/vectors，可并行；禁改冻结DSL/Schema/Generator/Runtime/C ABI或逐class generate/profile/full。

### batchDFocusedAndProfileClosure [Batch D：单批 focused 与 profile closure]

- [x] 三lane完成后各跑一次自有stage focused；再跑一次`modules-aggregate`的Core/C ABI/Native/WASM/C++-TS shared subset，其余只readback。
- [x] 既有planner/registry以check-only/reuse-generated验证三profile显式build/pack/materialize/release；logger缺项fail-fast，禁fallback。
- [x] 仅测closure/freshness；profile/full/pack/materialize/release归Plan0038。

### batchEModulesGreen [Batch E：MODULES_GREEN 交接]

- [x] 三focused、aggregate readback、逐row evidence及closure全GREEN才签发`MODULES_GREEN`，部分GREEN不提升整体。
- [x] 生成v1 `Crypto/Filesystem/logWrite`、packed logger及旧alias/symbol/import/command/特例的deletion allowlist；仅备cutover，不删历史/frozen。
- [x] 若需改DSL/IDL/generated/C ABI/Runtime/OFSTD，撤销`MODULES_GREEN`及受影响上游receipt并返Plan0037/0036，禁局部绕行。
- [x] `MODULES_GREEN`、deletion allowlist、vectors及closure交Plan0038；本计划禁建final、禁full/profile/package/release和breaking cutover。

### verificationBoundary [验证边界]

历史勾选仅记旧批次；当前356行/SHA256Context未闭合。本计划限case table focused、一次aggregate readback、closure check-only；CI/profile/pack/materialize/offline/release/audit最终证据归Plan0038，禁逐profile全流程。

## timeline [里程碑]
> 要求：以表格列出关键里程碑：阶段 | 目标 | 预计时间 | 交付物。

| 阶段 | 目标 | 前置 | 交付物 |
|---|---|---|---|
| A | 消费双 GREEN | Plan0037+Plan0036 | 68/11/1及全部type/resource readback |
| B | 单一模块 RED corpus | A | 原因正确的三lane case table |
| C | 三模块 Core批量实现 | B | crypto/filesystem/logger唯一Core接线 |
| D | 单批focused+profile closure | C | module aggregate GREEN、四profile配置闭合 |
| E | `MODULES_GREEN` | D | 同digest receipt与deletion allowlist交Plan0038 |

只有 Batch C 的三个 `cpp/core/<module>` lane MAY并行；A/B/D/E必须串行。任一lane完成不提升其他lane、`MODULES_GREEN`或release状态。

## risks [风险]
> 要求：说明可能阻碍方案执行的风险与缓解策略。

| 风险 | 缓解 | 停止条件 |
|---|---|---|
| 模块复制公共规则 | 只消费 Plan0037/0036 的冻结投影 | 出现第二 registry/Generator/façade/codec 即停止 |
| 按目录过度拆 unit | 先做 resource/provider owner graph | 需要跨 unit/WASM handle 即停止 |
| Hash surface重新膨胀 | bytes-only one-shot；仅RFC-0025 SHA256Context例外 | file Provider或其他算法Stream/update/finalize即停止 |
| crypto 分类变成算法扩张 | 只迁移 inventory 中现有能力 | 无 accepted RFC/向量/后端的算法不得进入 |
| Commons 参考变成复制 | 只借鉴职责，禁止复制 Client/bridge/实现 | 出现跨仓运行时依赖或双实现即停止 |
| filesystem拆分破坏provider/grant | 复用既有provider/URI/permission characterization | required matrix/vector回归或跨unit handle即停止 |
| Logger与Runtime sink混层 | portable LogRecord与`ofsn_log_emit`分别readback | opaque bytes、critical=4、Handler/Sink/Formatter进入public面 |
| 68/11/1或类型漏项 | 逐declaration rowId与DSL/IDL count/readback | unmapped/ambiguous/manual或计数不一致 |
| 模块实现反向修改契约 | Core lane只改`cpp/core`/vectors | DSL/Schema/Generator/C ABI变化即撤销上游receipt |
| 逐算法/模块重复全流程 | lane末尾focused，final统一交Plan0038 | 按class/module启动profile/full/package/release |
| logger profile被fallback掩盖 | explicit profile closure fail-fast | logger缺失或映射为filesystem/crypto |

### rollbackStrategy [回退策略]

模块 Core lane在cutover前按独立批次反向提交自身变更；不得用`git reset --hard`/`checkout --`覆盖协作者状态。本计划不执行cutover；若需要契约变化，撤销MODULES_GREEN并返回Plan0037/0036，禁止临时恢复alias/fallback或v1/v2混合façade。

### stopConditions [全局停止条件]

- `CONTRACT_GREEN`、`OFSTD_GREEN`、active SSOT或唯一major任一未闭合/失效。
- 新增未批准模块依赖边、Runtime/PAL public surface、跨 unit resource/handle 或跨 WASM pointer。
- 需要手写 SDK、module/目录 special case、第二 registry/lowerer/Core 才能继续。
- 68/11/1 methods或任一type/container/resource declaration未映射，或canonical digest maps/aggregate digests/generationRunId不一致。
- `OFSTD_GREEN` 前开始模块 Core；模块实现期间修改 DSL/Schema/Generator/C ABI；按 class/module 重复完整流程。
- crypto constant-time/known-answer/misuse、filesystem permission/provider、logger redaction/concurrency 任一 required RED 原因错误或未转 GREEN。
- 模块focused/aggregate/profile closure required evidence失败或环境阻塞。
- dirty overlap、Junction/link owner 不明或删除集合超出 v2 active surface。

## structuredRules [约束规则]
> 要求：以 policy/<id> 单行条目描述方案约束。每行格式必须为：- policy/<id>: <约束描述>; bind=feature/<id>[,feature/<id>...]。<id> 使用小写字母、数字和连字符；约束描述必须可人工检查或测试验证；bind 指向受该约束影响的 feature 条目，多个 feature 用逗号分隔。

### implementationRules [实施规则]

- policy/dual-green-gate: 未取得同digest且未失效的CONTRACT_GREEN与OFSTD_GREEN前，独立模块Core implementation MUST blocked; bind=feature/receipt-readback,feature/module-core-wave
- policy/frozen-surface-consumer: 三模块Core MUST只消费Plan0037冻结的C++/C ABI/SDK skeleton，契约变化 MUST撤销上下游receipt并返回Plan0037; bind=feature/receipt-readback,feature/module-core-wave
- policy/single-generated-surface: 三模块C/C++/TS/JS/WASM MUST来自同一DSL/IDL/Generator，禁止模块专用registry/lowerer/façade/codec; bind=feature/receipt-readback,feature/module-focused
- policy/unit-owner-before-directory: 物理unit MUST由resource/provider/context/WASM owner决定，SDK owner MUST由职责决定，禁止按目录强拆跨unit handle; bind=feature/crypto-v2,feature/filesystem-v2
- policy/crypto-responsibility-split: crypto 68行 MUST按hash/mac/kdf/symmetric/asymmetric/key/utils映射，randomBytes MUST取消crypto owner并复用ofsn_random_bytes，禁止Crypto God Class和encrypt/decrypt alias; bind=feature/migration-matrix,feature/crypto-v2,feature/deletion-allowlist
- policy/hash-bytes-one-shot: hash MUST保留bytes-only one-shot与共享validation/dispatch；仅RFC-0025允许SHA256Context bytes resource，destroy仅Native ABI；禁file Provider/其他算法Stream/跨模块resource; bind=feature/crypto-v2,feature/module-focused
- policy/no-module-full-loop: class/module lane只MAY在批量实现后运行focused，generate/profile/full/package/release MUST只由Plan0038 final candidate执行; bind=feature/module-focused,feature/module-green
- policy/module-case-allocation: 三模块 MUST只执行case-allocation分配给各module与modules-aggregate的development caseId且每case一次，下游只readback，final仅按finalPolicy统一复验; bind=feature/module-focused,feature/module-green

### moduleAndHandoffRules [模块与交接规则]

- policy/crypto-security-complete: crypto key/nonce/tag/salt/iteration/size/RNG/permission/constant-time/zeroization/misuse MUST有共享正负证据; bind=feature/crypto-v2,feature/module-focused
- policy/filesystem-owner-split: filesystem MUST生成File/Directory/Metadata/Path owner，Path.remove MUST使用filesystem.delete且仅删除file/empty-directory，物理unit不得拆出跨unit handle; bind=feature/filesystem-v2,feature/deletion-allowlist
- policy/logger-structured-surface: logger MUST仅公开Logger.write(LogRecord)及LogLevel/LogRecord values，runtime ofsn_log_emit分层保留，禁止opaque bytes/critical=4/Handler/Sink/Formatter; bind=feature/logger-v2,feature/deletion-allowlist
- policy/profile-closure: crypto/filesystem/logger MUST各有显式build/pack/materialize/release配置且logger不得fallback，真实交付只由Plan0038执行; bind=feature/profile-closure,feature/module-green
- policy/commons-reference-only: Commons Crypto MUST只作为职责参考，Client/bridge/实现MUST NOT复制或形成跨仓运行时依赖; bind=feature/crypto-v2
- policy/modules-green-handoff: 本Plan MUST只交付MODULES_GREEN与deletion allowlist，breaking cutover/full/release MUST由Plan0038执行; bind=feature/deletion-allowlist,feature/module-green

## featureList [功能清单]
> 要求：以 feature/<id> 单行条目罗列本方案的可交付物。每行格式必须为：- feature/<id>: <done|partial|pending|blocked>: <描述>; type=<doc|code|config>; files=<路径>[,<路径>]; tests=<路径>[,<路径>]。<id> 使用小写字母、数字和连字符；done 表示已完成，partial 表示部分完成，pending 表示待实施，blocked 表示被阻塞；files 和 tests 使用仓库相对路径，多个路径用逗号分隔。

### plannedFeatures [计划功能]

- feature/receipt-readback: partial: 历史双GREEN、65/11/1、四case/anchor235闭合；当前356/SHA256Context无新审批/readback; type=code; files=reports/migrations/v2,ofsl/idl,cpp/c_api; tests=tests/migration/v2,tests/ofstd
- feature/migration-matrix: done: 历史68→65 active+3迁移、filesystem11、logger1及新增value由Spec0002 readback闭合; type=doc; files=docs/_cross-module/plan/0003-independent-modules-v2-0-0-breaking-upgrade-plan.md,docs/root/spec/0002-ofsl-v2-migration-manifest-and-candidate-protocol.md; tests=tests/migration/v2,tests/ofstd
- feature/module-red-corpus: partial: 历史三模块RED闭合；当前356/SHA256Context增量RED/验收未闭合; type=code; files=tests/crypto,tests/filesystem,tests/logger,cpp/core/crypto; tests=tests/crypto,tests/filesystem,tests/logger
- feature/crypto-v2: partial: 历史65方法、Native/WASM各75向量通过；当前356/SHA256Context未验; type=code; files=cpp/core/crypto; tests=tests/crypto
- feature/filesystem-v2: done: 历史11方法接线，Native44/WASM28向量通过; type=code; files=cpp/core/filesystem/filesystem_core.cpp,cpp/core/filesystem/filesystem_core.h,cpp/core/filesystem/filesystem_generated_core_anchor.cpp,ofsl/idl/filesystem/filesystem.json; tests=tests/filesystem/filesystemV2CoreBinding.test.mjs
- feature/logger-v2: done: 历史Logger.write接线唯一Core/runtime sink，Native/WASM各3向量通过; type=code; files=cpp/core/logger/logger_core.cpp,cpp/core/logger/logger_core.h,cpp/core/logger/logger_generated_core_anchor.cpp,ofsl/idl/logger/logger.json; tests=tests/logger/loggerV2CoreBinding.test.mjs
- feature/module-core-wave: partial: 历史77方法唯一Core；当前356/SHA256Context未验; type=code; files=cpp/core/crypto,cpp/core/filesystem,cpp/core/logger,tests/crypto; tests=tests/crypto,tests/filesystem,tests/logger

### integrationAndHandoffFeatures [集成与交接功能]

- feature/module-focused: partial: 历史三profile、owner9/Generator2/Core4通过(22064ms)；当前356/SHA256Context focused未闭合; type=code; files=tests/crypto,tests/filesystem,tests/logger,tests/modules/v2,reports/migrations/v2,cpp/core/filesystem; tests=tests/modules/v2/run-modules-green.mjs
- feature/profile-closure: done: 既有registry/stage planner显式闭合四profile，logger无fallback; type=config; files=ofsl/registry,scripts/build,scripts/sdk,scripts/release; tests=tests/release/buildAllFoundationStages.test.mjs,tests/migration/v2/modulesReceiptHandoff.test.mjs
- feature/deletion-allowlist: done: 历史删除清单94 declarations/6 surfaces/15 tokens与readback digest闭合; type=doc; files=reports/migrations/v2,docs/_cross-module/plan/0003-independent-modules-v2-0-0-breaking-upgrade-plan.md; tests=tests/migration/v2/modulesReceiptHandoff.test.mjs
- feature/module-green: partial: 历史MODULES_GREEN/r4满足120秒；当前356/SHA256Context无新Source GREEN; type=code; files=reports/migrations/v2,tests/modules/v2,cpp/core/logger; tests=tests/modules/v2/run-modules-green.mjs,tests/migration/v2/modulesReceiptHandoff.test.mjs

## acceptanceRecords [验收记录]
> 要求：以 test/<id> 单行条目记录验收结论。每行格式必须为：- test/<id>: <pass|fail|pending|blocked>: <验收说明>; covers=policy/<id>[,policy/<id>...]; reviewed=<who>; datetime=<YYYY-MM-DDTHH:mm:ssZ 或 YYYY-MM-DDTHH:mm:ss+HH:mm>。covers 指向本文件中的 policy 条目；reviewed 写验收人或角色；datetime 示例：2026-05-25T10:30:00Z；使用时区偏移时按 +HH:mm 或 -HH:mm 填写。条目必须按 datetime 倒序排列（最近在上），同 datetime 行按出现顺序保留；运行时由 document-rules.acceptance-records-not-descending 校验。

### closeout-batch-f4275b10eeda29ca [本批验收记录]

- test/closeout-f4275b10eeda29ca: pass: verified AcceptanceProofV1; receiptId=sha256:f4275b10eeda29ca03633f7f3b3612be2f0c99c4c2c71bd08ae9bbabf3d3fab1; receiptRef=.openfsn/aiaudit/TrustLoop/AcceptanceCloseoutReceipts/f4275b10eeda29ca03633f7f3b3612be2f0c99c4c2c71bd08ae9bbabf3d3fab1.json; proofHash=sha256:09f2438c9634db87b6b51d2800a5345d7672b9e3e221ab7c21d739b81b08d0ba; proofRef=.openfsn/aiaudit/TrustLoop/AcceptanceProofs/09f2438c9634db87b6b51d2800a5345d7672b9e3e221ab7c21d739b81b08d0ba.json; commandId=ofsl.module-core-regression; commandSpecHash=sha256:016d91e73d2792c63e636ad26a77a2903a4eb5bb4568d22790ee2cc7109c1c65; scope=changed-set; tests=tests/filesystem/filesystemV2CoreBinding.test.mjs,tests/logger/loggerV2CoreBinding.test.mjs; covers=policy/dual-green-gate,policy/frozen-surface-consumer; reviewed=proof-verifier; datetime=2026-10-20T10:49:50.477Z

### previous-acceptance-records [先前验收记录]

- test/source-readback-20261020: fail: 当前356行含SHA256Context新增1类型/4方法；旧351审批未覆盖。receipt模型18项4pass/14fail：9项coverage drift(missing5/add6)，5项旧fixture读final-green；未验整个Plan，不重签旧GREEN; tests=tests/migration/v2/contractReceiptHandoff.test.mjs,tests/migration/v2/ofstdReceiptHandoff.test.mjs,tests/migration/v2/modulesReceiptHandoff.test.mjs; covers=policy/dual-green-gate,policy/frozen-surface-consumer,policy/modules-green-handoff; reviewed=source-closeout-integrator; datetime=2026-10-20T18:00:00+08:00
### currentRecords [当前记录]

- test/modules-green-current: pass: MODULES_GREEN/r4与同run contract r2/OFSTD r3 validator一致；crypto=65/75/75、filesystem=11/44/28、logger=1/3/3，receipt运行集合0 skipped，total=22064ms低于120000ms预算; tests=tests/modules/v2/run-modules-green.mjs,tests/migration/v2/modulesReceiptHandoff.test.mjs,reports/migrations/v2/modules-receipt.json; covers=policy/no-module-full-loop,policy/modules-green-handoff,policy/profile-closure; reviewed=integrator; datetime=2026-08-27T23:16:45+08:00
- test/module-focused-acceptance-current: pass: owner adapter9、Generator定向回归2/文件tests3、Core binding4全部通过；deletion allowlist 94 entries/6 surfaces/15 tokens与profile closure digest实时匹配; tests=tests/crypto,tests/filesystem,tests/logger,tests/framework/adapters/wasm-owner-dispatch.test.mjs,tests/migration/v2/modulesReceiptHandoff.test.mjs; covers=policy/single-generated-surface,policy/module-case-allocation,policy/crypto-security-complete,policy/filesystem-owner-split,policy/logger-structured-surface; reviewed=independent-acceptance; datetime=2026-08-27T23:04:06+08:00
- test/independent-module-preflight-current: pass: 同run CONTRACT_GREEN/r2与OFSTD_GREEN/r3有效；65/11/1 active methods均有唯一运行绑定且NOT_SUPPORTED skeleton=0，四个modules cases已进入15-case唯一graph; tests=tests/migration/v2/contractReceiptHandoff.test.mjs,tests/migration/v2/ofstdReceiptHandoff.test.mjs,tests/migration/v2/independentModuleOperationalContract.test.mjs; covers=policy/dual-green-gate,policy/frozen-surface-consumer,policy/single-generated-surface,policy/module-case-allocation; reviewed=integrator; datetime=2026-08-27T19:48:58+08:00

### historicalRecords [历史记录]

- test/independent-module-preflight: fail: 65/11/1 active methods生成130/22/2个auth/no-auth NOT_SUPPORTED bodies，且case-allocation 11 cases没有四个modules stages；按停止条件返回Plan0037; covers=policy/dual-green-gate,policy/frozen-surface-consumer,policy/single-generated-surface,policy/module-case-allocation; reviewed=integrator; datetime=2026-08-27T15:03:42+08:00
- test/receipt-and-red: pending: 双GREEN与完整declaration readback已恢复，三模块单批RED corpus尚未执行; covers=policy/dual-green-gate,policy/frozen-surface-consumer,policy/single-generated-surface,policy/commons-reference-only; reviewed=pending; datetime=2026-08-23T19:40:00+08:00
- test/module-focused-acceptance: pending: crypto/filesystem/logger批量Core、focused与profile closure尚未实现或验收; covers=policy/unit-owner-before-directory,policy/crypto-responsibility-split,policy/hash-bytes-one-shot,policy/crypto-security-complete,policy/filesystem-owner-split,policy/logger-structured-surface,policy/profile-closure; reviewed=pending; datetime=2026-08-23T19:40:00+08:00
- test/modules-green: pending: 尚未签发MODULES_GREEN或向Plan0038交接deletion allowlist; covers=policy/no-module-full-loop,policy/modules-green-handoff; reviewed=pending; datetime=2026-08-23T19:40:00+08:00

## currentStatus [当前状态]
> 要求：说明当前所处阶段、当前目标和进度摘要，方便读者判断文档时效性。

### stage [阶段]
> 要求：说明文档或事项当前所处阶段。

closeout

### currentGoal [当前目标]
> 要求：说明当前阶段正在达成的目标。

当前命令的可信验收证据已验证并完成收口。

### progressSummary [进度摘要]
> 要求：概述已完成、进行中和待处理的关键状态。

AcceptanceProofV1 已逐项通过 freshness 校验；commandIds=ofsl.module-core-regression。

## versionHistory [版本记录]
> 要求：按时间倒序记录版本号、日期（YYYY-MM-DD）和变更摘要。

- 1.8 | 2026-08-27 | 将治理锚点绑定到Plan0003自有generated Core anchor，并以22.064秒统一门禁重签当前MODULES_GREEN/r4。
- 1.7 | 2026-08-27 | 完成三模块单批实现与14.334秒统一门禁，签发MODULES_GREEN/r4并通过独立技术链验收，交接Plan0038。
- 1.6 | 2026-08-27 | 消费最终CONTRACT_GREEN/r2与OFSTD_GREEN/r3，确认65/11/1绑定和15-case graph，解除Plan0037前置阻塞并恢复Batch B/C。
- 1.5 | 2026-08-27 | live preflight确认65/11/1 active methods缺运行绑定且唯一case graph缺四个modules stages；触发停止条件，阻塞Plan0003并返回Plan0037受保护修复。
- 1.4 | 2026-08-23 | `OFSL-maintainer` 接受 Batch 0 治理输入；保持双 GREEN、机器 readback 与模块技术验收 blocked。
- 1.3 | 2026-08-23 | 固定bytes-only Hash、Foundation CSPRNG复用、Path.remove、LogRecord和profile closure，移除重复final流程并改为MODULES_GREEN交Plan0038。
- 1.2 | 2026-08-23 | 补全68/11/1接口与类型对照，增加random/utils、同候选readback、OFSTD_GREEN前置并禁止逐类/逐模块完整流程。
- 1.1 | 2026-08-23 | 主审补齐模块批次、Commons 参考边界、G2、停止条件、验收矩阵与 PlanV1 结构。
- 1.0 | 2026-08-23 | 建立当前 active 独立 profile 的 2.0.0 breaking upgrade 草案计划。
