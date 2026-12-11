import { defineConfig } from 'vite';

export default defineConfig({
    base: './', // Relative asset paths: dist/ works from any folder and from the desktop shell
    build: {
        target: 'es2022',
        sourcemap: true,
    },
    server: {
        port: 5173,
    },
});
