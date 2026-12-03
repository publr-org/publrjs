import { afterEach, describe, expect, it } from "vitest";
import { dt, dtn, t } from "../src/core/translate";

type Holder = { __publr_messages?: unknown };

afterEach(() => {
  delete (globalThis as Holder).__publr_messages;
});

describe("messages by domain", () => {
  it("each plugin's words are its own, then core's, then the source", () => {
    (globalThis as Holder).__publr_messages = {
      rule: "polish",
      domains: {
        publr: { Save: ["Zapisz"], Default: ["Domyślny"] },
        orders: {
          Default: ["Domyślne"],
          "{count} order": ["{count} zamówienie", "{count} zamówienia", "{count} zamówień"],
        },
        tax: { Default: ["Standardowa"] },
      },
    };

    expect(dt("orders", "Default")).toBe("Domyślne");
    expect(dt("tax", "Default")).toBe("Standardowa");
    expect(dt("tax", "Save")).toBe("Zapisz");
    expect(dt("shipping", "Unknown")).toBe("Unknown");
    expect(t("Default")).toBe("Domyślny");
    expect(dtn("orders", "{count} order", "{count} orders", 5)).toBe("5 zamówień");
  });
});
