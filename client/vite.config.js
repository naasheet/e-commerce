import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ command, mode }) => {
  // Read PORT from the server's env so the dev proxy follows it. Not done for builds: loadEnv
  // would also pick up NODE_ENV=development from that file and produce a development bundle.
  const serverDir = fileURLToPath(new URL('../server', import.meta.url));
  const { PORT = '4000' } = command === 'serve' ? loadEnv(mode, serverDir, 'PORT') : {};
  const target = `http://localhost:${PORT}`;

  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': { target },
        '/socket.io': { target, ws: true },
      },
    },
  };
});
