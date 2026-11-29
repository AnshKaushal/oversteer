import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import { electrobunViteAliases } from "./.hutch/devkit/api/config/electrobun-vite"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: electrobunViteAliases(resolve(__dirname, ".hutch/devkit")),
  },
  root: "src/mainview",
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "three", test: /node_modules[\\/](.*[\\/])?three[\\/]/ },
            { name: "rapier", test: /node_modules[\\/].*rapier3d/ },
            { name: "net", test: /node_modules[\\/].*trystero/ },
            { name: "ui-vendor", test: /node_modules[\\/].*(gsap|swiper)/ },
            {
              name: "react",
              test: /node_modules[\\/](.*[\\/])?(react|react-dom|scheduler)[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
})
