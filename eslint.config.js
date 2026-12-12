// ESLint flat config: recommended JS + typescript-eslint type-aware rules.
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default defineConfig(
    { ignores: ['node_modules/', 'dist/', 'dist-test/', 'prototype/', 'coverage/', 'test-results/', 'playwright-report/',
        'src-tauri/'] },
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    {
        languageOptions: {
            parserOptions: {
                projectService: {
                    allowDefaultProject: ['eslint.config.js'],
                },
                tsconfigRootDir: import.meta.dirname,
            },
            globals: { ...globals.browser, ...globals.node },
        },
        rules: {
            '@typescript-eslint/no-explicit-any': 'error',
            '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
            '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_',
                destructuredArrayIgnorePattern: '^_' }],
            '@typescript-eslint/restrict-plus-operands': ['error', { allowNumberAndString: true }],
        },
    },
);
