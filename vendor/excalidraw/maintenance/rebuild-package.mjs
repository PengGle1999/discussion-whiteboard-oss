import { createHash } from 'node:crypto';
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { readFile, writeFile, mkdir } from "node:fs/promises";

if (!process.execArgv.includes("--max-old-space-size=2048")) {
  throw new Error("build requires 2 GiB cap");
}

const [sourceArg, workArg, requestedMode, toolsArg] = process.argv.slice(2);
if (!sourceArg || !workArg || !toolsArg || !['development', 'production'].includes(requestedMode)) {
  throw new Error('Usage: rebuild-package.mjs SOURCE OUTPUT development|production BUILD_TOOLS');
}
const source = resolve(sourceArg).replaceAll('\\', '/');
const sourcePackage = `${source}/packages/excalidraw`;
const work = resolve(workArg).replaceAll('\\', '/');
if (work === source || work.startsWith(source + '/')) throw Error('Output must be outside source');
const overlayPackage = sourcePackage;
const manifest = JSON.parse(await readFile(new URL('../public-source.json', import.meta.url), 'utf8'));
for (const entry of manifest.files) {
  try {
    const content = (await readFile(`${source}/${entry.path}`, 'utf8')).replaceAll('\r\n', '\n');
    if (createHash('sha256').update(content).digest('hex') !== entry.modifiedTextSha256) throw Error('hash mismatch');
  } catch (error) { throw new Error(`Source verification failed: ${entry.path}`, {cause: error}); }
}
await mkdir(work, {recursive: true});
const tools = resolve(toolsArg).replaceAll('\\', '/');
const outRoot = `${work}/full-package-dist`;
const expandedEntryPoints = [
  "index.tsx",
  "subset/subset-shared.chunk.ts",
  "subset/subset-worker.chunk.ts",
];
const relative = [
  "actions/manager.tsx",
  "actions/actionProperties.tsx",
  "element/resizeElements.ts",
  "element/newElement.ts",
  "element/transformHandles.ts",
  "element/textElement.ts",
  "actions/types.ts",
  "actions/actionHistory.tsx",
  "change.ts",
  "components/App.tsx",
  "emitter.ts",
  "history.ts",
  "scene/Scene.ts",
  "store.ts",
  "types.ts",
];
const normalize = (value) => value.replaceAll("\\", "/");
const overlays = new Map(relative.map((file) => [
  `${sourcePackage}/${file}`,
  `${overlayPackage}/${file}`,
]));
const require = createRequire(import.meta.url);
const { build } = require(`${tools}/node_modules/esbuild`);
const { sassPlugin } = require(`${tools}/node_modules/esbuild-sass-plugin`);
// Match upstream env.cjs without resolving dependencies from the source checkout.
const dotenv = require(`${tools}/node_modules/dotenv`);
const packageMetadata = JSON.parse(await readFile(`${sourcePackage}/package.json`, 'utf8'));
const parseEnvVariables = async (file) => ({...dotenv.parse(await readFile(file)), PKG_NAME: packageMetadata.name, PKG_VERSION: packageMetadata.version});
const component = (await readFile(new URL('./NumericFontSize.tsx', import.meta.url), 'utf8')).replaceAll('\r\n','\n');
const action = (await readFile(`${overlayPackage}/actions/actionProperties.tsx`, 'utf8')).replaceAll('\r\n','\n');
const componentBody = component.slice(component.indexOf('export const NumericFontSize')).trim().replace('export const NumericFontSize','const NumericFontSize');
if(!action.includes(componentBody)) throw Error('NumericFontSize tested source and overlay differ');

if (!['development', 'production'].includes(requestedMode)) {
  throw new Error('mode must be development or production');
}
console.log(`FULL_PACKAGE_DRIVER_READY mode=${requestedMode}`);

const environment = {
  development: {
    ...await parseEnvVariables(`${source}/.env.development`),
    DEV: true,
  },
  production: {
    ...await parseEnvVariables(`${source}/.env.production`),
    PROD: true,
  },
};

const buildMode = async (mode) => {
  console.log(`FULL_PACKAGE_BUILD_START mode=${mode}`);
  const loaded = new Set();
  const result = await build({
    absWorkingDir: resolve(sourcePackage),
    // Exact expansion of the upstream `index.tsx`, `**/*.chunk.ts` entries at
    // fixed commit a2ec288. Avoids the sandbox-denied ancestor traversal in
    // esbuild's Windows glob scanner without changing the entry set.
    entryPoints: expandedEntryPoints,
    entryNames: "[name]",
    outdir: `${outRoot}/${mode === "development" ? "dev" : "prod"}`,
    bundle: true,
    splitting: true,
    format: "esm",
    packages: "external",
    sourcemap: mode === "development",
    minify: mode === "production",
    plugins: [
      {
        name: "exact-final-source-overlay",
        setup(context) {
          context.onLoad({ filter: /./ }, async (args) => {
            const canonical = normalize(args.path);
            const replacement = overlays.get(canonical);
            if (!replacement) return null;
            loaded.add(canonical.slice(source.length + 1));
            return {
              contents: await readFile(replacement, "utf8"),
              loader: canonical.endsWith(".tsx") ? "tsx" : "ts",
              resolveDir: dirname(canonical),
            };
          });
        },
      },
      sassPlugin({loadPaths: [`${tools}/node_modules`], precompile: (text) => text.replace(/(\@import\s+["'][^"']+\.module)(["'])/g, '$1.scss$2')}),
    ],
    target: "es2020",
    assetNames: "[dir]/[name]",
    chunkNames: "[dir]/[name]-[hash]",
    alias: {
      "@excalidraw/excalidraw": sourcePackage,
      "@excalidraw/utils": `${source}/packages/utils`,
      "@excalidraw/math": `${source}/packages/math`,
    },
    loader: { ".woff2": "file" },
    define: { "import.meta.env": JSON.stringify(environment[mode]) },
    metafile: true,
    logLevel: "silent",
  });
  console.log(`FULL_PACKAGE_BUILD_DONE mode=${mode}`);
  return { loaded: [...loaded].sort(), metafile: result.metafile };
};

const result = await buildMode(requestedMode);
// Keep development source maps portable; sourcesContent retains the source text.
for (const output of Object.keys(result.metafile.outputs).filter((name) => name.endsWith('.map'))) {
  const mapPath = resolve(sourcePackage, output);
  const map = JSON.parse(await readFile(mapPath, 'utf8'));
  map.sources = map.sources.map((entry) => {
    if (entry === "<define:import.meta.env>") return entry;
    const absolute = normalize(resolve(dirname(mapPath), entry));
    if (absolute.startsWith(source + '/')) return 'excalidraw-source:///' + absolute.slice(source.length + 1);
    const dependency = absolute.indexOf('/node_modules/');
    if (dependency >= 0) return 'build-dependency:///' + absolute.slice(dependency + 14);
    throw new Error('Unexpected source-map input outside verified source/dependencies');
  });
  await writeFile(mapPath, JSON.stringify(map));
}

const runtimeExpected = relative.filter((file) =>
  file !== "types.ts" && file !== "actions/types.ts"
).map((file) => `packages/excalidraw/${file}`).sort();
if (JSON.stringify(result.loaded) !== JSON.stringify(runtimeExpected)) {
  throw new Error(`${requestedMode} overlay mismatch: ${JSON.stringify(result.loaded)}`);
}
await writeFile(`${work}/full-package-${requestedMode}-metafile.json`, JSON.stringify({
  source,
  sourcePackage,
  overlayFiles: relative,
  options: {
    upstreamEntryPattern: ["index.tsx", "**/*.chunk.ts"],
    expandedEntryPoints,
    packages: "external",
    format: "esm",
    splitting: true,
    target: "es2020",
    development: { sourcemap: true, minify: false },
    production: { sourcemap: false, minify: true },
  },
  mode: requestedMode,
  result,
}, null, 2));
console.log(JSON.stringify({
  mode: requestedMode,
  overlayHits: result.loaded,
  inputs: Object.keys(result.metafile.inputs).length,
}));







