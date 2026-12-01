# Hospedagem municipal — SIGESGD

Este documento registra a preparação técnica para a futura hospedagem na infraestrutura da Prefeitura. Ele **não representa uma versão pronta para produção municipal**. O plano arquitetural completo (substituição do Convex, banco de dados, autenticação, armazenamento e migração) permanece separado.

> **BLOQUEIO DE LIBERAÇÃO:** o frontend ainda inicializa `ConvexReactClient` e usa o deployment Convex. A API própria em `api.sigesgd.capivari.sp.gov.br`, o serviço local em `127.0.0.1:8787`, o banco municipal, a autenticação institucional e o armazenamento municipal ainda não foram implementados. Não publique este frontend na infraestrutura municipal e não aplique o modelo Nginx como configuração operacional.

A resolução de backend agora falha de forma explícita quando `VITE_APP_ENV=municipal` é definido. Isso impede que um build identificado como municipal caia silenciosamente no Convex oficial `savory-sockeye-292`.

## 1. Preparação já realizada no código

| Item | Situação |
|---|---|
| `@vly-ai/integrations` | Removida. Ela injetava `html2canvas-pro` de `cdn.jsdelivr.net` em todas as páginas. |
| PDF.js | Worker local por `pdfjs-dist/build/pdf.worker.min.mjs?url`, emitido como asset com hash pelo Vite. |
| Tesseract.js | Caminho para worker, cores WASM e idioma português na própria origem, por meio de `VITE_OCR_ASSETS_BASE`. O script contempla as seis variantes WASM do `tesseract.js-core` 7.0.0 (baseline, SIMD e Relaxed SIMD; LSTM e não-LSTM). |
| Service Worker | Preview, homologação e ambiente municipal não registram PWA. A produção Freebuff mantém o comportamento PWA atual. A política lê `VITE_APP_ENV` também dos arquivos `.env*`. |
| Cabeçalhos HTTP | Existe um modelo Nginx com CSP, HSTS e outros cabeçalhos. Ele é referência para revisão posterior, não uma configuração pronta. |

## 2. Preparação dos assets locais de OCR

A preparação dos arquivos estáticos pode ser validada sem publicar o aplicativo:

```bash
bun install --frozen-lockfile
bun run prepare:ocr-assets
```

O script gera `deploy/municipal/ocr/` com o worker, as seis variantes de core WASM e `por.traineddata`. O tamanho é maior que a versão inicial do script porque agora inclui as variantes Relaxed SIMD e as opções LSTM/não-LSTM.

O destino é ignorado pelo Git e não é copiado automaticamente para `public/`. Em uma futura implantação, os arquivos deverão ser servidos em `/ocr/` e o build deverá usar `VITE_OCR_ASSETS_BASE=/ocr`.

**Validação funcional ainda pendente:** executar o OCR com DANFE real servida pelos assets locais, conferir carregamento de worker/core/idioma pela origem municipal e reconciliar os quatro itens e o total da nota. O script de cópia, por si só, não comprova o funcionamento do OCR.

## 3. Ambientes e proteção contra conexão indevida

| `VITE_APP_ENV` | Destino/comportamento |
|---|---|
| `development` / `preview` | Deployment de desenvolvimento `first-herring-264` (ou URL de desenvolvimento permitida). |
| `homologacao` | Exige URL Convex isolada e rejeita produção/desenvolvimento. |
| `production` | Deployment Convex oficial fixo, conforme a regra atual. |
| `municipal` | **Bloqueado** enquanto o backend/API municipal não existir. |

Não use `VITE_APP_ENV=production` para simular uma hospedagem municipal. Isso seleciona o Convex oficial. A variável `VITE_APP_ENV=municipal` existe precisamente para impedir esse fallback.

## 4. Substituições necessárias antes da implantação municipal

| Componente atual | Trabalho necessário |
|---|---|
| Convex queries/mutations/realtime | Implementar API municipal e mecanismos de atualização em tempo real; preservar RBAC e contratos das telas. |
| Banco Convex | PostgreSQL com chaves estrangeiras, índices, transações e estratégia de auditoria. |
| Convex Auth / OTP | Provedor institucional de identidade e relay SMTP municipal. |
| `ctx.storage` | Armazenamento compatível com S3/MinIO, versionamento, retenção e hash dos documentos. |
| Logs de auditoria | Trilha append-only, identidade do operador e exportação/consulta controlada. |
| Backup e restauração | Rotinas verificadas, RPO/RTO aprovados e exercícios de restauração. |

Serviços externos ainda identificados no código: `api.resend.com`, `auth.freebuff.app/send_otp` e `viacep.com.br`. Cada um precisa de decisão de substituição ou manutenção pela Prefeitura. O beacon `static.cloudflareinsights.com` é injetado pelo hosting Freebuff e não deve fazer parte da hospedagem municipal.

## 5. Modelo Nginx

`deploy/municipal/nginx-sigesgd.conf` contém um **rascunho** de cabeçalhos, HTTPS, assets estáticos e proxy para uma API futura. Ele não deve ser aplicado agora: o CSP permite a API municipal prevista e não contempla as conexões Convex atualmente utilizadas pelo frontend. O proxy em `127.0.0.1:8787` também é apenas um destino de referência, não um serviço existente.

A configuração só poderá virar operacional depois da implementação da API, troca do cliente Convex, revisão do CSP com os destinos reais e validação de autenticação, documentos e movimentações em homologação municipal isolada.

## 6. Estado das verificações e preservação

- As alterações de segurança e preparação permanecem em branch separada; a `main` não foi modificada por esta etapa.
- Nenhum deploy municipal foi executado.
- Nenhuma migração/exportação de dados foi executada.
- Convex de produção, estoque, documentos e usuários não foram alterados.
- OCR com assets locais e integração com a API municipal continuam pendentes de homologação funcional.
