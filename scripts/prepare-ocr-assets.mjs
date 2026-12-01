#!/usr/bin/env node
/*
 * Monta os assets locais do Tesseract.js para a hospedagem municipal.
 *
 * Por padrão o tesseract.js baixa três artefatos do CDN do jsdelivr:
 *   • worker  (tesseract.js/dist/worker.min.js)
 *   • core    (tesseract.js-core/tesseract-core-*-lstm.wasm.js)
 *   • traineddata do idioma (por.traineddata)
 *
 * Este script copia os três para um diretório servido pela própria origem, de
 * modo que o build municipal funcione com VITE_OCR_ASSETS_BASE=/ocr e sem
 * nenhuma requisição ao CDN.
 *
 * Uso:
 *   node scripts/prepare-ocr-assets.mjs [destino]
 *   (padrão: deploy/municipal/ocr)
 *
 * O destino NÃO entra no `public/` de propósito: os assets somam ~10 MB e não
 * devem ir para o deploy de preview. No servidor municipal, publique o
 * diretório como /ocr/ (ver deploy/municipal/nginx-sigesgd.conf).
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const dest = path.resolve(root, process.argv[2] ?? "deploy/municipal/ocr");

// Os quatro arquivos de core cobrem CPUs com e sem SIMD (o worker escolhe em
// tempo de execução); sem eles o tesseract voltaria ao CDN.
const CORE_FILES = [
  "tesseract-core-lstm.wasm.js",
  "tesseract-core-simd-lstm.wasm.js",
];

const files = [
  { from: "node_modules/tesseract.js/dist/worker.min.js", to: "worker.min.js" },
  ...CORE_FILES.map((name) => ({ from: `node_modules/tesseract.js-core/${name}`, to: name })),
  { from: "por.traineddata", to: "por.traineddata" },
];

mkdirSync(dest, { recursive: true });

const missing = [];
let total = 0;

for (const file of files) {
  const source = path.resolve(root, file.from);
  if (!existsSync(source)) {
    missing.push(file.from);
    continue;
  }
  const target = path.join(dest, file.to);
  copyFileSync(source, target);
  const size = statSync(target).size;
  total += size;
  console.log(`  ${file.to.padEnd(34)} ${(size / 1024 / 1024).toFixed(2)} MB`);
}

if (missing.length > 0) {
  console.error("\nArquivos ausentes:");
  for (const item of missing) console.error(`  - ${item}`);
  console.error(
    "\nInstale as dependências (bun install) e garanta por.traineddata na raiz " +
      "(derivado de https://github.com/tesseract-ocr/tessdata_fast).",
  );
  process.exit(1);
}

const written = readdirSync(dest);
console.log(`\n${written.length} arquivos em ${path.relative(root, dest)} (${(total / 1024 / 1024).toFixed(2)} MB)`);
console.log(
  "Build municipal: VITE_OCR_ASSETS_BASE=/ocr\n" +
    "O servidor precisa publicar este diretório em /ocr/.",
);
