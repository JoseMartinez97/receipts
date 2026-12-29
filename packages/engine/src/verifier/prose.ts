/**
 * Layer 3 — does the sentence say what the data says?
 *
 * The sentence is read with a closed vocabulary. Names, numbers, windows and comparisons
 * are recognised and checked against the query. Anything left over that is not a known
 * neutral word makes the claim inconclusive: the rules cannot vouch for what they cannot read.
 */
import {
  type F1Window,
  type FilterField,
  type FilterPredicate,
  type MetricName,
  PACE_METRICS,
  type QueryAST,
  roundsWindowLength,
} from "../ast/schema.js";
import {
  F1_COMPOUNDS,
  F1_DRIVERS,
  F1_RACES,
  F1_ROUNDS_BY_SEASON,
  F1_TEAMS,
  findF1Race,
} from "../dataset/f1.js";
import type { SqlRow } from "../worker/protocol.js";
import type { SubgroupDelta } from "./lint.js";
import type { StructuredClaim, VerificationIssue, ViolationCode } from "./schema.js";

type Side = "current" | "baseline";
type MentionSide = Side | "shared" | "other";

interface Mention {
  readonly start: number;
  readonly end: number;
  readonly kind: FilterField | "window";
  readonly value: string;
  readonly side: MentionSide;
}

interface NumberToken {
  readonly start: number;
  readonly end: number;
  readonly raw: string;
  readonly plain: string;
  readonly sign: -1 | 0 | 1;
  readonly unit: "seconds" | "percent" | "points" | "laps" | "rounds" | "none";
}

/** Per-segment deltas for the dimensions a claim does not filter on. */
export type SegmentDeltas = Partial<Record<FilterField, readonly SubgroupDelta[]>>;

export interface ProseContext {
  readonly claim: StructuredClaim;
  /** The Layer 1 value, or null when Layer 1 failed. */
  readonly verifiedValue: number | null;
  readonly row: SqlRow | undefined;
  readonly segments: SegmentDeltas;
}

// ---------------------------------------------------------------- Vocabulary

const COMPARATIVES: readonly { re: RegExp; dir: "better" | "worse" | "up" | "down" }[] = [
  {
    re: /\b(faster|quicker|outperformed|outpaced|outscored|beat|beats|beaten|led|leads|ahead|gained)\b/gi,
    dir: "better",
  },
  { re: /\b(slower|trailed|trails|lagged|lost|behind)\b/gi, dir: "worse" },
  { re: /\b(higher|more|greater|rose|increased|grew|climbed|up)\b/gi, dir: "up" },
  { re: /\b(lower|fewer|less|fell|dropped|declined|decreased|down)\b/gi, dir: "down" },
];
const SPEED_WORD_RE = /^(faster|quicker|slower|outpaced)$/i;
/** On its own, "0.126s behind" reads as a gap at the flag, not as an average per lap. */
const RACE_GAP_WORD_RE = /^(ahead|behind|led|leads|trailed|trails|beat|beats|beaten|lost)$/i;
const PER_LAP_CONTEXT_RE = /\b(laps?|pace|averag\w*|mean|duration)\b/i;
const PASSIVE_BEFORE_RE = /\b(?:was|were|is|are|been|being|got)\s+$/i;
const EQUAL_RE = /\b(matched|equalled|equaled|equal|level|steady|identical|same)\b/gi;

const METRIC_WORDS: readonly { re: RegExp; metrics: readonly MetricName[] }[] = [
  { re: /\b(wins?|won|victory|victories)\b/gi, metrics: ["gp_wins"] },
  { re: /\b(podiums?)\b/gi, metrics: ["gp_podiums"] },
  {
    re: /\b(points?|pts|scoring|outscored)\b/gi,
    metrics: ["points_total", "points_per_round"],
  },
  { re: /\b(pit-lane|pit|pit-stops?|stops?)\b/gi, metrics: ["avg_pit_lane_time"] },
  { re: /\b(lap\s+times?|per\s+(?:[a-z-]+\s+){0,3}lap|pace)\b/gi, metrics: ["avg_lap_time"] },
  { re: /\blaps\b/gi, metrics: ["avg_lap_time", "clean_laps"] },
];
const PER_ROUND_RE = /\b(?:per|a|each)\s+(?:round|race|weekend)\b|\/rd\b/i;
const AVERAGE_RE = /\b(averag(?:e|ed|es|ing)|mean)\b/i;

const NEUTRAL_WORDS = new Set(
  `a an the at in on of for from to and by with than vs versus against compared over across
  during per between both every each all overall even though although while whereas despite but
  was were is are be been being got had has have held his her their its
  averaged average averages averaging mean scored scores took recorded
  lap laps time times pace clean green-flag racing race races round rounds season championship
  points point pts scoring rd grand prix gp f1 pit-lane pit stop stops duration transit car
  tyre tyres tire tires compound compounds conditions stint seconds second s gap difference
  baseline field`.split(/\s+/),
);

const WORD_UNITS = [
  "two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen",
  "sixteen seventeen eighteen nineteen",
]
  .join(" ")
  .split(" ");
const WORD_TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const NUMBER_WORD_RE = new RegExp(
  `\\b(?:(${WORD_TENS.join("|")})(?:[-\\s](one|${WORD_UNITS.slice(0, 8).join("|")}))?|(${WORD_UNITS.join("|")}))\\b`,
  "gi",
);

const UNIT_PATTERN =
  "(?:\\s?(%)|\\s?((?:seconds?|secs?|s)\\b)|\\s?((?:championship\\s+)?(?:points?|pts)\\b(?:/rd\\b)?)|((?:\\s+(?:clean|green-flag|racing|race|pit)){0,3}\\s+(?:laps?|stops?)\\b)|((?:\\s+race)?\\s+(?:rounds?|races)\\b))?";
const NUMBER_RE = new RegExp(
  `(?<![A-Za-z\\d.])(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)${UNIT_PATTERN}`,
  "gi",
);

const CLAUSE_BREAK_RE =
  /[!?;]|\.(?!\d)|\b(?:because|even though|although|though|while|whereas|despite|but)\b/gi;
const UNIVERSAL_COMPOUND_RE = /\b(?:every|each|all|both)\s+(?:tyre|tire|compound)s?\b/i;
const OBJECT_BEFORE_RE =
  /\b(?:than|vs\.?|versus|against|with|by|from|over|ahead\s+of|compared\s+to|lost\s+to|on)\s+(?:(?:the|in|at|for|on|across)\s+)*$/i;

const DELTA_TOLERANCE = { pace: 0.005, relative: 0.002 };

// ---------------------------------------------------------------- Helpers

function stripAccents(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function num(row: SqlRow | undefined, key: string): number | null {
  const v = row?.[key];
  if (v === null || v === undefined || typeof v === "boolean") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function defined(values: readonly (number | null)[]): number[] {
  return values.filter((v): v is number => v !== null);
}

export function matchesAtWrittenPrecision(token: string, value: number): boolean {
  const decimals = token.split(".")[1]?.length ?? 0;
  return Number(token) === Number(Math.abs(value).toFixed(decimals));
}

function opposite(side: Side): Side {
  return side === "current" ? "baseline" : "current";
}

function valuesOf(filters: readonly FilterPredicate[] | undefined): string[] {
  return (filters ?? []).flatMap((f) =>
    (f.op === "in" ? f.values : [f.value]).map((v) => `${f.field}:${v}`),
  );
}

function isSingleRace(w: F1Window): boolean {
  return w.kind === "stint" || w.fromRound === w.toRound;
}

function isFullSeason(w: F1Window): boolean {
  return w.kind === "rounds" && w.fromRound === 1 && w.toRound >= F1_ROUNDS_BY_SEASON[w.season];
}

function windowOrder(w: F1Window): number {
  return w.kind === "stint"
    ? w.season * 10_000 + w.round * 100 + w.stintNumber
    : w.season * 10_000 + w.fromRound * 100;
}

interface NamePattern {
  readonly kind: FilterField;
  readonly value: string;
  readonly re: RegExp;
}

const TEAM_ALIASES: Record<string, readonly string[]> = {
  AlphaTauri: ["Alpha Tauri"],
  "Haas F1 Team": ["Haas"],
  "Kick Sauber": ["Sauber"],
  "Red Bull Racing": ["Red Bull"],
};

function driverPattern(code: string, name: string): RegExp {
  const plain = stripAccents(name);
  const [first = "", ...rest] = plain.split(" ");
  const last = rest.join(" ");
  const names = last ? `(?:${escapeRe(first)}\\s+)?${escapeRe(last)}` : escapeRe(first);
  // Codes are matched in capitals only: "per", "had" and "nor" are also English words.
  return new RegExp(`\\b(?:${names}|${escapeRe(code)})\\b(?:'s?)?`, "g");
}

const NAME_PATTERNS: readonly NamePattern[] = [
  ...F1_TEAMS.map((team) => ({
    kind: "team_name" as const,
    value: team,
    re: new RegExp(
      `\\b(?:${[team, ...(TEAM_ALIASES[team] ?? [])].map(escapeRe).join("|")})\\b(?:'s?)?`,
      "g",
    ),
  })),
  ...F1_DRIVERS.map((d) => ({
    kind: "driver_code" as const,
    value: d.code,
    re: driverPattern(d.code, d.name),
  })),
  {
    kind: "compound",
    value: "WET",
    re: /\bwets?(?=\s+(?:tyres?|tires?|compounds?)\b)/gi,
  },
  ...F1_COMPOUNDS.filter((c) => c !== "WET").map((c) => ({
    kind: "compound" as const,
    value: c,
    re:
      c === "INTERMEDIATE" ? /\b(?:intermediates?|inters?)\b/gi : new RegExp(`\\b${c}s?\\b`, "gi"),
  })),
  { kind: "weather", value: "dry", re: /\bdry\b/gi },
  { kind: "weather", value: "wet", re: /\bwet\b/gi },
  { kind: "session_name", value: "Sprint", re: /\bsprints?\b/gi },
];

// ---------------------------------------------------------------- Reader

class ProseReader {
  private readonly ast: QueryAST;
  private readonly text: string;
  /** Same length as `text`; recognised spans are blanked as they are consumed. */
  private rest: string;
  private readonly mentions: Mention[] = [];
  private readonly numbers: NumberToken[] = [];
  private readonly issues: VerificationIssue[] = [];
  private readonly doubts: string[] = [];
  private readonly windows: readonly F1Window[];
  private readonly current: number | null;
  private readonly baseline: number | null;
  private readonly delta: number | null;
  private readonly isPace: boolean;
  private readonly comparesEntities: boolean;
  private readonly comparesWindows: boolean;
  private namesRace = false;
  private namesRounds = false;
  private namesSeason = false;

  constructor(private readonly ctx: ProseContext) {
    this.ast = ctx.claim.ast;
    this.text = stripAccents(ctx.claim.prose).replaceAll("’", "'").replaceAll("−", "-");
    this.rest = this.text;
    this.comparesEntities = this.ast.comparisonFilters !== undefined;
    this.comparesWindows = this.ast.comparisonWindow !== undefined;
    this.windows = this.ast.comparisonWindow
      ? [this.ast.window, this.ast.comparisonWindow]
      : [this.ast.window];
    this.current = num(ctx.row, "current_value");
    this.baseline = num(ctx.row, "baseline_value");
    this.delta =
      this.current !== null && this.baseline !== null ? this.current - this.baseline : null;
    this.isPace = PACE_METRICS.has(this.ast.metric);
  }

  check(): VerificationIssue[] {
    this.readRaces();
    this.readNames();
    this.readWindows();
    this.readNumberWords();
    this.readNumbers();
    this.mentions.sort((a, b) => a.start - b.start);

    this.checkMetric();
    this.checkSubjects();
    this.checkScope();
    this.checkNumbers();
    for (const clause of this.clauses()) this.checkClause(clause);
    this.checkVocabulary();

    if (this.issues.length === 0 && this.doubts.length > 0) {
      const reasons = [...new Set(this.doubts)].slice(0, 3).join("; ");
      this.report(
        "UNVERIFIABLE_PROSE",
        `The rules cannot confirm the whole sentence: ${reasons}.`,
        "inconclusive",
      );
    }
    return this.issues;
  }

  // -------------------------------------------------------------- Reporting

  private report(
    code: ViolationCode,
    message: string,
    severity: VerificationIssue["severity"] = "error",
  ): void {
    if (this.issues.some((i) => i.code === code && i.message === message)) return;
    this.issues.push({ layer: 3, code, severity, message });
  }

  private ungrounded(raw: string): void {
    this.report(
      "UNGROUNDED_PROSE_NUMBER",
      `"${raw}" in the prose does not match any verified query output or window number.`,
    );
  }

  private consume(start: number, end: number): void {
    this.rest = this.rest.slice(0, start) + " ".repeat(end - start) + this.rest.slice(end);
  }

  private take(re: RegExp, visit: (m: RegExpMatchArray, start: number, end: number) => void): void {
    for (const m of [...this.rest.matchAll(re)]) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      this.consume(start, end);
      visit(m, start, end);
    }
  }

  // -------------------------------------------------------------- Reading

  private readRaces(): void {
    const stems = new Map<string, string>();
    for (const race of F1_RACES) stems.set(stripAccents(race.name), race.name);
    const names = [...stems.keys()].sort((a, b) => b.length - a.length);
    for (const name of names) {
      const stem = name.replace(/ Grand Prix$/, "");
      // Adjectives ("British") need the suffix; places ("Monaco") stand on their own.
      const isPlace = !/(?:an|ese|ish|ch)$/.test(stem);
      const suffix = `\\s+(?:GP|Grand\\s+Prix)`;
      this.take(
        new RegExp(`\\b${escapeRe(stem)}${isPlace ? `(?:${suffix})?` : suffix}\\b`, "g"),
        (m) => this.checkRace(m[0], (r) => r.name === stems.get(name)),
      );
    }
    for (const circuit of new Set(F1_RACES.map((r) => r.circuit))) {
      const short = circuit.replace(/ Circuit$/, "").replace(/-Francorchamps$/, "");
      const re = new RegExp(`\\b(?:${escapeRe(circuit)}|${escapeRe(short)})\\b`, "g");
      this.take(re, (m) => this.checkRace(m[0], (r) => r.circuit === circuit));
    }
  }

  private checkRace(raw: string, isNamed: (r: (typeof F1_RACES)[number]) => boolean): void {
    this.namesRace = true;
    const circuits = valuesOf([...this.ast.filters, ...(this.ast.comparisonFilters ?? [])]).filter(
      (v) => v.startsWith("circuit_short_name:"),
    );
    if (F1_RACES.some((r) => isNamed(r) && circuits.includes(`circuit_short_name:${r.circuit}`))) {
      return;
    }
    let inside = false;
    for (const w of this.windows) {
      const from = w.kind === "stint" ? w.round : w.fromRound;
      const to = w.kind === "stint" ? w.round : w.toRound;
      const race = findF1Race(w.season, from);
      if (isSingleRace(w) && race && isNamed(race)) return;
      inside ||= F1_RACES.some(
        (r) => r.season === w.season && r.round >= from && r.round <= to && isNamed(r),
      );
    }
    if (inside) this.doubts.push(`"${raw}" is only part of the period that was queried`);
    else this.report("WRONG_SUBJECT", `The prose names "${raw}", but the query is not about it.`);
  }

  private readNames(): void {
    const current = valuesOf(this.ast.filters);
    const baseline = this.comparesEntities ? valuesOf(this.ast.comparisonFilters) : current;
    const known = new Set(NAME_PATTERNS.map((p) => `${p.kind}:${p.value}`));
    const extra: NamePattern[] = [...new Set([...current, ...baseline])]
      .filter((key) => !known.has(key) && /^(driver_code|team_name):/.test(key))
      .map((key) => {
        const [kind = "", value = ""] = key.split(/:(.*)/);
        return {
          kind: kind as FilterField,
          value,
          re: new RegExp(`\\b${escapeRe(stripAccents(value))}\\b(?:'s?)?`, "g"),
        };
      });

    for (const p of [...NAME_PATTERNS, ...extra]) {
      const key = `${p.kind}:${p.value}`;
      const inCurrent = current.includes(key);
      const inBaseline = baseline.includes(key);
      const side: MentionSide =
        inCurrent && inBaseline
          ? "shared"
          : inCurrent
            ? "current"
            : inBaseline
              ? "baseline"
              : "other";
      this.take(p.re, (_m, start, end) =>
        this.mentions.push({ start, end, kind: p.kind, value: p.value, side }),
      );
    }
    if (this.comparesEntities && baseline.length === 0) {
      this.take(/\b(?:baseline|field)\b/gi, (_m, start, end) =>
        this.mentions.push({ start, end, kind: "driver_code", value: "field", side: "baseline" }),
      );
    }
  }

  private readWindows(): void {
    const add = (start: number, end: number, matches: (w: F1Window) => boolean) => {
      if (!this.comparesWindows || this.comparesEntities) return;
      const [cur, base] = this.windows;
      const isCur = cur !== undefined && matches(cur);
      const isBase = base !== undefined && matches(base);
      if (isCur === isBase) return;
      const side = isCur ? "current" : "baseline";
      this.mentions.push({ start, end, kind: "window", value: side, side });
    };

    this.take(/\bStints?\s+(\d+)/gi, (m, start, end) => {
      const matches = (w: F1Window) => w.kind === "stint" && w.stintNumber === Number(m[1]);
      if (!this.windows.some(matches)) this.ungrounded(m[1] ?? m[0]);
      add(start, end, matches);
    });
    this.take(
      /\b(?:Rounds?\s+|R)(\d+)(?:\s*(?:[–—-]|to)\s*(?:Round\s+|R)?(\d+))?/gi,
      (m, start, end) => {
        this.namesRounds = true;
        const from = Number(m[1]);
        const to = m[2] === undefined ? null : Number(m[2]);
        const matches = (w: F1Window) => {
          if (w.kind === "stint") return from === w.round && (to === null || to === w.round);
          if (to === null) return from === w.fromRound || from === w.toRound;
          const lastRound = Math.min(w.toRound, F1_ROUNDS_BY_SEASON[w.season]);
          return from === w.fromRound && (to === w.toRound || to === lastRound);
        };
        if (!this.windows.some(matches)) this.ungrounded(m[2] ?? m[1] ?? m[0]);
        add(start, end, matches);
      },
    );
    this.take(/(?<![\d.,])20\d\d(?!\d|[.,]\d)(?:'s)?/g, (m, start, end) => {
      const season = Number.parseInt(m[0], 10);
      this.namesSeason = true;
      const matches = (w: F1Window) => w.season === season;
      if (!this.windows.some(matches)) this.ungrounded(String(season));
      add(start, end, matches);
    });
  }

  private readNumberWords(): void {
    const unitRe = new RegExp(`^${UNIT_PATTERN}`, "i");
    this.take(NUMBER_WORD_RE, (m, start, end) => {
      const [, tens, ones, unit] = m;
      const value = tens
        ? (WORD_TENS.indexOf(tens.toLowerCase()) + 2) * 10 +
          (ones ? ["one", ...WORD_UNITS].indexOf(ones.toLowerCase()) + 1 : 0)
        : WORD_UNITS.indexOf((unit ?? "").toLowerCase()) + 2;
      const unitMatch = unitRe.exec(this.rest.slice(end));
      this.addNumber(start, end, m[0], String(value), 0, unitMatch?.slice(1) ?? []);
      this.consume(end, end + (unitMatch?.[0].length ?? 0));
    });
  }

  private readNumbers(): void {
    this.take(NUMBER_RE, (m, start, end) => {
      const raw = m[1] ?? m[0];
      const before = this.text.slice(0, start);
      if (/\btop[\s-]$/i.test(before)) {
        this.doubts.push(`"top ${raw}" is not something the query measures`);
        return;
      }
      const signMatch = /(?:^|[\s(])([+-])$/.exec(before);
      const sign = signMatch ? (signMatch[1] === "+" ? 1 : -1) : 0;
      this.addNumber(start, end, raw, raw.replaceAll(",", ""), sign, m.slice(2));
    });
  }

  private addNumber(
    start: number,
    end: number,
    raw: string,
    plain: string,
    sign: NumberToken["sign"],
    unitGroups: readonly (string | undefined)[],
  ): void {
    const units = ["percent", "seconds", "points", "laps", "rounds"] as const;
    const unit = units.find((_, i) => unitGroups[i] !== undefined) ?? "none";
    this.numbers.push({ start, end, raw, plain, sign, unit });
  }

  // -------------------------------------------------------------- Whole-sentence checks

  private checkMetric(): void {
    const { metric } = this.ast;
    const named = METRIC_WORDS.filter((w) => this.text.search(w.re) >= 0);
    const foreign = named.filter((w) => !w.metrics.includes(metric));
    const own = named.some((w) => w.metrics.includes(metric));
    for (const w of foreign) {
      const word = this.text.match(w.re)?.[0] ?? "";
      if (own) this.doubts.push(`"${word}" is not what the query measures`);
      else {
        this.report(
          "WRONG_SUBJECT",
          `The prose is about "${word}", but the query measures ${metric}.`,
        );
      }
    }
    const perRound = PER_ROUND_RE.test(this.text);
    if (metric === "points_total" && perRound) {
      this.report("WRONG_SUBJECT", "The prose gives a per-round figure, but the query is a total.");
    }
    if (metric === "points_per_round" && !perRound) {
      this.doubts.push("it does not say the figure is per round");
    }
    if (AVERAGE_RE.test(this.text) && !this.isPace && metric !== "points_per_round") {
      this.doubts.push("it speaks of an average, but the query is a total");
    }
    for (const w of METRIC_WORDS) {
      if (w.metrics.includes(metric)) this.take(w.re, () => undefined);
    }
  }

  private checkSubjects(): void {
    const filters = [...this.ast.filters, ...(this.ast.comparisonFilters ?? [])];
    if (filters.some((f) => f.op === "neq")) this.doubts.push("the query excludes a value");
    if (this.comparesEntities && this.comparesWindows) {
      this.doubts.push("the query changes both the subject and the period");
    }

    for (const key of new Set(valuesOf(filters))) {
      const [kind = "", value = ""] = key.split(/:(.*)/);
      if (kind === "circuit_short_name") {
        if (!this.namesRace) this.doubts.push(`it does not say the data is only for ${value}`);
        continue;
      }
      const present =
        this.mentions.some((m) => m.kind === kind && m.value === value) ||
        (kind === "session_name" && new RegExp(`\\b${escapeRe(value)}s?\\b`, "i").test(this.text));
      if (present) continue;
      const stranger = this.mentions.find((m) => m.kind === kind && m.side === "other");
      if (stranger) {
        this.report(
          "WRONG_SUBJECT",
          `The prose names "${this.text.slice(stranger.start, stranger.end)}", but the query is about ${value}.`,
        );
      } else this.doubts.push(`it does not mention ${value}`);
    }

    for (const m of this.mentions) {
      if (m.side !== "other") continue;
      const name = this.text.slice(m.start, m.end);
      const isEntity = m.kind === "driver_code" || m.kind === "team_name";
      if (isEntity && !filters.some((f) => f.field === "driver_code" || f.field === "team_name")) {
        this.report("WRONG_SUBJECT", `The prose names "${name}", but the query covers everyone.`);
      } else if (isEntity || !this.isSegmentMention(m)) {
        this.doubts.push(`"${name}" is not part of the query`);
      }
    }
  }

  /** Leaving the period out is fine (the receipt shows it). Naming a wider one is not. */
  private checkScope(): void {
    const partial = this.windows.some((w) => !isFullSeason(w));
    const namesPeriod = this.namesSeason || /\bseason\b/i.test(this.text);
    if (partial && namesPeriod && !this.namesRounds && !this.namesRace) {
      this.doubts.push("it names a season, but the query covers only part of it");
    }
    if (this.windows.some((w) => w.kind === "stint") && !/\bstints?\b/i.test(this.text)) {
      this.doubts.push("it does not say the data is for a single stint");
    }
  }

  // -------------------------------------------------------------- Numbers

  private groundedValues(token: NumberToken): number[] {
    const { claim, verifiedValue, row } = this.ctx;
    const ok = verifiedValue !== null;
    const headline =
      verifiedValue === null
        ? []
        : [claim.unit === "relative_delta" ? verifiedValue * 100 : verifiedValue];
    const values = ok ? defined([this.baseline, this.current, num(row, "delta_abs")]) : [];
    const samples = ok
      ? defined(["sample_count", "baseline_sample", "current_sample"].map((k) => num(row, k)))
      : [];
    const relative = this.relativeDeltaFor(token);
    const percent = ok && relative !== null ? [relative * 100] : [];
    const lengths = this.windows.flatMap((w) =>
      w.kind === "rounds" ? [roundsWindowLength(w)] : [],
    );
    const isPoints = this.ast.metric === "points_total" || this.ast.metric === "points_per_round";
    const plain = claim.unit === "relative_delta" ? [] : headline;

    switch (token.unit) {
      case "percent":
        return percent;
      case "seconds":
        return this.isPace ? [...plain, ...values] : [];
      case "points":
        return isPoints ? [...plain, ...values] : [];
      case "laps":
        return this.ast.metric === "clean_laps" ? [...plain, ...values, ...samples] : samples;
      case "rounds":
        return lengths;
      case "none":
        return [...headline, ...values, ...samples, ...percent];
    }
  }

  /** "X% less than Y" is not "X% more" turned around: the base of the percentage changes. */
  private relativeDeltaFor(token: NumberToken): number | null {
    const usual = num(this.ctx.row, "delta_rel");
    const clause = this.clauses().find((c) => token.start >= c.start && token.start < c.end);
    if (!clause || this.delta === null || !this.current) return usual;
    return this.subjectAt(clause, token.start) === "baseline" ? -this.delta / this.current : usual;
  }

  private checkNumbers(): void {
    const segmentValues = Object.values(this.ctx.segments).flatMap((deltas) =>
      deltas.flatMap((s) => defined([s.baselineValue ?? null, s.currentValue ?? null, s.deltaAbs])),
    );
    for (const token of this.numbers) {
      if (this.groundedValues(token).some((v) => matchesAtWrittenPrecision(token.plain, v)))
        continue;
      if (segmentValues.some((v) => matchesAtWrittenPrecision(token.plain, v))) {
        this.doubts.push(`"${token.raw}" belongs to a breakdown, not to the claim's own query`);
      } else this.ungrounded(token.raw);
    }
  }

  // -------------------------------------------------------------- Clauses

  private clauses(): { start: number; end: number }[] {
    const out: { start: number; end: number }[] = [];
    let start = 0;
    for (const m of this.text.matchAll(CLAUSE_BREAK_RE)) {
      out.push({ start, end: m.index ?? 0 });
      start = (m.index ?? 0) + m[0].length;
    }
    out.push({ start, end: this.text.length });
    return out.filter((c) => this.text.slice(c.start, c.end).trim().length > 0);
  }

  private sidedMentions(clause: { start: number; end: number }): (Mention & { side: Side })[] {
    return this.mentions.filter(
      (m): m is Mention & { side: Side } =>
        (m.side === "current" || m.side === "baseline") &&
        m.start >= clause.start &&
        m.end <= clause.end,
    );
  }

  /** "than Tsunoda", "vs Tsunoda", "compared with 2024": the side being compared against. */
  private isObject(m: Mention): boolean {
    const before = OBJECT_BEFORE_RE.exec(this.text.slice(0, m.start));
    if (!before) return false;
    return !(m.kind === "compound" && /^on\b/i.test(before[0]));
  }

  private subjectAt(clause: { start: number; end: number }, position: number): Side | null {
    const sided = this.sidedMentions(clause);
    const before = sided.filter((m) => m.end <= position && !this.isObject(m)).at(-1);
    if (before) return before.side;
    const object = sided.find((m) => this.isObject(m));
    if (object) return opposite(object.side);
    if (!this.comparesWindows || this.comparesEntities) return null;

    // "Points dropped from 255 in 2024 to 165 in 2025": time runs from the earlier period.
    const sides = new Set(sided.map((m) => m.side));
    if (sides.size === 1) return sided[0]?.side ?? null;
    const [cur, base] = this.windows;
    return cur && base && windowOrder(base) < windowOrder(cur) ? "current" : "baseline";
  }

  private isSegmentMention(m: Mention): boolean {
    return m.side === "other" && this.ctx.segments[m.kind as FilterField] !== undefined;
  }

  private checkClause(clause: { start: number; end: number }): void {
    const text = this.text.slice(clause.start, clause.end);
    const named = this.mentions.filter(
      (m) => m.start >= clause.start && m.end <= clause.end && this.isSegmentMention(m),
    );
    const universal = this.ctx.segments.compound !== undefined && UNIVERSAL_COMPOUND_RE.test(text);
    const isSegmentClause = named.length > 0 || universal;

    let comparisons = 0;
    for (const { re, dir } of COMPARATIVES) {
      for (const m of text.matchAll(re)) {
        comparisons++;
        const start = clause.start + (m.index ?? 0);
        this.consume(start, start + m[0].length);
        this.checkComparative(clause, start, m[0], dir, isSegmentClause ? named : null, universal);
      }
    }
    for (const m of text.matchAll(EQUAL_RE)) {
      const start = clause.start + (m.index ?? 0);
      this.consume(start, start + m[0].length);
      this.checkEquality(m[0], isSegmentClause);
    }

    if (isSegmentClause) {
      const hasValue = this.numbers.some(
        (n) =>
          n.start >= clause.start &&
          n.end <= clause.end &&
          (n.unit === "seconds" || n.unit === "percent"),
      );
      if (comparisons === 0 || hasValue) {
        this.doubts.push("it gives figures for a tyre or weather split the query does not measure");
      }
      return;
    }
    this.checkValueOwners(clause);
  }

  private checkComparative(
    clause: { start: number; end: number },
    start: number,
    word: string,
    kind: "better" | "worse" | "up" | "down",
    segments: readonly Mention[] | null,
    universal: boolean,
  ): void {
    if (!this.comparesEntities && !this.comparesWindows) {
      this.doubts.push(`"${word}" compares, but the query has nothing to compare with`);
      return;
    }
    if (!this.isPace && SPEED_WORD_RE.test(word)) {
      this.doubts.push(`"${word}" is about speed, which the query does not measure`);
      return;
    }
    if (this.isPace && RACE_GAP_WORD_RE.test(word) && !PER_LAP_CONTEXT_RE.test(this.text)) {
      this.doubts.push(`"${word}" could mean the race result, not the average per lap`);
    }
    const subject = this.subjectAt(clause, start);
    const next = this.sidedMentions(clause).find((m) => m.start > start && this.isObject(m));
    if (!subject || next?.side === subject) {
      this.doubts.push(`it is unclear who "${word}" refers to`);
      return;
    }

    const passive =
      PASSIVE_BEFORE_RE.test(this.text.slice(0, start)) &&
      /^\s+by\s/i.test(this.text.slice(start + word.length)) &&
      next !== undefined &&
      /^(outpaced|outperformed|outscored|beaten|led|trailed)$/i.test(word);
    const goodIsUp = !this.isPace;
    let up = kind === "up" || (kind === "better" && goodIsUp) || (kind === "worse" && !goodIsUp);
    if (passive) up = !up;
    const currentUp = subject === "current" ? up : !up;

    if (segments) this.checkSegments(segments, universal, currentUp);
    else if (this.delta === null) this.doubts.push("there is no comparison to check it against");
    else if (this.delta === 0 || this.delta > 0 !== currentUp) {
      this.report(
        "CONTRADICTED_DIRECTION",
        `The prose says "${word}", but the data points the other way (${this.formatDelta()}).`,
      );
    }
  }

  private formatDelta(): string {
    const digits = this.isPace ? 3 : 2;
    const show = (v: number | null) => (v === null ? "—" : String(Number(v.toFixed(digits))));
    return `${show(this.current)} against ${show(this.baseline)}`;
  }

  private checkEquality(word: string, isSegmentClause: boolean): void {
    if (this.delta === null || isSegmentClause) {
      this.doubts.push(`"${word}" cannot be checked against the query`);
      return;
    }
    const relative = num(this.ctx.row, "delta_rel") ?? 0;
    const differs = this.isPace
      ? Math.abs(this.delta) > DELTA_TOLERANCE.pace
      : Math.abs(relative) > DELTA_TOLERANCE.relative;
    if (differs) {
      this.report(
        "CONTRADICTED_DIRECTION",
        `The prose says "${word}", but the two values differ (${this.formatDelta()}).`,
      );
    }
  }

  private checkSegments(
    named: readonly Mention[],
    universal: boolean,
    claimedCurrentUp: boolean,
  ): void {
    const pairs: { name: string; found: SubgroupDelta | undefined }[] = named.map((m) => ({
      name: m.value,
      found: this.ctx.segments[m.kind as FilterField]?.find((s) => s.segment === m.value),
    }));
    if (universal && named.length === 0) {
      for (const s of this.ctx.segments.compound ?? []) pairs.push({ name: s.segment, found: s });
    }
    if (pairs.length === 0) this.doubts.push("there is no tyre data to check it against");

    const wrong: string[] = [];
    for (const { name, found } of pairs) {
      if (!found) this.doubts.push(`there are not enough shared laps on ${name}`);
      else if (found.deltaAbs === 0 || found.deltaAbs > 0 !== claimedCurrentUp) wrong.push(name);
    }
    if (wrong.length > 0) {
      this.report(
        "CONTRADICTED_CAUSAL_PROSE",
        `The prose claims the ${claimedCurrentUp ? "rival" : "subject"} was faster on ${wrong.join(", ")}, but the per-segment telemetry shows the opposite.`,
      );
    }
  }

  // -------------------------------------------------------------- Which side owns each value

  private checkValueOwners(clause: { start: number; end: number }): void {
    const { current, baseline, delta } = this;
    if (current === null || baseline === null || delta === null) return;

    const inClause = this.numbers.filter((n) => n.start >= clause.start && n.end <= clause.end);
    const relative = num(this.ctx.row, "delta_rel");
    for (const n of inClause) {
      const isDelta =
        n.unit === "percent"
          ? relative !== null
          : n.unit !== "laps" && n.unit !== "rounds" && matchesAtWrittenPrecision(n.plain, delta);
      if (n.sign === 0 || !isDelta || Number(n.plain) === 0) continue;
      const subject = this.subjectAt(clause, n.start);
      if (subject && Math.sign(subject === "current" ? delta : -delta) !== n.sign) {
        this.report(
          "CONTRADICTED_DIRECTION",
          `"${n.raw}" has the wrong sign: the data shows ${this.formatDelta()}.`,
        );
      }
    }

    const values = inClause.flatMap((token) => {
      if (token.unit === "percent" || token.unit === "laps" || token.unit === "rounds") return [];
      const isCurrent = matchesAtWrittenPrecision(token.plain, current);
      const isBaseline = matchesAtWrittenPrecision(token.plain, baseline);
      if (!isCurrent && !isBaseline) return [];
      // A value equal to both sides, or to the gap itself, cannot be pinned to one side.
      const isAmbiguous = isCurrent === isBaseline || matchesAtWrittenPrecision(token.plain, delta);
      const actual: Side | null = isAmbiguous ? null : isCurrent ? "current" : "baseline";
      return [{ token, actual }];
    });

    values.forEach(({ token, actual }, i) => {
      if (actual === null) return;
      const claimed = this.ownerOf(clause, token, values[i - 1]?.token, values[i + 1]?.token);
      if (claimed === null) this.doubts.push(`it is unclear whose value "${token.raw}" is`);
      else if (claimed !== actual) {
        this.report(
          this.comparesEntities ? "WRONG_SUBJECT" : "CONTRADICTED_DIRECTION",
          `"${token.raw}" is given to the wrong side of the comparison (${this.formatDelta()}).`,
        );
      }
    });
  }

  private ownerOf(
    clause: { start: number; end: number },
    token: NumberToken,
    previous: NumberToken | undefined,
    next: NumberToken | undefined,
  ): Side | null {
    const sided = this.sidedMentions(clause);

    // "80.266s for Lawson", "255 in 2024", "437 points across Rounds 1–24"
    const following = sided.find((m) => m.start >= token.end);
    if (following) {
      const link = this.text.slice(token.end, following.start);
      const re = this.comparesEntities
        ? /^\s*(?:for|by)\s+$/i
        : /^\s*(?:for|in|at|across|over|during)\s+(?:the\s+|all\s+)?(?:Rounds?\s+[\d–-]+\s+(?:of|in)\s+)?$/i;
      if (re.test(link)) return following.side;
    }

    // "(80.140s vs 80.266s)" and "from 255 to 165": the order carries the meaning.
    const pairLink = (a: NumberToken, b: NumberToken): string | null => {
      if (sided.some((m) => m.start >= a.end && m.end <= b.start)) return null;
      return (
        /^\s*(vs\.?|versus|against|to)\s+$/i.exec(this.text.slice(a.end, b.start))?.[1] ?? null
      );
    };
    const link = next ? pairLink(token, next) : null;
    const backLink = previous ? pairLink(previous, token) : null;
    const word = link ?? backLink;
    const first = link ? token : previous;
    if (word && first) {
      const isTrend = /^to$/i.test(word);
      if (!isTrend || !this.comparesEntities) {
        const lead = sided.find((m) => m.end <= first.start && !this.isObject(m));
        const subject = lead?.side ?? this.subjectAt(clause, first.start);
        if (!subject) return null;
        const isFirst = first === token;
        return isFirst === isTrend ? opposite(subject) : subject;
      }
    }

    // "Lawson averaged 80.266s", "vs Tsunoda's 80.140s"
    const owner = sided.filter((m) => m.end <= token.start).at(-1);
    if (!owner) return null;
    const isPossessive = /'s?$/.test(this.text.slice(owner.start, owner.end));
    const isAdjacent = this.text.slice(owner.end, token.start).trim() === "";
    return !this.isObject(owner) || (isPossessive && isAdjacent) ? owner.side : null;
  }

  // -------------------------------------------------------------- Leftovers

  private checkVocabulary(): void {
    for (const m of this.rest.matchAll(/[A-Za-z][A-Za-z'\d-]*/g)) {
      const word = m[0]
        .toLowerCase()
        .replace(/^-+|[-']+$/g, "")
        .replace(/'s$/, "");
      if (word === "" || NEUTRAL_WORDS.has(word)) continue;
      this.doubts.push(
        word === "because"
          ? "it gives a cause, and the data has none"
          : `"${m[0]}" cannot be checked`,
      );
    }
  }
}

/** Which unfiltered dimensions the sentence talks about, so their breakdown is worth querying. */
export function segmentDimensionsInProse(prose: string): FilterField[] {
  const mentions = (kind: FilterField) =>
    NAME_PATTERNS.some((p) => p.kind === kind && prose.search(p.re) >= 0);
  const out: FilterField[] = [];
  if (mentions("compound") || UNIVERSAL_COMPOUND_RE.test(prose)) out.push("compound");
  if (mentions("weather")) out.push("weather");
  return out;
}

export function checkProse(ctx: ProseContext): VerificationIssue[] {
  return new ProseReader(ctx).check();
}
