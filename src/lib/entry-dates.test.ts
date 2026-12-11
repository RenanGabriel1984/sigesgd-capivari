import { describe, expect, it } from "vitest";
import {
  isValidLocalDateInput,
  localDateInputToTimestamp,
} from "./entry-dates";

describe("entry date input", () => {
  it("accepts a real calendar date", () => {
    expect(isValidLocalDateInput("2026-12-11")).toBe(true);
  });

  it("rejects an empty or malformed date", () => {
    expect(isValidLocalDateInput("")).toBe(false);
    expect(isValidLocalDateInput("11/12/2026")).toBe(false);
  });

  it("rejects impossible calendar dates", () => {
    expect(isValidLocalDateInput("2026-02-30")).toBe(false);
    expect(isValidLocalDateInput("2026-13-01")).toBe(false);
  });

  it("anchors a date-only receipt to local noon without changing its calendar day", () => {
    const timestamp = localDateInputToTimestamp("2026-12-11");
    expect(timestamp).not.toBeNull();

    const date = new Date(timestamp!);
    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(11);
    expect(date.getDate()).toBe(11);
    expect(date.getHours()).toBe(12);
  });
});
