import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildDailyChallenge,
  classifyVerificationResult,
  evaluateAuditGuess,
  formatDailyShareSummary,
  verifyClaim,
} from "../src/index.js";
import { createNodeDuckDbSession, type NodeDuckDbSession } from "../src/worker/node-executor.js";

describe("F1 Daily 5-Round Audit Challenge", () => {
  let session: NodeDuckDbSession;

  beforeAll(async () => {
    session = await createNodeDuckDbSession();
  }, 30_000);

  afterAll(() => {
    session.close();
  });

  it("generates deterministic 5-round daily slates whose verifier results match expected verdicts across multiple dates", async () => {
    const dates = ["2026-12-17", "2026-12-18", "2026-12-19"];
    for (const dateKey of dates) {
      const challenge = await buildDailyChallenge(session, dateKey, 0);
      expect(challenge.rounds).toHaveLength(5);

      for (const round of challenge.rounds) {
        const res = await verifyClaim(round.claim, session);
        expect(classifyVerificationResult(res)).toBe(round.expectedVerdict);
      }
    }

    const bonus = await buildDailyChallenge(session, "2026-12-17", 1);
    const daily = await buildDailyChallenge(session, "2026-12-17", 0);
    expect(bonus.rounds.map((r) => r.roundId)).not.toEqual(daily.rounds.map((r) => r.roundId));
  });

  it("scores guesses and formats spoiler-free share grid", async () => {
    const challenge = await buildDailyChallenge(session, "2026-12-17", 0);
    const evals = [];
    for (const round of challenge.rounds) {
      const ver = await verifyClaim(round.claim, session);
      evals.push(evaluateAuditGuess(round.expectedVerdict, round, ver));
    }
    expect(evals.every((e) => e.correct && e.scoreAwarded === 100)).toBe(true);

    const summary = formatDailyShareSummary("2026-12-17", evals);
    expect(summary).toContain("Score: 500/500 (5/5 exact)");
    expect(summary).toContain("🟩 🟩 🟩 🟩 🟩");
  });
});
