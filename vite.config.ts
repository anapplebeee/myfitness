import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

/**
 * 只读取本次 Rollup 产物：dist 会保留旧哈希文件，遍历目录会把已下线的版本一起打包。
 * 包含懒加载视图的 JS 和 CSS；动作示意图按需缓存，不让 100 多张图片阻塞首次安装。
 */
function offlineShell(): Plugin {
  return {
    name: 'myfit-offline-shell',
    apply: 'build',
    enforce: 'post',
    writeBundle({ dir }, bundle) {
      if (!dir) this.error('缺少 PWA 构建目录');
      // Vite 最后还会改写动态 import 的依赖；必须对实际落盘的字节计算摘要。
      const files: Record<string, string> = {};
      const integrity = (data: Uint8Array) =>
        'sha256-' + createHash('sha256').update(data).digest('base64');
      for (const file of Object.keys(bundle).sort()) {
        if (file !== 'index.html' && !/^assets\/.*\.(js|css)$/.test(file)) continue;
        files[file] = integrity(readFileSync(join(dir, file)));
      }
      if (!files['index.html']) this.error('缺少 PWA 外壳 index.html');
      const icons = readdirSync('public/icons').filter((name) => name.endsWith('.png')).sort();
      for (const file of ['manifest.webmanifest', ...icons.map((name) => 'icons/' + name)]) {
        files[file] = integrity(readFileSync(join(dir, file)));
      }
      const worker = readFileSync('scripts/pwa-worker.js', 'utf8');
      const manifest = JSON.stringify(files);
      const version = createHash('sha256').update(worker).update(manifest).digest('hex').slice(0, 20);
      writeFileSync(join(dir, 'sw.js'), `const VERSION = '${version}';\nconst PRECACHE = ${manifest};\n${worker}`);
    },
  };
}

export default defineConfig({
  plugins: [vue(), offlineShell()],
  build: {
    target: 'es2022',
    sourcemap: false,
    outDir: 'dist',
    /*
     * 不自动清空 outDir。
     *
     * 环境的批量删除保护会在一次删除超过 50 个文件时拦截构建，
     * 而 dist/assets 有 80+ 个带哈希的产物。改为覆盖同名文件、
     * 保留旧哈希文件；Android 构建会输出到独立的 dist-build-* 目录，
     * 不受这里的残留影响。
     */
    emptyOutDir: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/vue') || id.includes('node_modules/@vue')) return 'vendor-vue';
          if (id.includes('node_modules/@capacitor')) return 'vendor-capacitor';
          if (id.includes('/src/content/packs/') || id.includes('/src/content/foods')) return 'content-data';
        },
      },
    },
  },
  test: {
    environment: 'node',
    environmentMatchGlobs: [
      ['src/components/**/*.test.ts', 'happy-dom'],
      ['src/views/**/*.test.ts', 'happy-dom'],
    ],
    include: ['src/**/*.test.ts'],
    /*
     * 串行执行测试文件。
     *
     * 并行 worker 会同时写同一个 SSR 转换缓存文件（.tmp/<id>/ssr/<hash>），
     * Windows 上偶发 EPERM 共享冲突，表现为"全部用例通过但 Errors 1"，
     * 卡住发布门禁。用例量不大，串行的代价远小于门禁不稳。
     */
    fileParallelism: false,
  },
});
