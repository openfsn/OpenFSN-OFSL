// 在真实 Browser 中验证 managed File.readAsync 返回值可按值交给 Config.replace。
export async function runConfigFilesystemConsumer(input) {
  const runtime = await import('@openfsn/ofsl-runtime');
  const configUrl = new URL('/__sdk/config/' + input.configModuleFile, location.origin);
  const { Config } = await import(configUrl);
  const { File } = await import('@openfsn/ofsl-filesystem');
  let filesystemWasm;
  let overLimitBytes;
  let authority;
  let seedSession;
  let allowedSession;
  let config;
  let configWasm;
  let result;
  let failure;

  try {
    filesystemWasm = await runtime.loadOfslWasm('filesystem', {
      moduleUrl: new URL('/__sdk/filesystem/' + input.filesystemWasmFile, location.origin),
    });
    const { materializeInput } = await import(new URL(
      '/tests/modules/config/' + input.materializerFile,
      location.origin,
    ));
    if (typeof materializeInput !== 'function') throw new Error('Config inputMaterializer 未导出 materializeInput');
    const overLimitInput = materializeInput({
      moduleName: 'config',
      vector: input.overLimitVector,
      step: input.overLimitStep,
      method: input.overLimitStep.method,
      methodInfo: {},
      rawInput: input.overLimitStep.input,
    });
    overLimitBytes = overLimitInput.args.request.sources[0].data;
    if (!(overLimitBytes instanceof Uint8Array)) throw new TypeError('Config source fixture 必须物化为 Uint8Array');

    const allowedUri = 'datafile://root/config-allowed.json';
    const deniedUri = 'datafile://root/config-denied.json';
    const encoder = new TextEncoder();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    authority = runtime.createBrowserFilesystemAuthority(filesystemWasm, {
      targetId: 'config-g3-browser',
      limits: { policyPublicationBurst: '4', policyPublicationsPerSecond: '10', ownerRotationBurst: '8' },
      roots: [{ rootId: 'root', resourceDomain: 'filesystem', uriRoot: 'datafile://root' }],
    });
    seedSession = await authority.authorizeFilesystemSession({
      compatibilityId: input.compatibilityId,
      uri: 'datafile://root',
      scopeKind: 'subtree',
      actions: runtime.DEFAULT_BROWSER_FILESYSTEM_ACTIONS,
      sessionId: 'config-g3-seed',
    });
    const deniedPayload = encoder.encode('{"settings":{"origin":"outside-scope"}}');
    const deniedWriteBytes = await File.writeAsync(seedSession.context, seedSession.owner, {
      uri: deniedUri, offset: 0n, truncate: true,
    }, deniedPayload);
    await seedSession.destroy();
    seedSession = undefined;

    allowedSession = await authority.authorizeFilesystemSession({
      compatibilityId: input.compatibilityId,
      uri: allowedUri,
      scopeKind: 'exact',
      actions: runtime.DEFAULT_BROWSER_FILESYSTEM_ACTIONS,
      sessionId: 'config-g3-allowed',
    });
    config = await Config.create();
    configWasm = config.wasm;

    const allowedText = input.allowedJson;
    const allowedPayload = encoder.encode(allowedText);
    const allowedWriteBytes = await File.writeAsync(allowedSession.context, allowedSession.owner, {
      uri: allowedUri, offset: 0n, truncate: true,
    }, allowedPayload);
    const allowedRead = await File.readAsync(allowedSession.context, allowedSession.owner, {
      uri: allowedUri, offset: 0n, length: BigInt(allowedPayload.byteLength),
    });
    await config.replace({ sources: [{ name: 'managed-file', data: allowedRead }] });
    const allowedValue = await config.getString('settings.origin');

    let deniedError = null;
    let deniedReplaceInvoked = false;
    try {
      const deniedRead = await File.readAsync(allowedSession.context, allowedSession.owner, {
        uri: deniedUri, offset: 0n, length: BigInt(deniedPayload.byteLength),
      });
      deniedReplaceInvoked = true;
      await config.replace({ sources: [{ name: 'outside-scope-file', data: deniedRead }] });
    } catch (error) {
      deniedError = { code: error?.code ?? null, name: error?.name ?? 'Error' };
    }
    const valueAfterDeniedRead = await config.getString('settings.origin');

    const malformedBytes = encoder.encode(input.malformedUtf8);
    await File.writeAsync(allowedSession.context, allowedSession.owner, {
      uri: allowedUri, offset: 0n, truncate: true,
    }, malformedBytes);
    const malformedRead = await File.readAsync(allowedSession.context, allowedSession.owner, {
      uri: allowedUri, offset: 0n, length: BigInt(malformedBytes.byteLength),
    });
    let malformedReplaceError = null;
    try {
      await config.replace({ sources: [{ name: 'malformed-file', data: malformedRead }] });
    } catch (error) {
      malformedReplaceError = { code: error?.code ?? null, name: error?.name ?? 'Error' };
    }
    const valueAfterMalformedReplace = await config.getString('settings.origin');

    await File.writeAsync(allowedSession.context, allowedSession.owner, {
      uri: allowedUri, offset: 0n, truncate: true,
    }, overLimitBytes);
    const maxReadBytes = 1024 * 1024;
    const overLimitHead = await File.readAsync(allowedSession.context, allowedSession.owner, {
      uri: allowedUri, offset: 0n, length: BigInt(maxReadBytes),
    });
    const overLimitTail = await File.readAsync(allowedSession.context, allowedSession.owner, {
      uri: allowedUri, offset: BigInt(maxReadBytes), length: 1n,
    });
    if (overLimitHead.byteLength !== maxReadBytes || overLimitTail.byteLength !== 1) {
      throw new Error('受管 File 分块读取未返回完整的 1 MiB + 1 字节输入');
    }
    const overLimitRead = new Uint8Array(overLimitHead.byteLength + overLimitTail.byteLength);
    overLimitRead.set(overLimitHead);
    overLimitRead.set(overLimitTail, overLimitHead.byteLength);
    let overLimitReplaceError = null;
    try {
      await config.replace({ sources: [{ name: 'oversized-file', data: overLimitRead }] });
    } catch (error) {
      overLimitReplaceError = { code: error?.code ?? null, name: error?.name ?? 'Error' };
    }
    const valueAfterOverLimitReplace = await config.getString('settings.origin');

    result = {
      compatibilityId: input.compatibilityId,
      deniedSeedBytes: deniedWriteBytes.toString(),
      allowedFile: {
        writtenBytes: allowedWriteBytes.toString(),
        readBytes: allowedRead.byteLength,
        readText: decoder.decode(allowedRead),
        configValue: allowedValue,
      },
      deniedRead: deniedError,
      deniedReplaceInvoked,
      valueAfterDeniedRead,
      malformedReadBytes: malformedRead.byteLength,
      malformedReplace: malformedReplaceError,
      valueAfterMalformedReplace,
      overLimitSourceBytes: overLimitBytes.byteLength,
      overLimitReadChunks: [overLimitHead.byteLength, overLimitTail.byteLength],
      overLimitReadBytes: overLimitRead.byteLength,
      overLimitReplace: overLimitReplaceError,
      valueAfterOverLimitReplace,
    };
  } catch (error) {
    failure = error;
  }

  const cleanupErrors = [];
  for (const [label, cleanup] of [
    ['Config resource', async () => { if (config) await config.dispose(); }],
    ['Config WASM', async () => { if (configWasm) await configWasm.teardown(); }],
    ['allowed Filesystem session', async () => { if (allowedSession) await allowedSession.destroy(); }],
    ['seed Filesystem session', async () => { if (seedSession) await seedSession.destroy(); }],
    ['Filesystem authority', async () => { if (authority) authority.shutdown(); }],
    ['Filesystem WASM', async () => { if (filesystemWasm) await filesystemWasm.teardown(); }],
  ]) {
    try {
      await cleanup();
    } catch (error) {
      cleanupErrors.push(label + ': ' + (error?.message ?? String(error)));
    }
  }
  if (failure && cleanupErrors.length > 0) {
    throw new AggregateError([failure, ...cleanupErrors],
      'Browser G3 主体操作与资源清理均失败：' + cleanupErrors.join('；'), { cause: failure });
  }
  if (failure) throw failure;
  if (cleanupErrors.length > 0) throw new Error('Browser 资源清理失败：' + cleanupErrors.join('；'));
  result.cleanup = {
    configDisposed: true,
    sessionsDestroyed: true,
    authorityShutdown: true,
    wasmTeardown: true,
  };
  return result;
}
