import { build, type Metafile } from "esbuild";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { ratingSvg } from "../shared/ratingIcons.js";
import { RATING_LABELS } from "../shared/ratings.js";

/** Builds everything the extension needs into dist/. */

await rm("dist", { recursive: true, force: true });
await mkdir("dist/parsers", { recursive: true });
await mkdir("dist/icons");

// The extension itself runs in Node, inside VS Code.
const extension = await build({
  metafile: true,
  entryPoints: ["src/extension.ts"],
  outfile: "dist/extension.js",
  bundle: true,
  minify: true,
  sourcemap: "linked",
  platform: "node",
  format: "cjs",
  target: "node20",
  // VS Code provides this module.
  external: ["vscode"],
  // The parser's other build expects to be an ES module.
  alias: { "web-tree-sitter": "./node_modules/web-tree-sitter/web-tree-sitter.cjs" },
});

// The sidebar is a small web page.
const panel = await build({
  metafile: true,
  entryPoints: { panel: "src/webview/ui/index.tsx" },
  outdir: "dist",
  bundle: true,
  minify: true,
  format: "iife",
  target: "chrome120",
  define: { "process.env.NODE_ENV": '"production"' },
});

await cp("src/webview/ui/panel.css", "dist/panel.css");
await cp("node_modules/web-tree-sitter/web-tree-sitter.wasm", "dist/parsers/web-tree-sitter.wasm");
for (const language of ["cpp", "java", "python"]) {
  await cp(`node_modules/tree-sitter-${language}/tree-sitter-${language}.wasm`, `dist/parsers/${language}.wasm`);
}
for (const label of RATING_LABELS) await writeFile(`dist/icons/${label.toLowerCase()}.svg`, ratingSvg(label));
await writeFile("dist/THIRD_PARTY_NOTICES.txt", await readNotices([extension.metafile, panel.metafile]));
console.log("Built dist/.");

/** The licenses of all packages that end up in dist/. They ask to be passed on with the code. */
async function readNotices(builds: Metafile[]): Promise<string> {
  const names = new Set(["cpp", "java", "python"].map((language) => `tree-sitter-${language}`));
  for (const file of builds.flatMap(({ inputs }) => Object.keys(inputs))) {
    const name = /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1];
    if (name) names.add(name);
  }
  const notices = [...names].sort().map(async (name) => {
    const folder = `node_modules/${name}`;
    const { version, license: kind, author } = JSON.parse(await readFile(`${folder}/package.json`, "utf8"));
    const license = (await readdir(folder)).find((file) => /^licen[sc]e(\.\w+)?$/i.test(file));
    // One package names its license only in package.json.
    if (!license && !kind) throw new Error(`${name} has no license.`);
    if (!license) return `${name} ${version}\n\n${kind} license. Copyright ${author?.name ?? author ?? name}`;
    return `${name} ${version}\n\n${(await readFile(`${folder}/${license}`, "utf8")).trim()}`;
  });
  return `ChessCode Review includes these packages.\n\n${(await Promise.all(notices)).join(`\n\n${"-".repeat(80)}\n\n`)}\n`;
}
