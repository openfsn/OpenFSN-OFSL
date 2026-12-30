# OFSTD Fresh Offline Consumer

该项目由 OFSL 的 `export-offline-smoke.mjs --module ofstd` 导出到 `temp/**`，只消费 active OFSTD TS/WASM tgz、consumer manifest 和 C/C++ Native 交付资产。

```powershell
npm install --offline --no-audit --no-fund --ignore-scripts --cache ./.npm-cache --userconfig ./.npmrc --registry http://127.0.0.1:9/
npm run acceptance
```

验收覆盖：

- 安装 runtime、consumer-kit、OFSTD 聚合包和全部 active unit tgz；
- 校验 consumer/native manifest、版本、SHA-256、相对路径和 active/frozen 边界；
- 从已安装 tgz 加载 Foundation 与全部 active unit 的 WASM SDK；
- 用交付目录中的 C ABI header、C++ header/import library 和 DLL 编译、运行 Native smoke。
