// Build a single self-contained HTML file: dist/pcad.html
// The planegcs WASM binary is embedded as base64.

import * as esbuild from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const res = await esbuild.build({
    entryPoints: ['src/main.js'],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2020',
    minify: process.argv.includes('--minify'),
    write: false,
    external: ['node:*'],
    logLevel: 'warning',
});

let js = res.outputFiles[0].text;
js = js.replace(/<\/script/gi, '<\\/script');
const css = readFileSync('src/style.css', 'utf8');
const wasm = readFileSync('node_modules/@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm').toString('base64');
let html = readFileSync('src/index.html', 'utf8');
html = html.replace('/*STYLE*/', () => css);
html = html.replace('<!--WASM-->', () => '<script type="application/octet-stream" id="planegcs-wasm">' + wasm + '</script>');
html = html.replace('/*SCRIPT*/', () => js);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/pcad.html', html);
console.log('dist/pcad.html', (html.length / 1024).toFixed(0), 'KiB');
