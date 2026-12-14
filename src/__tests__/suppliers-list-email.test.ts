import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("listagem de fornecedores", () => {
  const source = readFileSync(
    resolve(__dirname, "..", "pages", "Suppliers.tsx"),
    "utf8",
  );

  it("identifica a coluna de contato como E-mail", () => {
    expect(source).toContain("<TableHead>E-mail</TableHead>");
    expect(source).not.toContain("<TableHead>Contato</TableHead>");
  });

  it("exibe o e-mail cadastrado na coluna, sem substituir o dado de contato no cadastro", () => {
    expect(source).toContain('<TableCell className="text-sm">{s.email ?? "—"}</TableCell>');
    expect(source).toContain("<SupplierForm");
  });
});
