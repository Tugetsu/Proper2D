import { defineConfig } from 'vite';

export default defineConfig({
    base: './', // Relative asset paths: dist/ works from any folder and from the desktop shell
    build: {
        target: 'es2022',
        sourcemap: true,
    },
    optimizeDeps: {
        // The scan does not read jsxImportSource of tsconfig.json for files with import.meta.glob
        rolldownOptions: { transform: { jsx: { runtime: 'automatic', importSource: 'preact' } } },
    },
    server: {
        port: 5173,
    },
});
