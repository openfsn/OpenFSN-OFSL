// 复用严格版本校验，并判定 OFSL 支持的精确、波浪号和插入号范围。
import { isStrictSemVer } from '@openfsn/package-config/internal';

export { isStrictSemVer };

export function isSupportedSemVerRange(value) {
  return typeof value === 'string' && isStrictSemVer(value.replace(/^[~^]/u, ''));
}

export function satisfiesSemVerRange(version, versionRange) {
  if (!isStrictSemVer(version) || !isSupportedSemVerRange(versionRange)) return false;
  const operator = /^[~^]/u.test(versionRange) ? versionRange[0] : '';
  const minimum = parseVersion(versionRange.slice(operator.length));
  const actual = parseVersion(version);
  if (!operator) return compareVersion(actual, minimum) === 0;
  if (compareVersion(actual, minimum) < 0) return false;
  if (actual.prerelease.length > 0
    && (minimum.prerelease.length === 0 || compareCore(actual, minimum) !== 0)) return false;
  return compareVersion(actual, rangeUpperBound(minimum, operator)) < 0;
}

function parseVersion(version) {
  const withoutBuild = version.split('+', 1)[0];
  const separator = withoutBuild.indexOf('-');
  const core = separator < 0 ? withoutBuild : withoutBuild.slice(0, separator);
  return { core: core.split('.'), prerelease: separator < 0 ? [] : withoutBuild.slice(separator + 1).split('.') };
}

function compareVersion(left, right) {
  const coreOrder = compareCore(left, right);
  if (coreOrder !== 0) return coreOrder;
  if (left.prerelease.length === 0 || right.prerelease.length === 0) {
    return left.prerelease.length === right.prerelease.length ? 0 : left.prerelease.length === 0 ? 1 : -1;
  }
  for (let index = 0; index < Math.min(left.prerelease.length, right.prerelease.length); index += 1) {
    const leftPart = left.prerelease[index];
    const rightPart = right.prerelease[index];
    if (leftPart === rightPart) continue;
    const leftNumeric = /^\d+$/u.test(leftPart);
    const rightNumeric = /^\d+$/u.test(rightPart);
    if (leftNumeric && rightNumeric) return compareNumeric(leftPart, rightPart);
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    return leftPart < rightPart ? -1 : 1;
  }
  return Math.sign(left.prerelease.length - right.prerelease.length);
}

function compareCore(left, right) {
  for (let index = 0; index < 3; index += 1) {
    const order = compareNumeric(left.core[index], right.core[index]);
    if (order !== 0) return order;
  }
  return 0;
}

function compareNumeric(left, right) {
  return left.length === right.length
    ? left === right ? 0 : left < right ? -1 : 1
    : left.length < right.length ? -1 : 1;
}

function rangeUpperBound(minimum, operator) {
  const [major, minor, patch] = minimum.core.map(BigInt);
  if (operator === '~') return parseVersion(`${major}.${minor + 1n}.0`);
  if (major > 0n) return parseVersion(`${major + 1n}.0.0`);
  if (minor > 0n) return parseVersion(`0.${minor + 1n}.0`);
  return parseVersion(`0.0.${patch + 1n}`);
}
