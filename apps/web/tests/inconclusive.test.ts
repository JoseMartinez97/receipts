import { expect, it } from "vitest";
import { getResultStatusLabel } from "../src/format.js";

it("labels an undecidable sentence as inconclusive, unless there is also an error", () => {
  const doubt = {
    layer: 3,
    code: "UNVERIFIABLE_PROSE",
    severity: "inconclusive",
    message: "m",
  } as const;
  const error = { layer: 1, code: "VALUE_MISMATCH", severity: "error", message: "m" } as const;
  expect(getResultStatusLabel([doubt])).toBe("Inconclusive");
  expect(getResultStatusLabel([doubt, error])).toBe("Rejected");
});
