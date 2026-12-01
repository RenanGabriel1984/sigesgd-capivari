import type * as PdfJsModule from "pdfjs-dist";
// O worker vem do MESMO pacote instalado (pdfjs-dist) e é incluído no build
// pelo próprio Vite via sufixo `?url`: o arquivo é copiado para `assets/` com o
// hash gerado na build e a URL sai ESTÁTICA no bundle. Isso elimina as duas
// causas de falha do worker: nome hashado escrito à mão (quebra a cada build) e
// `new URL(..., import.meta.url)` resolvido em runtime (caminho relativo ao
// chunk, que pode não existir no deployment).
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

/** URL do worker efetivamente emitida nesta build. */
export const PDF_WORKER_URL: string = pdfWorkerUrl;

/**
 * Aponta o pdf.js para o worker desta build. A versão do worker é sempre a do
 * pdfjs-dist instalado — não há cópia própria nem URL externa.
 */
export function configurePdfJsWorker(pdfjs: typeof PdfJsModule): typeof PdfJsModule {
  if (pdfjs.GlobalWorkerOptions.workerSrc !== PDF_WORKER_URL) {
    pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;
  }
  return pdfjs;
}
