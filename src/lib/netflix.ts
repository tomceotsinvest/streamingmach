// Netflix official Top 10 feed. Netflix publishes static TSVs, updated weekly (usually Tuesday).
// Columns in all-weeks-countries.tsv:
// country_name, country_iso2, week, category, weekly_rank, show_title, season_title, cumulative_weeks_in_top_10

export const NETFLIX_COUNTRIES_TSV =
  process.env.NETFLIX_TSV_URL ?? "https://www.netflix.com/tudum/top10/data/all-weeks-countries.tsv";

export type ChartRow = {
  week: string;            // YYYY-MM-DD (week ending)
  kind: "tv" | "film";
  rank: number;
  showTitle: string;
  seasonTitle: string | null;
  weeksInTop10: number;
};

export type ChartTitle = { id: string; kind: "tv" | "film"; name: string; showTitle: string };

export function slugify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function titleFromRow(r: ChartRow): ChartTitle {
  const name = r.seasonTitle ?? r.showTitle;
  return { id: `${r.kind}-${slugify(name)}`, kind: r.kind, name, showTitle: r.showTitle };
}

// Live events (WWE Raw, boxing nights, etc.) chart as "TV" but aren't series anyone can pick up and watch.
// Two signals: a wrestling brand as the show, or an episode named by its air date ("Raw: November 9, 2026").
const LIVE_SHOW = /^(wwe\b|raw$|smackdown$|nxt$)/i;
const DATED_EPISODE = /\b(january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2},? \d{4}\b/i;
export function isLiveEvent(t: { name: string; showTitle?: string | null }): boolean {
  return LIVE_SHOW.test((t.showTitle ?? "").trim()) || LIVE_SHOW.test(t.name.trim()) || DATED_EPISODE.test(t.name);
}

/** Parse the countries TSV, keeping only one country. Tolerant of column order (reads the header). */
export function parseCountryTsv(tsv: string, iso2 = "GB"): ChartRow[] {
  const lines = tsv.split(/\r?\n/);
  const header = lines[0].split("\t").map((h) => h.trim());
  const col = (n: string) => {
    const i = header.indexOf(n);
    if (i < 0) throw new Error(`Netflix TSV is missing column "${n}" — the feed format may have changed`);
    return i;
  };
  const c = {
    iso: col("country_iso2"), week: col("week"), cat: col("category"), rank: col("weekly_rank"),
    show: col("show_title"), season: col("season_title"), cum: col("cumulative_weeks_in_top_10"),
  };
  const rows: ChartRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const f = line.split("\t");
    if (f[c.iso] !== iso2) continue;
    const cat = (f[c.cat] ?? "").toLowerCase();
    const kind = cat.startsWith("tv") ? "tv" : cat.startsWith("film") ? "film" : null;
    if (!kind) continue;
    const season = (f[c.season] ?? "").trim();
    rows.push({
      week: f[c.week].slice(0, 10),
      kind,
      rank: Number(f[c.rank]),
      showTitle: f[c.show].trim(),
      seasonTitle: season && season !== "N/A" ? season : null,
      weeksInTop10: Number(f[c.cum]) || 0,
    });
  }
  return rows;
}

/** The latest chart week plus the week before (for 14-day carry-over of titles that just dropped out). */
export function latestWeeks(rows: ChartRow[], n = 2): string[] {
  return [...new Set(rows.map((r) => r.week))].sort().reverse().slice(0, n);
}

/**
 * Titles for today's survey: everything in the latest UK top 10 TV + top 10 films,
 * plus titles from the previous week that dropped out (so their ratings stabilise rather than reset).
 */
export const CHART_LOOKBACK_WEEKS = 6;
export function surveyTitleSet(allRows: ChartRow[], opts: { includeFilms?: boolean; includeLive?: boolean; target?: number } = {}): { current: ChartTitle[]; carryOver: ChartTitle[]; week: string } {
  // Series only by default; set SURVEY_INCLUDE_FILMS=true to bring films back
  const includeFilms = opts.includeFilms ?? process.env.SURVEY_INCLUDE_FILMS === "true";
  // Live sport is dropped unless SURVEY_INCLUDE_LIVE=true; the freed slots back-fill with older series
  const includeLive = opts.includeLive ?? process.env.SURVEY_INCLUDE_LIVE === "true";
  const rows = allRows.filter((r) => (includeFilms || r.kind === "tv") && (includeLive || !isLiveEvent(titleFromRow(r))));
  // Aim for a Top 20: this week's chart, then the most recent drop-outs (newest week first, by rank)
  const target = opts.target ?? Number(process.env.SURVEY_TITLES ?? 20);
  const weeks = latestWeeks(rows, CHART_LOOKBACK_WEEKS);
  const latest = weeks[0];
  if (!latest) throw new Error("No UK rows found in Netflix feed");
  const byWeek = (w: string | undefined) =>
    rows.filter((r) => r.week === w).sort((a, b) => (a.kind === b.kind ? a.rank - b.rank : a.kind === "tv" ? -1 : 1));
  const current = dedupe(byWeek(latest).map(titleFromRow));
  const currentIds = new Set(current.map((t) => t.id));
  const older = dedupe(weeks.slice(1).flatMap((w) => byWeek(w).map(titleFromRow))).filter((t) => !currentIds.has(t.id));
  // Always keep last week's drop-outs; fill further back only up to the target
  const lastWeekIds = new Set(byWeek(weeks[1]).map((r) => titleFromRow(r).id));
  const carryOver = older.filter((t, i) => lastWeekIds.has(t.id) || current.length + i < target);
  return { current, carryOver, week: latest };
}

function dedupe(ts: ChartTitle[]): ChartTitle[] {
  const seen = new Set<string>();
  return ts.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
}

export async function fetchUkChart(): Promise<ChartRow[]> {
  const res = await fetch(NETFLIX_COUNTRIES_TSV, { headers: { "user-agent": "streaming-machine/1.0" }, cache: "no-store" });
  if (!res.ok) throw new Error(`Netflix feed returned ${res.status}`);
  return parseCountryTsv(await res.text(), "GB");
}
