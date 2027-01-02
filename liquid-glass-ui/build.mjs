import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";

const { outputFiles } = await build({
  entryPoints: ["Dashboard.tsx"],
  bundle: true,
  write: false,
  jsx: "automatic",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
const css = await readFile("materials.css", "utf8");
await writeFile(
  "index.html",
  `<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>CatatKeluarga · Prototipe</title>
<style>${css}</style></head>
<body><div id="root"></div><script>${outputFiles[0].text.replaceAll("</script", "<\\/script")}</script></body></html>`,
);
