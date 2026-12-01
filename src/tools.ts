import { z } from "zod";
import { compact } from "./compact.js";
import { GarminError, type GarminClient, KEY_PAGE } from "./garmin.js";

/** Longest range one call may ask for, so a question can't pull years at once. */
export const MAX_RANGE_DAYS = 92;
/** The training log is compact, so it may cover a year. */
export const MAX_LOG_DAYS = 366;
const MAX_LOG_ROWS = 1000;

/** Today's date where this computer is, as YYYY-MM-DD. */
export function today(now = new Date()): string {
  return now.toLocaleDateString("en-CA");
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "Not a real date");

const day = isoDate.optional().describe("Calendar date, YYYY-MM-DD, in the user's time zone. Defaults to today.");
const first = isoDate
  .optional()
  .describe("The day or night to read, YYYY-MM-DD; with end_date, the first day of the range. Defaults to today.");
const start = isoDate.describe("First day of the range, YYYY-MM-DD, on or before end_date.");
const end = isoDate.optional().describe("Last day of the range, YYYY-MM-DD, inclusive. Defaults to today.");
const series = z
  .boolean()
  .optional()
  .describe(
    "Include minute-by-minute series. Off by default: long series come back as count, min, max and average.",
  );

/** Resolve and check a date range, inclusive. */
export function range(startDate: string, endDate?: string, maxDays = MAX_RANGE_DAYS): [string, string] {
  const last = endDate ?? today();
  if (startDate > last) throw new GarminError(`start_date ${startDate} is after end_date ${last}.`);
  const days = (Date.parse(last) - Date.parse(startDate)) / 86_400_000 + 1;
  if (days > maxDays) {
    throw new GarminError(
      `That's ${days} days; ask for ${maxDays} or fewer at a time and split longer periods.`,
    );
  }
  return [startDate, last];
}

/** Which of the four buckets a Garmin activity type falls in. */
export function sportOf(typeKey: string): "run" | "bike" | "swim" | "other" {
  if (/swim/.test(typeKey)) return "swim";
  if (/cycl|bik|ride|spin/.test(typeKey)) return "bike";
  if (/run|trail|treadmill/.test(typeKey)) return "run";
  return "other";
}

/**
 * The fields the training log keeps from each activity in Garmin's list,
 * under Garmin's own names with Garmin's values untouched. The full record
 * runs to ~2 KB of flags and map data; this keeps a year of workouts small
 * enough to read in one go.
 */
const LOG_FIELD =
  /^(activityId|activityName|startTimeLocal|activityType|distance|duration|movingDuration|elapsedDuration|averageSpeed|maxSpeed|avgGradeAdjustedSpeed|elevationGain|elevationLoss|averageHR|maxHR|avgPower|maxPower|normPower|max20MinPower|maxFtp|trainingStressScore|intensityFactor|average(Running|Biking|Swim)Cadence\w*|averageSwolf|poolLength|activeLengths|aerobicTrainingEffect|anaerobicTrainingEffect|trainingEffectLabel|activityTrainingLoad|vO2MaxValue|calories|moderateIntensityMinutes|vigorousIntensityMinutes|totalSets|totalReps|lapCount|pr|fastestSplit_\d+|hrTimeInZone_\d|powerTimeInZone_\d|maxAvgPower_\d+)$/;

/** One activity from Garmin's list, cut to the training-log fields. */
export function logRow(a: Record<string, unknown>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(a)) {
    if (!LOG_FIELD.test(k) || v === null || v === undefined || v === false) continue;
    row[k] = k === "activityType" && v && typeof v === "object" ? { typeKey: (v as { typeKey?: unknown }).typeKey } : v;
  }
  return row;
}

const typeKeyOf = (a: Record<string, unknown>) =>
  String((a.activityType as { typeKey?: string } | undefined)?.typeKey ?? "");

type Result = { content: { type: "text"; text: string }[]; isError?: boolean };

function ok(data: unknown, includeSeries = false): Result {
  return text(compact(data, { includeSeries }));
}

/** Data this server already shaped, sent as is. */
function text(body: unknown): Result {
  return {
    content: [
      { type: "text", text: body === undefined ? "Garmin has no data for this." : JSON.stringify(body) },
    ],
  };
}

function fail(err: unknown): Result {
  const text =
    err instanceof GarminError
      ? err.message
      : err instanceof Error && err.name === "TimeoutError"
        ? "Garmin took too long to answer. Try again."
        : `Something went wrong talking to Garmin: ${err instanceof Error ? err.message : String(err)}`;
  return { content: [{ type: "text", text }], isError: true };
}

const NO_KEY = `No Garmin Personal API key found. Create one at ${KEY_PAGE}, then run \`npx paceva-garmin-mcp --new-key\` in a terminal (or set GARMIN_PERSONAL_API_KEY in this app's MCP settings).`;

/**
 * Run a section of a multi-part answer; one missing part doesn't sink the
 * rest. A rejected key does, since every part would fail the same way.
 */
async function part(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof GarminError && (err.status === 401 || err.status === 403)) throw err;
    return { unavailable: err instanceof Error ? err.message : String(err) };
  }
}

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

/**
 * Anything with an MCP `registerTool`: the SDK's McpServer here, or the
 * hosted server on paceva.app (a newer SDK with the same call).
 */
export type ToolHost = { registerTool: (...args: never[]) => unknown };

/**
 * Where a tool call's Garmin client comes from: one fixed client (local), or
 * looked up per call from the request (hosted, where each caller brings a key).
 * The resolver gets the SDK's second callback argument as is.
 */
export type ClientSource = GarminClient | null | ((ctx: unknown) => GarminClient | null | Promise<GarminClient | null>);

export type ToolOptions = {
  /** What a tool says when there's no key. Defaults to the local setup steps. */
  noKey?: string;
};

export function registerTools(
  host: ToolHost,
  source: ClientSource,
  options: ToolOptions = {},
): void {
  const noKey = options.noKey ?? NO_KEY;
  const register = host.registerTool.bind(host) as unknown as (...args: unknown[]) => unknown;
  /** Every tool goes through here: no key, clear message; errors become text. */
  const tool = <S extends z.ZodRawShape>(
    name: string,
    title: string,
    description: string,
    shape: S,
    run: (g: GarminClient, args: z.infer<z.ZodObject<S>>) => Promise<Result>,
  ) =>
    register(
      name,
      { title, description, inputSchema: z.object(shape), annotations: { title, ...READ } },
      // The SDK has already validated args against `shape`.
      (async (args: z.infer<z.ZodObject<S>>, ctx: unknown) => {
        const client = typeof source === "function" ? await source(ctx) : source;
        if (!client) return { content: [{ type: "text", text: noKey }], isError: true };
        try {
          return await run(client, args);
        } catch (err) {
          return fail(err);
        }
      }) as never,
    );

  tool(
    "get_daily_overview",
    "Daily overview",
    "Everything for one day in a single call: Garmin's daily summary (steps, resting heart rate, stress, calories, intensity minutes), that night's sleep, overnight HRV and Body Battery. Use it first for questions about one day, such as \"how was yesterday?\" or \"am I recovered today?\". For trends across days, use get_daily_summaries, get_sleep, get_hrv or get_body_battery with a date range instead. Returns date, summary, sleep, hrv and bodyBattery; a part Garmin can't provide is marked unavailable and the rest still returns.",
    { date: day, include_series: series },
    async (g, { date, include_series }) => {
      const d = date ?? today();
      const [summary, sleep, hrv, bodyBattery] = await Promise.all([
        part(() => g.get("/usersummary-service/v2/dailysummaries", { startDate: d, endDate: d })),
        part(() => g.get("/sleep-service/sleep/dailySleep", { date: d })),
        part(() => g.get(`/hrv-service/hrv/${d}`)),
        part(() =>
          g.get("/wellness-service/wellness/bodyBattery/reports/daily", { startDate: d, endDate: d }),
        ),
      ]);
      return ok({ date: d, summary, sleep, hrv, bodyBattery }, include_series);
    },
  );

  tool(
    "get_daily_summaries",
    "Daily summaries",
    `Garmin's daily totals for each day in a range: steps, distance, calories, resting heart rate, stress, intensity minutes and floors. Use it for trends and comparisons across days or weeks. For a single day with sleep and HRV, use get_daily_overview; for workouts, use get_training_log. Up to ${MAX_RANGE_DAYS} days per call; split longer periods. Returns one record per day.`,
    { start_date: start, end_date: end },
    async (g, a) => {
      const [s, e] = range(a.start_date, a.end_date);
      return ok(await g.get("/usersummary-service/v2/dailysummaries", { startDate: s, endDate: e }));
    },
  );

  tool(
    "get_sleep",
    "Sleep",
    `Sleep from Garmin. With no end_date: one night in detail (sleep stages, sleep score, overnight heart rate and respiration); with no dates at all, last night. With an end_date: one summary per night across the range, up to ${MAX_RANGE_DAYS} nights, for trends. A night is filed under the date the user woke up. For overnight HRV, use get_hrv.`,
    { start_date: first, end_date: end, include_series: series },
    async (g, a) => {
      if (!a.end_date) {
        return ok(
          await g.get("/sleep-service/sleep/dailySleep", { date: a.start_date ?? today() }),
          a.include_series,
        );
      }
      const [s, e] = range(a.start_date ?? a.end_date, a.end_date);
      return ok(
        await g.get("/sleep-service/sleep/dailySleepSummariesByDate", { startDate: s, endDate: e }),
        a.include_series,
      );
    },
  );

  tool(
    "get_hrv",
    "Heart rate variability",
    `Overnight heart rate variability (HRV). With no end_date: one night's summary and readings; with no dates at all, last night. With an end_date: for each night in the range (up to ${MAX_RANGE_DAYS}), the nightly average, weekly average, baseline and Garmin's HRV status. Use it for recovery and HRV trend questions; for sleep stages and score, use get_sleep.`,
    { start_date: first, end_date: end, include_series: series },
    async (g, a) => {
      if (!a.end_date) return ok(await g.get(`/hrv-service/hrv/${a.start_date ?? today()}`), a.include_series);
      const [s, e] = range(a.start_date ?? a.end_date, a.end_date);
      return ok(await g.get(`/hrv-service/hrv/daily/${s}/${e}`), a.include_series);
    },
  );

  tool(
    "get_body_battery",
    "Body Battery",
    `Garmin Body Battery, its 0–100 energy estimate, per day: amount charged, amount drained, highest and lowest. Give start_date alone for one day, add end_date for a range of up to ${MAX_RANGE_DAYS} days, or no dates for today. Set include_series for the readings through the day. For the stress that drains it, use get_stress or get_daily_summaries.`,
    { start_date: first, end_date: end, include_series: series },
    async (g, a) => {
      const [s, e] = range(a.start_date ?? today(), a.end_date ?? a.start_date);
      return ok(
        await g.get("/wellness-service/wellness/bodyBattery/reports/daily", { startDate: s, endDate: e }),
        a.include_series,
      );
    },
  );

  tool(
    "get_stress",
    "Stress",
    `Garmin's all-day stress level (0–100) per day across a range: the daily average and maximum. Up to ${MAX_RANGE_DAYS} days per call. Use it when the question is only about stress over time; get_daily_summaries has the same daily stress alongside steps and heart rate, and get_daily_overview covers a single day.`,
    { start_date: start, end_date: end },
    async (g, a) => {
      const [s, e] = range(a.start_date, a.end_date);
      return ok(await g.get(`/usersummary-service/stats/stress/daily/${s}/${e}`));
    },
  );

  tool(
    "get_steps",
    "Steps",
    `Steps per day across a range, with distance and the day's step goal. Up to ${MAX_RANGE_DAYS} days per call. Use it for step counts and goal streaks; for steps together with calories, heart rate and stress, use get_daily_summaries.`,
    { start_date: start, end_date: end },
    async (g, a) => {
      const [s, e] = range(a.start_date, a.end_date);
      return ok(await g.get(`/usersummary-service/stats/steps/daily/${s}/${e}`));
    },
  );

  tool(
    "get_heart_rate",
    "Heart rate (one day)",
    "One day's heart rate: resting, minimum and maximum, plus Garmin's 7-day resting average. Defaults to today. Set include_series for the readings through the day; otherwise they're summarized. For resting heart rate across many days, use get_daily_summaries; for heart rate during a workout, use get_activity.",
    { date: day, include_series: series },
    async (g, a) =>
      ok(await g.get("/wellness-service/wellness/dailyHeartRate", { date: a.date ?? today() }), a.include_series),
  );

  tool(
    "get_spo2",
    "Pulse Ox",
    "Blood oxygen (Pulse Ox, SpO2) for one day, with altitude acclimation where the watch reports it. Defaults to today. Set include_series for the individual readings. Only watches with Pulse Ox switched on record it; otherwise Garmin returns no data for the day.",
    { date: day, include_series: series },
    async (g, a) =>
      ok(await g.get(`/wellness-service/wellness/daily/spo2acclimation/${a.date ?? today()}`), a.include_series),
  );

  tool(
    "list_activities",
    "List activities",
    "Browse recorded activities, newest first, one row each: activityId, type, start time, duration, distance, heart rate, power, pace and training effect. Filter by date range and Garmin activity type (for example running, cycling, lap_swimming, strength_training), and page with limit and offset. Use it to find an activityId for get_activity. To analyse every workout in a period at once (volume, race predictions, FTP), use get_training_log instead.",
    {
      start_date: isoDate.optional().describe("Earliest day, YYYY-MM-DD. Omit to search all history."),
      end_date: isoDate.optional().describe("Latest day, YYYY-MM-DD, inclusive. Omit for up to today."),
      activity_type: z.string().optional().describe("Garmin activity type key, for example running, cycling, lap_swimming. Omit for all types."),
      limit: z.number().int().min(1).max(100).optional().describe("How many, 1–100. Default 20."),
      offset: z.number().int().min(0).optional().describe("Skip this many, for paging. Default 0."),
    },
    async (g, a) =>
      ok(
        await g.get("/activitylist-service/activities/search/activities", {
          start: a.offset ?? 0,
          limit: a.limit ?? 20,
          startDate: a.start_date,
          endDate: a.end_date,
          activityType: a.activity_type,
        }),
      ),
  );

  tool(
    "get_training_log",
    "Training log",
    `Every activity in a period, compact, with the main fields from Garmin's activity list under Garmin's own names and values: distance (m), duration (s), speed (m/s), grade-adjusted speed, elevation, heart rate, cadence, power and power curve (maxAvgPower_<seconds>), TSS, intensity factor, training effect and load, fastest splits (fastestSplit_<metres>, in seconds) and seconds per heart rate and power zone. Use it for questions across many workouts: weekly volume, race predictions, FTP, fitness trends. For one activity's laps, use get_activity; to page through activities, use list_activities. Up to ${MAX_LOG_DAYS} days and ${MAX_LOG_ROWS} activities per call. Returns from, to, the activity count and one row per activity.`,
    {
      start_date: start,
      end_date: end,
      sport: z
        .enum(["run", "bike", "swim", "other"])
        .optional()
        .describe("Only activities of this sport, by Garmin activity type. Omit for all."),
    },
    async (g, a) => {
      const [s, e] = range(a.start_date, a.end_date, MAX_LOG_DAYS);
      const rows: Record<string, unknown>[] = [];
      for (let offset = 0; offset < MAX_LOG_ROWS; offset += 100) {
        const page = (await g.get("/activitylist-service/activities/search/activities", {
          start: offset,
          limit: 100,
          startDate: s,
          endDate: e,
        })) as Record<string, unknown>[] | null;
        if (!Array.isArray(page) || page.length === 0) break;
        for (const act of page) {
          if (!a.sport || sportOf(typeKeyOf(act)) === a.sport) rows.push(logRow(act));
        }
        if (page.length < 100) break;
      }
      // Rows are already cut down; a year of them must not be summarized away.
      return text({ from: s, to: e, activities: rows.length, rows });
    },
  );

  tool(
    "get_activity",
    "Activity details",
    "One activity in full: Garmin's summary, laps or splits where available, and with include_workouts the structured workout it followed. Needs an activityId from list_activities or get_training_log. Use it to dig into a single session; for many sessions at once, use get_training_log.",
    {
      activity_id: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]).describe(
        "The activityId from list_activities.",
      ),
      include_workouts: z.boolean().optional().describe("Also fetch the structured workout the activity followed, if any. Default false."),
    },
    async (g, a) => {
      const id = String(a.activity_id);
      const activity = await g.get(`/activity-service/activity/${id}`);
      if (!a.include_workouts) return ok(activity);
      const workouts = await part(() => g.get(`/activity-service/activity/${id}/workouts`));
      return ok({ activity, workouts });
    },
  );

  tool(
    "get_profile",
    "Profile and zones",
    "The user's Garmin Connect profile settings (units, age, sex, height, weight and others) and heart rate zones. Takes no parameters. Use it to interpret other results correctly, for example the user's units or their heart rate zone boundaries.",
    {},
    async (g) => {
      const [settings, heartRateZones] = await Promise.all([
        part(() => g.get("/userprofile-service/userprofile/settings")),
        part(() => g.get("/biometric-service/heartRateZones/v2")),
      ]);
      return ok({ settings, heartRateZones });
    },
  );

  tool(
    "get_weight",
    "Weight and body composition",
    `Weigh-ins across a range: weight, with body fat, muscle mass and BMI where a smart scale records them. Up to ${MAX_RANGE_DAYS} days per call. Only days with a weigh-in appear. For the weight setting in the profile, use get_profile.`,
    { start_date: start, end_date: end },
    async (g, a) => {
      const [s, e] = range(a.start_date, a.end_date);
      return ok(await g.get(`/weight-service/weight/range/${s}/${e}`, { includeAll: "true" }));
    },
  );

  tool(
    "get_fitness_age",
    "Fitness age",
    "Garmin's fitness age estimate for a date, as Garmin reports it, with the inputs it bases the estimate on where Garmin returns them. Defaults to today. Needs a watch that estimates fitness age; otherwise Garmin returns no data.",
    { date: day },
    async (g, a) => ok(await g.get(`/fitnessage-service/fitnessage/v2/${a.date ?? today()}`)),
  );

  tool(
    "get_hydration",
    "Hydration",
    `Water intake logged in Garmin Connect per day across a range, against the daily hydration goal. Up to ${MAX_RANGE_DAYS} days per call. Only days the user logged water have values.`,
    { start_date: start, end_date: end },
    async (g, a) => {
      const [s, e] = range(a.start_date, a.end_date);
      return ok(await g.get(`/usersummary-service/stats/hydration/daily/${s}/${e}`));
    },
  );

  tool(
    "get_food_log",
    "Food log",
    "Foods logged in Garmin Connect for one day, with calories and macronutrients. Defaults to today. Empty if the user doesn't log food in Garmin Connect. For calories burned, use get_daily_summaries.",
    { date: day },
    async (g, a) => ok(await g.get(`/nutrition-service/food/logs/${a.date ?? today()}`)),
  );

  tool(
    "get_menstrual_cycle",
    "Menstrual cycle",
    "Menstrual cycle tracking from Garmin Connect for a date: the cycle summary and that day's view. Defaults to today. Only returns data if the user tracks their cycle in Garmin Connect.",
    { date: day },
    async (g, a) => {
      const d = a.date ?? today();
      const [summary, dayView] = await Promise.all([
        part(() => g.get(`/periodichealth-service/menstrualcycle/summary/${d}`)),
        part(() => g.get(`/periodichealth-service/menstrualcycle/dayview/${d}`, { todayDate: today() })),
      ]);
      return ok({ summary, dayView });
    },
  );
}

export const INSTRUCTIONS = `Read-only access to the user's own Garmin Connect data through Garmin's Personal API. Responses are Garmin's data as Garmin returns it, in Garmin's field names and units (metres, seconds, metres per second), with empty fields and account IDs left out. Long minute-by-minute series are summarized as count, min, max and average unless include_series is set. Dates are YYYY-MM-DD in the user's time zone.`;
