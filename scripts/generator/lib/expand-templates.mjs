#!/usr/bin/env node
// 基于模块 profile 与 SDK target，生成模板输出对照清单。
import { expandTemplatesForModule } from '../load-sdk-targets.mjs';
import { renderTemplate } from './template-renderer.mjs';

export function expandTemplates({
  moduleName,
  sdkSurface,
  sdkTargetIds,
  deliveryProfile,
  failures = [],
}) {
  return planTemplateArtifacts({
    moduleName,
    sdkSurface,
    sdkTargetIds,
    deliveryProfile,
    failures,
  });
}

export function planTemplateArtifacts({
  moduleName,
  sdkSurface,
  sdkTargetIds,
  deliveryProfile,
  failures = [],
}) {
  return expandTemplatesForModule({
    moduleName,
    sdkSurface,
    sdkTargetIds,
    deliveryProfile,
    failures,
  });
}

export function renderPlannedArtifact(plan, context, failures = [], options = {}) {
  if (!plan || typeof plan.templatePath !== 'string' || plan.templatePath.length === 0) {
    failures.push('invalid planned template artifact');
    return null;
  }
  const renderer = typeof options.renderer === 'function' ? options.renderer : renderTemplate;
  const templateContext = plan.templateContext
    ? { ...context, ...plan.templateContext }
    : context;
  return {
    ...plan,
    text: `${renderer(plan.templatePath, templateContext, failures).trim()}\n`,
  };
}
