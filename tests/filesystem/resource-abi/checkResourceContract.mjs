import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { buildCAbiGlueBody, buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const artifactRoot = process.env.OFSL_GENERATED_ROOT
  ? resolve(repoRoot, process.env.OFSL_GENERATED_ROOT)
  : repoRoot;
const readArtifact = (relativePath) => readFile(join(artifactRoot, relativePath), 'utf8');
const lifecycleEmitterSource = await readFile(new URL('../../../scripts/generator/lib/emit-context-resource-lifecycle.mjs', import.meta.url), 'utf8');

// 同时锁定 IDL、稳定 C ABI 与公开 SDK，防止资源句柄在任一生成层退化为整数。
const idl = JSON.parse(await readFile(new URL('../../../ofsl/idl/filesystem_io/filesystem_io.json', import.meta.url), 'utf8'));
const resource = idl.types?.FileHandleRef;
assert.equal(resource?.kind, 'resource');
assert.deepEqual(resource?.lifecycle, { create: 'open', destroy: 'close', ownerCleanup: 'ownerCleanup' });

const functions = idl.services?.FilesystemIo?.functions ?? {};
assert.equal(functions.open?.returns?.type, 'FileHandleRef');
assert.equal(functions.read?.params?.[0]?.type?.type, 'FileHandleRef');
assert.equal(functions.close?.params?.[0]?.type?.type, 'FileHandleRef');
assert.equal(functions.read?.params?.length, 2);
assert.equal(functions.close?.params?.length, 1);

const header = await readArtifact('cpp/c_api/ofsn_filesystem_io.h');
const glue = await readArtifact('dist/cpp/filesystem_io/filesystem_io_c_api.cpp');
assert.match(header, /typedef struct ofsn_filesystem_io_file_handle_ref ofsn_filesystem_io_file_handle_ref_t;/);
assert.match(header, /ofsn_filesystem_io_file_handle_ref_create\([^;]+\*\* out_handle\);/);
assert.match(header, /ofsn_filesystem_io_file_handle_ref_destroy\([^;]+\* handle\);/);
assert.doesNotMatch(header, /ofsn_filesystem_io_(?:open|close)(?:_with_auth)?\([^;]*(?:uint64_t|open|close)/);
assert.doesNotMatch(header, /legacyResourceCompat|inline ofsn_filesystem/);
assert.match(glue, /handle->destroyed/);
assert.match(glue, /delete handle->payload/);
assert.match(glue, /return OFSN_ERR_NOT_INITIALIZED/);
assert.match(glue, /struct resource_envelope/);
assert.match(glue, /resource_registry_head/);
assert.match(glue, /resource_registry_tail/);
assert.match(glue, /handle->envelope/);
assert.doesNotMatch(glue, /file_handle_ref_resource_(?:head|tail|tombstone)/);
assert.match(glue, /envelope->close_payload = \[\]\(ofsn_filesystem_io_t\* owner, std::uint64_t\* live_payload\) noexcept -> ofsn_status_t/);
assert.match(glue, /owner->core\.close\(\*live_payload\)/);
assert.match(glue, /const ofsn_status_t close_status = envelope->close_payload\(ctx, envelope->payload\)/);
assert.match(glue, /if \(close_status != OFSN_OK\) return close_status/);
assert.match(glue, /envelope->state != resource_envelope_state::active/);
assert.match(glue, /envelope->dependent_count != 0\) return OFSN_ERR_BUSY/);
assert.match(glue, /std::make_unique/);
assert.match(glue, /const ofsn_status_t ofsl_lifecycle_rollback_status = ofsl_lifecycle_envelope->close_payload\(ctx, ofsl_lifecycle_envelope->payload\)/);
assert.match(glue, /if \(ofsl_lifecycle_rollback_status != OFSN_OK\) \{[\s\S]*?ofsl_lifecycle_publish\(ofsl_lifecycle_envelope\.get\(\)\)/);
assert.doesNotMatch(glue, /ctx->core\.close\(ofsl_lifecycle_token\)/);
const ownerDestroyBody = glue.match(
  /ofsn_filesystem_io_destroy\(ofsn_filesystem_io_t\* ctx\) \{([\s\S]*?)ofsn_status_t ofsn_filesystem_io_file_handle_ref_create_/,
)?.[1] ?? '';
assert.equal(
  (ownerDestroyBody.match(/envelope->close_payload\(ctx, envelope->payload\)/g) ?? []).length,
  1,
  'owner-first cleanup must call Core close exactly once per active resource',
);
assert.match(ownerDestroyBody, /while \(ctx->resource_registry_tail != nullptr\)/);
assert.match(ownerDestroyBody, /ctx->resource_registry_tail = envelope->previous/);
assert.match(ownerDestroyBody, /resource_cleanup_status == OFSN_OK && close_status != OFSN_OK/);

const tsSdk = await readArtifact('dist/ts/filesystem_io/FilesystemIo.ts');
assert.match(tsSdk, /class FileHandleRef/);
assert.doesNotMatch(tsSdk.match(/export class FileHandleRef \{([\s\S]*?)\n\}/)?.[1] ?? '', /bigint/);

const cppSdkHeader = await readArtifact('dist/cpp_sdk/filesystem_io/FilesystemIo.hpp');
assert.match(cppSdkHeader, /class FileHandleRef/);
assert.match(cppSdkHeader, /FileHandleRef\(FileHandleRef&&/);
assert.doesNotMatch(cppSdkHeader.match(/class FileHandleRef \{([\s\S]*?)\n\};/)?.[1] ?? '', /uint64_t|bigint/);

const multiResourceIdl = structuredClone(idl);
multiResourceIdl.types.SecondHandle = {
  kind: 'resource',
  lifecycle: { create: 'openSecond', destroy: 'closeSecond' },
};
multiResourceIdl.services.FilesystemIo.functions.openSecond = {
  params: [],
  returns: { type: 'SecondHandle' },
};
multiResourceIdl.services.FilesystemIo.functions.closeSecond = {
  params: [{ name: 'handle', type: { type: 'SecondHandle' } }],
  returns: { type: 'void' },
};
const failures = [];
const context = buildEmitContext({
  idl: multiResourceIdl,
  requestedModuleName: 'filesystem_io',
  sdkSurface: 'FilesystemIo',
  deliveryProfile: 'test_fixture',
}, failures);
assert.deepEqual(failures, []);
assert.equal(context.resourceModels.length, 2);
assert.equal(
  (context.resourceCppGlueRegistryMembers.match(/resource_registry_head/g) ?? []).length,
  1,
  '多 resource 类型必须共享唯一 registry head',
);
assert.equal(
  (context.resourceCppGlueRegistryMembers.match(/resource_registry_tail/g) ?? []).length,
  1,
  '多 resource 类型必须共享唯一 registry tail',
);
for (const resource of context.resourceModels) {
  assert.equal('registryMember' in resource, false);
  assert.equal('tombstoneRegistryMember' in resource, false);
  const destroyFunction = context.functions.find((fn) => fn.name === resource.lifecycle.destroy);
  const destroyGlue = buildCAbiGlueBody({
    fn: destroyFunction,
    cAbi: destroyFunction.cAbi,
    context,
  });
  assert.match(destroyGlue, /auto\* envelope = .*->envelope/);
  assert.match(destroyGlue, /envelope->state != resource_envelope_state::active/);
  assert.match(destroyGlue, /envelope->dependent_count != 0\) return OFSN_ERR_BUSY/);
  assert.match(destroyGlue, /if \(close_status != OFSN_OK\) return close_status/);
  assert.match(destroyGlue, /envelope->state = resource_envelope_state::tombstone/);
}
assert.equal(
  (context.resourceDestroyCleanup.match(/while \(ctx->resource_registry_tail != nullptr\)/g) ?? []).length,
  1,
  'generated owner cleanup must walk one shared registry exactly once',
);
assert.match(context.resourceDestroyCleanup, /envelope->close_payload\(ctx, envelope->payload\)/);
assert.match(context.resourceDestroyCleanup, /envelope->destroy_wrapper\(envelope->wrapper\)/);
assert.match(lifecycleEmitterSource, /struct resource_envelope/);
assert.match(lifecycleEmitterSource, /resource_envelope\* resource_registry_head = nullptr/);
assert.match(lifecycleEmitterSource, /resource_envelope\* resource_registry_tail = nullptr/);
assert.match(lifecycleEmitterSource, /std::size_t dependent_count = 0/);
assert.doesNotMatch(lifecycleEmitterSource, /tombstoneRegistryMember|registryMember/);

console.log('filesystem resource contract RED/GREEN: passed');
