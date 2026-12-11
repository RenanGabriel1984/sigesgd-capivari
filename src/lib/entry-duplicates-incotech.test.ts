import { describe, expect, it } from "vitest";
import {
  findDuplicateInvoice,
  isSameInvoice,
  type EntryInvoiceIdentity,
} from "./entry-duplicates";

// Chaves lidas das duas DANFEs reais da Incotech.
const invoice2967: EntryInvoiceIdentity = {
  _id: "entry-incotech-2967",
  entryNumber: "ENT-2026-TEST-2967",
  status: "confirmed",
  supplierId: "supplier-incotech",
  invoiceNumber: "2967",
  series: "001",
  accessKey: "42260922816315000144550010000029671515440064",
};

const invoice3018: EntryInvoiceIdentity = {
  _id: "entry-incotech-3018",
  entryNumber: "ENT-2026-TEST-3018",
  status: "confirmed",
  supplierId: "supplier-incotech",
  invoiceNumber: "3018",
  series: "001",
  accessKey: "42261022816315000144550010000030181342304513",
};

describe("Incotech NF-e 2967 × 3018 — identidade fiscal", () => {
  it("does not classify two distinct invoices as duplicates, even for the same supplier and product", () => {
    expect(isSameInvoice(invoice2967, invoice3018)).toBe(false);
    expect(findDuplicateInvoice([invoice2967], invoice3018)).toBeUndefined();
  });

  it("recognizes the same access key as the same invoice", () => {
    expect(
      isSameInvoice(invoice3018, {
        ...invoice3018,
        _id: "another-entry",
        entryNumber: "ENT-2026-OTHER",
      }),
    ).toBe(true);
  });

  it("does not let a matching product or supplier override different access keys", () => {
    const sameProductA = { ...invoice2967, productId: "products:vinik-kit" };
    const sameProductB = { ...invoice3018, productId: "products:vinik-kit" };
    expect(isSameInvoice(sameProductA, sameProductB)).toBe(false);
  });
});
