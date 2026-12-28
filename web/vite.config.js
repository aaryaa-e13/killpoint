import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
// Relative addresses: the page works under any path, GitHub Pages included.
export default defineConfig({ base: './', plugins: [react()] });
