import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative asset paths so the production build loads from file:// inside Electron.
export default defineConfig({ base: './', plugins: [react()] });
