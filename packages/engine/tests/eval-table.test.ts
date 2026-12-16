import { describe, expect, it } from "vitest";
import { formatEvalTable } from "../src/eval.js";

describe("formatEvalTable", () => {
  it("sizes columns dynamically and prints long code lists on separate lines without truncating", () => {
    const output = formatEvalTable([
      {
        name: "honest-de",
        expectedStatus: "verified",
        expectedCodes: [],
        actualStatus: "verified",
        actualCodes: [],
        ok: true,
      },
      {
        name: "variant-phantom-segment-ch",
        expectedStatus: "rejected",
        expectedCodes: ["EMPTY_RESULT", "PHANTOM_SEGMENT", "UNGROUNDED_PROSE_NUMBER"],
        actualStatus: "rejected",
        actualCodes: ["EMPTY_RESULT", "PHANTOM_SEGMENT", "UNGROUNDED_PROSE_NUMBER"],
        ok: true,
      },
    ]);

    expect(output).toContain("EMPTY_RESULT, PHANTOM_SEGMENT, UNGROUNDED_PROSE_NUMBER");
    expect(output).toContain("expected: [EMPTY_RESULT, PHANTOM_SEGMENT, UNGROUNDED_PROSE_NUMBER]");
    expect(output).toContain("actual:   [EMPTY_RESULT, PHANTOM_SEGMENT, UNGROUNDED_PROSE_NUMBER]");
  });
});
