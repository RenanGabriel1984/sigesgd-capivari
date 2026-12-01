# Hospedagem municipal — SIGESGD

Guia curto do que já está preparado no repositório para tirar o SIGESGD do ambiente Freebuff e rodá-lo na infraestrutura da Prefeitura. O plano completo (arquitetura, substituições, migração de dados, riscos) está no artefato **“Plano de implantação municipal — SIGESGD”**.

> Nada aqui foi aplicado em servidor municipal. Produção Freebuff, dados Convex e estoque permanecem intocados.

## 1. O que já foi ajustado no código

| Item | Situação |
|---|---|
| `@vly-ai/integrations` | **Removida**. Era ela que injetava `html2canvas-pro` de `cdn.jsdelivr.net` como `<script>` em toda página. A barra de inspeção da plataforma (`vly-toolbar-readonly.tsx`) não é mais renderizada; o arquivo continua no disco, sem uso. |
| PDF.js | Worker já é local: `pdfjs-dist/build/pdf.worker.min.mjs?url` → `/assets/pdf.worker.min-*.mjs`. Nada vem de CDN. |
| Tesseract.js | Assets locais prontos via `scripts/prepare-ocr-assets.mjs`; o código usa `VITE_OCR_ASSETS_BASE` para buscar worker, core wasm e `por.traineddata` na própria origem. |
| Service worker | O build de preview não publica PWA. No municipal não há service worker (ver `nginx-sigesgd.conf`). |
| Cabeçalhos | Modelo com CSP, HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors` etc. em `deploy/municipal/nginx-sigesgd.conf`. |

## 2. Build municipal

```bash
bun install
node scripts/prepare-ocr-assets.mjs          # gera deploy/municipal/ocr (~9,9 MB)
VITE_APP_ENV=production \
VITE_OCR_ASSETS_BASE=/ocr \
bun run build                                 # gera dist/
```

Publicar:

- conteúdo de `dist/` em `/srv/sigesgd/app`
- conteúdo de `deploy/municipal/ocr/` em `/srv/sigesgd/ocr` (servido em `/ocr/`)
- `deploy/municipal/nginx-sigesgd.conf` ajustado (domínio, certificado, host da API)

Sem `VITE_OCR_ASSETS_BASE` o Tesseract volta a baixar do CDN do jsdelivr — em ambiente municipal a variável é obrigatória.

## 3. Serviços externos que ainda existem no código

| Serviço | Onde | Ação na migração |
|---|---|---|
| Convex (queries, mutations, realtime, storage) | `src/convex/**` + cliente `convex/react` | Substituir por API própria + PostgreSQL + armazenamento de objetos |
| `auth.freebuff.app/send_otp` | `src/convex/email.ts` | Remover junto com o provider federado Freebuff |
| `api.resend.com` | `src/convex/email.ts` | Trocar pelo relay SMTP institucional |
| `viacep.com.br` | cadastro de fornecedor | Avaliar manutenção (dado não sensível) ou substituir por base local |
| `static.cloudflareinsights.com` | injetado pelo hosting Freebuff, não pelo código | Desaparece na hospedagem municipal |

## 4. Verificação feita neste ambiente

- `tsc -b` sem erros; build de preview concluído.
- No navegador: aplicação carrega sem erro de console e **sem nenhuma requisição ao jsdelivr**.
- Assets de OCR conferidos (worker 0,11 MB · core wasm 2 × 3,72 MB · `por.traineddata` 2,31 MB).
- OCR com assets locais **não foi exercitado** por falta de DANFE e de login neste ambiente; o caminho padrão (sem a variável) segue idêntico ao anterior.
