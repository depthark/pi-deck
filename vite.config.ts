import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const server = "http://127.0.0.1:4317";

export default defineConfig({
	root: "src/web",
	publicDir: "../../public",
	plugins: [react(), tailwindcss()],
	build: {
		outDir: "../../dist/web",
		emptyOutDir: true,
		target: "es2022",
		sourcemap: false,
		chunkSizeWarningLimit: 600,
		rollupOptions: {
			output: {
				manualChunks: { react: ["react", "react-dom"], markdown: ["marked", "dompurify"] },
			},
		},
	},
	server: {
		port: 5173,
		strictPort: true,
		proxy: {
			"/api": { target: server, changeOrigin: false },
			"/ws": { target: server.replace("http", "ws"), ws: true },
		},
	},
});
