import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const source = (relativePath: string) =>
  readFileSync(resolve(__dirname, "..", relativePath), "utf8");

describe("rastreabilidade de pessoas na saída rápida", () => {
  it("mantém os campos de identificação opcionais para preservar o histórico", () => {
    const schema = source("convex/schema.ts");
    const movements = schema.slice(
      schema.indexOf("stockMovements: defineTable({"),
      schema.indexOf("stockMovementLotAllocations: defineTable({"),
    );

    expect(movements).toContain('responsibleUserId: v.optional(v.id("users"))');
    expect(movements).toContain("responsibleName: v.optional(v.string())");
    expect(movements).toContain("collectedByName: v.optional(v.string())");
  });

  it("valida e grava responsável e pessoa que retirou sem substituir o usuário autenticado", () => {
    const setup = source("convex/stockSetup.ts");
    const quickExit = setup.slice(
      setup.indexOf("export const quickExit = mutation({"),
      setup.indexOf("export const cleanupTestData"),
    );

    expect(quickExit).toContain("const responsibleName = (args.responsibleName ?? args.receiverName).trim()");
    expect(quickExit).toContain("if (args.responsibleName !== undefined && !collectedByName)");
    expect(quickExit).toContain("responsibleUserId: args.responsibleUserId");
    expect(quickExit).toContain("responsibleName,");
    expect(quickExit).toContain("collectedByName,");
    expect(quickExit).toContain("userId,");
    expect(quickExit).toContain("retirado por: ${collectedByName ?? \"não informado\"}");
  });

  it("exige os dois nomes e identifica automaticamente quem registrou", () => {
    const exit = source("pages/Exit.tsx");

    expect(exit).toContain("Quem ficará responsável pelo material?");
    expect(exit).toContain("Quem está retirando fisicamente?");
    expect(exit).toContain("Registrado por:");
    expect(exit).toContain("responsibleName: responsibleName.trim()");
    expect(exit).toContain("collectedByName: collectedByName.trim()");
    expect(exit).toContain("Informe quem ficará responsável pelo material.");
    expect(exit).toContain("Informe quem está retirando fisicamente o material.");
    expect(exit).toContain('["Registrado por", user?.name ?? "Usuário autenticado"]');
  });

  it("apresenta os três papéis no histórico sem perder compatibilidade com movimentos antigos", () => {
    const page = source("pages/Movements.tsx");

    expect(page).toContain("Registrado por");
    expect(page).toContain("m.responsibleName");
    expect(page).toContain("m.collectedByName");
    expect(page).toContain("m.user?.name");
  });
});
