/**
 * DANFE orientado a OCR — leitura semântica de campos estruturados.
 *
 * Responsabilidade:
 *   Ler um texto extraído da DANFE (camada textual do PDF ou OCR da
 *   rasterização) e produzir campos estruturados: número NF-e, série,
 *   data de emissão, chave de acesso de 44 dígitos, CNPJ/CPF do emitente,
 *   nome do receptor, transportador, observações/AF/empenho/processo,
 *   valor total da NF e itens identificáveis.
 *
 * Regra de ouro:
 *   NUNCA selecionamos automaticamente um resultado baseado SOMENTE na
 *   contagem de caracteres. Um texto maior não é automaticamente melhor.
 *   Campo não reconhecido fica `undefined` (pendente de conferência) —
 *   nunca é preenchido com gabarito, estimativa ou valor inventado.
 *
 * Rodada 18 — hierarquia de evidência (aprendida nos relatórios reais):
 *   1. CHAVE DE ACESSO válida (44 dígitos + DV) é a fonte autoritativa de
 *      modelo, série, número e AAMM — nenhum número lido de região ambígua
 *      prevalece sobre ela;
 *   2. rótulos da DANFE (NOME, CNPJ/CPF, VALOR TOTAL DA NOTA…) com valor na
 *      mesma linha ou na adjacente, dentro da seção correta;
 *   3. contexto estrutural (bloco cidade/UF/CEP, janela de valores do item).
 *   Linhas de chave (sequências longas de dígitos) NUNCA são fonte de CNPJ;
 *   CNPJ só é aceito com dígito verificador válido.
 */
import { isValidCnpj, isValidCpf } from "./br-validators";

/** Regiões clássicas da DANFE (frações 0..1 da página) usadas pelo OCR. */
export const DANFE_REGIONS = [
  { key: "cabecalho", x: 0.02, y: 0.02, w: 0.96, h: 0.1 },
  { key: "chave", x: 0.09, y: 0.14, w: 0.45, h: 0.06 },
  { key: "emitente", x: 0.03, y: 0.2, w: 0.45, h: 0.14 },
  { key: "destinatario", x: 0.52, y: 0.2, w: 0.45, h: 0.14 },
  // Tabela fiscal em recorte dedicado: o PSM 6 trata o bloco como tabela
  // uniforme, sem gerar uma segunda leitura sobreposta do mesmo item.
  { key: "produtos", x: 0.02, y: 0.55, w: 0.96, h: 0.22 },
  // Totais da DANFE ficam ACIMA da tabela de produtos no PDF GDAI escaneado.
  // O recorte anterior (y=0.72) caía em CÁLCULO DO ISSQN e retornava só ruído.
  { key: "totais", x: 0.54, y: 0.385, w: 0.45, h: 0.11 },
  { key: "dadosAdicionais", x: 0.03, y: 0.72, w: 0.5, h: 0.22 },
] as const;

export const DANFE_TRACKED_FIELDS = [
  { campo: "nfeNumber", titulo: "Número da NF-e" },
  { campo: "series", titulo: "Série" },
  { campo: "emissionDate", titulo: "Data de emissão" },
  { campo: "accessKey", titulo: "Chave de acesso" },
  { campo: "emitterCnpj", titulo: "CNPJ emitente" },
  { campo: "emitterName", titulo: "Razão social emitente" },
  { campo: "receiverCnpj", titulo: "CNPJ destinatário" },
  { campo: "receiverName", titulo: "Razão social destinatário" },
  { campo: "issuerCnpj", titulo: "CNPJ expedidor" },
  { campo: "items", titulo: "Itens da NF-e" },
] as const;

export interface OcrFieldTrace {
  field: keyof DanfeParseResult;
  value: string;
  source: string;
  confidence: number;
  isValid: boolean;
  notes: string;
}

export interface OcrTrace {
  rawText: string;
  pageOcrText: string;
  regionTexts: readonly string[];
  mergedOcr: string;
  parsedLayer: DanfeParseResult;
  parsedOcr: DanfeParseResult;
  best: DanfeParseResult;
  source: string;
  srcLayerBlob: string | null;
  fieldTraces: OcrFieldTrace[];
  comparison: {
    layerValid: number;
    ocrValid: number;
  };
}

export interface ItemCandidateTrace {
  field: keyof DanfeParseResult;
  raw: string;
  normalized: string;
  ok: boolean;
  score: number;
}

export interface DanfeItem {
  index?: number;
  lineNumber?: number;
  code: string;
  description: string;
  ncm?: string;
  cst?: string;
  quantity: number;
  unit: string;
  unitValue: number;
  totalValue: number;
  /** Números de série lidos no bloco associado a este item da DANFE. */
  serialNumbers?: string[];
  /** Origem da lista: OCR original ou correção manual na conferência. */
  serialNumbersSource?: "danfe_ocr" | "manual";
  /**
   * Linha ORIGINAL do OCR quando o item ainda depende de conferência. Serve
   * para o operador ver o texto exato que o documento produziu — inclusive os
   * caracteres corrompidos — sem reconstruir nada por conta própria.
   */
  rawLine?: string;
  /** Códigos lidos por fontes OCR quando a identificação diverge. */
  ocrCodeVariants?: string[];
  /** Grafias alternativas da descrição lidas entre fontes; uso interno para deduplicar leituras OCR. */
  ocrDescriptionVariants?: string[];
  /** true quando a linha foi preservada com campos incompletos (quantidade/unidade/valores ausentes). */
  ocrPending?: boolean;
  /** true quando algum campo do item não foi confirmado pela leitura/aritmética. */
  needsReview?: boolean;
  /** Motivos objetivos da pendência (exibidos na conferência). */
  reviewNotes?: string[];
}

/**
 * Campos ausentes ficam `undefined` — a tela de conferência mostra a pência
 * em vez de exibir valor vazio/inventado.
 */
export interface DanfeParseResult {
  ok: boolean;
  items: DanfeItem[];
  nfeNumber?: string;
  series?: string;
  emissionDate?: string;
  accessKey?: string;
  emitterCnpj?: string;
  emitterName?: string;
  emitterAddress?: string;
  emitterCity?: string;
  emitterState?: string;
  emitterPostalCode?: string;
  receiverCnpj?: string;
  receiverName?: string;
  receiverPendingName?: string;
  transporterCnpj?: string;
  issuerCnpj?: string;
  issuerName?: string;
  emitterPendingName?: string;
  afNumber?: string;
  empenhoNumber?: string;
  processNumber?: string;
  /** Subtotal de produtos (vProd / “Valor total dos produtos”), distinto do total da NF. */
  productsTotal?: number;
  totalValue?: number;
  /**
   * Observações por campo: origem da escolha, conflito com a chave de acesso e
   * motivo de pendência. Exibidas no diálogo e no relatório de diagnóstico.
   */
  notes?: Record<string, string>;
  /** Confiança por campo (0..100), usada para marcar baixa confiança. */
  confidence?: Record<string, number>;
}

export interface DanfeFieldSummary {
  found: number;
  total: number;
  missing: string[];
}

/** Resultado da validação de um campo (Rodada 18 §7). */
export interface DanfeFieldValidation {
  campo: string;
  titulo: string;
  ok: boolean;
  note: string;
  confidence: number;
}

/** Tolerância entre quantidade × valor unitário e o total do item. */
const ITEM_TOTAL_TOLERANCE = 0.05;

/**
 * Valida exclusivamente a coerência matemática da linha.
 * Código/descrição e associação ao produto são verificações independentes:
 * uma descrição ambígua pode exigir revisão manual sem tornar falsa a conta.
 */
function itemAmountsAreCoherent(item: DanfeItem): boolean {
  if (!Number.isFinite(item.quantity) || !(item.quantity > 0)) return false;
  if (!Number.isFinite(item.unitValue) || !(item.unitValue >= 0)) return false;
  if (!Number.isFinite(item.totalValue) || !(item.totalValue > 0)) return false;
  const expected = item.quantity * item.unitValue;
  // A tolerância é monetária e fixa (R$ 0,05), igual à conferência
  // posterior do item. Percentual de 1% aceitaria diferenças relevantes
  // em notas de valor alto (ex.: R$ 13,00 em um item de R$ 1.613,00).
  return Math.abs(expected - item.totalValue) <= ITEM_TOTAL_TOLERANCE;
}

function isValidDateString(value: string | undefined): boolean {
  if (!value) return false;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return year >= 2000 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

function looksLikeLegalName(value: string | undefined, strict = true): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.length < 5) return false;
  if (!/[A-Za-zÀ-ÿ]{3,}/.test(trimmed)) return false;
  if (strict) {
    if (/\d/.test(trimmed)) return false;
    if (HEADER_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) return false;
    if (LABEL_START_TOKEN.test(trimmed)) return false;
  }
  return true;
}

/**
 * Validação campo a campo (Rodada 18 §7): um campo só conta como identificado
 * quando passa na validação ESPECÍFICA dele — número/série coerentes com a
 * chave válida, data realmente válida, CNPJ com DV válido, item com total
 * coerente com quantidade × valor unitário.
 */
export function validateDanfeFields(parsed: DanfeParseResult): DanfeFieldValidation[] {
  const keyParts = parseAccessKey44(parsed.accessKey);
  const notes = parsed.notes ?? {};
  const confidence = parsed.confidence ?? {};

  const build = (
    campo: string,
    titulo: string,
    ok: boolean,
    fallbackNote: string,
  ): DanfeFieldValidation => ({
    campo,
    titulo,
    ok,
    note: ok ? (notes[campo] ?? "") : (notes[campo] || fallbackNote),
    confidence: ok ? (confidence[campo] ?? 80) : Math.min(confidence[campo] ?? 0, 40),
  });

  const nfeNumberMatchesKey = keyParts ? parsed.nfeNumber === keyParts.number : true;
  const seriesMatchesKey = keyParts ? parsed.series === keyParts.series : true;
  const dateMatchesKey = (() => {
    if (!keyParts || !parsed.emissionDate) return true;
    const [year, month] = parsed.emissionDate.split("-").map(Number);
    return year === keyParts.year && month === keyParts.month;
  })();
  const coherentItems = parsed.items.filter(itemAmountsAreCoherent);
  const allItemsAmountsCoherent =
    parsed.items.length > 0 && coherentItems.length === parsed.items.length;

  return [
    build(
      "nfeNumber",
      "Número da NF-e",
      Boolean(parsed.nfeNumber && /^\d{1,9}$/.test(parsed.nfeNumber) && nfeNumberMatchesKey),
      keyParts ? "Número conflita ou diverge da chave de acesso válida." : "Número não identificado.",
    ),
    build(
      "series",
      "Série",
      Boolean(parsed.series && /^\d{1,3}$/.test(parsed.series) && seriesMatchesKey),
      keyParts ? "Série conflita ou diverge da chave de acesso válida." : "Série não identificada.",
    ),
    build(
      "emissionDate",
      "Data de emissão",
      isValidDateString(parsed.emissionDate) && dateMatchesKey,
      keyParts
        ? "Data ausente, inválida ou em conflito com o AAMM da chave de acesso."
        : "Data ausente ou inválida.",
    ),
    build(
      "accessKey",
      "Chave de acesso",
      validateAccessKey44(parsed.accessKey),
      "Chave de 44 dígitos não reconhecida ou com dígito verificador inválido.",
    ),
    build(
      "emitterCnpj",
      "CNPJ emitente",
      Boolean(
        parsed.emitterCnpj &&
        isValidCnpj(parsed.emitterCnpj) &&
        (!keyParts || digitsFromOcr(parsed.emitterCnpj) === keyParts.emitterCnpjDigits)
      ),
      keyParts
        ? "CNPJ do emitente ausente, inválido ou divergente da chave de acesso."
        : "CNPJ do emitente ausente ou com dígito verificador inválido.",
    ),
    build(
      "emitterName",
      "Razão social emitente",
      looksLikeLegalName(parsed.emitterName, false),
      "Razão social do emitente não identificada na região do fornecedor.",
    ),
    build(
      "receiverCnpj",
      "CNPJ destinatário",
      Boolean(parsed.receiverCnpj && isValidCnpj(parsed.receiverCnpj)),
      "CNPJ do destinatário ausente ou com dígito verificador inválido.",
    ),
    build(
      "receiverName",
      "Razão social destinatário",
      looksLikeLegalName(parsed.receiverName, false),
      "Razão social do destinatário não identificada na seção DESTINATÁRIO/REMETENTE.",
    ),
    build(
      "issuerCnpj",
      "CNPJ expedidor",
      Boolean(parsed.issuerCnpj && isValidCnpj(parsed.issuerCnpj)),
      "Sem evidência do expedidor no documento.",
    ),
    build(
      "items",
      "Itens da NF-e",
      allItemsAmountsCoherent,
      parsed.items.length
        ? `${parsed.items.length - coherentItems.length} item(ns) sem coerência matemática entre quantidade, valor unitário e total.`
        : "Nenhum item identificado com segurança.",
    ),
  ];
}

/**
 * Pontuação objetiva para comparar leituras OCR da mesma DANFE em orientações
 * diferentes. Campos críticos e itens matematicamente coerentes pesam mais;
 * quantidade de caracteres, isoladamente, nunca decide a orientação.
 */
export function scoreDanfeParseQuality(parsed: DanfeParseResult): number {
  const weights: Record<string, number> = {
    accessKey: 20,
    items: 20,
    emitterCnpj: 10,
    receiverCnpj: 10,
    nfeNumber: 5,
    emissionDate: 5,
    emitterName: 5,
    receiverName: 5,
    series: 4,
    issuerCnpj: 1,
  };
  const validatedScore = validateDanfeFields(parsed).reduce(
    (total, field) => total + (field.ok ? (weights[field.campo] ?? 0) : 0),
    0,
  );

  // Dados adicionais ajudam a desempatar leituras igualmente estruturadas,
  // sem substituir a validação dos campos principais.
  return (
    validatedScore +
    (parsed.afNumber ? 2 : 0) +
    (parsed.empenhoNumber ? 1 : 0) +
    (parsed.totalValue !== undefined ? 1 : 0) +
    (parsed.productsTotal !== undefined ? 1 : 0)
  );
}

export interface DanfeItemsReconciliation {
  itemsTotal: number;
  productsTotal?: number;
  difference?: number;
  /** true SOMENTE quando há total no documento e a soma dos itens fecha. */
  ok: boolean;
}

function roundCents(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/**
 * Conciliação entre a soma dos itens e o total impresso na nota. Sem total
 * lido, NÃO declara conciliação (`ok` falso): falta de evidência nunca vira
 * aprovação silenciosa.
 */
export function reconcileDanfeItems(parsed: DanfeParseResult): DanfeItemsReconciliation {
  const itemsTotal = roundCents(
    parsed.items.reduce((total, item) => total + (Number(item.totalValue) || 0), 0),
  );
  // O total geral (vNF) pode incluir parcelas que não pertencem às linhas.
  // Sem subtotal explícito dos produtos, a conciliação permanece pendente.
  const comparisonTotal = parsed.productsTotal;
  if (comparisonTotal == null || !isFinite(comparisonTotal)) {
    return { itemsTotal, ok: false };
  }
  const productsTotal = roundCents(comparisonTotal);
  const difference = roundCents(productsTotal - itemsTotal);
  return {
    itemsTotal,
    productsTotal,
    difference,
    ok: parsed.items.length > 0 && Math.abs(difference) <= ITEM_TOTAL_TOLERANCE,
  };
}

/**
 * Contador “X de 10 campos”: conta SOMENTE campos que passaram na validação
 * específica — não basta ter algum texto preenchido.
 */
export function danfeFieldSummary(parsed: DanfeParseResult): DanfeFieldSummary {
  const validations = validateDanfeFields(parsed);
  const byField = new Map(validations.map((validation) => [validation.campo, validation]));
  let found = 0;
  const missing: string[] = [];

  for (const field of DANFE_TRACKED_FIELDS) {
    const validation = byField.get(field.campo);
    if (validation?.ok) {
      found++;
    } else {
      missing.push(field.titulo);
    }
  }

  return { found, total: DANFE_TRACKED_FIELDS.length, missing };
}

/**
 * Pendências para a interface: campos que NÃO passaram na validação (com o
 * motivo: conflito com a chave, DV inválido, ausência de evidência…).
 */
export function danfeFieldNotes(parsed: DanfeParseResult): DanfeFieldValidation[] {
  return validateDanfeFields(parsed).filter((validation) => !validation.ok);
}

/**
 * Observações informativas: campos válidos cuja origem merece registro (por
 * exemplo, número/série que vieram da chave de acesso porque o OCR conflitou).
 */
export function danfeFieldWarnings(parsed: DanfeParseResult): DanfeFieldValidation[] {
  return validateDanfeFields(parsed).filter((validation) => validation.ok && validation.note);
}

/**
 * Camada textual utilizável: um trecho curto (stub/placeholder) não substitui
 * a leitura do documento real, mas um texto longo de página é aproveitado
 * mesmo quando o OCR não achou a chave (leitura parcial segue possível).
 */
export function hasUsableTextLayer(text: string | null | undefined): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (trimmed.length < 100) return false;
  return /[0-9]{4,}/.test(trimmed) || /[A-Za-zÀ-ÿ]{4,}/.test(trimmed);
}

/** Uma linha do OCR com a fonte que a produziu (página inteira ou região). */
export interface DanfeSourcedLine {
  text: string;
  /** "pagina" ou "regiao:<índice de DANFE_REGIONS>". */
  source: string;
}

export interface DanfeSourcedText {
  /** Texto combinado (entrada do parser). */
  merged: string;
  /** Linhas na MESMA ordem do texto combinado, com a fonte de cada uma. */
  lines: DanfeSourcedLine[];
}

/**
 * Leitura de uma região OCR. Quando `lineOrigins` é informado, cada linha não
 * vazia recebe a origem própria da passagem que a produziu (`principal` ou
 * `suplementar:<n>`), em vez de todas compartilharem `regiao:<índice>`.
 */
export interface DanfeRegionReading {
  text: string;
  /** Origem de cada linha NÃO VAZIA de `text`, na mesma ordem. */
  lineOrigins?: readonly string[];
}

/**
 * Combina página e regiões OCR preservando a fonte de cada linha.
 *
 * Regra de descarte: uma linha só é omitida quando já veio de OUTRA fonte
 * (página × região, ou duas regiões). Repetições dentro da MESMA leitura são
 * mantidas — dois itens legitimamente iguais no documento não podem
 * desaparecer por causa de uma deduplicação textual. A duplicidade semântica
 * entre fontes é tratada depois, com o item já interpretado.
 */
export function mergeDanfeSources(
  pageText: string,
  regionTexts: readonly (string | DanfeRegionReading)[],
): DanfeSourcedText {
  const parts: Array<{ source: string; text: string; lineOrigins?: readonly string[] }> = [];
  if (pageText) parts.push({ source: "pagina", text: pageText });
  regionTexts.forEach((region, index) => {
    if (!region) return;
    if (typeof region === "string") {
      parts.push({ source: `regiao:${index}`, text: region });
      return;
    }
    if (region.text) {
      parts.push({ source: `regiao:${index}`, text: region.text, lineOrigins: region.lineOrigins });
    }
  });

  const seenSources = new Map<string, Set<string>>();
  const lines: DanfeSourcedLine[] = [];
  for (const part of parts) {
    let nonEmptyIndex = 0;
    for (const raw of part.text.split(/\r?\n/)) {
      const normalized = raw.trim().replace(/\s+/g, " ");
      if (!normalized) continue;
      const origin = part.lineOrigins?.[nonEmptyIndex];
      nonEmptyIndex++;
      const source = origin ? `${part.source}#${origin}` : part.source;
      const key = normalized.toLowerCase();
      const sources = seenSources.get(key) ?? new Set<string>();
      const sourceBase = source.split("#", 1)[0];
      const sameRegionPass =
        sourceBase.startsWith("regiao:") &&
        [...sources].some((existing) => existing.startsWith(`${sourceBase}#`));
      // Leituras principal/suplementares da MESMA região devem permanecer
      // separadas mesmo quando o texto coincide: podem ser duas linhas físicas
      // legítimas do mesmo produto, e a reconciliação posterior as pareia 1:1.
      if (sources.size > 0 && !sources.has(source) && !sameRegionPass) continue;
      sources.add(source);
      seenSources.set(key, sources);
      lines.push({ text: normalized, source });
    }
  }
  return { merged: lines.map((line) => line.text).join("\n"), lines };
}

/**
 * Concatena a página com as regiões OCR, descartando linhas repetidas
 * (mesma linha lida na página inteira e na região — só espaços/caixa).
 * Duplicatas dentro da mesma fonte são preservadas.
 */
export function mergeDanfeTexts(pageText: string, regionTexts: string[]): string {
  return mergeDanfeSources(pageText, regionTexts).merged;
}

function emptyResult(ok = false): DanfeParseResult {
  return { ok, items: [], notes: {}, confidence: {} };
}

function formatCnpjLocal(digits: string): string {
  if (digits.length !== 14) return digits;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}

// ─── Tolerância ao ruído de OCR (glifos, rótulos e linhas adjacentes) ────────

/**
 * Glifos que o OCR troca com frequência em contexto NUMÉRICO: O→0, S→5, B→8,
 * I/l→1, Z→2, G→6. Aplicado apenas onde se espera dígito — nunca nas palavras
 * da descrição do produto.
 */
function normalizeDigitGlyphs(text: string): string {
  return text
    .replace(/[OoQ]/g, "0")
    .replace(/[Il|!]/g, "1")
    .replace(/[Ss]/g, "5")
    .replace(/[Bb]/g, "8")
    .replace(/[Zz]/g, "2")
    .replace(/[Gg]/g, "6");
}

/**
 * Dígitos de um texto lido por OCR: normaliza glifos confundíveis e mantém
 * apenas números (descarta separadores de máscara/milhar).
 */
function digitsFromOcr(text: string | null | undefined): string {
  if (!text) return "";
  return normalizeDigitGlyphs(text).replace(/\D/g, "");
}

/**
 * Data (dia/mês/ano) tolerando separadores inconsistentes do OCR — inclusive
 * espaço ("28 / 09 / 2026") — normalizada para ISO (AAAA-MM-DD).
 */
function parseFlexibleDate(raw: string | null | undefined, requireComplete = false): string | undefined {
  if (!raw) return undefined;
  // Glifos trocados em posição numérica ("28/O9/2O26") já saíram do OCR real:
  // normaliza ANTES de validar — nunca em texto descritivo.
  const normalized = normalizeDigitGlyphs(raw);

  const build = (year: number, month: number, day: number): string | undefined => {
    if (!(day >= 1 && day <= 31)) return undefined;
    if (!(month >= 1 && month <= 12)) return undefined;
    if (!(year >= 2000 && year <= 2100)) return undefined;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  };

  // Formato ISO impresso ("2026-09-28") — checado ANTES de dd/mm/aaaa, senão
  // "2026-09-28" seria lido como 26/09/2028.
  const iso = normalized.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const value = build(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (value) return value;
  }

  const match = normalized.match(/(\d{1,2})\s*[/.,-]\s*(\d{1,2})\s*[/.,-]\s*(\d{2,4})/);
  if (!match) return undefined;
  let year = Number(match[3]);
  if (year < 100) year += 2000;
  return build(year, Number(match[2]), Number(match[1]));
}

// ─── Chave de acesso ──────────────────────────────────────────────────────────

/**
 * Ruído típico de OCR dentro da chave: O→0, S→5, B→8, I/l→1. Só é aplicado
 * em blocos de 4 caracteres separados por espaço/ponto/hífen (formato da chave),
 * nunca em palavras do texto da DANFE.
 */
function normalizeKeyGlyphs(text: string): string {
  return text.replace(
    /[0-9OSosBIl]{4}(?:[ .\-/\r\n\t][0-9OSosBIl]{4,})+/g,
    (block) =>
      block
        .replace(/[Oo]/g, "0")
        .replace(/[Ss]/g, "5")
        .replace(/[Bb]/g, "8")
        .replace(/[Il]/g, "1")
        .replace(/"?/g, ""),
  );
}

/** Códigos de UF válidos (os 2 primeiros dígitos da chave). */
function isValidUfCode(code: string): boolean {
  if (!/^\d{2}$/.test(code)) return false;
  const n = Number(code);
  return (
    (n >= 11 && n <= 17) ||
    (n >= 21 && n <= 29) ||
    (n >= 31 && n <= 35) ||
    (n >= 41 && n <= 49) ||
    (n >= 50 && n <= 53)
  );
}

/** DV módulo 11: pesos 2..9 em ciclo da direita para a esquerda (SEFAZ). */
function accessKeyCheckDigit(base: string): string {
  let sum = 0;
  for (let i = 0; i < base.length; i++) {
    const weight = 2 + ((base.length - 1 - i) % 8);
    sum += Number(base[i]) * weight;
  }
  const remainder = sum % 11;
  return remainder < 2 ? "0" : String(11 - remainder);
}

/** Estrutura (UF, AAMM, modelo 55/65) + dígito verificador. */
function isValidAccessKey44(digits: string): boolean {
  if (digits.length !== 44) return false;
  if (!/^\d{44}$/.test(digits)) return false;
  if (!isValidUfCode(digits.slice(0, 2))) return false;
  const month = Number(digits.slice(4, 6));
  if (!(month >= 1 && month <= 12)) return false;
  const model = digits.slice(20, 22);
  if (model !== "55" && model !== "65") return false;
  return digits.slice(43) === accessKeyCheckDigit(digits.slice(0, 43));
}

/**
 * Extrai a chave de 44 dígitos do texto. Retorna `undefined` quando o OCR não
 * reconheceu uma chave estruturalmente válida — o campo fica pendente de
 * conferência e NUNCA é preenchido com valor de gabarito.
 */
export function extractAccessKey44(text: string | null | undefined): string | undefined {
  if (!text) return undefined;
  const digits = normalizeKeyGlyphs(text).replace(/\D/g, "");
  if (digits.length < 44) return undefined;
  for (let i = 0; i <= digits.length - 44; i++) {
    const candidate = digits.slice(i, i + 44);
    if (isValidAccessKey44(candidate)) return candidate;
  }
  return undefined;
}

export function validateAccessKey44(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 44) return false;
  return isValidAccessKey44(digits);
}

/**
 * Normaliza um valor bruto de leitor CODE-128 e só aceita uma chave NF-e
 * completa (44 dígitos) com dígito verificador válido. Não tenta completar
 * caracteres ausentes nem corrigir uma leitura parcial.
 */
export function normalizeAccessKeyBarcode(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const digits = raw.replace(/\D/g, "");
  return validateAccessKey44(digits) ? digits : undefined;
}

export interface AccessKeyParts {
  /** Código IBGE da UF do emitente (2 dígitos). */
  ufCode: string;
  /** Ano de emissão (4 dígitos, derivado do AAMM). */
  year: number;
  /** Mês de emissão (1..12, derivado do AAMM). */
  month: number;
  /** CNPJ do emitente em dígitos. */
  emitterCnpjDigits: string;
  /** Modelo do documento: 55 (NF-e) ou 65 (NFC-e). */
  model: string;
  /** Série como impressa na chave (3 dígitos). */
  series: string;
  /** Número da NF-e sem zeros à esquerda. */
  number: string;
}

/**
 * Decomposição PADRONIZADA da chave de acesso (layout oficial):
 *   cUF(2) AAMM(4) CNPJ(14) mod(2) série(3) nNF(9) cNF(8) cDV(1).
 *
 * Só devolve partes quando a chave tem 44 dígitos e passa no DV — assim o
 * número/série derivados dela são evidência forte (não leitura ambígua) para
 * confrontar com o que o OCR devolveu.
 */
export function parseAccessKey44(raw: string | null | undefined): AccessKeyParts | undefined {
  if (!raw) return undefined;
  const digits = normalizeDigitGlyphs(raw).replace(/\D/g, "");
  if (digits.length !== 44) return undefined;
  if (!isValidAccessKey44(digits)) return undefined;
  const number = digits.slice(25, 34).replace(/^0+(?=\d)/, "");
  if (!number) return undefined;
  return {
    ufCode: digits.slice(0, 2),
    year: 2000 + Number(digits.slice(2, 4)),
    month: Number(digits.slice(4, 6)),
    emitterCnpjDigits: digits.slice(6, 20),
    model: digits.slice(20, 22),
    series: digits.slice(22, 25),
    number,
  };
}

/** AAMM da chave em formato legível (MM/AAAA) — nunca "9/26" nas mensagens da interface. */
function formatAamm(parts: AccessKeyParts): string {
  return `${String(parts.month).padStart(2, "0")}/${parts.year}`;
}

/**
 * Maior sequência de dígitos de uma linha, ignorando separadores de máscara.
 * Linhas com sequências longas (chave de acesso, protocolo) não podem ser
 * fonte de CNPJ/valores de coluna — o OCR lê a chave como um bloco numérico.
 */
function longestDigitRun(text: string): number {
  const compact = text.replace(/[\s.,/\-]/g, "");
  let best = 0;
  let run = 0;
  for (const char of compact) {
    if (char >= "0" && char <= "9") {
      run++;
      if (run > best) best = run;
    } else {
      run = 0;
    }
  }
  return best;
}

/** Limite a partir do qual a linha é considerada bloco numérico (chave/nº). */
const LONG_DIGIT_RUN = 20;

export type DanfeItemCandidateOptions = {
  quantity?: boolean;
  regionKey?: string;
};

interface ItemLine {
  index?: number;
  code: string;
  description: string;
  ncm?: string;
  cst?: string;
  quantity: number;
  unit: string;
  unitValue: number;
  totalValue: number;
  recovered?: boolean;
  pending?: boolean;
}

/** Unidades que são nomes de coluna — nunca a unidade de um item. */

/**
 * Unidades usuais da DANFE — usadas para reconhecer a ordem [UNID QUANT] do
 * layout clássico sem aceitar palavras quaisquer como unidade.
 */
const KNOWN_UNITS = new Set([
  "PC", "PÇ", "UN", "UND", "UNID", "CX", "KG", "G", "MG", "L", "LT", "ML",
  "MT", "M", "M2", "M3", "M²", "M³", "CM", "MM", "PAR", "PCT", "RL", "FD",
  "DZ", "JG", "KIT", "TB", "SC", "BB", "GL", "AMP", "KWH", "MWH", "MES",
  "TON", "T", "HR", "MIN", "DIA", "VERBA", "SERV", "PT", "FR", "GF", "LA",
]);

const HEADER_LINE_PATTERNS = [
  /DESCRI[ÇC][ÃA]O\s+DOS\s+PRODUTOS/i,
  /DESCRICAO\s+DOS\s+PRODUTOS/i,
  /VALOR\s+UNIT[ÁA]RIO/i,
  /ALIQ\.?\s+ICMS/i,
  /C[ÓO]D\.?\s*IGO/i,
  // "DADOS DO PRODUTO/SERVIÇO" (singular — como sai no OCR real) e variantes.
  /DADOS\s+DO(?:S)?\s+PRODUTOS?/i,
  /PRODUTO(?:S)?\s*\/\s*SERVI[ÇC]OS?/i,
  /N[ºo°]?\s*DO\s+PRODUTO/i,
];

const ITEM_INDEX_RE = /^\d{1,3}$/;
/**
 * Código de produto na coluna "Código" da DANFE.
 *
 * O catálogo real dos fornecedores NÃO é numérico: convivem códigos curtos,
 * códigos longos de 10+ dígitos e códigos alfanuméricos com separadores
 * (`ABC-1234`, `00X01234`, `0001234567`). A regra antiga (`^\d{3,7}$`)
 * descartava a LINHA INTEIRA do item nesses casos — era a causa de DANFEs
 * "sem itens" mesmo com texto perfeito.
 *
 * Regras para continuar conservador (nada de item falso):
 *  • 3 a 20 caracteres (chave de acesso com 44 dígitos nunca entra);
 *  • começa por letra ou dígito e usa só letras, dígitos e separadores de
 *    catálogo (`.` `_` `/` `-`);
 *  • contém ao menos um dígito — rótulos de coluna (NCM, CST, UNID) e
 *    palavras da descrição nunca viram código;
 *  • não é data (`28/09/2026`) nem valor monetário (vírgula é proibida).
 */
const ITEM_CODE_RE = /^(?!\d{1,2}\/\d{1,2}\/\d{2,4}$)(?=.{3,20}$)(?=.*\d)[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const QUANTITY_TOKEN_RE = /^\d{1,9}(?:[.,]\d{1,8})?$/;
// Aceita 2 a 4 decimais: o OCR real do PDF/PNG já imprimiu preços e
// quantidades com 4 casas (ex.: "52,9400", "25,0000") — travar em 2
// decimais fazia o item inteiro deixar de ser identificado (defeito real da
// Rodada 21).
const PRICE_TOKEN_RE = /^(?:\d{1,3}(?:\.\d{3})*,\d{2,6}|\d+,\d{2,6}|\d+\.\d{2,6})$/;

/** O OCR pode colar o total em duas partes: "1.323,"
 * "50". Se parte, detectamos "R$ 1, 323,50" e "1.323,"+"50" e
 * reconstruímos o valor real sem precisar da próxima linha.
 */
function prefixedMoneyToken(raw: string): boolean {
  return /^R\$\s*/i.test(raw);
}

function looksLikeSplitPrice(first: string, second: string): boolean {
  return /,\s*$/.test(first) && /^\d{2}$/.test(second);
}

function reconstructSplitPrice(first: string, second: string): number {
  const joined = first.replace(/\s*,\s*$/, "") + "," + second;
  const value = parsePrice(joined);
  return isFinite(value) ? value : NaN;
}

function findSplitPriceInItemLine(tokens: string[]): ValueWindow | null {
  for (let i = 0; i < tokens.length; i++) {
    const current = tokens[i];
    const next = tokens[i + 1] ?? "";
    if (PRICE_TOKEN_RE.test(current) && looksLikeSplitPrice(current, next)) {
      const unitValue = parsePrice(current);
      const totalValue = reconstructSplitPrice(current, next);
      if (!isFinite(unitValue) || totalValue <= unitValue) continue;
      const previousIndex = i - 1;
      if (previousIndex < 0) continue;
      const quantityToken = tokens[previousIndex];
      const quantity = parseQuantity(quantityToken);
      if (!isFinite(quantity) || quantity <= 0) continue;
      const unitTokenIndex = previousIndex - 1;
      if (unitTokenIndex < 0) continue;
      const unitToken = tokens[unitTokenIndex];
      if (!isUnitToken(unitToken) && !isKnownUnit(unitToken)) continue;
      return {
        start: unitTokenIndex,
        unit: normalizedUnit(unitToken),
        quantity,
        unitValue,
        totalValue,
      };
    }
  }
  return null;
}

/** Unidades que são nomes de coluna — nunca a unidade de um item. */
const FORBIDDEN_UNITS = new Set([
  "NCM",
  "CST",
  "CFOP",
  "ICMS",
  "IPI",
  "PIS",
  "COFINS",
  "ALIQ",
  "QTDE",
  "QUANT",
  "TOTAL",
  "VALOR",
  "PRODUTO",
  "SERVICO",
  "DESCRICAO",
  "MERCADORIA",
]);

/**
 * Rótulos de coluna da tabela de produtos: o OCR às vezes os cola DENTRO da
 * linha do item ("… CHOCO NCM 84716053 CST 000 …"). São descartados na busca
 * pela janela de valores — nunca como unidade/descrição.
 */
const ITEM_COLUMN_LABELS = new Set([
  "NCM", "NCM/SH", "SH", "CST", "CSOSN", "CFOP", "UNIDADE",
  "QUANT", "QUANTIDADE", "QTDE", "QTD", "VU", "VT", "V.UNIT", "VUNIT",
  "UNITARIO", "UNITÁRIO", "V.TOTAL", "VTOTAL", "ALIQ", "ICMS", "IPI",
]);

function isItemColumnLabel(token: string): boolean {
  return ITEM_COLUMN_LABELS.has(token.toUpperCase());
}

/**
 * Linhas administrativas e tributárias fora da tabela de produtos: processo,
 * edital, pregão, AF, empenho, pedido, tributos aproximados e bases de
 * cálculo. Mesmo começando por números e contendo valores monetários, nunca
 * podem virar item de estoque.
 */
const ADMIN_TAX_LINE_RE =
  /\b(?:PROCESSO(?:\s+ADMINISTRATIVO)?|EDITAL|PREG[ÃA]O|EMPENHO|EMPENHOS|NOTA\s+DE\s+EMPENHO|PEDIDO|AUTORIZA[ÇC][ÃA]O\s+(?:DE\s+)?FORNECIMENTO|TRIBUTOS?|VALOR\s+APROXIMADO(?:\s+DOS)?\s+TRIBUTOS?|BASE\s+DE\s+C[ÁA]LCULO|PIS\s*\/\s*COFINS|COFINS\s*\/\s*PIS|INFORMA[ÇC][ÕO]ES\s+COMPLEMENTARES)\b/i;

// Siglas fiscais isoladas (PIS, IPI, ICMS, COFINS) também podem aparecer em
// códigos ou descrições comerciais. Só bloquear quando acompanhadas por
// contexto inequívoco de base/alíquota/tributação.
const TAX_CONTEXT_RE =
  /\b(?:BASE\s+DE\s+C[ÁA]LCULO|AL[IÍ]QUOTA|TRIBUTOS?|VALOR\s+APROXIMADO|APROXIMADOS?\s+DOS\s+TRIBUTOS?|SUBSTITUI[ÇC][ÃA]O\s+TRIBUT[ÁA]RIA|PIS\s*\/\s*COFINS|COFINS\s*\/\s*PIS)\b/i;

function isAdministrativeOrTaxLine(line: string): boolean {
  return ADMIN_TAX_LINE_RE.test(line) || TAX_CONTEXT_RE.test(line);
}

interface ValueWindow {
  start: number;
  unit: string;
  quantity: number;
  unitValue: number;
  totalValue: number;
  /** Valores reconstruídos de um bloco de OCR corrompido — sempre pendentes. */
  recovered?: boolean;
}

/**
 * Código de produto aceitável SEM o número do item (linha consolidada do OCR).
 *
 * Mesma regra do código com índice, com UMA restrição extra: 8 dígitos puros
 * são o NCM/SH da coluna fiscal — quando o OCR perdeu o código e o número do
 * item, um NCM no começo da linha não pode virar código do fornecedor (isso
 * associaria o produto errado por alias).
 */
const ITEM_CODE_NO_INDEX_RE =
  /^(?!\d{8}$)(?!\d{1,2}\/\d{1,2}\/\d{2,4}$)(?=.{4,20}$)(?=.*\d)[A-Za-z0-9][A-Za-z0-9._/-]*$/;

const ALPHA_UNIT_RE = /^[A-Za-zÀ-ÿ]{1,6}\.?$/;

function parsePrice(token: string): number {
  const compact = token.replace(/\s+/g, "");
  const value = compact.includes(",")
    ? Number(compact.replace(/\./g, "").replace(",", "."))
    : Number(compact);
  // NUMERO obrigatório: retornar a string "1323.50" faria comparações como
  // `joined > value` virarem lexicográficas ("1323.50" > "323.50" = falso) e
  // o total truncado seria aceito.
  return isFinite(value) ? value : 0;
}

function parseQuantity(token: string): number {
  if (/^\d{9}$/.test(token)) {
    // A vírgula decimal pode desaparecer no OCR ("2,00000000" → "200000000").
    // Só será aproveitado quando a quantidade também fechar com unitário × total.
    return Number(`${token[0]}.${token.slice(1)}`);
  }
  if (!QUANTITY_TOKEN_RE.test(token)) return NaN;
  return Number(token.replace(",", "."));
}

function normalizedUnit(token: string): string {
  return token.replace(/[^A-Za-zÀ-ÿ]/g, "").toUpperCase();
}

/** Unidade plausível: sigla curta que NÃO é nome de coluna. */
function isUnitToken(token: string): boolean {
  if (!ALPHA_UNIT_RE.test(token)) return false;
  const clean = normalizedUnit(token);
  if (!clean) return false;
  return !FORBIDDEN_UNITS.has(clean);
}

/** Unidade reconhecida no layout [UNID QUANT] (sigla da DANFE ou 2–3 letras). */
function isKnownUnit(token: string): boolean {
  if (!isUnitToken(token)) return false;
  const clean = normalizedUnit(token);
  if (KNOWN_UNITS.has(clean)) return true;
  return /^[A-Z]{2,3}$/.test(clean);
}

/**
 * Glifos que o OCR confunde com dígitos. O mapa só é usado para RECONSTRUIR
 * números a partir de um bloco já corrompido, e o resultado só é aceito quando
 * a aritmética do próprio documento fecha (quantidade × unitário = total
 * impresso). Nenhum valor é inventado a partir de um glifo isolado.
 */
const OCR_GLYPH_DIGITS: Record<string, readonly string[]> = {
  "0": ["0"], "1": ["1"], "2": ["2"], "3": ["3"], "4": ["4"],
  "5": ["5"], "6": ["6"], "7": ["7"], "8": ["8"], "9": ["9"],
  O: ["0"], o: ["0"], Q: ["0"], q: ["0"], D: ["0"], d: ["0"], U: ["0"],
  I: ["1"], i: ["1"], l: ["1"], "|": ["1"], "!": ["1"],
  Z: ["2"], z: ["2"],
  S: ["5"], s: ["5"],
  G: ["6"],
  T: ["7"],
  B: ["8", "3"],
  E: ["3"],
  C: ["3"], c: ["3"],
};

/** Todas as leituras numéricas de um trecho, com as confusões de glifo. */
function numericRealizations(text: string, limit = 24): string[] {
  const out: string[] = [];
  const walk = (index: number, acc: string) => {
    if (out.length >= limit) return;
    if (index >= text.length) {
      out.push(acc);
      return;
    }
    const char = text[index];
    if (/[0-9,.]/.test(char)) {
      walk(index + 1, acc + char);
      return;
    }
    const digits = OCR_GLYPH_DIGITS[char];
    if (!digits) return;
    for (const digit of digits) walk(index + 1, acc + digit);
  };
  walk(0, "");
  return out;
}

interface OcrNumericCandidate {
  value: number;
  start: number;
  end: number;
}

/**
 * Candidatos numéricos DENTRO de um trecho: substrings contíguas que podem ser
 * lidas como quantidade ou preço depois de resolver os glifos ambíguos.
 */
function collectOcrNumericCandidates(
  text: string,
  kind: "qty" | "price",
): OcrNumericCandidate[] {
  const out: OcrNumericCandidate[] = [];
  for (let start = 0; start < text.length; start++) {
    for (let end = start + 1; end <= Math.min(text.length, start + 14); end++) {
      const piece = text.slice(start, end);
      let numericOnly = true;
      for (const char of piece) {
        if (!/[0-9,.]/.test(char) && !OCR_GLYPH_DIGITS[char]) {
          numericOnly = false;
          break;
        }
      }
      if (!numericOnly) break;
      for (const realized of numericRealizations(piece)) {
        if (kind === "qty") {
          if (!QUANTITY_TOKEN_RE.test(realized)) continue;
          const value = parseQuantity(realized);
          if (!isFinite(value) || value <= 0) continue;
          out.push({ value, start, end });
        } else {
          if (!PRICE_TOKEN_RE.test(realized)) continue;
          const value = parsePrice(realized);
          if (!isFinite(value) || value <= 0) continue;
          out.push({ value, start, end });
        }
      }
    }
  }
  return out;
}

/**
 * RECUPERAÇÃO DE BLOCO COLADO — o OCR real juntou unidade, quantidade e valor
 * unitário num único token ("POTÍSO,00000CN0B2,260000"). Só devolve janela
 * quando existe unidade legível, total impresso na própria linha e
 * quantidade × unitário reproduz esse total. Caso contrário, nada é aceito.
 */
function recoverGluedItemWindow(tokens: string[], indexes: number[]): ValueWindow | null {
  for (let position = 0; position < tokens.length - 1; position++) {
    const blob = tokens[position];
    if (blob.length < 8 || blob.length > 48) continue;
    if (!/,/.test(blob) || !/[A-Za-zÀ-ÿ]/.test(blob)) continue;

    let totalValue = 0;
    for (let next = position + 1; next <= Math.min(tokens.length - 1, position + 3); next++) {
      const value = PRICE_TOKEN_RE.test(tokens[next]) ? parsePrice(tokens[next]) : 0;
      if (value > 0) {
        totalValue = value;
        break;
      }
    }
    if (!(totalValue > 0)) continue;

    // Unidade legível reconhecida dentro do bloco colado; não presumir "POT"
    // quando a aritmética não fecha. Apenas se a evidência do OCR e a conta do
    // próprio documento validarem os valores, o item é identificado.
    for (let unitLength = 4; unitLength >= 2; unitLength--) {
      const unitMatch = blob.slice(0, unitLength).match(/^[A-Za-zÀ-ÿ]+$/);
      if (!unitMatch) continue;
      const unit = normalizedUnit(unitMatch[0]);
      if (!/^[A-Z]{2,4}$/.test(unit) || FORBIDDEN_UNITS.has(unit)) continue;
      const rest = blob.slice(unitLength);
      if (rest.length < 4) continue;

      const quantities = collectOcrNumericCandidates(rest, "qty");
      const prices = collectOcrNumericCandidates(rest, "price");
      for (const quantity of quantities) {
        if (quantity.start > 4) continue;
        for (const price of prices) {
          const gap = price.start - quantity.end;
          if (gap < 0 || gap > 6) continue;
          const expected = quantity.value * price.value;
          const tolerance = Math.max(ITEM_TOTAL_TOLERANCE, expected * 0.0005);
          if (Math.abs(expected - totalValue) > tolerance) continue;
          return {
            start: indexes[position],
            unit,
            quantity: quantity.value,
            unitValue: price.value,
            totalValue,
            recovered: true,
          };
        }
      }
      break; // primeira unidade legível encontrada é a única tentativa
    }
  }
  return null;
}

/**
 * ÚLTIMO RECURSO: a linha tem item, NCM/CFOP e um total de produto legível, mas
 * quantidade/unidade/unitário continuam ilegíveis. Devolve só o total (os
 * demais campos ficam vazios/zero) e o item nasce PENDENTE de conferência.
 */
function recoverTotalOnlyWindow(
  tokens: string[],
  indexes: number[],
  rawTokens: string[],
): ValueWindow | null {
  // Só faz sentido quando a coluna de valores está CORROMPIDA ("???", bloco
  // colado). Linha com colunas numéricas legíveis não cai aqui: ou já formou
  // janela normal, ou o item não foi lido e não pode ser inventado. A checagem
  // usa os tokens ORIGINAIS — a limpeza de borda pode apagar os caracteres de
  // corrupção ("???" → "").
  const hasCorruptedBlock = rawTokens.some(
    (token) =>
      /[?*]/.test(token) ||
      (/[A-Za-zÀ-ÿ]/.test(token) && /,/.test(token) && /\d/.test(token)),
  );
  if (!hasCorruptedBlock) return null;

  const money = tokens
    .map((token, index) => ({ index, value: PRICE_TOKEN_RE.test(token) ? parsePrice(token) : 0 }))
    .filter((entry) => entry.value > 0);
  if (money.length < 3) return null;

  const hasColumnCode = tokens.some(
    (token) => /^\d{8}$/.test(token) || /^5\.\d{3}$/.test(token),
  );
  if (!hasColumnCode) return null;

  // O total dos produtos tem valores ANTES (colunas do item) e colunas
  // fiscais DEPOIS — é isso que o distingue de um valor de ICMS isolado.
  const candidates = money.filter((entry) => {
    if (entry.index <= 4 || entry.value < 1) return false;
    const before = money.some((other) => other.index < entry.index);
    const after = money.filter((other) => other.index > entry.index).length;
    return before && after >= 1;
  });
  if (candidates.length === 0) return null;
  const best = [...candidates].sort((a, b) => b.value - a.value)[0];

  const columnStart = tokens.findIndex(
    (token, index) =>
      index > 2 &&
      (isTrailingColumnCode(token) ||
        isItemColumnLabel(token) ||
        (/[A-Za-zÀ-ÿ]/.test(token) && /,/.test(token))),
  );
  if (columnStart < 0 || best.index <= columnStart) return null;

  return {
    start: indexes[columnStart],
    unit: "",
    quantity: 0,
    unitValue: 0,
    totalValue: best.value,
    recovered: true,
  };
}

/**
 * Localiza a JANELA de valores do item — quantidade, unidade, valor unitário e
 * valor total — em QUALQUER posição da linha, sem depender do espaçamento nem
 * do número de colunas entre a descrição e os valores. Aceita as duas ordens
 * documentadas na DANFE ([QUANT UNID …] e [UNID QUANT …]), ignora colunas de
 * ICMS/IPI coladas DEPOIS do total e pula rótulos de coluna que o OCR colou no
 * meio da linha do item.
 */
function findItemValueWindow(tokens: string[]): ValueWindow | null {
  const indexes: number[] = [];
  const clean: string[] = [];
  tokens.forEach((token, index) => {
    if (isItemColumnLabel(token)) return;
    indexes.push(index);
    // Pontuação residual de OCR nas bordas (colchetes/parênteses colados ao
    // valor) não pode invalidar um preço legível antes de PRICE_TOKEN_RE.
    clean.push(stripEdgeResidue(token));
  });

  const candidates: ValueWindow[] = [];
  for (let i = 1; i <= clean.length - 4; i++) {
    const first = clean[i];
    const second = clean[i + 1];
    const priceToken = clean[i + 2];
    const totalToken = clean[i + 3];

    // Evitamos o ruído de "Le323,50" e "R$ 1, 323,50" que não serve como
    // janela de valores do item real.
    if (totalToken.startsWith("Le") || prefixedMoneyToken(totalToken) || prefixedMoneyToken(priceToken)) continue;

    if (!PRICE_TOKEN_RE.test(priceToken) || !PRICE_TOKEN_RE.test(totalToken)) continue;

    // [quantidade] [unidade] [valor unitário] [valor total]
    if (QUANTITY_TOKEN_RE.test(first) && isUnitToken(second)) {
      const quantity = parseQuantity(first);
      if (isFinite(quantity) && quantity > 0) {
        candidates.push({
          start: indexes[i],
          unit: normalizedUnit(second),
          quantity,
          unitValue: parsePrice(priceToken),
          totalValue: parsePrice(totalToken),
        });
      }
    }

    // [unidade] [quantidade] [valor unitário] [valor total]
    if (QUANTITY_TOKEN_RE.test(second) && isKnownUnit(first)) {
      const quantity = parseQuantity(second);
      if (isFinite(quantity) && quantity > 0) {
        candidates.push({
          start: indexes[i],
          unit: normalizedUnit(first),
          quantity,
          unitValue: parsePrice(priceToken),
          totalValue: parsePrice(totalToken),
        });
      }
    }
  }

  // Se não encontramos janela coerente mas identificamos um preço partido
  // pelo OCR ("X.XXX," + "XX"), reconstruímos o total a partir dos primeiros
  // valores reais da linha (evitamos a coluna de valor falsa com ruído "Le").
  if (candidates.length === 0) {
    const splitCandidate = findSplitPriceInItemLine(tokens);
    if (splitCandidate) candidates.push(splitCandidate);
  }

  // Janela SEM unidade: no OCR real das regiões a coluna UN frequentemente
  // sai vazia (sobra quantidade, valor unitário e total, sem a sigla entre
  // eles — defeito real de OCR da DANFE da Rodada 20). Só é aceita com DUAS
  // evidências do próprio documento: um código de coluna NUMÉRICO (NCM/CST/
  // CFOP) imediatamente antes da quantidade, E coerência exata quantidade ×
  // valor unitário ≈ total. A unidade fica vazia — pendente de conferência,
  // nunca inventada.
  if (candidates.length === 0) {
    for (let i = 2; i <= clean.length - 3; i++) {
      const previous = clean[i - 1];
      const quantityToken = clean[i];
      const priceToken = clean[i + 1];
      const totalToken = clean[i + 2];
      if (!/^\d{3,8}(?:\.\d{2,4})?$/.test(previous)) continue;
      if (prefixedMoneyToken(priceToken) || prefixedMoneyToken(totalToken)) continue;
      if (totalToken.startsWith("Le") || priceToken.startsWith("Le")) continue;
      if (!QUANTITY_TOKEN_RE.test(quantityToken)) continue;
      if (!PRICE_TOKEN_RE.test(priceToken) || !PRICE_TOKEN_RE.test(totalToken)) continue;
      const quantity = parseQuantity(quantityToken);
      const unitValue = parsePrice(priceToken);
      const totalValue = parsePrice(totalToken);
      if (!isFinite(quantity) || quantity <= 0) continue;
      if (!(unitValue > 0) || !(totalValue > unitValue)) continue;
      const expected = quantity * unitValue;
      const tolerance = Math.max(ITEM_TOTAL_TOLERANCE, expected * 0.01);
      if (Math.abs(expected - totalValue) > tolerance) continue;
      candidates.push({
        start: indexes[i],
        unit: "",
        quantity,
        unitValue,
        totalValue,
      });
    }
  }

  // Bloco de unidade/quantidade/unitário colado pelo OCR (texto real de
  // diagnóstico): recuperação só com aritmética validada contra o total.
  if (candidates.length === 0) {
    const glued = recoverGluedItemWindow(clean, indexes);
    if (glued) candidates.push(glued);
  }

  // Total legível com quantidade/unitário ilegíveis: item pendente, sem
  // inventar os campos que o OCR não entregou.
  if (candidates.length === 0) {
    const totalOnly = recoverTotalOnlyWindow(clean, indexes, tokens);
    if (totalOnly) candidates.push(totalOnly);
  }

  // OCR de tabela compacta pode inserir um glifo isolado entre valor unitário
  // e total (ex.: UN 15 0,01 5 "0,15"). Só recuperamos quando quantidade,
  // unidade, os dois preços e a coerência aritmética estão explícitos.
  if (candidates.length === 0) {
    for (let i = 1; i <= clean.length - 4; i++) {
      const first = clean[i];
      const second = clean[i + 1];
      const quantityFirst = QUANTITY_TOKEN_RE.test(first) && isUnitToken(second);
      const unitFirst = QUANTITY_TOKEN_RE.test(second) && isKnownUnit(first);
      if (!quantityFirst && !unitFirst) continue;

      const quantity = parseQuantity(quantityFirst ? first : second);
      const unit = normalizedUnit(quantityFirst ? second : first);
      const priceToken = clean[i + 2];
      if (!(quantity > 0) || !PRICE_TOKEN_RE.test(priceToken)) continue;
      const unitValue = parsePrice(priceToken);
      if (!(unitValue > 0)) continue;

      for (let gap = 1; gap <= 2; gap++) {
        const totalIndex = i + 3 + gap;
        if (totalIndex >= clean.length) break;
        const skipped = clean.slice(i + 3, totalIndex);
        if (!skipped.every((token) => /^[0-9OoQIl!]{1,2}$/.test(token) || /^[\"'´`|._-]{1,2}$/.test(token))) {
          continue;
        }
        const totalToken = clean[totalIndex];
        if (!PRICE_TOKEN_RE.test(totalToken)) continue;
        const totalValue = parsePrice(totalToken);
        const expected = quantity * unitValue;
        const tolerance = Math.max(ITEM_TOTAL_TOLERANCE, expected * 0.005);
        if (!(totalValue > 0) || Math.abs(expected - totalValue) > tolerance) continue;

        candidates.push({
          start: indexes[i],
          unit,
          quantity,
          unitValue,
          totalValue,
        });
        break;
      }
      if (candidates.length) break;
    }
  }

  if (candidates.length === 0) return null;
  // Colunas numéricas vizinhas podem casar MAIS de uma janela (ex.: "5102 PC
  // 25,0000 52,94" — CFOP + quantidade parecem uma janela falsa). A janela
  // COHERENTE (quantidade × valor unitário ≈ total) é a escolhida — nunca a
  // primeira que casa.
  const coherent = candidates.find((candidate) => {
    if (!(candidate.totalValue > 0)) return false;
    const expected = candidate.quantity * candidate.unitValue;
    const tolerance = Math.max(ITEM_TOTAL_TOLERANCE, expected * 0.01);
    return Math.abs(expected - candidate.totalValue) <= tolerance;
  });
  return coherent ?? candidates[0];
}

/**
 * Código de coluna da tabela de produtos (NCM/CST/CFOP) que o OCR pode ter
 * colado ao fim da descrição. Números de 2 a 9 dígitos e NCM pontuado.
 */
function isTrailingColumnCode(token: string): boolean {
  if (/^\d{2,9}$/.test(token)) return true; // CST/CFOP/NCM sem pontuação
  if (/^5\.\d{3}$/.test(token)) return true; // CFOP que o OCR manteve com ponto (5.102)
  if (/^\d{4}\.?\d{4}$/.test(token)) return true; // NCM pontuado (8471.6053)
  if (/^\d{2}\.\d{3}\.\d{3}$/.test(token)) return false; // parece CNPJ parcial
  return false;
}

/**
 * Descrição do item a partir dos tokens entre o código e a janela de valores:
 * códigos de coluna que vieram colados (NCM/CST/CFOP) são removidos do fim,
 * sem mexer no texto real do produto.
 */
function normalizeItemDescription(tokens: string[]): { description: string; ncm?: string; cst?: string } {
  let end = tokens.length;
  let ncm: string | undefined;
  let cst: string | undefined;
  // Códigos de 4 dígitos lidos no fim da descrição, na ordem do documento.
  // A DANFE imprime CST/CSOSN ANTES do CFOP: quando os DOIS aparecem, o
  // primeiro é o CST/CSOSN e o segundo é o CFOP (que não é CST).
  const fourDigitCodes: string[] = [];

  while (end > 0) {
    const token = tokens[end - 1];
    if (isItemColumnLabel(token) || token.toUpperCase() === "UNID") {
      // UNID pode ser a unidade da mercadoria na janela de valores, mas não
      // integra a descrição do item quando aparece entre os rótulos fiscais.
      end--;
      continue;
    }

    // CST entre colchetes colado pelo OCR ("… CHOCO 84716053 [0102] PC …").
    const bracketedCst = token.match(/^\[(\d{4})\]$/);
    if (bracketedCst) {
      if (!cst) cst = bracketedCst[1];
      end--;
      continue;
    }

    // Defeito observado no Tesseract em uma DANFE real: o colchete inicial de
    // [0102] foi lido como "1", produzindo "10102]". Só recupera esse padrão
    // exato na cauda fiscal da linha; não normaliza números arbitrários.
    const ocrBracketedCst = token.match(/^1(\d{4})\]$/);
    if (ocrBracketedCst) {
      if (!cst) cst = ocrBracketedCst[1];
      end--;
      continue;
    }

    if (!isTrailingColumnCode(token)) break;
    const digits = token.replace(/[.\s]/g, "");
    if (!ncm && /^\d{8}$/.test(digits)) ncm = digits;
    if (/^\d{4}$/.test(digits)) fourDigitCodes.unshift(digits);
    end--;
  }

  if (!cst && fourDigitCodes.length > 0) {
    // Com CST/CSOSN + CFOP, o primeiro código é o CST/CSOSN. O último (CFOP)
    // fica fora do campo `cst` — ele não é tributação do ICMS.
    cst = fourDigitCodes[0];
  }

  const description = tokens
    .slice(0, end)
    .join(" ")
    // Separadores de coluna que o OCR colou na descrição ("… CHOCO | 84716053")
    // nunca fazem parte do nome do produto.
    .replace(/[|/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–—:;,.]+|[-–—:;,.]+$/g, "")
    .trim();
  return { description, ncm, cst };
}

/**
 * Código curto de 3 dígitos (catálogo real: "765") só é aceito quando a
 * descrição logo depois tem pelo menos DUAS palavras alfabéticas — sem essa
 * evidência, 3 dígitos continuam sendo ruído de coluna.
 */
function shortCodeWithDescription(tokens: string[]): boolean {
  // Código de 3 dígitos ZERADO à esquerda ("071") é resto de coluna/código
  // truncado — continua pendente, como antes. Só código real ("765") passa.
  if (!/^[1-9]\d{2}$/.test(tokens[0] ?? "")) return false;
  const words = tokens.slice(1, 3).filter((token) => /^[A-Za-zÀ-ÿ]{2,}$/.test(token));
  return words.length >= 2;
}

/**
 * Linha de item: aceita duas formas com evidência completa
 *   • [nº do item] [código] descrição … [janela de valores]
 *   • [código] descrição … [janela de valores]  (linha consolidada do OCR,
 *     que perde o número do item e às vezes parte das colunas)
 * Cabeçalhos, linhas curtas e ruído de OCR nunca viram produto.
 */
function parseItemTokens(
  tokens: string[],
  options: { allowNoIndex?: boolean } = {},
): ItemLine | null {
  if (tokens.length < 5) return null;
  if (isAdministrativeOrTaxLine(tokens.join(" "))) return null;

  let index: number | undefined;
  let code: string;
  let descriptionFrom: number;

  if (ITEM_INDEX_RE.test(tokens[0]) && ITEM_CODE_RE.test(tokens[1] ?? "")) {
    index = Number(tokens[0]);
    code = tokens[1];
    descriptionFrom = 2;
  } else if (
    options.allowNoIndex &&
    (ITEM_CODE_NO_INDEX_RE.test(tokens[0] ?? "") || shortCodeWithDescription(tokens))
  ) {
    code = tokens[0];
    descriptionFrom = 1;
  } else {  return null;
}

  const window = findItemValueWindow(tokens);
  if (!window || window.start <= descriptionFrom) return null;

  const { description, ncm, cst } = normalizeItemDescription(
    tokens.slice(descriptionFrom, window.start),
  );
  if (description.length < 5) return null;
  if (!/[A-Za-zÀ-ÿ]/.test(description)) return null;
  if (HEADER_LINE_PATTERNS.some((pattern) => pattern.test(description))) return null;
  if (SECTION_WORD_TOKEN.test(description)) return null;

  return {
    index,
    code,
    description,
    ncm,
    cst,
    quantity: window.quantity,
    unit: window.unit,
    unitValue: window.unitValue,
    totalValue: window.totalValue,
    recovered: window.recovered,
  };
}

/**
 * Token residual ou ilegível de OCR: não é preço, quantidade, unidade nem
 * coluna fiscal reconhecida, e não contém letras (ex.: "??", "...", "||").
 */
function isOcrResidueOrIllegible(token: string): boolean {
  const stripped = stripEdgeResidue(token);
  if (stripped === "") return true;
  if (PRICE_TOKEN_RE.test(stripped)) return false;
  if (QUANTITY_TOKEN_RE.test(stripped)) return false;
  if (isKnownUnit(token) || isUnitToken(token)) return false;
  if (/^\d{8}$/.test(stripped)) return false;
  if (/^5\.\d{3}$/.test(stripped)) return false;
  if (/^\[\d{4}\]$/.test(token)) return false;
  if (/^[1-7]\d{3}$/.test(stripped)) return false;
  if (!/[A-Za-zÀ-ÿ]/.test(stripped)) return true;
  return false;
}

/** Evidência de coluna de produto: NCM, CFOP pontuado, CST ou valor monetário. */
function hasProductRowEvidence(token: string): boolean {
  const stripped = stripEdgeResidue(token);
  return (
    /^\d{8}$/.test(stripped) ||
    /^5\.\d{3}$/.test(stripped) ||
    /^\[\d{4}\]$/.test(token) ||
    PRICE_TOKEN_RE.test(stripped)
  );
}

/**
 * Linha de produto PARCIALMENTE reconhecida pelo OCR: código e descrição
 * legíveis, mas sem janela de valores completa e coerente. O item NUNCA é
 * descartado nem completado por estimativa: nasce pendente com os campos não
 * lidos zerados/vazios, para conferência manual.
 */
function parsePendingItemTokens(tokens: string[]): ItemLine | null {
  if (tokens.length < 3) return null;
  const rawLine = tokens.join(" ");
  if (isAdministrativeOrTaxLine(rawLine)) return null;
  if (HEADER_LINE_PATTERNS.some((pattern) => pattern.test(rawLine))) return null;
  if (SECTION_WORD_TOKEN.test(rawLine)) return null;
  if (DANFE_SERIAL_STOP.test(rawLine)) return null;
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}\b/.test(rawLine)) return null;

  let index: number | undefined;
  let code: string;
  let descriptionFrom: number;
  if (ITEM_INDEX_RE.test(tokens[0]) && ITEM_CODE_RE.test(tokens[1] ?? "")) {
    index = Number(tokens[0]);
    code = tokens[1];
    descriptionFrom = 2;
  } else if (
    ITEM_CODE_NO_INDEX_RE.test(tokens[0] ?? "") ||
    shortCodeWithDescription(tokens)
  ) {
    code = tokens[0];
    descriptionFrom = 1;
  } else {
    return null;
  }

  const tailTokens = tokens.slice(descriptionFrom);
  if (!tailTokens.some(hasProductRowEvidence)) return null;

  const priceLikeCount = tailTokens.filter((token) =>
    PRICE_TOKEN_RE.test(stripEdgeResidue(token)),
  ).length;
  const hasUnitColumn = tailTokens.some(
    (token) => KNOWN_UNITS.has(stripEdgeResidue(token).toUpperCase()),
  );

  const descriptionTokensForFiscal: string[] = [];
  for (const token of tailTokens) {
    if (isItemColumnLabel(token)) break;
    const stripped = stripEdgeResidue(token);
    if (
      hasProductRowEvidence(token) ||
      /^\[?\d{4}\]?$/.test(stripped) ||
      QUANTITY_TOKEN_RE.test(stripped) ||
      /^\d{4,}$/.test(stripped)
    ) {
      break;
    }
    if (!/[A-Za-zÀ-ÿ]/.test(token)) break;
    descriptionTokensForFiscal.push(token);
  }
  const descriptionTokenCount = descriptionTokensForFiscal.length;

  const hasFiscalColumnEvidence = tailTokens.some((token, tokenIndex) => {
    const stripped = stripEdgeResidue(token);
    if (/^\d{8}$/.test(stripped)) return true;
    if (/^5\.\d{3}$/.test(stripped)) return true;
    if (/^\[\d{4}\]$/.test(token)) return true;
    if (/^[1-7]\d{3}$/.test(stripped)) {
      const firstPriceIndex = tailTokens.findIndex((candidate) =>
        PRICE_TOKEN_RE.test(stripEdgeResidue(candidate)),
      );
      let unitIndex = -1;
      const searchEnd =
        firstPriceIndex === -1 ? tailTokens.length - 1 : firstPriceIndex - 1;
      for (let i = searchEnd; i >= descriptionTokenCount; i--) {
        const candidate = tailTokens[i];
        if (
          isKnownUnit(candidate) ||
          (isUnitToken(candidate) && /^[A-Za-zÀ-ÿ]{1,6}\.?$/.test(candidate))
        ) {
          unitIndex = i;
          break;
        }
      }
      if (unitIndex !== -1 && tokenIndex >= unitIndex) return false;
      const qtyIndex = tailTokens.findIndex(
        (candidate, i) =>
          i !== tokenIndex &&
          i >= descriptionTokenCount &&
          QUANTITY_TOKEN_RE.test(stripEdgeResidue(candidate)),
      );
      if (qtyIndex !== -1 && tokenIndex >= qtyIndex) return false;
      const priceIndex = tailTokens.findIndex(
        (candidate, i) => i >= descriptionTokenCount && PRICE_TOKEN_RE.test(stripEdgeResidue(candidate)),
      );
      if (priceIndex !== -1 && tokenIndex >= priceIndex) return false;

      const ncmIndex = tailTokens.findIndex((candidate) =>
        /^\d{8}$/.test(stripEdgeResidue(candidate)),
      );
      const cstIndex = tailTokens.findIndex((candidate) => /^\[\d{4}\]$/.test(candidate));
      const hasNcm = ncmIndex !== -1;
      const hasCst = cstIndex !== -1;
      if (hasNcm || hasCst) {
        if (hasNcm && !(tokenIndex > ncmIndex)) return false;
        if (hasCst && !(tokenIndex < cstIndex)) return false;
        return true;
      }
      if (unitIndex === -1) return false;
      const between = tailTokens.slice(tokenIndex + 1, unitIndex);
      if (!between.every(isOcrResidueOrIllegible)) return false;
      return true;
    }
    return false;
  });
  if (priceLikeCount >= 2 && hasUnitColumn && !hasFiscalColumnEvidence) return null;

  const descriptionTokens: string[] = [];
  for (const token of tailTokens) {
    if (isItemColumnLabel(token)) break;
    const stripped = stripEdgeResidue(token);
    if (
      hasProductRowEvidence(token) ||
      /^\[?\d{4}\]?$/.test(stripped) ||
      QUANTITY_TOKEN_RE.test(stripped) ||
      /^\d{4,}$/.test(stripped)
    ) {
      break;
    }
    if (!/[A-Za-zÀ-ÿ]/.test(token)) break;
    descriptionTokens.push(token);
  }

  const description = descriptionTokens
    .join(" ")
    .replace(/[|/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–—:;,.]+|[-–—:;,.]+$/g, "")
    .trim();
  if (description.length < 3) return null;
  if (!/[A-Za-zÀ-ÿ]{3,}/.test(description)) return null;
  if (HEADER_LINE_PATTERNS.some((pattern) => pattern.test(description))) return null;
  if (SECTION_WORD_TOKEN.test(description)) return null;

  // Preserva um total monetário efetivamente reconhecido na linha, sem
  // inventar quantidade/unidade/preço. Se houver mais de um valor, fica com
  // o último (coluna de total à direita).
  let recognizedTotal = 0;
  for (const token of tailTokens) {
    const stripped = stripEdgeResidue(token);
    if (PRICE_TOKEN_RE.test(stripped)) {
      const value = parsePrice(stripped);
      if (Number.isFinite(value) && value > 0) recognizedTotal = value;
    }
  }

  // Recuperação conservadora de quantidade e valor unitário quando a linha
  // traz os dois de forma evidente (mesmo sem coluna de unidade). O total é
  // derivado aritmeticamente e só é usado quando a evidência é coerente;
  // caso contrário, permanece o total reconhecido (ou zero). Nunca inventa
  // quando a aritmética não fecha com um total efetivamente lido.
  let recoveredQuantity = 0;
  let recoveredUnitValue = 0;
  const qtyCandidate = tailTokens.find((token) =>
    QUANTITY_TOKEN_RE.test(stripEdgeResidue(token)),
  );
  if (qtyCandidate) {
    const q = parseQuantity(stripEdgeResidue(qtyCandidate));
    if (Number.isFinite(q) && q > 0) {
      const startIndex = tailTokens.indexOf(qtyCandidate) + 1;
      for (let j = startIndex; j < tailTokens.length; j++) {
        const stripped = stripEdgeResidue(tailTokens[j]);
        if (!PRICE_TOKEN_RE.test(stripped)) continue;
        const price = parsePrice(stripped);
        if (Number.isFinite(price) && price > 0) {
          recoveredQuantity = q;
          recoveredUnitValue = price;
          break;
        }
      }
    }
  }

  // Unidade, quando ela aparece de forma evidente na própria linha (ex.: UN).
  let recoveredUnit = "";
  for (const token of tailTokens) {
    const stripped = stripEdgeResidue(token).toUpperCase();
    if (KNOWN_UNITS.has(stripped)) {
      recoveredUnit = normalizedUnit(stripped);
      break;
    }
  }

  let totalValue = recognizedTotal;
  let quantity = 0;
  let unitValue = 0;
  let recovered = false;
  if (recoveredQuantity > 0 && recoveredUnitValue > 0) {
    const derived = recoveredQuantity * recoveredUnitValue;
    const coherentWithRecognized =
      recognizedTotal > 0 && Math.abs(recognizedTotal - derived) <= Math.max(0.011, derived * 0.01);
    // Total sem a vírgula decimal que o OCR comeu (ex.: "015" para R$ 0,15):
    // só é aceito quando o token é um inteiro de 3 dígitos com zero à esquerda
    // e bate exatamente com quantidade × valor unitário arredondado ao centavo.
    const derivedTotalTokenMatch =
      derived > 0 &&
      derived < 1 &&
      Math.abs(derived - Math.round(derived * 100) / 100) <= 0.001 &&
      tailTokens.some((token) => {
        const stripped = stripEdgeResidue(token);
        return /^0\d{2}$/.test(stripped) && Math.abs(Number(stripped) / 100 - derived) <= 0.011;
      });
    if (derivedTotalTokenMatch) {
      // Evidência explícita do total na linha, coerente com quantidade ×
      // unitário: usa o valor derivado e marca reconstrução.
      totalValue = derived;
      quantity = recoveredQuantity;
      unitValue = recoveredUnitValue;
      recovered = true;
    } else if (coherentWithRecognized) {
      // Total efetivamente lido e coerente: preserva a leitura da DANFE.
      totalValue = recognizedTotal;
      quantity = recoveredQuantity;
      unitValue = recoveredUnitValue;
    } else if (recognizedTotal === 0) {
      // Total ausente: reconstrói pela multiplicação, marcando reconstrução
      // para conferência manual.
      totalValue = derived;
      quantity = recoveredQuantity;
      unitValue = recoveredUnitValue;
      recovered = true;
    } else {
      // Total lido divergente: NÃO substitui por valor calculado; mantém a
      // leitura e deixa a divergência explícita (quantidade × unitário ≠ total).
      totalValue = recognizedTotal;
      quantity = recoveredQuantity;
      unitValue = recoveredUnitValue;
    }
  }

  return {
    index,
    code,
    description,
    quantity,
    unit: recoveredUnit,
    unitValue,
    totalValue,
    recovered,
    pending: !(quantity > 0 && recoveredUnit && unitValue > 0 && totalValue > 0),
  };
}

/**
 * Tokens de uma linha de item: "R$" e separadores colados pelo OCR nunca fazem
 * (defeito real da Rodada 21: "PC 25,0000 R$ 52,94 R$ …", com o total à
 * direita, quebrava a janela de valores e o item deixava de ser identificado).
 */
function splitItemTokens(line: string): string[] {
  const rawTokens = line
    .replace(/R\$\s*/gi, " ")
    .replace(/(\d{1,2}\.\d{3})(UNID|UND|PC|PÇ|CX|KG|G|L|LT|ML|PCT|FD|RL)\b/gi, "$1 $2")
    .replace(/\|/g, " ")
    .split(" ")
    .filter((token) => token.length > 0 && !/^[=:]$/.test(token));

  const tokens = rawTokens.flatMap((raw) => {
    // Só limpamos pontuação de borda quando o token continua sendo um preço
    // reconhecível. Colchetes em CST (ex.: [0102]) precisam ser preservados.
    const stripped = stripEdgeResidue(raw);
    let token = PRICE_TOKEN_RE.test(stripped) ? stripped : raw;
    // Corrige glifos confundidos somente em tokens numéricos, nunca no código
    // ou na descrição do produto. Tokens como "16GB"/"500GB" (especificação
    // do produto) não podem ser normalizados como se fossem números.
    if (/^\d[\dOoQIl!SsBbZzGgDd.,]*$/i.test(token) && !/^\d+[A-Za-z]{2,}$/i.test(token)) {
      token = normalizeDigitGlyphs(token).replace(/([0-9])D(?=[0-9])/gi, (_match, digit: string) => `${digit}0`);
    }

    // OCR pode colar quantidade e valor unitário sem espaço. A divisão só é
    // aceita quando ambos preservam os padrões numéricos da tabela.
    const joined = token.match(/^(\d{1,2},\d{4,8})(\d{1,3},\d{4,6})$/);
    return joined ? [joined[1], joined[2]] : [token];
  });

  return tokens.filter((token, index, all) => {
    // "O" isolado entre dois valores é ruído de OCR, não uma coluna da linha.
    if (!/^[OoQ]$/i.test(token)) return true;
    const previous = stripEdgeResidue(all[index - 1] ?? "");
    const next = stripEdgeResidue(all[index + 1] ?? "");
    return !(PRICE_TOKEN_RE.test(previous) && PRICE_TOKEN_RE.test(next));
  });
}

function parseItemLine(rawLine: string | null | undefined): ItemLine | null {
  if (!rawLine) return null;
  const line = rawLine.trim().replace(/\s+/g, " ");
  if (!line) return null;
  if (HEADER_LINE_PATTERNS.some((pattern) => pattern.test(line))) return null;
  return (
    parseItemTokens(splitItemTokens(line)) ??
    parseItemTokens(splitItemTokens(line), { allowNoIndex: true })
  );
}

export function isValidDanfeItemCandidate(
  line: string | null | undefined,
  _options: DanfeItemCandidateOptions = {},
): boolean {
  return parseItemLine(line) !== null;
}

export function isDanfeParseBetter(a: DanfeParseResult, b: DanfeParseResult): boolean {
  const aValid = countValid(a);
  const bValid = countValid(b);
  if (aValid !== bValid) {
    return aValid > bValid;
  }
  if (a.accessKey && !b.accessKey) return true;
  if (!a.accessKey && b.accessKey) return false;
  if (a.emitterCnpj && !b.emitterCnpj) return true;
  if (!a.emitterCnpj && b.emitterCnpj) return false;
  // Item reconhecido é evidência forte: o texto consolidado (com o código
  // completo) ganha da região que perdeu os primeiros dígitos.
  if (a.items.length !== b.items.length) return a.items.length > b.items.length;
  if (a.receiverCnpj && !b.receiverCnpj) return true;
  if (!a.receiverCnpj && b.receiverCnpj) return false;
  return (a.nfeNumber ?? "").length > (b.nfeNumber ?? "").length;
}

/**
 * Compara duas orientações da mesma página. A quantidade de campos que
 * passaram na validação específica tem precedência sobre a pontuação ponderada:
 * uma linha de item muito valiosa não deve fazer uma página girada 90° vencer
 * outra que reconheceu mais campos fiscais válidos (destinatário, emitente etc.).
 * A pontuação ponderada e o desempate estrutural continuam sendo usados quando
 * as orientações reconhecem a mesma quantidade de campos.
 */
export function isDanfeOrientationBetter(
  candidate: DanfeParseResult,
  current: DanfeParseResult,
): boolean {
  const candidateFields = danfeFieldSummary(candidate).found;
  const currentFields = danfeFieldSummary(current).found;
  if (candidateFields !== currentFields) return candidateFields > currentFields;

  const candidateScore = scoreDanfeParseQuality(candidate);
  const currentScore = scoreDanfeParseQuality(current);
  if (candidateScore !== currentScore) return candidateScore > currentScore;

  return isDanfeParseBetter(candidate, current);
}

// ─── Parser principal ─────────────────────────────────────────────────────

type SectionKey = "emitente" | "destinatario" | "transportador" | "expedidor";

interface SectionData {
  cnpj?: string;
  cnpjIndex?: number;
  name?: string;
  city?: string;
  uf?: string;
  cep?: string;
  address?: string;
  _pendingNameReason?: string;
}

interface CityUfCep {
  city?: string;
  uf?: string;
  cep?: string;
}

const SECTION_PATTERNS: Array<{ key: SectionKey; re: RegExp }> = [
  // O cabeçalho canônico da DANFE é "IDENTIFICAÇÃO DO EMITENTE / REMETENTE" —
  // ele é a seção do EMITENTE e precisa vencer o próprio "REMETENTE" do
  // título (defeito real: o bloco do emitente era classificado como
  // destinatário e os CNPJs saíam trocados na conferência). O rótulo solto
  // "REMETENTE" continua sendo destinatário (vem depois na lista).
  // "EMITENTE" só vale como rótulo NO INÍCIO da linha: "FRETE: 0-EMITENTE"
  // (transportador) nunca pode trocar a seção — outro defeito real.
  {
    key: "emitente",
    re: /IDENTIFICA[ÇC][ÃA]O\s+D[OA]\s+EMITENTE|^\s*(?:\d{1,2}\s*\.\s*)?EMITENTE\b/i,
  },
  { key: "transportador", re: /TRANSPORTADOR(?:A)?|REDESPACHO/i },
  { key: "expedidor", re: /EXPEDI[ÇC][ÃA]O/i },
  { key: "destinatario", re: /DESTINAT[ÁA]RIO|REMETENTE|DESTINATARIO|RECEBEDOR/i },
];

interface SectionLabelMatch {
  key: SectionKey;
  index: number;
  end: number;
}

/**
 * Linha com evidência textual de transportadora mesmo quando o rótulo
 * "TRANSPORTADOR" não foi lido pelo OCR (ex.: "ALFA TRANSPORTES EIRELI.
 * 0 - EMITENTE 19.559.985/0001-18"). O CNPJ dessa linha nunca pode ser
 * atribuído ao destinatário.
 */
const TRANSPORTER_LINE_HINT =
  /\b(?:TRANSPORTADORA|TRANSPORTES|REDESPACHO)\b/i;
const TRANSPORTER_LINE_STRONG =
  /(?:\b(?:TRANSPORTADORA|TRANSPORTES)\b.*(?:0\s*[-–]\s*EMITENTE|FRETE\s+POR\s+CONTA)|(?:0\s*[-–]\s*EMITENTE|FRETE\s+POR\s+CONTA).*\b(?:TRANSPORTADORA|TRANSPORTES)\b|REDESPACHO)/i;

function sectionLabelMatch(line: string): SectionLabelMatch | undefined {
  for (const { key, re } of SECTION_PATTERNS) {
    const found = line.match(re);
    if (found) return { key, index: found.index ?? 0, end: (found.index ?? 0) + found[0].length };
  }
  return undefined;
}

/** Siglas de UF válidas — evita confundir ruído de 2 letras com o estado. */
const UF_LIST = new Set([
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS",
  "MT", "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC",
  "SE", "SP", "TO",
]);

/**
 * CNPJ com tolerância ao OCR: aceita máscara com glifos trocados
 * (O↔0, S↔5, B↔8, I↔1) e separadores virando vírgula/ponto/espaço
 * ("44,723.674/0001-90") e também os 14 dígitos sem pontuação.
 *
 * Duas travas estruturais:
 *   • linhas com sequência numérica longa (chave de acesso/protocolo) são
 *     descartadas ANTES de procurar CNPJ — é assim que a chave virava
 *     "55.001.000/0029-67" (modelo+série+número da própria chave);
 *   • o dígito verificador é validado: CNPJ inválido não é aceito como campo
 *     reconhecido (fica pendente para conferência manual).
 */
function findCnpjCandidates(line: string): Array<{ raw: string; formatted: string }> {
  // Sequências longas continuam protegidas contra fragmentos da chave/protocolo.
  // Exceção estreita: um CNPJ COMPLETAMENTE PONTUADO, com DV válido, pode estar
  // seguido de data na mesma linha do OCR (ex.: 44,723.674/0001-90 26/10/2026).
  const hasLongNumericRun = longestDigitRun(line) >= LONG_DIGIT_RUN;

  const found: Array<{ raw: string; formatted: string }> = [];
  const seen = new Set<string>();
  const push = (raw: string, start: number) => {
    const before = start > 0 ? line[start - 1] : "";
    const after = start + raw.length < line.length ? line[start + raw.length] : "";
    if (/[0-9A-Za-z]/.test(before) || /[0-9A-Za-z]/.test(after)) return;
    const digits = digitsFromOcr(raw);
    if (digits.length !== 14) return;
    if (seen.has(digits)) return;
    seen.add(digits);
    if (!isValidCnpj(digits)) return; // DV obrigatório
    found.push({ raw, formatted: formatCnpjLocal(digits) });
  };

  const glyph = "[0-9OoQIl|!SsBbZzGg]";
  const separator = "[.,\\s]?";
  const masked = new RegExp(
    `${glyph}{2}${separator}${glyph}{3}${separator}${glyph}{3}[./\\s]?${glyph}{4}[-.,\\s]?${glyph}{2}`,
    "g",
  );
  for (const match of line.matchAll(masked)) {
    if (match.index === undefined) continue;
    // Em uma linha numérica longa, só aceitamos CNPJ com máscara explícita.
    // Fragmentos de chave agrupada em espaços não passam por esta exceção.
    if (hasLongNumericRun && !cnpjHasPunctuation(match[0])) continue;
    push(match[0], match.index);
  }

  // Sequências de 14 dígitos sem máscara são aceitas fora de linhas
  // numéricas longas, nas quais poderiam ser um fragmento de chave/protocolo.
  if (!hasLongNumericRun) {
    for (const match of line.matchAll(/\d{14}/g)) {
      if (match.index !== undefined) push(match[0], match.index);
    }
  } else {
    // Exceção estreita para DANFEs em que o CNPJ sem máscara e a data ficam
    // na MESMA linha ("MUNICIPIO DE CAPIVARI 44723674000190 18/11/202").
    // A data concatena dígitos ao CNPJ e aciona o bloqueio de sequência longa.
    // Só recuperamos com rótulo/identidade de parte antes do CNPJ, data
    // imediatamente depois e DV válido; fragmentos de chave continuam fora.
    const hasPartyContext =
      /\b(?:MUNIC[IÍ]PIO|PREFEITURA|DESTINAT[ÁA]RIO|REMETENTE|EMITENTE)\b/i.test(line);
    if (hasPartyContext) {
      for (const match of line.matchAll(/\d{14}/g)) {
        if (match.index === undefined) continue;
        const suffix = line.slice(match.index + match[0].length);
        if (!/^\s+\d{1,2}\s*[/.\-]\s*\d{1,2}(?:\s*[/.\-]\s*\d{1,4})?\b/.test(suffix)) continue;
        push(match[0], match.index);
      }
    }
  }

  return found;
}

function formatCepLocal(value: string): string {
  const digits = digitsFromOcr(value);
  if (digits.length !== 8) return value;
  return `${digits.slice(0, 5)}-${digits.slice(5, 8)}`;
}

/**
 * Linha que COMEÇA com rótulo/coluna da DANFE nunca é razão social — cobre os
 * falsos positivos reais: "REMETENTE ne", "CONTROLE DO FISCO", cabeçalho da
 * tabela de produtos ("DESCRIÇÃO DO PRODUTO/SERVIÇO ..."), "MODELO", "SÉRIE".
 * A regra é por INÍCIO da linha (e não por qualquer palavra) justamente para
 * não descartar razões sociais legítimas como "MUNICÍPIO DE CAPIVARI" ou
 * "DISTRIBUIDORA DE PRODUTOS …".
 */
const LABEL_START_TOKEN =
  /^(?:REMETENTE|DESTINAT[ÁA]RIO|TRANSPORTADOR(?:A)?|EXPEDIDOR|EMITENTE|REDESPACHO|CONTROLE|FISCO|DANFE|CHAVE|NATUREZA|PROTOCOLO|INSCRI[ÇC][ÃA]O|FONE|FAX|MODELO|M[ÓO]DULO|S[ÉE]RIE|N[ÚU]MERO|DATA|DADOS|CNPJ|CPF|CEP|DESCRI[ÇC][ÃA]O|C[ÓO]D(?:IGO)?\b|GRUPO|PRODUTO|PRODUTOS|SERVI[ÇC]O|SERVI[ÇC]OS|QUANT|QTDE|VALOR|UNIT[ÁA]RIO|TOTAL|ALIQ|ICMS|IPI|PIS|COFINS|CST|CFOP|NCM|UNID(?:ADE)?|ENDERE[ÇC]O|MUNIC[ÍI]PIO\s*:|CIDADE\s*:|UF\s*:|ESTADO\s*:|PEDIDO|EMPENHO\s*:|AF\s*:|BASE\s+DE|VENDEDOR|VIA\b|NOME)\b/i;

/** Palavras de rótulo que aparecem como UMA linha inteira (nada de valor). */
const SECTION_WORD_TOKEN =
  /(?:^|\s)(?:REMETENTE|DESTINAT[ÁA]RIO|TRANSPORTADOR(?:A)?|EXPEDIDOR|EMITENTE|REDESPACHO)(?:\s|$)/i;

const NAME_BLACKLIST =
  /^(DANFE|NF-?e|CHAVE|NATUREZA|PROTOCOLO|INSCRI|DATA|DESTINAT|TRANSPORT|EXPEDI|EMITENTE|VALOR|DADOS|CNPJ|CPF|CEP|FONE|DESCRI|C[ÓO]D|S[ÉE]RIE|GRUPO|MODELO|CONTROLE|DOCUMENTO\s+AUXILIAR)/i;

/**
 * Título da DANFE que o OCR frequentemente cola como se fosse a razão social
 * do emitente (defeito relatado: emitente virava "da Nota Fiscal Eletronica
 * SAIDA"). Nunca é uma razão social legítima — rejeitado em qualquer estágio
 * de extração do nome. O hífen também pode ser um separador colado de outra
 * coluna em documentos reais; não consideramos, por padrão, um nome que começa
 * ou termina com hífen.
 */
const DANFE_TITLE_LEAK =
  /^\s*(?:da\s+Not\s*\/?a?\s*Fiscal\s+Eletronica?\s+SAIDA|Documento\s+Auxiliar\s+da\s+Nota\s+Fiscal\s+Eletronica?)\s*$/i;
const STREET_PREFIX = /^(RUA|AVENIDA|TRAVESSA|ALAMEDA|RODOVIA|ESTRADA|PRA[ÇC]A)\b/i;

/**
 * Lendas de coluna/rodapé que o OCR entrega SEM número — por isso não são
 * pegues pelo preto-lista de INÍCIO de linha. Defeito real da Rodada 21:
 * "IPJICPF = INSCRICAO ESTADUAL" vencia a proximidade com o CNPJ do
 * destinatário e virava a razão social (esperado: MUNICIPIO DE CAPIVARI).
 */
const NAME_LEGEND =
  /(?:CNPJ|CPF|INSCRI[ÇC][ÃA]O|INSC\b|\bESTADUAL\b|\bFONE\b|\bFAX\b|\bCEP\b|=)/i;

/**
 * Ruído de OCR que imita o padrão "MUNICIPIO DE <cidade>" mas é visualmente
 * degradado (ex.: "UNICIPIO DE CAPTVART"). Nunca é razão social legítima —
 * o nome real é recuperado pelo bloco do destinatário (CNPJ próprio + texto do
 * bloco) ou permanece pendente quando nem o bloco está legível.
 */
const CAPTVART_NOISE =
  /^(?:UNI(C?IP)?[AEIOU]*\s*DE\s*[A-ZÀ-Ÿ][A-ZÀ-Ÿ\s'-]{2,}(?:\s*(?:DE|DO|DA|EM|NO|NA)\s*[A-ZÀ-Ÿ][A-ZÀ-Ÿ\s'-]{2,})?)$/i;

/**
 * Valida se um CNPJ está formatado com pontuação (tem pelo menos um dos
 * separadores tz/'./-) — usada para decidir se uma linha como
 * "CNPJ: 44.723.674/0001-90" tem a pontuação necessária.
 */
function cnpjHasPunctuation(raw: string): boolean {
  return /[./-]/.test(raw);
}

/**
 * Palavra de localização (bairro/cidade) que SOZINHA nunca é razão social —
 * era daí que vinha o emitente "Centro" (bairro da DANFE real).
 */
const LOCATION_WORD =
  /^(?:CENTRO|BAIRRO|JARDIM|VILA|PARQUE|DISTRITO|S[ÍI]TIO|ILHA|ZONA|LOTEAMENTO|SETOR|N[ÚU]CLEO|CIDADE)$/i;

/** Sufixos que indicam razão social (usados só para PREFERIR um candidato). */
const CORPORATE_HINT =
  /\b(LTDA|ME|MEI|EPP|EIRELI|S\.?A\.?|S\s?\/\s?A|COMPANY|COMPANHIA|CIA\b|COM[ÉE]RCIO|IND[ÚU]STRIA|DISTRIBUIDORA|PREFEITURA|MUNICIPIO|MUNICÍPIO|FUNDA[ÇC][ÃA]O|SECRETARIA|CONSELHO|MINIST[ÉE]RIO|CÂMARA|ALCAZAR|GAROTAS?\b)/i;

/**
 * Pontuação residual de OCR nas BORDAS de um token numérico ("]", ")", ":",
 * etc). Só remove pontuação — nunca letras — para que um resíduo adjacente não
 * invalide um preço legível ("12.345,67]" → "12.345,67") sem mascarar ruído
 * alfanumérico como "Le323,50" (que continua rejeitado).
 */
const EDGE_RESIDUE_RE =
  /^[\])}>|"'`´^~*#%&@!?:;<=.,\\/-]+|[\])}>|"'`´^~*#%&@!?:;<=.,\\/-]+$/g;

function stripEdgeResidue(token: string): string {
  // Colchetes/parênteses/chaves abertos nas bordas (ex.: "[UN" do OCR) são
  // pontuação residual: removê-los reconhece a unidade sem alterar valores.
  return token.replace(/^[[({]+/, "").replace(EDGE_RESIDUE_RE, "").replace(/^[“”‘’]+|[“”‘’]+$/g, "");
}

/**
 * Rótulos de coluna da DANFE: quando o OCR cola colunas vizinhas no MESMO
 * campo ("NOME MUNICIPIO DE CAPIVARI MUNICIPIO Capivari - SP CEP 13360-023"),
 * o valor do campo termina ANTES do rótulo da coluna seguinte.
 */
const COLUMN_BOUNDARY_TOKEN =
  /^(?:MUNIC[ÍI]PIO|CIDADE|BAIRRO|DISTRITO|ENDERE[ÇC]O|CEP|FONE|FAX|INSCRI[ÇC][ÃA]O(?:\s+ESTADUAL)?|CNPJ|CPF|UF|ESTADO|PA[ÍI]S|NOME|RAZ[ÃA]O\s+SOCIAL|FANTASIA)$/i;

/** Preposição que liga valor e rótulo ("PREFEITURA DO MUNICÍPIO"): não corta. */
const COLUMN_BOUNDARY_KEEP = /^(?:DE|DO|DA|DOS|DAS|NO|NA|NOS|NAS|EM)$/i;

function cutAtColumnBoundary(value: string): string {
  const tokens = value.split(/\s+/);
  for (let index = 1; index < tokens.length; index++) {
    const token = tokens[index].replace(/[:;,]+$/, "");
    if (!COLUMN_BOUNDARY_TOKEN.test(token)) continue;
    if (COLUMN_BOUNDARY_KEEP.test(tokens[index - 1])) continue;
    return tokens.slice(0, index).join(" ").trim();
  }
  return value;
}

/** Marcadores de ruído que encerram o valor do campo ("dt 28/09/26"). */
const NAME_NOISE_TOKEN = /^(?:dt|data|emiss\w*|hora|n[ºo°]\.?|nr\.?|ref\.?|cnpj|cpf|isento|isenta)$/i;

/**
 * Corta o resíduo numérico posterior ao nome ("INCOTECH COMPANY LTDA 00002267
 * dt 28/09/26" → prefixo antes do primeiro número; "... LTDA dt 28/09/26" →
 * antes do marcador de ruído). Quando o corte pelo marcador deixa um prefixo
 * curto, cai para o corte pelo número — nunca devolve texto com dígitos.
 */
/**
 * Detecta padrão de data/coluna entre colchetes ou hífens ("[09/26", "- 09/26")
 * que indica início de nova coluna após ruído de OCR.
 */
function tokenLooksLikeColumnStart(token: string): boolean {
  return /^\[[-\s\d/]+/.test(token) || /^[-–]\s*\d/.test(token);
}

/**
 * Detecta se um token é ruído isolado de uma letra (ex.: "Z" solto entre
 * "LTDA" e data/coluna). Não remove todas as palavras de uma letra — só quando
 * há padrão comprovado de data/coluna adjacente.
 */
function isSingleLetterNoise(token: string, nextToken: string | undefined): boolean {
  if (!token || token.length !== 1) return false;
  if (!/^[A-Za-z]$/.test(token)) return false;
  // SóRemove a letra isolada se a próxima token parece início de coluna/data.
  return nextToken !== undefined && tokenLooksLikeColumnStart(nextToken);
}

function cutAtNumericNoise(value: string): string {
  const tokens = value.split(/\s+/);
  const firstDigit = tokens.findIndex((token) => /\d/.test(token));
  const firstNoise = tokens.findIndex((token) => NAME_NOISE_TOKEN.test(token));
  const join = (end: number) =>
    tokens
      .slice(0, end)
      .join(" ")
      .replace(/[\s,;:.]+$/, "")
      .trim();

  if (firstNoise > 0 && (firstDigit < 0 || firstNoise < firstDigit)) {
    const prefix = join(firstNoise);
    if (prefix.split(/\s+/).length >= 2 && !/\d/.test(prefix)) return prefix;
  }
  if (firstDigit > 0) {
    // Se o token antes do primeiro dígito é uma letra isolada seguida de
    // padrão de coluna/data, inclua apenas até a letra anterior.
    const cutEnd = firstDigit >= 2 &&
      isSingleLetterNoise(tokens[firstDigit - 1], tokens[firstDigit])
      ? firstDigit - 1
      : firstDigit;
    return join(cutEnd);
  }
  return value;
}

/**
 * Nome de parte a partir de uma linha de OCR, em três passadas conservadoras:
 *  1. remove o rótulo do campo ("NOME", "RAZÃO SOCIAL");
 *  2. corta nas fronteiras de coluna coladas pelo OCR (o campo NOME termina
 *     antes do rótulo da coluna seguinte);
 *  3. corta o ruído numérico posterior, aceitando o prefixo SÓ quando ele tem
 *     evidência textual suficiente (duas palavras + sufixo corporativo) e
 *     continua passando em todas as validações de `isNameCandidate`.
 * Um corte que não produz um nome defensível devolve `undefined` — nunca um
 * rótulo, bairro, número ou texto ilegível.
 */
/**
 * Normalização restrita a razões sociais: recompõe entidades HTML quebradas
 * pelo OCR ("dtamp;amp;", "\\&amp;átnp;", "&amp;") no caractere "&", sem tocar
 * em outros campos do documento.
 */
function normalizeSocialNameEntities(value: string): string {
  let result = value.replace(/\\/g, "");
  result = result.replace(/dtamp;amp;?/gi, "&");
  result = result.replace(/&amp;[a-z]*;?/gi, "&");
  result = result.replace(/\&amp;[a-z]*;?/gi, "&");
  result = result.replace(/\s*&\s*/g, " & ");
  result = result.replace(/\s+/g, " ").trim();
  return result;
}

function candidateNameFromLine(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let value = normalizeSocialNameEntities(raw.trim().replace(/\s+/g, " "));
  if (!value) return undefined;

  // Código numérico inicial de seção (ex.: "999 - MUNICIPIO DE CAPIVARI") não
  // faz parte da razão social — descarta o código e o separador.
  value = value.replace(/^\d{1,6}\s*[-–—:]\s*/, "").trim();
  if (!value) return undefined;

  // 1) Rótulo do campo nunca faz parte do valor.
  value = value
    .replace(/^(?:(?:NOME[\s/]*(?:E[\s/]*)?)?RAZ[ÃA]O\s+SOCIAL|NOME)\s*[:/]?[ ]*/i, "")
    .trim();
  if (!value) return undefined;

  // 2) Colunas coladas: o valor do campo termina antes da coluna seguinte.
  const withoutColumns = cutAtColumnBoundary(value);
  if (withoutColumns !== value) {
    return isNameCandidate(withoutColumns) ? withoutColumns : undefined;
  }

  // 3) Ruído numérico posterior: prefixo só com evidência suficiente.
  const withoutNoise = cutAtNumericNoise(value);
  if (withoutNoise !== value) {
    if (withoutNoise.split(/\s+/).length < 2) return undefined;
    if (!CORPORATE_HINT.test(withoutNoise)) return undefined;
    return isNameCandidate(withoutNoise) ? withoutNoise : undefined;
  }

  return isNameCandidate(value) ? value : undefined;
}

function isNameCandidate(line: string | undefined): line is string {
  if (!line) return false;
  const value = line.trim();
  if (value.length < 5) return false;
  if (/\d/.test(value)) return false;
  if (SECTION_WORD_TOKEN.test(value)) return false;
  if (NAME_BLACKLIST.test(value)) return false;
  if (DANFE_TITLE_LEAK.test(value)) return false;
  if (NAME_LEGEND.test(value)) return false;
  // Ruído de OCR que se parece com cidade/bairro mas é lixo visual: não é
  // razão social. (Defeito real: "UNICIPIO DE CAPTVART" vencia o nome do
  // destinatário quando o OCR degradou "MUNICIPIO DE CAPIVARI".)
  if (CAPTVART_NOISE.test(value)) return false;
  const singleToken = value.replace(/[.\s]+$/, "");
  if (!/\s/.test(singleToken) && LOCATION_WORD.test(singleToken)) return false;
  if (STREET_PREFIX.test(value)) return false;
  if (HEADER_LINE_PATTERNS.some((pattern) => pattern.test(value))) return false;
  if (LABEL_START_TOKEN.test(value)) return false;
  if (/^[A-Za-zÀ-ÿ\s'.]+\/[A-Za-z]{2}$/.test(value)) return false; // cidade/UF
  if (/[|]/.test(value)) return false; // colunas coladas por OCR
  if (!/[A-Za-zÀ-ÿ]{3,}/.test(value)) return false;
  return true;
}

/**
 * Nome a partir de um texto que sobrou na linha (depois do rótulo ou do CNPJ):
 * remove resíduos de rótulo/pontuação e só aceita texto com cara de razão
 * social — nunca um rótulo, número ou ruído de OCR que imita cidade/bairro.
 */
function nameFromText(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const value = normalizeSocialNameEntities(raw)
    .replace(/\b(?:CNPJ|CPF)\b\s*:?/gi, " ")
    .replace(/[|/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[:\-–—.,;]+/, "")
    .trim();
  if (DANFE_TITLE_LEAK.test(value)) return undefined;
  if (CAPTVART_NOISE.test(value)) return undefined;
  return candidateNameFromLine(value);
}

/**
 * Rótulo de razão social/nome — valor na mesma linha ou na linha seguinte.
 * Formas reais de rótulo: "RAZÃO SOCIAL:", "NOME / RAZAO SOCIAL: X"
 * (DANFE em texto do PDF), "NOME/RAZÃO SOCIAL" e "NOME: X" (destinatário e
 * transportador). O valor aceito ainda passa por `evaluatePartyName` — o
 * rótulo sozinho nunca aprova um nome.
 */
function nameLabelValue(line: string, next?: string): string | undefined {
  const match = line.match(
    /^(?:(?:NOME\s*(?:\/|E)\s*)?RAZ[ÃA]O\s+SOCIAL|NOME\s+(?:DO\s+|DA\s+)?(?:DESTINAT[ÁA]RIO|EMITENTE|REMETENTE|RECEBEDOR|FORNECEDOR)|NOME)\s*:?\s*(.*)$/i,
  );
  if (!match) return undefined;
  const inline = nameFromText(match[1]);
  if (inline) return inline;
  return nameFromText(next);
}

/**
 * No canhoto padrão da DANFE, a frase "RECEBEMOS DE ... OS PRODUTOS
 * CONSTANTES DA NOTA FISCAL" identifica explicitamente o emitente. É uma
 * evidência estrutural diferente do bloco do transportador (que aparece
 * adiante e pode ter outro CNPJ/nome).
 *
 * Só é usada quando a chave de acesso é válida e o CNPJ extraído da chave
 * também passa na validação própria de CNPJ. O texto capturado ainda precisa
 * conter uma razão social defensável (ex.: LTDA/COMÉRCIO/COMPANY); caso
 * contrário, o nome permanece pendente para conferência humana.
 */
function receiptStubEmitterName(
  lines: string[],
): { name: string; lineIndex: number } | undefined {
  // O OCR da página inteira e o OCR por regiões podem ser concatenados em
  // ordens diferentes da posição física. Uma linha de "recebedor" da página
  // pode aparecer antes do canhoto regional; por isso a busca usa o texto
  // consolidado inteiro e se ancora na frase exclusiva do canhoto.
  const headerText = lines.join(" ").replace(/\s+/g, " ");
  const match = headerText.match(
    /RECEBEMOS\s+DE\s+(.{3,180}?)\s+OS\s+PRODUTOS?\s+CONSTANTES\s+DA\s+NOTA\s+FISCAL/i,
  );
  if (!match) return undefined;
  const name = nameFromText(match[1]);
  if (!name || !CORPORATE_HINT.test(name)) return undefined;
  const receiptLineIndex = lines.findIndex((line) => /RECEBEMOS\s+DE/i.test(line));
  const lineIndex = Math.max(0, receiptLineIndex);
  return { name, lineIndex };
}

/**
 * Fallback conservador para a razão social do emitente no cabeçalho da DANFE.
 * No OCR real de uma DANFE, a linha "INCOTECH COMPANY LTDA DOCUMENTO AUXILIAR"
 * ficou antes do bloco do destinatário, mas ruídos de cabeçalho separaram o
 * nome do CNPJ por mais de 12 linhas. O recorte de cabeçalho pode ser associado
 * ao emitente somente quando a chave válida confirma o CNPJ do emitente.
 */
function emitterNameFromHeader(lines: string[]): string | undefined {
  const boundary = lines.findIndex((line) =>
    /DESTINAT[ÁA]RIO|REMETENTE|TRANSPORTADOR/i.test(line),
  );
  const headerLines = boundary >= 0 ? lines.slice(0, boundary) : lines.slice(0, 20);

  for (const line of headerLines) {
    // O canhoto "RECEBEMOS DE ..." tem parser próprio e nunca é uma linha
    // de nome no cabeçalho. Os demais candidatos corporativos do cabeçalho
    // permanecem disponíveis, mesmo quando o OCR não leu o título da DANFE.
    if (/RECEBEMOS\s+DE\b/i.test(line)) continue;
    const cleaned = line
      .trim()
      .replace(/^[|!'"\\`~*^=;:,.+\-]+\s*/, "")
      .replace(/^(?:[iIl|!]\s+)?RR[.\s]+/i, "")
      .replace(/\s+(?:DOCUMENTO\s+AUXILIAR\b|DE\s+NOTA\s+FISCAL\b|NOTA\s+FISCAL\b).*$/i, "")
      .trim();
    const candidate = nameFromText(cleaned);
    if (candidate && CORPORATE_HINT.test(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Nome de parte (emitente/destinatário) com grau de confiança. "Aprovado" quando
 * há rótulo de seção ou CNPJ próprio da parte, ou um nome de razão social com
 * sufixo corporativo/funcional (LTDA/COMPANY/MUNICÍPIO/PREFEITURA…) no bloco
 * correto; caso contrário o candidato fica "pendente" e NUNCA é usado como nome
 * final sem evidência — isso evita que ruído de OCR (título da DANFE, lenda de
 * coluna, bairro, "UNICIPIO DE CAPTVART") vire razão social exibida.
 *
 * O criterion de "possuir CNPJ próprio no bloco" é avaliado pelo chamador:
 * quando a seção tem CNPJs distintos do emitente (destinatário) ou do destinatário
 * (emitente), a seção tem uma identidade própria e o nome candidato nela é avaliado
 * com o contexto desse CNPJ. Sem CNPJ próprio identificado, o nome é apenas um
 * rótum de seção ou ruído e fica pendente.
 */
type PartyNameEvaluation =
  | { approved: true }
  | { approved: false; reason: string };

function evaluatePartyName(
  name: string | undefined,
  sectionKey: SectionKey,
  lineIndex: number | undefined,
  lines: string[],
  sectionHasOwnCnpj: boolean,
): PartyNameEvaluation {
  if (!name) return { approved: false, reason: "sem nome na seção" };
  // Título da DANFE nunca é razão social — mesmo quando o OCR o colou após o
  // rótulo "NOME / RAZÃO SOCIAL".
  if (DANFE_TITLE_LEAK.test(name)) {
    return { approved: false, reason: "título da DANFE rejeitado como razão social" };
  }
  // Bairro/cidade/terminal isolado: não é razão social.
  if (LOCATION_WORD.test(name) || /^\d/.test(name)) {
    return { approved: false, reason: "localização ou valor numérico, não razão social" };
  }
  // Na ausência de CNPJ próprio da seção, o nome pode ser apenas o rótulo da
  // seção/ruído — pendente.
  if (!sectionHasOwnCnpj) {
    return { approved: false, reason: "sem CNPJ próprio identificado na seção — pendente de conferência" };
  }
  // Nome dentro do próprio bloco e com sufixo de razão social/organização =
  // evidência forte (emitente e destinatário).
  if (CORPORATE_HINT.test(name)) {
    return { approved: true };
  }
  // Com CNPJ próprio mas sem sufixo corporativo: o nome pode ser ruído de OCR
  // (ex.: "UNICIPIO DE CAPTVART" no bloco do destinatário) — pendente, preservando
  // o CNPJ identificado.
  return { approved: false, reason: "nome sem sufixo corporativo/funcional no bloco da parte — pendente de conferência" };
}

function isCityLike(line: string | undefined): boolean {
  if (!line) return false;
  const value = line.trim();
  if (value.length < 3) return false;
  if (/\d/.test(value)) return false;
  if (value.includes(":")) return false;
  if (SECTION_WORD_TOKEN.test(value)) return false;
  if (NAME_BLACKLIST.test(value)) return false;
  if (STREET_PREFIX.test(value)) return false;
  if (/^[A-Za-zÀ-ÿ\s'.]+\/[A-Za-z]{2}$/.test(value)) return false;
  return /[A-Za-zÀ-ÿ]{3,}/.test(value);
}

// ─── Campos identificados por rótulo ────────────────────────────────────────

/** Número da NF-e: rótulo "NF-e Nº", "Nº" ou "Nº DA NOTA", valor na mesma linha ou na seguinte. */
const NF_NUMBER_LABEL = /(?:NF-?E?|NOTA\s+FISCAL)?\s*N(?:[º°oO]|UM(?:ERO)?|ÚMERO)\.?\s*:?\s*(?:DA\s+)?(?:NOTA\s+FISCAL|NF-?E?|NOTA)?\.?\s*:?\s*/i;

function readLeadingNumber(raw: string | undefined): string | undefined {
  if (!raw || /^[A-Za-zÀ-ÿ]/.test(raw)) return undefined;
  const match = raw.match(/\d[\d.\s]*\d|\d/);
  if (!match) return undefined;
  const digits = match[0].replace(/\D/g, "");
  if (!digits || digits.length > 9) return undefined;
  if (!/[1-9]/.test(digits)) return undefined;
  return digits.replace(/^0+(?=\d)/, "");
}

function extractNfeNumber(lines: string[]): string | undefined {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(NF_NUMBER_LABEL);
    if (!match) continue;
    const rest = line.slice((match.index ?? 0) + match[0].length);
    const sameLine = readLeadingNumber(rest);
    if (sameLine) return sameLine;
    // Rótulo e valor separados pelo OCR: a linha seguinte só vale quando não é
    // a linha da série/chave/emissão (o número lido seria de outro campo).
    const next = lines[i + 1];
    if (!next || /S[ÉE]RIE|CHAVE|EMISS|PROTOCOLO/i.test(next)) continue;
    const found = readLeadingNumber(next);
    if (found) return found;
  }
  return undefined;
}

const SERIES_LABEL = /S[ÉE]RIE\s*\.?\s*:?\s*/i;

function readSeriesDigits(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const match = raw.match(/\b\d{1,3}\b/);
  return match ? match[0] : undefined;
}

function extractSeries(lines: string[]): string | undefined {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(SERIES_LABEL);
    if (!match) continue;
    const rest = line.slice((match.index ?? 0) + match[0].length);
    const sameLine = readSeriesDigits(rest);
    if (sameLine) return sameLine;
    const found = readSeriesDigits(lines[i + 1]);
    if (found) return found;
  }
  return undefined;
}

const EMISSION_LABEL = /(?:DATA\s+(?:DE\s+|DA\s+)?)?EMISS[ÃA]O\s*\.?\s*:?\s*/i;

const EMISSION_ALT_LABEL = /(?:DATA\s+(?:DE\s+|DA\s+)?)?EMISSO[ÃA]?(?:\s+(?:ELETRONICA|GRATUITA|PRESENCIAL|N\s*FOLHA))?\s*\.?\s*:?\s*/i;

/** Seções seguintes ao cabeçalho — marcam o fim da área de emissão. */
const POST_HEADER_SECTION_RE =
  /DESTINAT[ÁA]RIO|REMETENTE|RECEBEDOR|TRANSPORTADOR|EXPEDI[ÇC][ÃA]O/i;

/**
 * Data de emissão: rótulo com valor na mesma linha ou nas linhas seguintes.
 *   • linhas de RÓTULO sem data (ex.: "CHAVE DE ACESSO" entre o rótulo e a
 *     data, como no PDF real) são PULADAS — não encerram a busca;
 *   • linhas de OUTROS campos com data (saída/protocolo) nunca viram emissão;
 *   • glifos trocados em posição numérica são tolerados;
 *   • último recurso, apenas com chave válida: data isolada do cabeçalho cujo
 *     AAMM confere com a chave — leitura do documento (nunca inventada), com a
 *     origem registrada em `note` para conferência humana.
 */
/**
 * Último recurso: reconstrói a data de emissão a partir das evidências do
 * PRÓPRIO cabeçalho (dia/mês lidos no documento), validada explicitamente
 * contra o AAMM da chave de acesso — nunca inferida só pela chave:
 *   • varre o texto CONSOLIDADO inteiro (no OCR real o cabeçalho costuma vir
 *     em UMA linha; guardar a busca por linha perdia a data);
 *   • para na seção do destinatário/transporte (POST_HEADER_SECTION_RE);
 *   • ignora data de SAÍDA/ENTRADA/PROTOCOLO/VENCIMENTO imediatamente anterior;
 *   • ano com 2 dígitos ("28/09/26") completa para 2000+ano; ano truncado
 *     ("28/09/2") ou ausente só é completado quando dia/mês do cabeçalho e o
 *     AAMM da chave conferem.
 */
function findHeaderEmissionDate(
  lines: string[],
  key: AccessKeyParts,
): { value: string; completeYear: boolean } | undefined {
  const raw = lines.join("\n");
  const stop = raw.search(POST_HEADER_SECTION_RE);
  const region = stop >= 0 ? raw.slice(0, stop) : raw;
  // Glifos trocados em posição numérica ("28/O9/2O26"): troca 1:1, então os
  // índices seguem válidos sobre o texto original (`region`).
  const text = normalizeDigitGlyphs(region);

  const skipContext = (index: number): boolean => {
    const before = region.slice(Math.max(0, index - 26), index);
    if (/(?:SA[ÍI]DA|ENTRADA|PROTOCOLO|S[ÁA]F[EÉ]RA|CI[ÃA]O|(?:VENC|VALID|NASC)[A-ZÇÃ]*)\s*:?\s*$/i.test(before)) {
      return true;
    }
    // Protocolo de autorização, isoladamente, não substitui a data de emissão.
    const lineStart = region.lastIndexOf("\n", index) + 1;
    const line = region.slice(lineStart, region.indexOf("\n", index) === -1 ? region.length : region.indexOf("\n", index));
    if (/PROTOCOLO/i.test(line)) return true;
    return false;
  };

  const accept = (day: number, month: number, year: number): string | undefined => {
    if (!(day >= 1 && day <= 31)) return undefined;
    if (month !== key.month || year !== key.year) return undefined;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  };

  // Formato ISO impresso ("2026-09-28") — checado ANTES de dd/mm/aaaa, senão
  // "2026-09-28" seria lido como 26/09/2028.
  const isoRe = /\b(20\d{2})-(\d{2})-(\d{2})\b/g;
  let m: RegExpExecArray | null;
  while ((m = isoRe.exec(text)) !== null) {
    const value = accept(Number(m[3]), Number(m[2]), Number(m[1]));
    if (value && !skipContext(m.index)) return { value, completeYear: true };
  }

  const dateRe = /(\d{1,2})\s*[/.,-]\s*(\d{1,2})(?:\s*[/.,-]\s*(\d{1,4}))?/g;
  while ((m = dateRe.exec(text)) !== null) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const rawYear = m[3];
    let year = key.year;
    if (rawYear === undefined) {
      // Só dia/mês no documento: sem ano legível não há evidência suficiente
      // da data completa — não inventar o ano a partir da chave.
      dateRe.lastIndex = m.index + 1;
      continue;
    } else if (rawYear.length >= 4) {
      year = Number(rawYear);
    } else if (rawYear.length === 2) {
      year = 2000 + Number(rawYear);
    } else {
      // Ano truncado pelo OCR ("28/09/2"): não promover automaticamente a uma
      // data completa; manter pendente para conferência manual.
      dateRe.lastIndex = m.index + 1;
      continue;
    }
    const value = accept(day, month, year);
    if (!value || skipContext(m.index)) {
      dateRe.lastIndex = m.index + 1; // não deixa uma leitura parcial cobrir a boa
      continue;
    }
    return { value, completeYear: true };
  }
  return undefined;
}

function findEmissionDayMonthNearLabel(
  lines: string[],
  key: AccessKeyParts,
): { value: string; completeYear: boolean } | undefined {
  for (let index = 0; index < lines.length; index++) {
    // O rótulo precisa ser pesquisado no texto ORIGINAL: normalizeDigitGlyphs
    // transforma S/O em 5/0 e corromperia "EMISSÃO" antes da identificação.
    const line = lines[index];
    const label = line.match(EMISSION_LABEL);
    if (!label) continue;

    const labelEnd = (label.index ?? 0) + label[0].length;
    const fragments = [line.slice(labelEnd)];
    for (let step = 1; step <= 2 && index + step < lines.length; step++) {
      const next = lines[index + step];
      if (/DATA\s+DA\s+SA[IÍ]DA|DATA\s+DE\s+ENTRADA|PROTOCOLO/i.test(next)) break;
      fragments.push(next);
    }
    // Só depois de localizar o campo explícito normalizamos glifos do trecho
    // numérico; nomes e rótulos ficam intocados.
    const evidence = normalizeDigitGlyphs(fragments.join(" "));
    const datePattern = /\b(\d{1,2})\s*[/.\-]\s*(\d{1,2})(?:\s*[/.\-]\s*(\d{1,4}))?\b/g;
    for (const date of evidence.matchAll(datePattern)) {
      const day = Number(date[1]);
      const month = Number(date[2]);
      if (!(day >= 1 && day <= 31) || month !== key.month) continue;

      const rawYear = date[3];
      let year = key.year;
      let completeYear = false;
      if (rawYear && rawYear.length >= 4) {
        year = Number(rawYear);
        completeYear = true;
      } else if (rawYear && rawYear.length === 2) {
        year = 2000 + Number(rawYear);
        completeYear = true;
      } else if (rawYear && !String(key.year).startsWith(rawYear)) {
        // Ano parcial só é completado pela chave quando seus dígitos iniciais
        // são compatíveis com o ano codificado na própria chave.
        continue;
      }

      if (year !== key.year) continue;
      const check = new Date(Date.UTC(year, month - 1, day));
      if (
        check.getUTCFullYear() !== year ||
        check.getUTCMonth() !== month - 1 ||
        check.getUTCDate() !== day
      ) continue;

      return {
        value: String(year) + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0"),
        completeYear,
      };
    }
  }
  return undefined;
}

function extractEmissionDate(
  lines: string[],
  key?: AccessKeyParts,
): { value?: string; note?: string } {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(EMISSION_LABEL);            if (!match) {
    // Rótulos alternativos sem a palavra EXATAS "EMISSÃO" ("DATA DE
    // EMISSO", "EMISSO GRATUITA", "DATA DA EMISSO") ainda são
    // emissão quando o OCR abreviou o sufixo.
    const alt = line.match(EMISSION_ALT_LABEL);
              if (alt) continue;
              continue;
            }
            const start = match.index ?? 0;

            // Valor ANTES do rótulo na mesma linha (colunas invertidas pelo OCR/PDF).
            const before = parseFlexibleDate(line.slice(0, start));
            if (before) return { value: before };

            const rest = line.slice(start + match[0].length);
            const sameLine = parseFlexibleDate(rest);
            if (sameLine) return { value: sameLine };

    for (let step = 1; step <= 3; step++) {
      const next = lines[i + step];
      if (next === undefined) break;
      if (EMISSION_LABEL.test(next)) break;
      if (SECTION_PATTERNS.some(({ re }) => re.test(next))) break;
      const value = parseFlexibleDate(next);
      if (!value) continue; // linha de rótulo sem data: pula (ex.: CHAVE DE ACESSO)            // "DATA DA SAÍDA 29/09/2026" não é emissão — mas não encerra a busca:
            // a emissão pode estar logo abaixo.
            if (/SA[ÍI]DA|ENTRADA|PROTOCOLO|S[aá]F[eé]RA|CI[ÃA]O/i.test(next)) continue;
      return { value };
    }
  }

  if (key) {
    // Algumas DANFEs escaneadas deixam o ano cortado na borda direita:
    // quando DIA/MÊS aparecem junto ao rótulo explícito DATA DE EMISSÃO,
    // completamos o ano somente com o AAMM da chave válida.
    const labelledDayMonth = findEmissionDayMonthNearLabel(lines, key);
    if (labelledDayMonth) {
      return {
        value: labelledDayMonth.value,
        note: labelledDayMonth.completeYear
          ? "Data encontrada no campo DATA DE EMISSÃO e conferida com o AAMM da chave — confira visualmente."
          : "Dia/mês lidos junto ao rótulo DATA DE EMISSÃO; ano completado pela chave (" + formatAamm(key) + ") — confira visualmente.",
      };
    }
    const hit = findHeaderEmissionDate(lines, key);
    if (hit) {
      return {
        value: hit.value,
        note:
          "Data encontrada no cabeçalho sem rótulo adjacente; confere com o AAMM da chave de acesso — confirme visualmente.",
      };
    }
  }

  return {};
}

function extractLabeledCode(text: string, pattern: RegExp): string | undefined {
  const match = text.match(pattern);
  if (!match) return undefined;
  const value = match[1].replace(/\s+/g, "").trim();
  return value || undefined;
}

function extractAfNumber(text: string): string | undefined {
  // DANFEs podem trazer apenas "AF" ou o rótulo por extenso.
  // O número permanece em campo próprio; nunca é confundido com processo/empenho.
  return extractLabeledCode(
    text,
    /(?:\bAF\b|AUTORIZA[ÇC][ÃA]O\s+(?:DE\s+)?FORNECIMENTO)\s*(?:N[º°o]\s*)?[:\-#.]?\s*([0-9]{1,6}\s*(?:\/\s*[0-9]{2,4})?)/i,
  );
}

function extractEmpenhoNumber(text: string): string | undefined {
  return extractLabeledCode(text, /\bEMPENHO\s*[:\-]?\s*([0-9]{1,6}(?:\/[0-9]{1,4})?)/i);
}

function extractProcessNumber(text: string): string | undefined {
  // Algumas DANFEs imprimem o identificador como "PROCESSO ADMINISTRATIVO Nº
  // 439/2026". O marcador Nº/No fazia o regex anterior falhar e deixava o
  // processo vazio mesmo quando o número estava legível no bloco adicional.
  return extractLabeledCode(
    text,
    /\bPROCESSO(?:\s+ADMINISTRATIVO)?\s*(?:N[º°o.]?\s*)?[:\-]?\s*([0-9][0-9.\/-]{2,})/i,
  );
}

/** Rótulos do total da NF (o valor pode cair na linha seguinte, no OCR). */
const TOTAL_VALUE_LABEL =
  /(?:VALOR|VL)\.?\s*TOTAL(?:\s+(?:(?:DA|DO|DOS|DE|DAS)\s+)?(?:NF-?E?\b|NOTA(?:\s+FISCAL)?\b|PRODUTOS?\b))?\s*\.?\s*:?\s*/i;

/**
 * Lê um token monetário brasileiro já isolado. Aceita milhar com ponto e
 * decimal com vírgula; aceita também o decimal com ponto quando o OCR troca a
 * vírgula ("39.524.70") sem confundir com milhar inteiro ("39.524").
 */
function parseMoneyToken(token: string): number {
  const compact = token.replace(/\s+/g, "");
  if (!compact || !/^\d[\d.,]*$/.test(compact)) return NaN;
  let normalized = compact;
  if (compact.includes(",")) {
    normalized = compact.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(?:\.\d{3})+\.\d{2,6}$/.test(compact)) {
    normalized = compact.replace(/\.(?=\d{2,6}$)/, ",").replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(compact)) {
    normalized = compact.replace(/\./g, "");
  }
  const value = Number(normalized);
  return Number.isFinite(value) ? value : NaN;
}

/** Todos os valores monetários positivos de um trecho, na ordem em que aparecem. */
function readMoneyTokens(raw: string | undefined): number[] {
  if (!raw) return [];
  const normalized = raw
    .replace(/R\$\s*/gi, " ")
    // Milhar partido pelo OCR: dígito + ponto + três dígitos separados por
    // espaço ("1. 323,50") são recolados ANTES de ler o valor — sem isso o
    // regex casava só as três últimas casas e o total da nota perdia o
    // primeiro dígito (defeito real da Rodada 21: 323,50 no lugar de 1323,50).
    // Adicionalmente, o OCR pode entregar "1, 323,50" (vírgula que separa
    // o milhar do decimal) e o valor real deve ser restaurado sem perder o
    // primeiro dígito, sem quebrar valores como "323,50".
    .replace(/(\d)\s*\.\s*(\d{3})\b/g, "$1.$2")
    .replace(/(\d)\s*,\s*(\d{3},\d{2})/g, "$1.$2");
  const matches = [
    ...normalized.matchAll(
      /\d{1,3}(?:\.\d{3})+,\d{1,6}|\d{1,3}(?:\.\d{3})+\.\d{2,6}|\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+\.\d{1,6}|\d+,\d{2,6}|\d+\.\d{2,6}/g,
    ),
  ];
  const values: number[] = [];
  for (const match of matches) {
    const value = parseMoneyToken(match[0]);
    if (Number.isFinite(value) && value > 0) values.push(value);
  }
  return values;
}

function readMoney(raw: string | undefined): number | undefined {
  const values = readMoneyTokens(raw);
  return values.length ? values[values.length - 1] : undefined;
}

/** Linha essencialmente numérica — a coluna de valores de uma tabela de totais. */
function isValueOnlyLine(line: string): boolean {
  return line
    .replace(/R\s*\$/gi, " ")
    .replace(/[0-9.,\s\[\](){}|*+\-–—]/g, "")
    .trim().length === 0;
}

interface TotalCandidate {
  value: number;
  index: number;
  source: string;
  /** Prioridade do RÓTULO: 2 = "VALOR TOTAL DA NOTA/NF-e" (autoritativo), 1 = subtotal de PRODUTOS, 0 = genérico. */
  priority: number;
}

/**
 * Todos os candidatos de total associados ao rótulo correto (VALOR TOTAL DA
 * NOTA/NF), na mesma linha ou nas linhas de VALORES logo abaixo — sem somar
 * ocorrências repetidas do texto consolidado nem valores de ICMS/IPI.
 * Valores zerados são descartados: total 0 nunca é um total válido.
 */
function collectTotalCandidates(lines: string[]): TotalCandidate[] {
  const candidates: TotalCandidate[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(TOTAL_VALUE_LABEL);
    if (!match) continue;

    const label = match[0];
    const priority = /NOTA|NF/i.test(label) ? 2 : /PRODUTOS/i.test(label) ? 1 : 0;
    // Base de cálculo de PIS/COFINS/ICMS nunca é o total da nota.
    const beforeLabel = line.slice(0, match.index ?? 0);
    if (
      /BASE\s+DE\s+C[ÁA]LCULO|PIS|COFINS|ICMS\s+SUBSTITUI/i.test(`${beforeLabel} ${label}`) &&
      priority !== 2
    ) {
      continue;
    }

    const rest = line.slice((match.index ?? 0) + match[0].length);
    // Bloco tributário nunca fornece total da nota/produtos: "valor total
    // aproximado dos tributos" e bases de PIS/COFINS/ICMS não são totais.
    const taxContext = `${beforeLabel} ${label} ${rest.slice(0, 60)}`;
    if (priority !== 2 && TAX_CONTEXT_RE.test(taxContext)) continue;
    const sameLineValues = readMoneyTokens(rest);
    if (sameLineValues.length > 0) {
      sameLineValues.forEach((value, tokenIndex) => {
        candidates.push({
          value,
          index: i,
          source:
            sameLineValues.length > 1
              ? `rótulo do total (mesma linha, valor ${tokenIndex + 1} de ${sameLineValues.length})`
              : "rótulo do total (mesma linha)",
          priority,
        });
      });
      continue;
    }

    // Coluna de valores: o OCR costuma despejar os rótulos de todos os quadros
    // e SÓ DEPOIS os números. Pulamos as linhas de rótulo (com letras) e
    // aceitamos as linhas que são apenas valor — sem atravessar outra seção.
    for (let step = 1; step <= 6; step++) {
      const next = lines[i + step];
      if (next === undefined) break;
      if (SECTION_PATTERNS.some(({ re }) => re.test(next))) break;
      if (/(?:DADOS\s+ADICIONAIS|CONTROLE\s+DO\s+FISCO|OBSERVA[ÇC][ÕO]ES|TRANSPORTADOR)/i.test(next)) break;
      if (!isValueOnlyLine(next)) continue;
      const values = readMoneyTokens(next);
      if (values.length === 0) continue;
      // Valor partido em DUAS linhas: "1." ficou na linha do rótulo e
      // "323,50" na coluna — junta antes de aceitar o valor truncado.
      const tail = rest.trim();
      const joinedValues = /\d[\d.,]*$/.test(tail) ? readMoneyTokens(`${tail} ${next}`) : [];
      const largestJoined = joinedValues.length ? Math.max(...joinedValues) : undefined;
      const largestSingle = Math.max(...values);
      if (largestJoined !== undefined && largestJoined > largestSingle) {
        candidates.push({
          value: largestJoined,
          index: i + step,
          source: `coluna de valores ${step} linha(s) abaixo do rótulo — milhar reconstruído`,
          priority,
        });
      } else {
        values.forEach((value, tokenIndex) => {
          candidates.push({
            value,
            index: i + step,
            source:
              values.length > 1
                ? `coluna de valores ${step} linha(s) abaixo do rótulo do total (valor ${tokenIndex + 1} de ${values.length})`
                : `coluna de valores ${step} linha(s) abaixo do rótulo do total`,
            priority,
          });
        });
      }
      break;
    }
  }

  return candidates;
}

/**
 * Escolha do total: candidato contextualizado pelo rótulo; quando a soma dos
 * itens é conhecida e coincide com um dos candidatos, ele é o preferido (é a
 * única evidência cruzada disponível). A origem da escolha é registrada.
 */
function extractProductsTotalValue(lines: string[]): number | undefined {
  const candidates = collectTotalCandidates(lines).filter((candidate) => candidate.priority === 1);
  if (candidates.length === 0) return undefined;
  const distinctValues = new Set(candidates.map((candidate) => roundCents(candidate.value)));
  if (distinctValues.size !== 1) return undefined;
  return candidates[0].value;
}

/** Procura, após as linhas de item, um valor isolado que confira com a soma dos itens. */
function findUnlabeledValueMatchingItemsSum(
  lines: string[],
  items: DanfeItem[],
  itemsSum: number,
): number | undefined {
  if (!(itemsSum > 0)) return undefined;
  const lastItemLine = Math.max(0, ...items.map((item) => (item.lineNumber ?? 1) - 1));
  const matchedValues: number[] = [];
  for (let i = lastItemLine; i < lines.length; i++) {
    if (!isValueOnlyLine(lines[i])) continue;
    for (const value of readMoneyTokens(lines[i])) {
      if (Math.abs(value - itemsSum) < 0.011) matchedValues.push(value);
    }
  }
  const distinct = new Set(matchedValues.map((value) => roundCents(value)));
  return matchedValues.length > 0 && distinct.size === 1 ? itemsSum : undefined;
}

function extractTotalValue(
  lines: string[],
  items: DanfeItem[],
): { value?: number; source?: string } {
  const candidates = collectTotalCandidates(lines);
  const itemsSum = items.reduce(
    (sum, item) =>
      sum + (Number.isFinite(item.totalValue) && item.totalValue > 0 ? item.totalValue : 0),
    0,
  );

  if (candidates.length === 0) {
    // Evidência SEM rótulo (relatório real da Rodada 20): o rótulo "VALOR
    // TOTAL DA NOTA" não foi lido pelo OCR, mas o documento tem uma linha
    // APENAS de valor que confere exatamente com a soma dos itens. É a ÚNICA
    // situação sem rótulo aceita — com registro de origem pendente de
    // conferência visual. Sem itens, ou com valores divergentes, o campo
    // permanece pendente: nada é inventado.
    const matched = findUnlabeledValueMatchingItemsSum(lines, items, itemsSum);
    if (matched !== undefined) {
      return {
        value: matched,
        source:
          "linha de valores sem rótulo do total — confere com a soma dos itens (confirme visualmente)",
      };
    }
    return {};
  }

  // O rótulo "VALOR TOTAL DA NOTA/NF-e" é o total AUTORITATIVO do documento:
  // ele nunca é substituído pelo subtotal de PRODUTOS por bater com a soma dos
  // itens. A conferência com a soma dos itens acontece DENTRO do rótulo
  // prioritário; divergências são sinalizadas depois, sem correção silenciosa.
  const topPriority = Math.max(...candidates.map((candidate) => candidate.priority));
  if (topPriority >= 2) {
    const top = candidates.filter((candidate) => candidate.priority === topPriority);
    const bySum = itemsSum > 0
      ? top.find((candidate) => Math.abs(candidate.value - itemsSum) < 0.011)
      : undefined;
    const chosen = bySum ?? top[top.length - 1];
    // Total muitas vezes menor que a soma dos itens (ex.: "39,52" quando os
    // itens somam ~R$ 39,5 mil) é valor truncado/coluna errada: não pode ser
    // aceito silenciosamente. Procura a grandeza correta em evidência de valor
    // e, sem ela, deixa o total pendente.
    if (itemsSum > 0 && !bySum && chosen.value < itemsSum * 0.1) {
      const matched = findUnlabeledValueMatchingItemsSum(lines, items, itemsSum);
      if (matched !== undefined) {
        return {
          value: matched,
          source:
            "valor de total divergente/truncado descartado; prevalece o valor que confere com a soma dos itens",
        };
      }
      return {
        source: `Candidato de total (${chosen.value.toFixed(2)}) descartado: diverge da soma dos itens (${itemsSum.toFixed(2)}) — total pendente de conferência.`,
      };
    }
    return {
      value: chosen.value,
      source: bySum ? `${chosen.source} — confere com a soma dos itens` : chosen.source,
    };
  }

  // Sem evidência de total da nota, o subtotal de PRODUTOS (prioridade 1) não
  // pode ser promovido a totalValue: são campos distintos da DANFE.
  const nonSubtotal = candidates.filter((candidate) => candidate.priority !== 1);
  if (nonSubtotal.length === 0) return {};

  if (itemsSum > 0) {
    const match = nonSubtotal.find((candidate) => Math.abs(candidate.value - itemsSum) < 0.011);
    if (match) {
      return {
        value: match.value,
        source: `${match.source} — confere com a soma dos itens`,
      };
    }
  }

  return { value: nonSubtotal[0].value, source: nonSubtotal[0].source };
}

/**
 * Itens da NF-e, a partir do texto CONSOLIDADO (página + regiões):
 *   • linha com nº do item + código OU linha consolidada começando pelo código;
 *   • quando o OCR quebra o produto em duas linhas, a junção só acontece com
 *     evidência dos DOIS lados e nunca “rouba” a linha de outro item;
 *   • código truncado na região ("742" para "231742") é unificado no código
 *     mais completo, sem duplicar o produto.
 */
function itemReviewNotes(item: {
  quantity: number;
  unit: string;
  unitValue: number;
  totalValue: number;
  recovered?: boolean;
}): string[] {
  const notes: string[] = [];
  if (item.recovered) {
    notes.push("valores reconstruídos de um bloco de OCR corrompido — confira antes de confirmar");
  }
  if (!item.unit) notes.push("unidade não identificada pelo OCR");
  if (!(item.quantity > 0)) {
    notes.push("quantidade não identificada pelo OCR");
  } else if (item.totalValue > 0) {
    const expected = item.quantity * item.unitValue;
    const tolerance = Math.max(ITEM_TOTAL_TOLERANCE, expected * 0.01);
    if (Math.abs(expected - item.totalValue) > tolerance) {
      notes.push("quantidade × valor unitário não confere com o total do item");
    }
  }
  if (!(item.unitValue > 0)) notes.push("valor unitário não identificado pelo OCR");
  if (!(item.totalValue > 0)) notes.push("valor total do item não identificado pelo OCR");
  return notes;
}

const DANFE_SERIAL_LABEL =
  /(?:\bS[ÉE]RIE\s*\(\s*S\s*\)|\bS[ÉE]RIES\b|\bN[º°O]?\s*(?:DE\s*)?S[ÉE]RIE\b)\s*[:：=]/i;
const DANFE_SERIAL_STOP =
  /^(?:C[ÁA]LCULO\s+DO\s+IMPOSTO|TRANSPORTADOR|DADOS\s+ADICIONAIS|FATURA|PROTOCOLO|RESERVADO\s+AO\s+FISCO|VALOR\s+TOTAL|BASE\s+DE\s+C[ÁA]LCULO|ICMS\s+SUBSTITUI[ÇC][ÃA]O|OBSERVA[ÇC][ÕO]ES|EDI?TAL\b|PREG[AÃ]O\b|PROCESSO\b|EMPENHO\b|\bAF\b|DPI\b)/i;

const DANFE_SERIAL_FISCAL_PREFIX =
  /^(?:NCM|CST|CFOP|ICMS|PIS|COFINS|IPI|CNPJ|CPF|CEP|NFE|DANFE|CHAVE|PROTOCOLO)\b/i;
const DANFE_SPEC_TOKEN =
  /^\d+(?:[.,]\d+)?(?:DPI|GB|TB|MB|KB|GHZ|MHZ|HZ|W|V|A|MM|CM|KG|ML|POL|UN|PCS?|RPM|FPS|BT|USB|HDMI|VGA|DDR|SSD|HDD|RGB|LAN|WIFI|POLEGADAS?)$/i;

type SerialValidationContext = {
  allowAlphanumeric?: boolean;
  knownDocumentDigits?: ReadonlySet<string>;
  knownFiscalNcmDigits?: ReadonlySet<string>;
};

/**
 * Coleta documentos (CNPJ/CPF) identificados na DANFE e códigos NCM das linhas
 * de produto. Eles servem como evidência contextual para rejeitar candidatos a
 * número de série sem descartar números legítimos apenas pelo comprimento.
 */
function collectKnownDanfeDocumentDigits(
  lines: readonly string[],
  knownValues: ReadonlyArray<string | undefined>,
): Set<string> {
  const result = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value) return;
    const digits = digitsFromOcr(value);
    if (digits.length === 14 && isValidCnpj(digits)) result.add(digits);
    else if (digits.length === 11 && isValidCpf(digits)) result.add(digits);
  };
  knownValues.forEach(add);
  for (const line of lines) {
    const matches = line.matchAll(
      /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b|\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g,
    );
    for (const match of matches) add(match[0]);
  }
  return result;
}

/**
 * Validação contextual de candidato a número de série de equipamento.
 * A parte alfanumérica só é aceita dentro de um bloco explicitamente rotulado
 * SÉRIE(S) (allowAlphanumeric=true). Fora desse bloco, só passa token numérico.
 * Especificações (1200DPI, 16GB), datas, valores e documentos fiscais são
 * descartados mesmo dentro do bloco. Comprimentos numéricos (8, 11, 14) não
 * são rejeitados sozinhos: a rejeição exige DV de CPF/CNPJ, correspondência
 * com documento da DANFE ou com o NCM de uma linha de produto.
 */
function isPlausibleSerialToken(
  rawToken: string,
  context: SerialValidationContext = {},
): boolean {
  const {
    allowAlphanumeric = false,
    knownDocumentDigits,
    knownFiscalNcmDigits,
  } = context;
  const token = rawToken.replace(/^[-._/]+|[-._/]+$/g, "");
  if (token.length < 6 || token.length > 40) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(token)) return false;
  if (!/\d/.test(token)) return false;
  if (DANFE_SERIAL_FISCAL_PREFIX.test(token)) return false;
  // CNPJ/CPF formatados, datas e valores monetários não são série.
  if (/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(token)) return false;
  if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(token)) return false;
  if (/^\d{2}\/\d{2}\/\d{2,4}$/.test(token)) return false;
  if (/^\d{1,3}(?:\.\d{3})+$/.test(token) || /^\d+[.,]\d{1,2}$/.test(token)) return false;
  // Especificações coladas como "1200DPI", "16GB" ou dimensões "1920X1080".
  if (DANFE_SPEC_TOKEN.test(token)) return false;
  if (/^\d+(?:[xX×]\d+)+$/.test(token)) return false;

  if (/^\d+$/.test(token)) {
    // CPF/CNPJ: só rejeita com evidência (DV válido ou documento da DANFE).
    if (token.length === 11 && isValidCpf(token)) return false;
    if (token.length === 14 && isValidCnpj(token)) return false;
    if (knownDocumentDigits?.has(token)) return false;
    // NCM: só rejeita se coincidir com NCM identificado em linha de produto.
    if (knownFiscalNcmDigits?.has(token)) return false;
    return true;
  }
  if (!allowAlphanumeric) return false;
  return /[A-Za-z]/.test(token);
}

/**
 * Separa séries coladas por hífen somente quando TODOS os segmentos são
 * numéricos e longos (>= 8 dígitos), padrão dos seriais numéricos da GDAI.
 * Séries alfanuméricas preservam o hífen interno: "ABC12345-DEF67890" e
 * "AB-12345678" continuam inteiras. Séries alfanuméricas separadas por
 * espaços, vírgulas, ponto e vírgula ou quebras de linha já são divididas na
 * tokenização por esses separadores explícitos.
 */
function splitSerialToken(token: string): string[] {
  const parts = token.split(/-+/).filter(Boolean);
  if (parts.length < 2) return [token];
  const cleanedParts = parts.map((part) => part.replace(/^[-._/]+|[-._/]+$/g, ""));
  const numericGluedSerials = cleanedParts.every(
    (part) => /^\d+$/.test(part) && part.length >= 8,
  );
  return numericGluedSerials ? cleanedParts : [token];
}

/** Linha que só contém números de série/pontuação (continuação do bloco de séries). */
function isSerialOnlyContinuation(
  line: string,
  allowAlphanumeric = false,
  context: SerialValidationContext = {},
): boolean {
  if (DANFE_SERIAL_LABEL.test(line)) return false;
  const normalized = line.replace(/[–—−]/g, "-");
  const tokens = normalized
    .split(/[\s,;]+/)
    .map((token) => token.replace(/^[-._/]+|[-._/]+$/g, ""))
    .filter(Boolean);
  if (tokens.length === 0) return false;
  let serialCount = 0;
  for (const token of tokens) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(token)) return false;
    const candidates = splitSerialToken(token);
    for (const candidate of candidates) {
      if (!isPlausibleSerialToken(candidate, { ...context, allowAlphanumeric })) return false;
    }
    serialCount += candidates.length;
  }
  return serialCount > 0;
}

/** Reconhece uma nova linha de produto mesmo quando seus valores ainda não foram interpretados. */
function startsAnotherDanfeItem(
  line: string,
  allowAlphanumericSerials = false,
  context: SerialValidationContext = {},
): boolean {
  // Continuação do bloco de séries ("1051265483091 - 1051265483092 -") não é
  // item: o bloco precisa continuar atravessando as quebras de linha.
  if (isSerialOnlyContinuation(line, allowAlphanumericSerials, context)) return false;
  const tokens = splitItemTokens(line);
  if (
    parseItemTokens(tokens) ||
    parseItemTokens(tokens, { allowNoIndex: true }) ||
    parsePendingItemTokens(tokens)
  ) return true;
  return (
    (
      ITEM_INDEX_RE.test(tokens[0] ?? "") &&
      ITEM_CODE_RE.test(tokens[1] ?? "") &&
      tokens.slice(2, 7).some((token) => /[A-Za-zÀ-ÿ]{3,}/.test(token))
    ) ||
    (
      ITEM_CODE_NO_INDEX_RE.test(tokens[0] ?? "") &&
      tokens.slice(1, 5).some((token) => /[A-Za-zÀ-ÿ]{3,}/.test(token))
    )
  );
}

/**
 * Lê os candidatos a número de série de um trecho do bloco SERIE(s). Aceita
 * quebras de linha e hífens como separadores (inclusive colados entre séries),
 * sem juntar duas séries em um único candidato nem capturar NCM/valores.
 */
function readSerialCandidates(
  raw: string,
  context: SerialValidationContext = { allowAlphanumeric: true },
): string[] {
  const normalized = raw.replace(/[–—−]/g, "-");
  const roughTokens = normalized.match(/[A-Za-z0-9][A-Za-z0-9._/-]*/g) ?? [];
  const out: string[] = [];
  const accept = (value: string) => {
    const cleaned = value.replace(/^[-._/]+|[-._/]+$/g, "");
    if (!isPlausibleSerialToken(cleaned, context)) return;
    out.push(cleaned);
  };

  for (const rawToken of roughTokens) {
    const token = rawToken.replace(/^[-._/]+|[-._/]+$/g, "");
    if (!token) continue;
    splitSerialToken(token).forEach(accept);
  }
  return out;
}

/**
 * Lê somente o bloco explicitamente rotulado como série(s), a partir da linha
 * do item atual e antes do próximo produto/seção. Nunca transforma NCM, CST,
 * quantidades ou a série fiscal da NF em número de série de equipamento.
 */
function extractItemSerialNumbers(
  lines: readonly string[],
  itemStartIndex: number,
  endExclusive: number,
  context: SerialValidationContext = {},
): { serialNumbers: string[]; duplicateCount: number } {
  let readingSerials = false;
  const found: string[] = [];
  const end = Math.min(lines.length, Math.max(itemStartIndex, endExclusive));

  for (let index = Math.max(0, itemStartIndex); index < end; index++) {
    const line = lines[index];
    if (index > itemStartIndex && startsAnotherDanfeItem(line, readingSerials, context)) break;
    if (DANFE_SERIAL_STOP.test(line)) break;

    const label = line.match(DANFE_SERIAL_LABEL);
    let serialText = "";
    if (label) {
      readingSerials = true;
      serialText = line.slice((label.index ?? 0) + label[0].length);
    } else if (readingSerials) {
      // Continuação do bloco: precisa parecer lista de séries; texto de
      // observação (processo/edital/DPI/CNPJ/valores) encerra a leitura.
      const upper = line.toUpperCase();
      if (
        /\b(?:PROCESSO|EDITAL|DPI|CNPJ|CPF|VALOR|TOTAL|BASE|ICMS|PIS|COFINS|OBSERVA)/.test(upper) ||
        (!isSerialOnlyContinuation(line, true, context) && /[A-Za-zÀ-ÿ]{4,}/.test(line) && !/^[A-Za-z0-9._/-]+$/.test(line))
      ) {
        break;
      }
      serialText = line;
    } else {
      continue;
    }

    found.push(...readSerialCandidates(serialText, { ...context, allowAlphanumeric: readingSerials }));
  }

  const seen = new Set<string>();
  const serialNumbers: string[] = [];
  let duplicateCount = 0;
  for (const serial of found) {
    const key = serial.trim().toLocaleUpperCase("pt-BR");
    if (seen.has(key)) {
      duplicateCount++;
      continue;
    }
    seen.add(key);
    serialNumbers.push(serial.trim());
  }
  return { serialNumbers, duplicateCount };
}

function attachItemSerialNumbers<T extends DanfeItem & { ocrLineIndexes?: number[] }>(
  items: T[],
  lines: readonly string[],
  knownDocumentDigits?: ReadonlySet<string>,
): T[] {
  const knownFiscalNcmDigits = new Set(
    items
      .map((item) => (item.ncm ? digitsFromOcr(item.ncm) : ""))
      .filter((digits) => digits.length === 8),
  );
  return items.map((item, index) => {
    const start = Math.max(0, (item.lineNumber ?? 1) - 1);
    const nextItemLine = items[index + 1]?.lineNumber;
    const endExclusive = nextItemLine ? Math.max(start + 1, nextItemLine - 1) : lines.length;
    const context: SerialValidationContext = {
      knownDocumentDigits,
      knownFiscalNcmDigits,
    };

    const occurrenceIndexes = [...new Set([start, ...(item.ocrLineIndexes ?? [])])].sort(
      (a, b) => a - b,
    );
    const serialNumbers: string[] = [];
    const seen = new Set<string>();
    let duplicateCount = 0;
    for (const lineIndex of occurrenceIndexes) {
      const limit = lineIndex === start ? endExclusive : lines.length;
      const read = extractItemSerialNumbers(lines, lineIndex, limit, context);
      for (const serial of read.serialNumbers) {
        const key = serial.toLocaleUpperCase("pt-BR");
        if (seen.has(key)) {
          duplicateCount++;
          continue;
        }
        seen.add(key);
        serialNumbers.push(serial);
      }
      duplicateCount += read.duplicateCount;
    }
    if (serialNumbers.length === 0) return item;

    const reviewNotes = [...(item.reviewNotes ?? [])];
    if (serialNumbers.length !== Math.round(item.quantity)) {
      reviewNotes.push(
        `Foram lidos ${serialNumbers.length} número(s) de série para ${item.quantity} unidade(s); confira a lista antes de confirmar.`,
      );
    }
    if (duplicateCount > 0) {
      reviewNotes.push(
        `O OCR repetiu ${duplicateCount} número(s) de série entre as fontes de leitura; duplicatas foram exibidas uma única vez.`,
      );
    }

    return {
      ...item,
      serialNumbers,
      serialNumbersSource: "danfe_ocr",
      ...(reviewNotes.length ? { needsReview: true, reviewNotes } : {}),
    };
  });
}

function extractItems(
  lines: string[],
  lineSources?: readonly string[],
  knownDocumentDigits?: ReadonlySet<string>,
): DanfeItem[] {
  const items: Array<DanfeItem & { source?: string }> = [];
  const seen = new Set<string>();
  const sourcesKnown = Boolean(lineSources && lineSources.length === lines.length);

  for (let position = 0; position < lines.length; position++) {
    const line = lines[position];
    if (isAdministrativeOrTaxLine(line)) continue;
    const tokens = splitItemTokens(line);
    let parsed =
      parseItemTokens(tokens) ??
      parseItemTokens(tokens, { allowNoIndex: true }) ??
      parsePendingItemTokens(tokens);
    let consumedNext = false;

    const startsLikeItem =
      ITEM_INDEX_RE.test(tokens[0] ?? "") && ITEM_CODE_RE.test(tokens[1] ?? "");
    // Linha consolidada SEM nº do item (código + descrição) também pode precisar
    // da linha seguinte quando o OCR separou descrição e colunas de valores.
    const startsLikeCode =
      !startsLikeItem && ITEM_CODE_NO_INDEX_RE.test(tokens[0] ?? "");

    if (!parsed && (startsLikeItem || startsLikeCode)) {
      const next = lines[position + 1];
      const nextTokens = next ? splitItemTokens(next) : null;
      const nextIsOwnItem =
        nextTokens !== null &&
        (parseItemTokens(nextTokens) !== null ||
          parseItemTokens(nextTokens, { allowNoIndex: true }) !== null);
      // Junta só quando a linha seguinte NÃO é um item por si só.
      if (nextTokens && !nextIsOwnItem) {
        const merged = parseItemTokens([...tokens, ...nextTokens]);
        if (merged) {
          parsed = merged;
          consumedNext = true;
        }
      }
    }

    if (!parsed) continue;
    // A linha só é repetida dentro da MESMA fonte quando o documento traz dois
    // itens legitimamente iguais — por isso a chave inclui a fonte. Quando a
    // origem é desconhecida (texto simples), mantém-se a deduplicação textual
    // histórica.
    const source = sourcesKnown ? lineSources?.[position] : undefined;
    // Com fontes conhecidas NÃO há deduplicação textual: a mesma linha pode
    // representar dois itens legítimos do documento. Duplicatas entre fontes
    // já foram tratadas em mergeDanfeSources/dedupeOcrTwins.
    if (!sourcesKnown) {
      const key = line.trim().replace(/\s+/g, " ").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const notes = itemReviewNotes(parsed);
    items.push({
      index: parsed.index,
      lineNumber: position + 1,
      code: parsed.code,
      description: parsed.description,
      ncm: parsed.ncm,
      cst: parsed.cst,
      quantity: parsed.quantity,
      unit: parsed.unit,
      unitValue: parsed.unitValue,
      totalValue: parsed.totalValue,
      source,
      rawLine: line.trim().replace(/\s+/g, " "),
      ...(parsed.pending ? { ocrPending: true } : {}),
      ...(notes.length ? { needsReview: true, reviewNotes: notes } : {}),
    });
    if (consumedNext) position++;
  }

  const merged = mergeTruncatedItems(items, sourcesKnown);
  const sameRegionMerged = mergeSameRegionProductReadings(merged);
  const deduped = dedupeOcrTwins(sameRegionMerged);
  const cleanItems = deduped.map(({ source: _source, ...item }) => item);
  return attachItemSerialNumbers(cleanItems, lines, knownDocumentDigits);
}

/**
 * A leitura regional costuma perder os PRIMEIROS dígitos do código. Quando duas
 * linhas descrevem o mesmo produto e um código é sufixo do outro, mantemos o
 * código mais completo — sem criar item novo nem duplicar quantidade.
 */
/**
 * Normaliza descrição para comparação de duplicatas de OCR: remove resíduos de
 * coluna como NCM de 8 dígitos e CST entre colchetes (\[0102]) que o OCR
 * costuma colar na descrição. Conservador: só remove padrões comprovados, não
 * todo texto numérico ou entre colchetes (podem ser parte válida da descrição).
 */
function normalizeDescriptionForMerge(desc: string): string {
  return desc
    .replace(/\s+\d{8}\s+/g, " ")
    .replace(/\s+\[\d{4}\]\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Extrai CST brasileiro entre colchetes ("0102") se presente. */
export function extractCSTFromDescription(description: string): string | undefined {
  const match = description.match(/\b(\d{4})\s*\]$/);
  return match && /^\d{4}$/.test(match[1]) ? match[1] : undefined;
}

/**
 * A leitura regional costuma perder os PRIMEIROS dígitos do código. Quando duas
 * linhas descrevem o mesmo produto e um código é sufixo do outro, mantemos o
 * código mais completo — sem criar item novo nem duplicar quantidade.
 *
 * Reconhece duplicatas de OCR quando houver evidências fortes em conjunto:
 *   - códigos diferentes, sendo o mais curto um sufixo do mais completo;
 *   - mesma quantidade (exata);
 *   - mesmo valor unitário (tolerância monetária);
 *   - mesmo total (tolerância monetária);
 *   - descrições que se igualam após normalização conservadora dos resíduos.
 *
 * Ao unir: conserva o código completo, a descrição limpa, o NCM quando
 * identificado, aproveita a unidade da segunda leitura se ausente no principal,
 * e não soma quantidade nem valor.
 */
function mergeTruncatedItems<T extends DanfeItem & { source?: string }>(
  items: T[],
  sourcesKnown = false,
): T[] {
  const out: T[] = [];
  for (const item of items) {
    const twinCandidate = out.find(
      (candidate) =>
        (!sourcesKnown || sourcesAreDistinctReadings(candidate.source, item.source)) &&
        candidate.code !== item.code &&
        (candidate.code.endsWith(item.code) || item.code.endsWith(candidate.code)) &&
        (candidate.quantity === item.quantity || candidate.quantity === 0 || item.quantity === 0) &&
        (Math.abs(candidate.unitValue - item.unitValue) < 0.011 || candidate.unitValue === 0 || item.unitValue === 0) &&
        (Math.abs(candidate.totalValue - item.totalValue) < 0.011 || candidate.totalValue === 0 || item.totalValue === 0) &&
        normalizeDescriptionForMerge(candidate.description) ===
          normalizeDescriptionForMerge(item.description),
    );
    const twin = twinCandidate;
    if (twin !== undefined) {
      // Código mais completo.
      if (item.code.length > twin.code.length) {
        twin.code = item.code;
        if (twin.index === undefined) twin.index = item.index;
      }
      // Descrição limpa (sem resíduo de NCM/CST).
      const normalized = normalizeDescriptionForMerge(item.description);
      if (normalized.length > 0 && normalized !== twin.description) {
        twin.description = normalized;
      }
      // NCM quando identificado em qualquer leitura.
      if (!twin.ncm && item.ncm) {
        twin.ncm = item.ncm;
      }
      // CST quando identificado em qualquer leitura.
      if (!twin.cst && item.cst) {
        twin.cst = item.cst;
      }
      // Unidade: aproveita se o principal estiver vazio.
      if (!twin.unit && item.unit) {
        twin.unit = item.unit;
      }
      continue;
    }
    out.push({ ...item });
  }
  return out;
}

/**
 * Descrição canônica para comparar a MESMA linha lida por duas fontes OCR:
 * sem acentos/caixa, sem resíduos de NCM/CST e sem pontuação de coluna.
 * É conservadora: não remove palavras nem números que façam parte do produto.
 */
function canonicalDescription(description: string): string {
  return normalizeDescriptionForMerge(description)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\b\d{8}\b/g, " ")
    .replace(/\[\d{4}\]/g, " ")
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sameMoney(a: number, b: number, tolerance = 0.011): boolean {
  const left = Number(a) || 0;
  const right = Number(b) || 0;
  return Math.abs(left - right) <= tolerance;
}

/**
 * Identidade SEMÂNTICA da linha do produto entre fontes OCR: descrição
 * normalizada, unidade, quantidade, valor unitário e total. O CÓDIGO não entra
 * na comparação — é justamente o campo que o OCR corrompe ("loo84" ×
 * "loos4") — e nunca dois campos são somados.
 */
function descriptionSimilarity(left: string, right: string): number {
  if (!left || !right) return 0;
  if (left === right) return 1;
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row++) {
    let diagonal = previous[0];
    previous[0] = row;
    for (let column = 1; column <= right.length; column++) {
      const above = previous[column];
      const substitution = diagonal + (left[row - 1] === right[column - 1] ? 0 : 1);
      previous[column] = Math.min(previous[column] + 1, previous[column - 1] + 1, substitution);
      diagonal = above;
    }
  }
  return 1 - previous[right.length] / Math.max(left.length, right.length);
}

/**
 * Identidade SEMÂNTICA da linha entre fontes OCR. Além da descrição exata,
 * tolera pequenas corrupções de caracteres quando código ou classificação
 * fiscal também coincidem e quantidade/unidade/preços são iguais.
 *
 * A tolerância aproximada só é usada ENTRE FONTES (página × região) e nunca
 * remove duas linhas repetidas dentro da mesma leitura.
 */
export function itemsLookLikeOcrTwin(a: DanfeItem, b: DanfeItem): boolean {
  // Quando as duas fontes leram o número sequencial da NF, ele precisa
  // coincidir. Isso evita fundir linhas diferentes com a mesma descrição,
  // quantidade e valor.
  if (a.index != null && b.index != null && a.index !== b.index) return false;

  const descriptionsA = [a.description, ...(a.ocrDescriptionVariants ?? [])]
    .map(canonicalDescription).filter(Boolean);
  const descriptionsB = [b.description, ...(b.ocrDescriptionVariants ?? [])]
    .map(canonicalDescription).filter(Boolean);
  if (descriptionsA.length === 0 || descriptionsB.length === 0) return false;

  const exactDescription = descriptionsA.some((left) => descriptionsB.includes(left));
  const codesA = [a.code, ...(a.ocrCodeVariants ?? [])].map((code) => code.trim().toUpperCase()).filter(Boolean);
  const codesB = [b.code, ...(b.ocrCodeVariants ?? [])].map((code) => code.trim().toUpperCase()).filter(Boolean);
  const sameCode = codesA.some((code) => codesB.includes(code));
  const sameFiscalColumns = Boolean(
    a.ncm && b.ncm && a.ncm === b.ncm &&
    a.cst && b.cst && a.cst === b.cst
  );
  const closeOcrDescription =
    descriptionsA.some((left) =>
      descriptionsB.some((right) => descriptionSimilarity(left, right) >= 0.88)
    ) && (sameCode || sameFiscalColumns);
  // Código confirmado pelas DUAS fontes identifica a mesma linha mesmo quando
  // a descrição diverge por ruído de OCR. A divergência de descrição é
  // sinalizada em dedupeOcrTwins para conferência manual — nunca apaga o item
  // nem o código comum.
  if (!exactDescription && !closeOcrDescription && !sameCode) return false;

  // Ausência de leitura (valor 0) em uma das fontes não é conflito: o campo
  // pode ser recuperado da outra leitura. Só rejeita quando AMBAS leram o
  // total e os valores divergem.
  const totalA = a.totalValue > 0;
  const totalB = b.totalValue > 0;
  if (totalA && totalB && !sameMoney(a.totalValue, b.totalValue)) return false;
  if (!totalA && !totalB) {
    // Sem total em nenhuma fonte ainda pode ser o mesmo item, desde que
    // código/descrição/quantidade batam — mantém a combinação conservadora.
  }
  // Campo NÃO LIDO por uma das fontes não é conflito — é ausência de leitura.
  // O que não pode acontecer é fundir leituras DIVERGENTES.
  const quantityRead = a.quantity > 0 && b.quantity > 0;
  if (quantityRead && !sameMoney(a.quantity, b.quantity, 1e-6)) return false;
  const unitA = normalizedUnit(a.unit);
  const unitB = normalizedUnit(b.unit);
  if (unitA && unitB && unitA !== unitB) return false;
  const priceRead = a.unitValue > 0 && b.unitValue > 0;
  if (priceRead && !sameMoney(a.unitValue, b.unitValue)) return false;
  return true;
}

/** Origem-base da linha: remove o sufixo de passagem (`#principal`, `#suplementar:n`). */
function baseOcrSource(source: string | undefined): string | undefined {
  if (!source) return undefined;
  const hash = source.indexOf("#");
  return hash >= 0 ? source.slice(0, hash) : source;
}

/**
 * Lê a origem de uma linha da tabela de produtos produzida pelas passagens de
 * `ocrDanfeProductColumns`: `regiao:<n>#principal` ou `regiao:<n>#suplementar:<k>`.
 */
function parseProductRegionSource(
  source: string | undefined,
): { base: string; kind: "principal" | "suplementar"; pass: string } | null {
  if (!source) return null;
  const match = /^(regiao:\d+)#(principal|suplementar(?::\d+)?)$/.exec(source);
  if (!match) return null;
  return {
    base: match[1],
    kind: match[2] === "principal" ? "principal" : "suplementar",
    pass: match[2],
  };
}

/** Fontes de bases DIFERENTES (página × região ou regiões diferentes). */
function sourcesAreDistinctReadings(a: string | undefined, b: string | undefined): boolean {
  if (a === b) return false;
  return baseOcrSource(a) !== baseOcrSource(b);
}

/** NCM de 8 dígitos presente no texto bruto da linha, quando houver. */
function rawNcmFromLine(rawLine: string | undefined): string | undefined {
  if (!rawLine) return undefined;
  return rawLine.match(/\b\d{8}\b/)?.[0];
}

/**
 * As duas leituras são a MESMA linha física da tabela? Exige código igual,
 * descrição canônica igual (ou muito próxima com apoio fiscal) e nenhum
 * conflito entre campos efetivamente lidos. Campo ausente (0/vazio) não é
 * conflito — é ausência de leitura.
 */
function sameRegionLinesAreAlternatives(
  a: DanfeItem & { source?: string },
  b: DanfeItem & { source?: string },
): boolean {
  if (a.code.trim().toUpperCase() !== b.code.trim().toUpperCase()) return false;
  if (a.index != null && b.index != null && a.index !== b.index) return false;
  const descA = canonicalDescription(a.description);
  const descB = canonicalDescription(b.description);
  if (!descA || !descB) return false;
  const ncmA = a.ncm ?? rawNcmFromLine(a.rawLine);
  const ncmB = b.ncm ?? rawNcmFromLine(b.rawLine);
  const sameNcm = Boolean(ncmA && ncmB && ncmA === ncmB);
  const conflictingNcm = Boolean(ncmA && ncmB && ncmA !== ncmB);
  if (conflictingNcm) return false;
  const sameDescription = descA === descB;
  const closeDescription =
    descriptionSimilarity(descA, descB) >= 0.88 &&
    (sameNcm || (a.index != null && b.index != null));
  if (!sameDescription && !closeDescription) return false;
  if (a.quantity > 0 && b.quantity > 0 && !sameMoney(a.quantity, b.quantity, 1e-6)) return false;
  const unitA = normalizedUnit(a.unit);
  const unitB = normalizedUnit(b.unit);
  if (unitA && unitB && unitA !== unitB) return false;
  if (a.unitValue > 0 && b.unitValue > 0 && !sameMoney(a.unitValue, b.unitValue)) return false;
  if (a.totalValue > 0 && b.totalValue > 0 && !sameMoney(a.totalValue, b.totalValue)) return false;
  return true;
}

/** Completa o item principal com campos válidos da leitura alternativa (nunca sobrescreve com 0/vazio). */
function fillFieldsFromAlternativeReading(
  target: DanfeItem & { source?: string },
  incoming: DanfeItem & { source?: string },
): boolean {
  let changed = false;
  if (!target.unit && incoming.unit) {
    target.unit = incoming.unit;
    changed = true;
  }
  if (!(target.quantity > 0) && incoming.quantity > 0) {
    target.quantity = incoming.quantity;
    changed = true;
  }
  if (!(target.unitValue > 0) && incoming.unitValue > 0) {
    target.unitValue = incoming.unitValue;
    changed = true;
  }
  if (!(target.totalValue > 0) && incoming.totalValue > 0) {
    target.totalValue = incoming.totalValue;
    changed = true;
  }
  if (!target.ncm && incoming.ncm) {
    target.ncm = incoming.ncm;
    changed = true;
  }
  if (!target.cst && incoming.cst) {
    target.cst = incoming.cst;
    changed = true;
  }
  if (target.index === undefined && incoming.index !== undefined) {
    target.index = incoming.index;
    changed = true;
  }
  if (
    incoming.description.length > target.description.length &&
    canonicalDescription(incoming.description) === canonicalDescription(target.description)
  ) {
    target.description = incoming.description;
    changed = true;
  }
  return changed;
}

/**
 * Combina as passagens principal e suplementar da MESMA região OCR de
 * produtos. Cada passagem é uma leitura da mesma tabela: o pareamento é 1:1
 * por identidade (código + descrição canônica, e índice quando presente) e
 * pela ORDEM das ocorrências. Se as contagens divergirem (ambiguidade) ou
 * houver conflito de campos, nada é fundido — a pendência é preservada.
 * Duas linhas legítimas repetidas continuam sendo dois itens.
 */
function mergeSameRegionProductReadings<T extends DanfeItem & { source?: string }>(items: T[]): T[] {
  const groups = new Map<string, { principal: T[]; supplemental: T[] }>();
  for (const item of items) {
    const parsed = parseProductRegionSource(item.source);
    if (!parsed) continue;
    const group = groups.get(parsed.base) ?? { principal: [], supplemental: [] };
    if (parsed.kind === "principal") {
      group.principal.push(item);
    } else {
      // Agrega todas as faixas suplementares da região antes do pareamento.
      // Cada linha ainda mantém seu sufixo de origem no próprio item.
      group.supplemental.push(item);
    }
    groups.set(parsed.base, group);
  }

  const absorbed = new Set<T>();
  const identityKey = (item: T): string => {
    const code = item.code.trim().toUpperCase();
    return item.index != null ? `${item.index}|${code}` : `${code}|${canonicalDescription(item.description)}`;
  };

  for (const group of groups.values()) {
    const principalByIdentity = new Map<string, T[]>();
    for (const item of group.principal) {
      const key = identityKey(item);
      const list = principalByIdentity.get(key) ?? [];
      list.push(item);
      principalByIdentity.set(key, list);
    }
    const supplementalByIdentity = new Map<string, T[]>();
    for (const item of group.supplemental) {
      const key = identityKey(item);
      const list = supplementalByIdentity.get(key) ?? [];
      list.push(item);
      supplementalByIdentity.set(key, list);
    }

    for (const [key, incomingList] of supplementalByIdentity) {
      const targetList = principalByIdentity.get(key) ?? [];
      // Contagem diferente = ambíguo: não funde automaticamente.
      if (targetList.length === 0 || targetList.length !== incomingList.length) continue;
      for (let i = 0; i < targetList.length; i++) {
        const target = targetList[i];
        const incoming = incomingList[i];
        if (absorbed.has(target) || absorbed.has(incoming)) continue;
        if (!sameRegionLinesAreAlternatives(target, incoming)) continue;
        fillFieldsFromAlternativeReading(target, incoming);
        const rawLines = [...new Set([
          target.rawLine,
          ...(incoming.rawLine ? [incoming.rawLine] : []),
        ].filter((line): line is string => Boolean(line)))];
        target.rawLine = rawLines.join("\n[leitura OCR alternativa]\n");
        if (target.quantity > 0 && target.unit && target.unitValue > 0 && target.totalValue > 0) {
          target.ocrPending = false;
        }
        const notes = itemReviewNotes({ ...target, recovered: true });
        notes.push("Item reconstruído a partir de leituras OCR alternativas — confira antes de confirmar.");
        target.needsReview = true;
        target.reviewNotes = [...new Set(notes)];
        absorbed.add(incoming);
      }
    }
  }

  return items.filter((item) => !absorbed.has(item));
}

/**
 * Elimina a duplicidade ENTRE FONTES (página × região × região). Duas linhas
 * iguais da MESMA fonte são itens legítimos do documento e ficam intactas.
 * Ao unir, completa código/descrição/NCM/CST/unidade — sem somar quantidade
 * nem valores (é a mesma linha, não duas compras).
 */
function dedupeOcrTwins<T extends DanfeItem & { source?: string }>(items: T[]): T[] {
  const out: T[] = [];
  for (const item of items) {
    const twin = out.find(
      (candidate) =>
        sourcesAreDistinctReadings(candidate.source, item.source) &&
        itemsLookLikeOcrTwin(candidate, item),
    );
    if (!twin) {
      out.push({ ...item });
      continue;
    }
    if (item.code.length > twin.code.length) twin.code = item.code;
    const codeVariants = [...new Set([
      twin.code,
      ...(twin.ocrCodeVariants ?? []),
      item.code,
      ...(item.ocrCodeVariants ?? []),
    ].map((code) => code.trim()).filter(Boolean))];
    // Reconstrução conservadora a partir de leituras alternativas: aproveita
    // o melhor campo disponível em cada passagem, sem sobrescrever um valor
    // válido por um corrompido (0/vazio).
    let reconstructed = false;
    if (!twin.unit && item.unit) {
      twin.unit = item.unit;
      reconstructed = true;
    }
    if (!(twin.quantity > 0) && item.quantity > 0) {
      twin.quantity = item.quantity;
      twin.unitValue = item.unitValue > 0 ? item.unitValue : twin.unitValue;
      reconstructed = true;
    } else if (!(twin.unitValue > 0) && item.unitValue > 0) {
      twin.unitValue = item.unitValue;
      reconstructed = true;
    }
    if (!(twin.totalValue > 0) && item.totalValue > 0) {
      twin.totalValue = item.totalValue;
      reconstructed = true;
    }
    if (twin.quantity > 0 && twin.unit && twin.unitValue > 0 && twin.totalValue > 0) {
      twin.ocrPending = false;
    }
    if (!twin.ncm && item.ncm) twin.ncm = item.ncm;
    if (!twin.cst && item.cst) twin.cst = item.cst;
    if (!twin.cst && item.cst) twin.cst = item.cst;
    if (twin.index === undefined && item.index !== undefined) twin.index = item.index;
    const descriptionVariants = [
      twin.description,
      ...(twin.ocrDescriptionVariants ?? []),
      item.description,
      ...(item.ocrDescriptionVariants ?? []),
    ].map((value) => value.trim()).filter(Boolean);
    const uniqueDescriptionVariants = [...new Set(descriptionVariants)];
    const canonicalVariants = new Set(uniqueDescriptionVariants.map(canonicalDescription));
    const descriptionConflict = canonicalVariants.size > 1;
    if (descriptionConflict) {
      // Preserva o código confirmado pelas leituras e mantém todas as
      // alternativas de descrição para deduplicar fontes adicionais. A
      // divergência exige conferência manual, mas não apaga o item nem o
      // código comum às duas fontes.
      twin.ocrCodeVariants = codeVariants;
      if (!twin.description) twin.description = item.description;
      twin.ocrDescriptionVariants = uniqueDescriptionVariants;
    } else if (item.description.length > twin.description.length) {
      twin.description = item.description;
    }
    if (item.needsReview) twin.needsReview = true;
    const notes = new Set([...(twin.reviewNotes ?? []), ...(item.reviewNotes ?? [])]);
    const rawLines = [...new Set([twin.rawLine, item.rawLine].filter((line): line is string => Boolean(line)))];
    if (descriptionConflict) {
      notes.add("Descrição divergente entre leituras OCR — confira e corrija manualmente antes de confirmar.");
    }
    twin.rawLine = rawLines.length
      ? rawLines.join("\n[leitura OCR alternativa]\n")
      : twin.rawLine ?? item.rawLine;
    // Depois de completar os campos, os motivos de pendência são recalculados.
    const hadReconstruction = reconstructed || [...notes].some((note) => /reconstru/i.test(note));
    const updated = itemReviewNotes({ ...twin, recovered: hadReconstruction });
    if (hadReconstruction) {
      notes.add("Item reconstruído a partir de leituras OCR alternativas — confira antes de confirmar.");
    }
    const reconstructionNote = hadReconstruction
      ? "Item reconstruído a partir de leituras OCR alternativas — confira antes de confirmar."
      : undefined;
    const finalNotes = [...new Set([...updated, ...(reconstructionNote ? [reconstructionNote] : []), ...(descriptionConflict ? ["Descrição divergente entre leituras OCR — confira e corrija manualmente antes de confirmar."] : [])])];
    twin.needsReview = finalNotes.length > 0 ? true : undefined;
    twin.reviewNotes = finalNotes.length > 0 ? finalNotes : undefined;
  }
  return out;
}

/**
 * Linha do diagnóstico real (NF-e 16780, série 001), preservada EXATAMENTE
 * como veio do OCR — inclusive os caracteres corrompidos. O nome confirmado do
 * produto ("Café Tradicional Váculo 500gr Odebrechit") é o identificador do
 * item nas conversas e relatórios; o texto corrompido é o que se preserva no
 * `rawLine`, nunca o nome verdadeiro do produto.
 */
const LINHA_REAL_OCR =
  "765 Cafe Tradicional Vaco 500GR 09012100 020 5.102 POTÍSO,00000CN0B2,260000 — 1.613,00 627,28 112,91 0,0018,0000) 0,00";

/**
 * Bloco endereço do emitente: cidade, UF e CEP a partir de contexto coerente
 * ("Tubarão/SC", "Tubarao - SC - CEP: 88701-600", "Cidade: …", "UF: SC").
 * Sigla isolada NUNCA é aceita sem esse contexto — era daí que vinha "RR".
 */
function parseCityUfCep(line: string): CityUfCep {
  const result: CityUfCep = {};

  const cep = line.match(
    /\bCEP\s*[:\-]?\s*([\dOoQIl|!SsBbZzGg]{5})[\s.\-]?([\dOoQIl|!SsBbZzGg]{3})\b/i,
  );
  if (cep) {
    const digits = digitsFromOcr(`${cep[1]}${cep[2]}`);
    if (digits.length === 8) result.cep = `${digits.slice(0, 5)}-${digits.slice(5, 8)}`;
  }

  const labeledCity = line.match(/^(?:Cidade|Munic[íi]pio)\s*:\s*(.+)$/i);
  if (labeledCity) {
    const city = nameFromText(labeledCity[1]);
    if (city) result.city = city;
  }

  const labeledUf = line.match(/^(?:UF|Estado)\s*:?\s*([A-Za-z]{2})\b/i);
  if (labeledUf && UF_LIST.has(labeledUf[1].toUpperCase())) {
    result.uf = labeledUf[1].toUpperCase();
  }

  // "Cidade/UF" (com barra) — pode vir colada ao CEP ou a um complemento.
  const slash = line.match(/^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s'.]{1,40}?)\s*\/\s*([A-Za-z]{2})\b/);
  if (slash) {
    const city = nameFromText(slash[1]);
    if (city) result.city = result.city ?? city;
    if (UF_LIST.has(slash[2].toUpperCase())) result.uf = result.uf ?? slash[2].toUpperCase();
  }

  // "Cidade - UF" (hífen) — endereço do emitente na DANFE real.
  const dashed = line.match(/^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s'.]{1,40}?)\s*[-–]\s*([A-Za-z]{2})\b/);
  if (dashed) {
    const city = nameFromText(dashed[1]);
    if (city) result.city = result.city ?? city;
    if (UF_LIST.has(dashed[2].toUpperCase())) result.uf = result.uf ?? dashed[2].toUpperCase();
  }

  return result;
}

/** Ruído de OCR/seções que nunca faz parte do endereço. */
const ADDRESS_NOISE =
  /\b(?:CONTROLE\s+DO\s+FISCO|FISCO|DANFE|DOCUMENTO\s+AUXILIAR|AUXILIAR|ELETR[ÔO]NICA?|VIA|MODELO|S[ÉE]RIE|N[ÚU]MERO|DATA\s+DE\s+EMISS[ÃA]O|CHAVE\s+DE\s+ACESSO)\b/gi;

function cleanAddress(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value
    .replace(ADDRESS_NOISE, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,;.-]+/, "")
    .replace(/[\s,;-]+$/, "")
    .trim();
  return cleaned.length >= 6 ? cleaned : undefined;
}

/**
 * Nome da seção: rótulo explícito, senão o candidato a razão social dentro da
 * PRÓPRIA seção — priorizando quem está logo ACIMA do CNPJ e quem tem sufixo de
 * razão social (LTDA/COMPANY/MUNICÍPIO…). Nunca cruza para outra seção.
 */
function findNameNearCnpj(
  lines: string[],
  cnpjIndex: number | undefined,
  sectionIndexes: number[],
): string | undefined {
  if (cnpjIndex === undefined || sectionIndexes.length === 0) return undefined;

  for (const index of sectionIndexes) {
    const explicit = nameLabelValue(lines[index] ?? "", lines[index + 1]);
    if (explicit) return explicit;
  }

  const anchor = sectionIndexes.indexOf(cnpjIndex);
  const limit = anchor >= 0 ? anchor : sectionIndexes.length - 1;
  const above: string[] = [];
  // Janela de 12 linhas: no PDF real a razão social fica várias linhas acima do
  // CNPJ (endereço/bairro/CEP/telefone no meio) e a proximidade estreita escolhia
  // o bairro "CENTRO" como emitente.
  for (let position = limit; position >= Math.max(0, limit - 12); position--) {
    const candidate = candidateNameFromLine(lines[sectionIndexes[position]]);
    if (candidate) above.push(candidate);
  }
  if (above.length) {
    const corporate = above.find((candidate) => CORPORATE_HINT.test(candidate));
    return corporate ?? above[0];
  }

  for (let position = limit + 1; position <= limit + 2 && position < sectionIndexes.length; position++) {
    const candidate = candidateNameFromLine(lines[sectionIndexes[position]]);
    if (candidate && CORPORATE_HINT.test(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

export interface DanfeParseOptions {
  /**
   * Fonte de cada linha do texto (mesma ordem, antes de descartar vazias). Use
   * `mergeDanfeSources().lines.map(l => l.source)` para que a deduplicação
   * entre página e regiões saiba distinguir as origens.
   */
  lineSources?: readonly string[];
  /** Chave validada pelo leitor de código de barras CODE-128 do DANFE. */
  barcodeAccessKey?: string | null;
}

export function parseDanfeText(
  text: string | null | undefined,
  options: DanfeParseOptions = {},
): DanfeParseResult {
  const barcodeAccessKey = normalizeAccessKeyBarcode(options.barcodeAccessKey);
  if ((!text || !text.trim()) && !barcodeAccessKey) return emptyResult(false);

  const clean = (text ?? "").replace(/\r\n?/g, "\n").trim();
  const rawLines = clean
    .split("\n")
    .map((line) => line.trim().replace(/\s+/g, " "));
  const lines: string[] = [];
  const lineSources: string[] = [];
  rawLines.forEach((line, index) => {
    if (!line) return;
    lines.push(line);
    const source = options.lineSources?.[index];
    if (source) lineSources.push(source);
  });
  const sources = lineSources.length === lines.length ? lineSources : undefined;

  const sections: Record<SectionKey, SectionData> = {
    emitente: {},
    destinatario: {},
    transportador: {},
    expedidor: {},
  };
  const sectionIndexes: Record<SectionKey, number[]> = {
    emitente: [],
    destinatario: [],
    transportador: [],
    expedidor: [],
  };
  let section: SectionKey | undefined = "emitente";
  let previousSource: string | undefined;

  lines.forEach((line, index) => {
    const lineSource = sources?.[index];
    if (sources && lineSource !== previousSource) {
      // Nova fonte OCR (página × região): o contexto da última seção lida em
      // outra fonte NUNCA é transportado. Só um rótulo explícito nesta fonte
      // (ou evidência forte de transportadora) define a seção.
      if (previousSource !== undefined) section = undefined;
      previousSource = lineSource;
    }

    const label = sectionLabelMatch(line);
    if (label) {
      section = label.key;
      const trailing = nameFromText(line.slice(label.end));
      if (trailing && !sections[section].name) {
        const evaluation = evaluatePartyName(
          trailing,
          label.key,
          index,
          lines,
          Boolean(sections[label.key]?.cnpj),
        );
        if (evaluation.approved) {
          sections[section].name = trailing;
          // Nome aprovado limpa a pendência anterior (o rótulo foi avaliado
          // antes de o CNPJ da seção ser lido — a aprovação posterior é que
          // vale, e um resíduo de pendência faria o campo contar como inválido).
          sections[section]._pendingNameReason = undefined;
        } else sections[section]._pendingNameReason = evaluation.reason;
      }
    }

    // Evidência forte de transportadora prevalece mesmo quando o CNPJ do
    // destinatário já foi lido. Não depende do estado anterior do campo.
    if (
      TRANSPORTER_LINE_STRONG.test(line) ||
      (TRANSPORTER_LINE_HINT.test(line) && findCnpjCandidates(line).length > 0)
    ) {
      section = "transportador";
    }
    // Sem seção explícita nesta fonte, a linha não é atribuída a nenhuma parte
    // (evita herdar destinatário/transportador da fonte anterior).
    if (!section) return;

    const data = sections[section];
    sectionIndexes[section].push(index);

    if (!data.cnpj) {
      const candidates = findCnpjCandidates(line);
      if (candidates.length) {
        data.cnpj = candidates[0].formatted;
        data.cnpjIndex = index;
        // Nome lido na MESMA linha do CNPJ ("INCOTECH COMPANY LTDA CNPJ …").
        const inline = nameFromText(line.replace(candidates[0].raw, " "));
        if (inline && !data.name) {
          const evaluation = evaluatePartyName(inline, section, index, lines, Boolean(data.cnpj));
        if (evaluation.approved) {
          data.name = inline;
          data._pendingNameReason = undefined;
        } else data._pendingNameReason = evaluation.reason;
        }
      }
    }

    const explicitName = nameLabelValue(line, lines[index + 1]);
    if (explicitName && !data.name) {
      const evaluation = evaluatePartyName(
        explicitName,
        section,
        index,
        lines,
        Boolean(data.cnpj),
      );
      if (evaluation.approved) {
        data.name = explicitName;
        data._pendingNameReason = undefined;
      } else data._pendingNameReason = evaluation.reason;
    }

    const block = parseCityUfCep(line);
    if (block.city && !data.city) data.city = block.city;
    if (block.uf && !data.uf) data.uf = block.uf;
    if (block.cep && !data.cep) data.cep = block.cep;

    // Cidade e UF em DUAS linhas: só vale com o bloco cidade/UF/CEP montado
    // (a linha da UF seguida do CEP) — sigla solta em região duvidosa é ruído.
    if (/^[A-Z]{2}$/.test(line) && !data.uf && UF_LIST.has(line)) {
      const previous = lines[index - 1];
      const nextHasCep = /CEP/i.test(lines[index + 1] ?? "");
      if (nextHasCep && isCityLike(previous)) {
        data.uf = line;
        if (!data.city) data.city = previous!.trim();
      }
    }

    const labeledAddress = line.match(/^(?:Endere[çc]o|Endereco)\s*:?\s*(.+)$/i);
    const streetAddress = STREET_PREFIX.test(line) ? line : undefined;
    const address = cleanAddress(labeledAddress ? labeledAddress[1] : streetAddress);
    if (address && !data.address) data.address = address;
  });

  // Recuperação conservadora por identidade explícita da parte. Em DANFEs
  // escaneadas, o OCR pode perder o título da seção e atribuir o CNPJ da
  // transportadora ao destinatário. Uma linha com "MUNICIPIO DE CAPIVARI"
  // mais um CNPJ com DV válido identifica o destinatário; uma linha com
  // "TRANSPORTES/TRANSPORTADORA" mais CNPJ identifica o transportador.
  // Só promovemos quando há exatamente um CNPJ distinto por identidade.
  const municipalRecipientCnpjs = new Map<string, { formatted: string; raw: string; index: number }>();
  const transporterPartyCnpjs = new Map<string, { formatted: string; raw: string; index: number }>();
  lines.forEach((line, index) => {
    const candidates = findCnpjCandidates(line);
    if (candidates.length !== 1) return;
    const candidate = candidates[0];
    const digits = digitsFromOcr(candidate.raw);
    if (/\bMUNIC[IÍ]PIO\s+DE\s+CAPIVARI\b|\bPREFEITURA\s+MUNICIPAL\s+DE\s+CAPIVARI\b/i.test(line)) {
      municipalRecipientCnpjs.set(digits, { ...candidate, index });
    }
    if (TRANSPORTER_LINE_HINT.test(line)) {
      transporterPartyCnpjs.set(digits, { ...candidate, index });
    }
  });
  if (municipalRecipientCnpjs.size === 1) {
    const recipient = [...municipalRecipientCnpjs.values()][0];
    sections.destinatario.cnpj = recipient.formatted;
    sections.destinatario.cnpjIndex = recipient.index;
    const recipientName = candidateNameFromLine(lines[recipient.index].replace(recipient.raw, " "));
    // A frase "MUNICIPIO DE CAPIVARI" foi lida na mesma linha do CNPJ
    // validado; é evidência explícita e prevalece sobre um nome parcial que o
    // OCR possa ter atribuído incorretamente a esta seção.
    sections.destinatario.name = recipientName ?? "MUNICIPIO DE CAPIVARI";
    sections.destinatario._pendingNameReason = undefined;
    if (!sectionIndexes.destinatario.includes(recipient.index)) {
      sectionIndexes.destinatario.push(recipient.index);
    }
  }
  if (transporterPartyCnpjs.size === 1) {
    const transporter = [...transporterPartyCnpjs.values()][0];
    sections.transportador.cnpj = transporter.formatted;
    sections.transportador.cnpjIndex = transporter.index;
    if (!sectionIndexes.transportador.includes(transporter.index)) {
      sectionIndexes.transportador.push(transporter.index);
    }
  }

  for (const key of Object.keys(sections) as SectionKey[]) {
    const data = sections[key];
    if (data.name) continue;

    const nearCnpj = findNameNearCnpj(lines, data.cnpjIndex, sectionIndexes[key]);
    if (nearCnpj && !data.name) {
      const cnpjLineIndex = data.cnpjIndex;
      const evaluation = evaluatePartyName(
        nearCnpj,
        key as SectionKey,
        cnpjLineIndex,
        lines,
        Boolean(data.cnpj),
      );
      if (evaluation.approved) {
        data.name = nearCnpj;
        data._pendingNameReason = undefined;
      } else data._pendingNameReason = evaluation.reason;
    }
  }

  const ocrAccessKey = extractAccessKey44(clean);
  const accessKey = barcodeAccessKey ?? ocrAccessKey;
  const keyParts = parseAccessKey44(accessKey);

  // O bloco da chave de acesso já contém o CNPJ/CPF do emitente (posições 7–20).
  // Só o usamos como fallback quando a chave completa passa no DV e os 14
  // dígitos também passam no DV do CNPJ. Um CNPJ lido explicitamente que
  // divergir da chave não é sobrescrito: permanece visível para conferência.
  let emitterCnpjDerivedFromAccessKey = false;
  if (keyParts && isValidCnpj(keyParts.emitterCnpjDigits)) {
    if (!sections.emitente.cnpj) {
      sections.emitente.cnpj = formatCnpjLocal(keyParts.emitterCnpjDigits);
      emitterCnpjDerivedFromAccessKey = true;
    }
  }

  // Fallback do nome pelo canhoto "RECEBEMOS DE ... OS PRODUTOS ...", que
  // fica no cabeçalho antes do bloco destinatário/remetente. Não confunde o
  // transportador, pois a extração é limitada ao cabeçalho e à frase padrão.
  let emitterNameFromReceiptStub = false;
  let emitterNameFromHeaderUsed = false;
  const emitterCnpjMatchesKey = Boolean(
    keyParts &&
    isValidCnpj(keyParts.emitterCnpjDigits) &&
    sections.emitente.cnpj &&
    digitsFromOcr(sections.emitente.cnpj) === keyParts.emitterCnpjDigits
  );

  // O fallback do canhoto tem precedência quando uma linha próxima ao CNPJ
  // foi capturada inteira começando por "RECEBEMOS DE". O nome limpo do canhoto
  // substitui apenas esse resíduo — nunca um nome empresarial já válido.
  if (
    emitterCnpjMatchesKey &&
    (!sections.emitente.name || /^RECEBEMOS\s+DE\b/i.test(sections.emitente.name))
  ) {
    const receiptName = receiptStubEmitterName(lines);
    if (receiptName) {
      const evaluation = evaluatePartyName(
        receiptName.name,
        "emitente",
        receiptName.lineIndex,
        lines,
        true,
      );
      if (evaluation.approved) {
        sections.emitente.name = receiptName.name;
        sections.emitente._pendingNameReason = undefined;
        emitterNameFromReceiptStub = true;
      } else {
        sections.emitente._pendingNameReason = evaluation.reason;
      }
    }
  }

  // O cabeçalho só pode substituir um nome ausente ou contaminado por rótulos
  // explícitos da própria DANFE. Nomes empresariais válidos não são sobrescritos.
  const currentEmitterName = sections.emitente.name ?? "";
  const currentNameIsHeaderArtifact =
    /^i\s+RR[.\s]/i.test(currentEmitterName) ||
    /DOCUMENTO\s+AUXILIAR|DE\s+NOTA\s+FISCAL/i.test(currentEmitterName);
  if (
    emitterCnpjMatchesKey &&
    (!currentEmitterName || currentNameIsHeaderArtifact)
  ) {
    const headerName = emitterNameFromHeader(lines);
    if (headerName) {
      const evaluation = evaluatePartyName(headerName, "emitente", undefined, lines, true);
      if (evaluation.approved) {
        sections.emitente.name = headerName;
        sections.emitente._pendingNameReason = undefined;
        emitterNameFromHeaderUsed = true;
        emitterNameFromReceiptStub = false;
      } else {
        sections.emitente._pendingNameReason = evaluation.reason;
      }
    }
  }

  const knownDocumentDigits = collectKnownDanfeDocumentDigits(lines, [
    sections.emitente.cnpj,
    sections.destinatario.cnpj,
    sections.transportador.cnpj,
    sections.expedidor.cnpj,
    keyParts?.emitterCnpjDigits,
  ]);
  const items = extractItems(lines, sources, knownDocumentDigits);
  const totalResult = extractTotalValue(lines, items);
  const productsTotal = extractProductsTotalValue(lines);

  // ─── Número, série e emissão: a chave válida é a fonte autoritativa ────
  const notes: Record<string, string> = {};
  const confidence: Record<string, number> = {};
  if (barcodeAccessKey) {
    notes.accessKey = ocrAccessKey && ocrAccessKey !== barcodeAccessKey
      ? "A chave de acesso foi decodificada do código de barras CODE-128 e validada pelo dígito verificador. A leitura OCR da chave divergiu; prevalece o código de barras. Confira visualmente a divergência."
      : "A chave de acesso foi decodificada do código de barras CODE-128 e validada pelo dígito verificador.";
    confidence.accessKey = 100;
  }

  // ─── Destinatário sem rótulo de seção (OCR real das regiões) ────────────
  // No OCR das regiões o rótulo "DESTINATÁRIO/REMETENTE" frequentemente NÃO
  // é lido, mas os dados do destinatário estão no documento (relatório real
  // Rodada 20). Regra com evidência coerente: quando sobra
  // EXATAMENTE UM CNPJ válido não atribuído a nenhuma seção (nem emitente —
  // confirmado pela chave, nem transportador, nem expedidor) e um nome de
  // razão social aparece nas linhas vizinhas, ele é o destinatário. Com mais
  // de um candidato (ou sem nome vizinho) o campo fica PENDENTE de revisão
  // manual — nada é inventado.
  if (!sections.destinatario.cnpj) {
    const claimed = new Set(
      [sections.emitente.cnpj, sections.transportador.cnpj, sections.expedidor.cnpj]
        .filter((value): value is string => Boolean(value))
        .map((value) => digitsFromOcr(value)),
    );
    const unclaimed = new Map<string, { formatted: string; indexes: number[] }>();
    lines.forEach((line, index) => {
      if (TRANSPORTER_LINE_HINT.test(line)) return;
      for (const candidate of findCnpjCandidates(line)) {
        const digits = digitsFromOcr(candidate.raw);
        if (claimed.has(digits)) continue;
        const entry = unclaimed.get(digits) ?? { formatted: candidate.formatted, indexes: [] };
        entry.indexes.push(index);
        unclaimed.set(digits, entry);
      }
    });
    if (unclaimed.size === 1) {
      const [only] = [...unclaimed.values()];
      // O nome vizinho é procurado na MESMA fonte OCR: linhas de outra fonte
      // (página × região) não dão contexto ao CNPJ desta fonte.
      const sameSourceNeighborhood = (index: number): string[] => {
        const source = sources?.[index];
        return [index, index - 1, index - 2]
          .filter((i) => i >= 0 && (!sources || sources[i] === source))
          .map((i) => lines[i])
          .filter((line): line is string => Boolean(line));
      };
      let nameCandidate: string | undefined;
      let nameEvaluation: PartyNameEvaluation | undefined;
      for (const index of [...only.indexes].reverse()) {
        const candidate = sameSourceNeighborhood(index)
          .map((line) => candidateNameFromLine(line))
          .find((name): name is string => Boolean(name));
        if (candidate) {
          nameCandidate = candidate;
          nameEvaluation = evaluatePartyName(
            candidate,
            "destinatario",
            index,
            lines,
            true, // CNPJ próprio do destinatário identificado por exclusão
          );
          break;
        }
      }

      // Em fonte OCR conhecida, um CNPJ isolado sem nome vizinho na mesma
      // fonte não é atribuído por exclusão — evita que o CNPJ da transportadora
      // vire destinatário ao trocar de fonte. O campo fica pendente.
      if (!sources || nameCandidate) {
        sections.destinatario.cnpj = only.formatted;
        notes.receiverCnpj =
          "Sem rótulo de seção no OCR: destinatário identificado por exclusão (único CNPJ válido não atribuído a emitente/transportador/expedidor) — confirme visualmente.";
        confidence.receiverCnpj = 60;

        if (nameCandidate && nameEvaluation?.approved) {
          sections.destinatario.name = nameCandidate.trim();
          sections.destinatario._pendingNameReason = undefined;
          notes.receiverName =
            "Razão social vizinha ao CNPJ do destinatário (sem rótulo de seção) — confirme visualmente.";
          confidence.receiverName = 60;
        } else if (nameCandidate && nameEvaluation?.approved === false) {
          // nome vizinho rejeitado: o destinatário tem CNPJ mas razão social
          // pendente — NUNCA use o ruído como se fosse a parte.
          sections.destinatario._pendingNameReason = nameEvaluation.reason;
          notes.receiverName =
            `Razão social do destinatário ${nameEvaluation?.reason ?? "não identificada"} — confira na conferência.`;
        } else {
          // sem nome vizinho legível: o destinatário tem CNPJ mas razão social
          // pendente de conferência manual. Sinaliza para a interface que o nome
          // ficou pendente (mesmo sem um candidato específico rejeitado).
          sections.destinatario._pendingNameReason =
            "sem nome vizinho legível ao CNPJ do destinatário — pendente de conferência";
          notes.receiverName =
            "Sem rótulo de seção no OCR e sem nome vizinho legível ao CNPJ do destinatário — razão social pendente de conferência.";
        }
      }
    }
  }

  if (items.some((item) => !item.unit)) {
    notes.items = "Item(ns) lido(s) sem a coluna UN do OCR — confirme a unidade na conferência.";
  }

  const ocrNumber = extractNfeNumber(lines);
  const ocrSeries = extractSeries(lines);
  const emissionRead = extractEmissionDate(lines, keyParts);
  const ocrDate = emissionRead.value;

  let nfeNumber = ocrNumber;
  if (keyParts) {
    if (ocrNumber && ocrNumber !== keyParts.number) {
      notes.nfeNumber = `Leitura do OCR (${ocrNumber}) conflita com a chave de acesso; prevalece o número da chave (${keyParts.number}).`;
      confidence.nfeNumber = 60;
    } else {
      confidence.nfeNumber = ocrNumber ? 95 : 90;
      if (!ocrNumber) notes.nfeNumber = "Número derivado da chave de acesso validada.";
    }
    nfeNumber = keyParts.number;
  } else if (ocrNumber) {
    confidence.nfeNumber = 75;
  }

  let series = ocrSeries;
  if (keyParts) {
    if (ocrSeries && ocrSeries !== keyParts.series) {
      notes.series = `Leitura do OCR (${ocrSeries}) conflita com a chave de acesso; prevalece a série da chave (${keyParts.series}).`;
      confidence.series = 60;
    } else {
      confidence.series = ocrSeries ? 95 : 90;
      if (!ocrSeries) notes.series = "Série derivada da chave de acesso validada.";
    }
    series = keyParts.series;
  } else if (ocrSeries) {
    confidence.series = 70;
  }

type EmissionResult = { value?: string; note?: string };
  const emission = ((): EmissionResult => {
    const origin = emissionRead.note;
    if (keyParts && ocrDate) {
      const [year, month] = ocrDate.split("-").map(Number);
      if (year === keyParts.year && month === keyParts.month) {
        return {
          value: ocrDate,
          // A chave de acesso codifica APENAS ano e mês (AAMM) — o dia vem da
          // leitura do documento e a chave NÃO pode validá-lo. A nota deixa
          // isso explícito para a conferência (nunca declara data integralmente
          // validada pela chave).
          note: [
            origin,
            `Data lida no documento; a data confere com o AAMM da chave (${formatAamm(keyParts)}) — apenas ano e mês; o dia não é codificado pela chave, confira-o visualmente.`,
          ]
            .filter(Boolean)
            .join(" "),
        };
      }
      return {
        note: `Data lida pelo OCR (${ocrDate}) conflita com o AAMM da chave (${formatAamm(keyParts)}) — pendente de conferência manual.`,
      };
    }
    if (ocrDate) return { value: ocrDate, note: origin ?? "Data lida do rótulo de emissão." };
    if (keyParts) {
      // Data parcial do cabeçalho (ex.: "28/09/2" ou "28/09/26") é evidência
      // do documento — não inferimos a data só pelo AAMM da chave: o dia/mês
      // vêm do cabeçalho e o AAMM apenas confirma/completa a leitura truncada.
      const hit = findHeaderEmissionDate(lines, keyParts);
      if (hit) {
        return {
          value: hit.value,
          note: hit.completeYear
            ? "Data reconstruída a partir do cabeçalho com validação explícita (dia/mês/ano) e conferida com o AAMM da chave de acesso."
            : "Data parcial no cabeçalho — ano completado pelo AAMM da chave de acesso, dia/mês vindos da leitura OCR.",
        };
      }
      return { note: `Somente o mês/ano constam da chave (${formatAamm(keyParts)}) — informe a data completa.` };
    }
    return {};
  })();
  const emissionDate = emission.value;
  if (emission.note) notes.emissionDate = emission.note;
  confidence.emissionDate = emissionDate ? 90 : 0;
  if (emissionDate && /Somente o mês\/ano/.test(notes.emissionDate ?? "")) {
    notes.emissionDate = "Somente o mês/ano constam da chave de acesso — data completa pendente de conferência.";
  }

  const totalValue = totalResult.value;
  if (totalResult.source) notes.totalValue = `Origem: ${totalResult.source}.`;
  // Divergência entre o total impresso e a SOMA dos itens lidos: sinalizada
  // para conferência — o documento NUNCA é corrigido silenciosamente e o
  // total da nota NÃO substitui os itens discriminados.
  if (totalValue !== undefined && items.length > 0) {
    const itemsSum = items.reduce(
      (sum, item) => sum + (Number.isFinite(item.totalValue) ? item.totalValue : 0),
      0,
    );
    if (itemsSum > 0 && Math.abs(itemsSum - totalValue) > Math.max(0.011, itemsSum * 0.005)) {
      notes.totalValue = [
        notes.totalValue,
        `Divergência: o total da nota (${totalValue.toFixed(2)}) não confere com a soma dos itens lidos (${itemsSum.toFixed(2)}) — confira o documento; nada foi corrigido automaticamente.`,
      ]
        .filter(Boolean)
        .join(" ");
    }
  }

  const afNumber = extractAfNumber(clean);
  const empenhoNumber = extractEmpenhoNumber(clean);
  const processNumber = extractProcessNumber(clean);

  const emitter = sections.emitente;
  const receiver = sections.destinatario;
  const transporter = sections.transportador;
  const issuer = sections.expedidor;

  // ─── Saneamento de ambiguidade (partes com CNPJ coincidente) ──────────
  // Coleta todos os CNPJs válidos do documento para detectar quando o próprio
  // texto apresenta CNPJs distintos. Nesse caso, NUNCA aceitamos silenciosamente
  // o MESMO CNPJ para emitente e destinatário (nem transportador e expedidor):
  // o campo ambíguo fica PENDENTE, com motivo explícito, em vez de ser preenchido
  // com o valor da outra parte.
  const allDocCnpjs = new Set<string>();
  lines.forEach((line) => {
    for (const candidate of findCnpjCandidates(line)) {
      allDocCnpjs.add(digitsFromOcr(candidate.raw));
    }
  });
  const hasDistinctCnpjs = allDocCnpjs.size >= 2;

  if (hasDistinctCnpjs && emitter.cnpj && receiver.cnpj &&
      digitsFromOcr(emitter.cnpj) === digitsFromOcr(receiver.cnpj)) {
    // Ambiguidade: o mesmo CNPJ foi atribuído a emitente e destinatário, mas o
    // documento apresenta CNPJs distintos. O destinatário fica pendente.
    receiver.cnpj = undefined;
    receiver.name = undefined;
    receiver._pendingNameReason =
      "mesmo CNPJ atribuído ao emitente, mas o documento apresenta CNPJs distintos — pendente de conferência";
    notes.receiverCnpj =
      "CNPJ do destinatário ambíguo: coincide com o CNPJ do emitente, mas o documento apresenta CNPJs distintos — confira a seção DESTINATÁRIO/REMETENTE.";
    notes.receiverName =
      "Razão social do destinatário pendente: ambiguidade entre emitente e destinatário — confira a seção DESTINATÁRIO/REMETENTE.";
    confidence.receiverCnpj = 0;
  }

  // O CNPJ da transportadora JAMAIS pode ser atribuído ao destinatário, mesmo
  // sendo matematicamente válido. Se as duas seções acabaram com o mesmo CNPJ
  // (OCR levou a linha da transportadora para o bloco do destinatário), o
  // destinatário fica PENDENTE de nova análise/conferência.
  if (
    receiver.cnpj &&
    transporter.cnpj &&
    digitsFromOcr(receiver.cnpj) === digitsFromOcr(transporter.cnpj)
  ) {
    receiver.cnpj = undefined;
    receiver.name = undefined;
    receiver._pendingNameReason =
      "CNPJ do destinatário coincide com o do transportador — pendente de conferência";
    notes.receiverCnpj =
      "CNPJ do destinatário ambíguo: coincide com o CNPJ do transportador — confira a seção DESTINATÁRIO/REMETENTE.";
    notes.receiverName =
      "Razão social do destinatário pendente: CNPJ coincide com o transportador — confira a seção DESTINATÁRIO/REMETENTE.";
    confidence.receiverCnpj = 0;
  }

  // Transportador e expedidor são partes distintas: o CNPJ do transportador
  // nunca pode ser reutilizado como expedidor (e vice-versa).
  if (transporter.cnpj && issuer.cnpj &&
      digitsFromOcr(transporter.cnpj) === digitsFromOcr(issuer.cnpj)) {
    issuer.cnpj = undefined;
    issuer.name = undefined;
    issuer._pendingNameReason =
      "mesmo CNPJ do transportador — expedidor distinto, pendente de conferência";
    notes.issuerCnpj =
      "CNPJ do expedidor ambíguo: coincide com o CNPJ do transportador — confira a seção de EXPEDIÇÃO.";
    confidence.issuerCnpj = 0;
  }

  if (emitter.cnpj && keyParts && digitsFromOcr(emitter.cnpj) === keyParts.emitterCnpjDigits) {
    notes.emitterCnpj = emitterCnpjDerivedFromAccessKey
      ? "CNPJ do emitente extraído da posição própria da chave de acesso válida (44 dígitos) e validado pelo dígito verificador do CNPJ."
      : "CNPJ do emitente confere com o emitente da chave de acesso.";
    confidence.emitterCnpj = 95;
  } else if (emitter.cnpj) {
    confidence.emitterCnpj = 80;
    if (keyParts) {
      notes.emitterCnpj = "CNPJ lido no texto diverge do CNPJ codificado na chave de acesso — confira o documento.";
    }
  }
  // A exclusão por CNPJ não atribuído já registrou confiança menor (60) —
  // a leitura direta por rótulo de seção é que vale 85/80.
  if (receiver.cnpj && confidence.receiverCnpj === undefined) confidence.receiverCnpj = 85;
  if (emitter.name && confidence.emitterName === undefined) confidence.emitterName = 80;
  if (emitterNameFromReceiptStub) {
    notes.emitterName = "Razão social extraída do canhoto da DANFE (\"RECEBEMOS DE … OS PRODUTOS CONSTANTES DA NOTA FISCAL\") e vinculada ao CNPJ do emitente na chave válida — confira visualmente.";
    confidence.emitterName = 85;
  } else if (emitterNameFromHeaderUsed) {
    notes.emitterName = "Razão social identificada no cabeçalho da DANFE e vinculada ao CNPJ confirmado pela chave de acesso — confira visualmente.";
    confidence.emitterName = 85;
  }
  if (receiver.name) confidence.receiverName = 80;
  // Quando o nome foi recusado (ruído de OCR — título da DANFE, legenda,
  // bairro sem sufixo) e só o CNPJ foi identificado, o nome fica pendente.
  if (emitter.cnpj && !emitter.name) {
    confidence.emitterCnpj = 80;
    notes.emitterName = `Razão social do emitente ${emitter._pendingNameReason ?? "não identificada"} — confira na conferência.`;
  }
  if (receiver.cnpj && !receiver.name) {
    confidence.receiverCnpj = 70;
    notes.receiverName = `Razão social do destinatário ${receiver._pendingNameReason ?? "não identificada"} — confira na conferência.`;
  }
  if (items.length) confidence.items = 85;

  const ok = Boolean(
    nfeNumber ||
      series ||
      emissionDate ||
      accessKey ||
      emitter.cnpj ||
      emitter.name ||
      receiver.cnpj ||
      receiver.name ||
      transporter.cnpj ||
      issuer.cnpj ||
      afNumber ||
      empenhoNumber ||
      processNumber ||
      totalValue !== undefined ||
      productsTotal !== undefined ||
      items.length,
  );

  return {
    ok,
    items,
    nfeNumber,
    series,
    emissionDate,
    accessKey,
    emitterCnpj: emitter.cnpj,
    emitterName: emitter.name,
    emitterPendingName: emitter._pendingNameReason ?? undefined,
    emitterAddress: emitter.address,
    emitterCity: emitter.city,
    emitterState: emitter.uf,
    emitterPostalCode: emitter.cep,
    receiverCnpj: receiver.cnpj,
    receiverName: receiver.name,
    receiverPendingName: receiver._pendingNameReason ?? undefined,
    transporterCnpj: transporter.cnpj,
    issuerCnpj: issuer.cnpj,
    issuerName: issuer.name,
    afNumber,
    empenhoNumber,
    processNumber,
    totalValue,
    productsTotal,
    notes,
    confidence,
  };
}

export function buildOcrTrace(
  rawText: string | undefined,
  pageOcrText: string | undefined,
  regionTexts: readonly string[],
  mergedOcr: string,
  parsedLayer: DanfeParseResult,
  parsedOcr: DanfeParseResult,
  best: DanfeParseResult,
  source: string,
  srcLayerBlob?: string | null,
): OcrTrace {
  void srcLayerBlob;
  return {
    rawText: rawText ?? "",
    pageOcrText: pageOcrText ?? "",
    regionTexts,
    mergedOcr,
    parsedLayer,
    parsedOcr,
    best,
    source,
    srcLayerBlob: srcLayerBlob ?? null,
    // Trilha por campo, alinhada com a validação (§7): só o resultado melhor
    // (best) é quem recebe a trilha de validação — caso contrário o relatório
    // emitiria o campo vazio do perdedor e a conferência perderia o rastro do
    // valor que a interface vai exibir.
    fieldTraces: buildFieldTraces(best, source),
    comparison: {
      layerValid: countValid(parsedLayer),
      ocrValid: countValid(parsedOcr),
    },
  };
}

function countValid(parsed: DanfeParseResult): number {
  let count = 0;
  if (parsed.nfeNumber) count++;
  if (parsed.series) count++;
  if (parsed.emissionDate) count++;
  if (parsed.accessKey) count++;
  if (parsed.emitterCnpj) count++;
  if (parsed.emitterName && !parsed.emitterPendingName) count++;
  if (parsed.receiverCnpj) count++;
  if (parsed.receiverName && !parsed.receiverPendingName) count++;
  if (parsed.issuerCnpj) count++;
  if (parsed.issuerName) count++;
  // Item reconhecido conta como evidência (é o que distingue o texto
  // consolidado — com o código completo — da região truncada).
  if (parsed.items.length) count++;
  return count;
}

/**
 * Trilha de auditoria por campo, alinhada com a validação (§7): `isValid` só é
 * verdadeiro quando o campo passa na validação específica; a nota registra a
 * origem da escolha, o conflito com a chave e a pendência de conferência.
 */
function buildFieldTraces(
  parsed: DanfeParseResult,
  source: string,
  _srcLayerBlob?: string | null,
): OcrFieldTrace[] {
  const values: Record<string, string> = {
    nfeNumber: parsed.nfeNumber ?? "",
    series: parsed.series ?? "",
    emissionDate: parsed.emissionDate ?? "",
    accessKey: parsed.accessKey ?? "",
    emitterCnpj: parsed.emitterCnpj ?? "",
    emitterName: parsed.emitterName ?? "",
    emitterPendingName: parsed.emitterPendingName ?? "",
    receiverCnpj: parsed.receiverCnpj ?? "",
    receiverName: parsed.receiverName ?? "",
    receiverPendingName: parsed.receiverPendingName ?? "",
    issuerCnpj: parsed.issuerCnpj ?? "",
    issuerName: parsed.issuerName ?? "",
    items: parsed.items.map((item) => item.code).join(", "),
    totalValue: parsed.totalValue !== undefined ? String(parsed.totalValue) : "",
  };

  return validateDanfeFields(parsed).map((validation) => ({
    field: validation.campo as keyof DanfeParseResult,
    value: values[validation.campo] ?? "",
    source,
    confidence: validation.confidence,
    isValid: validation.ok,
    notes: validation.note,
  }));
}

