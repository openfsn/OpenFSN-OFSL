/**
 * OFSL-FILE: eslint.config.js
 * MODULE: repo-tooling
 * IDL: N/A
 * LAYER: audit-config
 * OFSL-LEGAL-ANCHOR:
 *
 * Minimal ESLint flat config used by AIAudit to confirm lint tooling is configured.
 */

module.exports = [
  {
    ignores: [
      'node_modules/**',
      'scripts/AuditScript/lib/marked/**',
    ],
  },
  {
    files: ['**/*.{js,cjs,mjs}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
    },
  },
];
