#!/usr/bin/env node
// @openfsn/codegen-kit 命令行入口：调用编译后的 dist/index.js。
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  checkGeneratedArtifacts,
  checkRegistryClosure,
  checkTemplateContracts,
  createOfflineSmokeFixture,
  loadJsonFile,
  renderTemplates,
  runCiProfile,
  validateJsonBySchema,
} from '../dist/index.js';

main().catch((error) => {
  console.error(`[openfsn-codegen] ${error.message}`);
  process.exit(1);
});

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  if (!command || command === '--help' || command === '-h' || args.help) {
    printHelp();
    return;
  }
  if (command === 'validate-schema') {
    runValidateSchema(args);
  } else if (command === 'check-registry') {
    runCheckRegistry(args);
  } else if (command === 'check-template-contracts') {
    await runCheckTemplateContracts(args);
  } else if (command === 'render') {
    await runRender(args);
  } else if (command === 'check-artifacts') {
    runCheckArtifacts(args);
  } else if (command === 'ci') {
    runCi(args);
  } else if (command === 'smoke:offline') {
    runSmokeOffline(args);
  } else {
    throw new Error(`unknown command: ${command}`);
  }
}

function runValidateSchema(args) {
  requireArg(args, 'schema');
  requireArg(args, 'data');
  const result = validateJsonBySchema({ schemaPath: args.schema, dataPath: args.data });
  exitByResult(result, `validate-schema checked ${args.data}`);
}

function runCheckRegistry(args) {
  requireArg(args, 'registry');
  requireArg(args, 'modules');
  const result = checkRegistryClosure({
    registryPath: args.registry,
    modulesPath: args.modules,
    adaptersPath: args.adapters,
  });
  exitByResult({ ok: result.ok, errors: result.failures }, `check-registry checked ${result.targetCount} target(s)`);
}

async function runCheckTemplateContracts(args) {
  requireArg(args, 'templates');
  requireArg(args, 'schema-map');
  const result = await checkTemplateContracts({ templateRoot: args.templates, schemaMapPath: args['schema-map'] });
  exitByResult({ ok: result.ok, errors: result.failures }, `check-template-contracts checked ${result.checked} template(s)`);
}

async function runRender(args) {
  requireArg(args, 'templates');
  requireArg(args, 'schema-map');
  requireArg(args, 'context');
  requireArg(args, 'out-dir');
  const artifacts = await renderTemplates({
    templateRoot: args.templates,
    schemaMapPath: args['schema-map'],
    contextPath: args.context,
    outDir: args['out-dir'],
  });
  const writeResult = checkGeneratedArtifacts({ mode: args.check ? 'check' : 'write', plan: artifacts });
  if (!writeResult.ok) {
    exitByResult({ ok: false, errors: writeResult.failures }, 'render failed');
  }
  if (!args.check) {
    const planPath = resolve(args['out-dir'], 'artifact-plan.json');
    writeFileSync(planPath, `${JSON.stringify(artifacts, null, 2)}\n`, 'utf8');
  }
  console.log(`[openfsn-codegen] render ${args.check ? 'checked' : 'wrote'} ${artifacts.length} artifact(s)`);
}

function runCheckArtifacts(args) {
  requireArg(args, 'plan');
  const result = checkGeneratedArtifacts({ planPath: args.plan, mode: 'check' });
  exitByResult({ ok: result.ok, errors: result.failures }, `check-artifacts verified ${result.verified} artifact(s)`);
}

function runCi(args) {
  requireArg(args, 'profile');
  const result = runCiProfile({
    profile: args.profile,
    profilePath: args['profile-file'],
    dryRun: args['dry-run'],
    cwd: process.cwd(),
  });
  exitByResult({ ok: result.ok, errors: result.results.filter((item) => item.status !== 0).map((item) => `${item.name}: failed`) }, `ci profile=${result.profile}`);
}

function runSmokeOffline(args) {
  requireArg(args, 'fixture');
  const descriptor = createOfflineSmokeFixture({
    fixtureDir: args.fixture,
    commands: arrayArg(args.command),
    dryRun: args['dry-run'] ?? true,
    descriptorPath: args['descriptor-path'],
  });
  exitByResult({ ok: descriptor.result.ok, errors: [] }, `smoke:offline fixture=${descriptor.fixtureDir}`);
}

function parseArgs(values) {
  const args = {};
  for (let index = 0; index < values.length; index += 1) {
    const item = values[index];
    if (!item.startsWith('--')) {
      continue;
    }
    const raw = item.slice(2);
    const [key, inlineValue] = raw.split('=', 2);
    const value = inlineValue ?? values[index + 1];
    if (inlineValue === undefined && value && !value.startsWith('--')) {
      index += 1;
    }
    if (inlineValue === undefined && (!value || value.startsWith('--'))) {
      args[key] = true;
    } else if (args[key] === undefined) {
      args[key] = value;
    } else {
      args[key] = [...arrayArg(args[key]), value];
    }
  }
  return args;
}

function arrayArg(value) {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function requireArg(args, key) {
  if (!args[key]) {
    throw new Error(`missing --${key}`);
  }
}

function exitByResult(result, successMessage) {
  if (!result.ok) {
    for (const error of result.errors ?? result.failures ?? []) {
      console.error(`[openfsn-codegen] ${error}`);
    }
    process.exit(1);
  }
  console.log(`[openfsn-codegen] ${successMessage}`);
}

function printHelp() {
  console.log(`openfsn-codegen commands:
  validate-schema --schema <file> --data <file>
  check-registry --registry <file> --modules <file> [--adapters <file>]
  check-template-contracts --templates <dir> --schema-map <file>
  render --templates <dir> --schema-map <file> --context <file> --out-dir <dir> [--check]
  check-artifacts --plan <file>
  ci --profile <name> --profile-file <file>
  smoke:offline --fixture <dir> [--command "node,--version"]`);
}
