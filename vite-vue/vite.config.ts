import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig({
  base: '/sso/vue/',
  plugins: [vue()],
  server: {
    port: 5174,
    strictPort: true,
  },
})
