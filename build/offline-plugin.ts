import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { Plugin } from "vite";

/** 构建结束时把产物清单写入 sw.js，首次联网打开后即可完整离线运行。 */
export function offlinePlugin(): Plugin {
  return {
    name: "offline-service-worker",
    apply: "build",
    enforce: "post",
    transformIndexHtml: {
      order: "post",
      // 托管平台只识别根路径写法的分享图并补全域名，相对路径会失效。
      handler: (html) => html.replace('content="./og.jpg"', 'content="/og.jpg"'),
    },
    generateBundle(_, bundle) {
      const publicFiles = readdirSync("public").filter((f) => f !== "og.jpg");
      const files = [...new Set([...Object.keys(bundle), "index.html", ...publicFiles])].sort();
      const hash = createHash("sha256").update(readFileSync("index.html"));
      for (const f of publicFiles) hash.update(readFileSync(`public/${f}`));
      for (const f of Object.keys(bundle).sort()) {
        const item = bundle[f];
        hash.update(f).update(item.type === "chunk" ? item.code : item.source);
      }
      const source = readFileSync("build/sw.template.js", "utf8")
        .replace("__VERSION__", hash.digest("hex").slice(0, 12))
        .replace("__ASSETS__", JSON.stringify(files.map((f) => `./${f}`)));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}
