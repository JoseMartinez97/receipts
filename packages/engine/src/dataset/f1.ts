export const F1_SEASONS = [2023, 2024, 2025] as const;
export type F1Season = (typeof F1_SEASONS)[number];

export const F1_ROUNDS_BY_SEASON: Record<F1Season, number> = {
  2023: 22,
  2024: 24,
  2025: 24,
};

export interface F1DriverMeta {
  readonly code: string;
  readonly name: string;
}

export const F1_DRIVERS: readonly F1DriverMeta[] = [
  { code: "ALB", name: "Alexander Albon" },
  { code: "ALO", name: "Fernando Alonso" },
  { code: "ANT", name: "Kimi Antonelli" },
  { code: "BEA", name: "Oliver Bearman" },
  { code: "BOR", name: "Gabriel Bortoleto" },
  { code: "BOT", name: "Valtteri Bottas" },
  { code: "COL", name: "Franco Colapinto" },
  { code: "DEV", name: "Nyck De Vries" },
  { code: "DOO", name: "Jack Doohan" },
  { code: "GAS", name: "Pierre Gasly" },
  { code: "HAD", name: "Isack Hadjar" },
  { code: "HAM", name: "Lewis Hamilton" },
  { code: "HUL", name: "Nico Hulkenberg" },
  { code: "LAW", name: "Liam Lawson" },
  { code: "LEC", name: "Charles Leclerc" },
  { code: "MAG", name: "Kevin Magnussen" },
  { code: "NOR", name: "Lando Norris" },
  { code: "OCO", name: "Esteban Ocon" },
  { code: "PER", name: "Sergio Perez" },
  { code: "PIA", name: "Oscar Piastri" },
  { code: "RIC", name: "Daniel Ricciardo" },
  { code: "RUS", name: "George Russell" },
  { code: "SAI", name: "Carlos Sainz" },
  { code: "SAR", name: "Logan Sargeant" },
  { code: "STR", name: "Lance Stroll" },
  { code: "TSU", name: "Yuki Tsunoda" },
  { code: "VER", name: "Max Verstappen" },
  { code: "ZHO", name: "Guanyu Zhou" },
] as const;

export const F1_DRIVER_CODES = F1_DRIVERS.map((d) => d.code);

export const F1_DRIVER_NAMES: Record<string, string> = Object.fromEntries(
  F1_DRIVERS.map((d) => [d.code, d.name]),
);

export const F1_TEAMS = [
  "Alfa Romeo",
  "AlphaTauri",
  "Alpine",
  "Aston Martin",
  "Ferrari",
  "Haas F1 Team",
  "Kick Sauber",
  "McLaren",
  "Mercedes",
  "RB",
  "Racing Bulls",
  "Red Bull Racing",
  "Williams",
] as const;
export type F1Team = (typeof F1_TEAMS)[number];

export const F1_COMPOUNDS = ["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"] as const;
export type F1Compound = (typeof F1_COMPOUNDS)[number];

export const F1_WEATHER_CONDITIONS = ["dry", "wet"] as const;
export type F1WeatherCondition = (typeof F1_WEATHER_CONDITIONS)[number];

export const F1_SESSION_NAMES = ["Race", "Sprint"] as const;
export type F1SessionName = (typeof F1_SESSION_NAMES)[number];

export const F1_CIRCUITS = [
  "Austin",
  "Baku",
  "Catalunya",
  "Hungaroring",
  "Imola",
  "Interlagos",
  "Jeddah",
  "Las Vegas",
  "Lusail",
  "Melbourne",
  "Mexico City",
  "Miami",
  "Monte Carlo",
  "Montreal",
  "Monza",
  "Sakhir",
  "Shanghai",
  "Silverstone",
  "Singapore",
  "Spa-Francorchamps",
  "Spielberg",
  "Suzuka",
  "Yas Marina Circuit",
  "Zandvoort",
] as const;

export interface F1RaceMeta {
  readonly season: F1Season;
  readonly round: number;
  readonly circuit: string;
  readonly name: string;
}

export const F1_RACES: readonly F1RaceMeta[] = [
  { season: 2023, round: 1, circuit: "Sakhir", name: "Bahrain Grand Prix" },
  { season: 2023, round: 2, circuit: "Jeddah", name: "Saudi Arabian Grand Prix" },
  { season: 2023, round: 3, circuit: "Melbourne", name: "Australian Grand Prix" },
  { season: 2023, round: 4, circuit: "Baku", name: "Azerbaijan Grand Prix" },
  { season: 2023, round: 5, circuit: "Miami", name: "Miami Grand Prix" },
  { season: 2023, round: 6, circuit: "Monte Carlo", name: "Monaco Grand Prix" },
  { season: 2023, round: 7, circuit: "Catalunya", name: "Spanish Grand Prix" },
  { season: 2023, round: 8, circuit: "Montreal", name: "Canadian Grand Prix" },
  { season: 2023, round: 9, circuit: "Spielberg", name: "Austrian Grand Prix" },
  { season: 2023, round: 10, circuit: "Silverstone", name: "British Grand Prix" },
  { season: 2023, round: 11, circuit: "Hungaroring", name: "Hungarian Grand Prix" },
  { season: 2023, round: 12, circuit: "Spa-Francorchamps", name: "Belgian Grand Prix" },
  { season: 2023, round: 13, circuit: "Zandvoort", name: "Dutch Grand Prix" },
  { season: 2023, round: 14, circuit: "Monza", name: "Italian Grand Prix" },
  { season: 2023, round: 15, circuit: "Singapore", name: "Singapore Grand Prix" },
  { season: 2023, round: 16, circuit: "Suzuka", name: "Japanese Grand Prix" },
  { season: 2023, round: 17, circuit: "Lusail", name: "Qatar Grand Prix" },
  { season: 2023, round: 18, circuit: "Austin", name: "United States Grand Prix" },
  { season: 2023, round: 19, circuit: "Mexico City", name: "Mexico City Grand Prix" },
  { season: 2023, round: 20, circuit: "Interlagos", name: "São Paulo Grand Prix" },
  { season: 2023, round: 21, circuit: "Las Vegas", name: "Las Vegas Grand Prix" },
  { season: 2023, round: 22, circuit: "Yas Marina Circuit", name: "Abu Dhabi Grand Prix" },
  { season: 2024, round: 1, circuit: "Sakhir", name: "Bahrain Grand Prix" },
  { season: 2024, round: 2, circuit: "Jeddah", name: "Saudi Arabian Grand Prix" },
  { season: 2024, round: 3, circuit: "Melbourne", name: "Australian Grand Prix" },
  { season: 2024, round: 4, circuit: "Suzuka", name: "Japanese Grand Prix" },
  { season: 2024, round: 5, circuit: "Shanghai", name: "Chinese Grand Prix" },
  { season: 2024, round: 6, circuit: "Miami", name: "Miami Grand Prix" },
  { season: 2024, round: 7, circuit: "Imola", name: "Emilia Romagna Grand Prix" },
  { season: 2024, round: 8, circuit: "Monte Carlo", name: "Monaco Grand Prix" },
  { season: 2024, round: 9, circuit: "Montreal", name: "Canadian Grand Prix" },
  { season: 2024, round: 10, circuit: "Catalunya", name: "Spanish Grand Prix" },
  { season: 2024, round: 11, circuit: "Spielberg", name: "Austrian Grand Prix" },
  { season: 2024, round: 12, circuit: "Silverstone", name: "British Grand Prix" },
  { season: 2024, round: 13, circuit: "Hungaroring", name: "Hungarian Grand Prix" },
  { season: 2024, round: 14, circuit: "Spa-Francorchamps", name: "Belgian Grand Prix" },
  { season: 2024, round: 15, circuit: "Zandvoort", name: "Dutch Grand Prix" },
  { season: 2024, round: 16, circuit: "Monza", name: "Italian Grand Prix" },
  { season: 2024, round: 17, circuit: "Baku", name: "Azerbaijan Grand Prix" },
  { season: 2024, round: 18, circuit: "Singapore", name: "Singapore Grand Prix" },
  { season: 2024, round: 19, circuit: "Austin", name: "United States Grand Prix" },
  { season: 2024, round: 20, circuit: "Mexico City", name: "Mexico City Grand Prix" },
  { season: 2024, round: 21, circuit: "Interlagos", name: "São Paulo Grand Prix" },
  { season: 2024, round: 22, circuit: "Las Vegas", name: "Las Vegas Grand Prix" },
  { season: 2024, round: 23, circuit: "Lusail", name: "Qatar Grand Prix" },
  { season: 2024, round: 24, circuit: "Yas Marina Circuit", name: "Abu Dhabi Grand Prix" },
  { season: 2025, round: 1, circuit: "Melbourne", name: "Australian Grand Prix" },
  { season: 2025, round: 2, circuit: "Shanghai", name: "Chinese Grand Prix" },
  { season: 2025, round: 3, circuit: "Suzuka", name: "Japanese Grand Prix" },
  { season: 2025, round: 4, circuit: "Sakhir", name: "Bahrain Grand Prix" },
  { season: 2025, round: 5, circuit: "Jeddah", name: "Saudi Arabian Grand Prix" },
  { season: 2025, round: 6, circuit: "Miami", name: "Miami Grand Prix" },
  { season: 2025, round: 7, circuit: "Imola", name: "Emilia Romagna Grand Prix" },
  { season: 2025, round: 8, circuit: "Monte Carlo", name: "Monaco Grand Prix" },
  { season: 2025, round: 9, circuit: "Catalunya", name: "Spanish Grand Prix" },
  { season: 2025, round: 10, circuit: "Montreal", name: "Canadian Grand Prix" },
  { season: 2025, round: 11, circuit: "Spielberg", name: "Austrian Grand Prix" },
  { season: 2025, round: 12, circuit: "Silverstone", name: "British Grand Prix" },
  { season: 2025, round: 13, circuit: "Spa-Francorchamps", name: "Belgian Grand Prix" },
  { season: 2025, round: 14, circuit: "Hungaroring", name: "Hungarian Grand Prix" },
  { season: 2025, round: 15, circuit: "Zandvoort", name: "Dutch Grand Prix" },
  { season: 2025, round: 16, circuit: "Monza", name: "Italian Grand Prix" },
  { season: 2025, round: 17, circuit: "Baku", name: "Azerbaijan Grand Prix" },
  { season: 2025, round: 18, circuit: "Singapore", name: "Singapore Grand Prix" },
  { season: 2025, round: 19, circuit: "Austin", name: "United States Grand Prix" },
  { season: 2025, round: 20, circuit: "Mexico City", name: "Mexico City Grand Prix" },
  { season: 2025, round: 21, circuit: "Interlagos", name: "São Paulo Grand Prix" },
  { season: 2025, round: 22, circuit: "Las Vegas", name: "Las Vegas Grand Prix" },
  { season: 2025, round: 23, circuit: "Lusail", name: "Qatar Grand Prix" },
  { season: 2025, round: 24, circuit: "Yas Marina Circuit", name: "Abu Dhabi Grand Prix" },
] as const;

export const F1_SNAPSHOT_STATS = {
  seasons: F1_SEASONS,
  gpRaces: 70,
  sprints: 18,
  rawLaps: 77_373,
  cleanLaps: 66_484,
  resultsRows: 1_756,
  pitStopRows: 2_339,
  stintRows: 3_977,
} as const;

export function findF1Race(season: number, round: number): F1RaceMeta | undefined {
  return F1_RACES.find((r) => r.season === season && r.round === round);
}
