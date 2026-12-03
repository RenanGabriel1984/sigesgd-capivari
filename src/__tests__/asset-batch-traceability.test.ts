import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "../..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const assets = read("src/convex/assets.ts");
const schema = read("src/convex/schema.ts");
const assetListPage = read("src/pages/Assets.tsx");
const assetDetailPage = read("src/pages/AssetDetail.tsx");

describe("parque de equipamentos — recebimento em lote e rastreabilidade", () => {
  it("oferece cadastro em lote de unidades recebidas, com limite e seleção sem duplicidade", () => {
    expect(assets).toContain("export const createFromEntryUnitsBatch = mutation");
    expect(assets).toContain("O cadastro em lote aceita até 100 unidades por operação.");
    expect(assets).toContain("A seleção contém unidades duplicadas.");
    expect(assets).toContain("createOrLinkAssetFromEntryUnit(ctx, userId, unit.entryItemUnitId, unit.assetType, knownAssets)");
    expect(assetListPage).toContain("handleRegisterEntryItemBatch");
    expect(assetListPage).toContain("Cadastrar / associar");
  });

  it("mantém cada equipamento ligado à unidade, entrada e nota fiscal originais", () => {
    expect(assets).toContain("entryItemUnitId: unit._id");
    expect(assets).toContain("entryNumber: entry.entryNumber");
    expect(assets).toContain("invoiceNumber: entry.invoiceNumber ?? null");
    expect(assetListPage).toContain("sourceEntry?.invoiceNumber");
    expect(assetListPage).toContain("sourceEntry?.supplierName");
  });

  it("permite pesquisar o parque por NF, fornecedor, fabricante, modelo e mês da compra", () => {
    expect(assets).toContain("a.sourceEntry?.invoiceMonth");
    expect(assets).toContain("a.sourceEntry?.supplierName");
    expect(assets).toContain("return tokens.every((token) => searchable.includes(token))");
    expect(assetListPage).toContain("mês da compra");
    expect(assets).toContain('split(/\\s+/)');
    expect(assetListPage).toContain('split(/\\s+/)');
  });

  it("registra os dois lados da transferência de secretaria, localização e responsável", () => {
    expect(schema).toContain("previousStorageLocationId: v.optional(v.id(\"storageLocations\"))");
    expect(schema).toContain("newStorageLocationId: v.optional(v.id(\"storageLocations\"))");
    expect(assets).toContain("previousStorageLocationId: asset.storageLocationId || undefined");
    expect(assets).toContain("newStorageLocationId: newLocation || undefined");
    expect(assets).toContain("previousResponsibleUserId: asset.responsibleUserId || undefined");
    expect(assetDetailPage).toContain("h.previousStorageLocationName");
    expect(assetDetailPage).toContain("Atribuir / transferir");
    expect(assetDetailPage).toContain('roleHasPermission(user?.role as AppRole | undefined, "equipment.manage")');
    expect(assetDetailPage).toContain("canManageEquipment ? {} : \"skip\"");
    expect(assetListPage).toContain("{canManageEquipment && (");
  });

  it("não transforma o cadastro patrimonial em uma segunda entrada de estoque", () => {
    const batchStart = assets.indexOf("export const createFromEntryUnitsBatch");
    const createStart = assets.indexOf("export const create = mutation", batchStart);
    const batchAndHelpers = assets.slice(assets.indexOf("async function createOrLinkAssetFromEntryUnit"), createStart);
    expect(batchAndHelpers).not.toContain('ctx.db.insert("stockMovements"');
    expect(batchAndHelpers).not.toContain('ctx.db.insert("lots"');
    expect(batchAndHelpers).not.toContain('ctx.db.patch("stock"');
  });
});
