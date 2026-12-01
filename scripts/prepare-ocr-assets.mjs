#!/usr/bin/env node
/*
 * Monta os assets locais do Tesseract.js para a futura hospedagem municipal.
 *
 * O Tesseract.js no navegador carrega um worker, um core WASM compatível com
 * o dispositivo e os dados do idioma. Com VITE_OCR_ASSETS_BASE=/ocr, esses
 * arquivos são servidos pela própria origem, sem CDN externo.
 *
 * Uso:
 *   node scripts/prepare-ocr-assets.mjs [destino]
 *   (padrão: deploy/municipal/ocr)
 *
 * O destino é ignorado pelo Git e não vai para public/ automaticamente.
 * Publique-o como /ocr/ somente depois que a migração do backend municipal
 * estiver concluída e aprovada.
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const dest = path.resolve(root, process.argv[2] ?? "deploy/municipal/ocr");

// tesseract.js-core 7.0.0 oferece três perfis WASM (baseline, SIMD e
// Relaxed SIMD), cada um com variante LSTM e não-LSTM. Mantemos os seis
// wrappers para que o worker escolha a variante compatível com o navegador.
const CORE_FILES = [
  "tesseract-core.wasm.js",
  "tesseract-core-lstm.wasm.js",
  "tesseract-core-simd.wasm.js",
  "tesseract-core-simd-lstm.wasm.js",
  "tesseract-core-relaxedsimd.wasm.js",
  "tesseract-core-relaxedsimd-lstm.wasm.js",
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
  console.log(`  ${file.to.padEnd(42)} ${(size / 1024 / 1024).toFixed(2)} MB`);
}

if (missing.length > 0) {
  console.error("\nArquivos ausentes:");
  for (const item of missing) console.error(`  - ${item}`);
  console.error(
    "\nInstale as dependências com o lockfile congelado e confirme que o pacote " +
      "tesseract.js-core está na versão prevista e que por.traineddata existe na raiz.",
  );
  process.exit(1);
}

console.log(`\n${files.length} arquivos em ${path.relative(root, dest)} (${(total / 1024 / 1024).toFixed(2)} MB)`);
console.log(
  "Assets locais preparados. Para uso futuro: VITE_OCR_ASSETS_BASE=/ocr\n" +
    "O servidor deverá publicar esse diretório em /ocr/. O OCR local ainda precisa de teste com DANFE real.",
);
