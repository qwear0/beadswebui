import "server-only";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mergeColumnOrder } from "./board-columns";
import { z } from "zod";
import { configRoot, PROJECT, readJson } from "./agent-projection";

/**
 * Local app config (NOT stored in beads). Lives as a small JSON file under the
 * OS config dir. Holds the human actor used to stamp writes, the human allowlist
 * for origin detection, the poll interval, and the registry of beads projects
 * the app knows about.
 *
 * Project identity is per-request (driven by the /p/<projectId> URL), so the
 * "active" project is NOT stored here — only the durable list of discovered ones.
 */
export interface ProjectEntry {
  id: string;
  name: string;
  path: string;
  /** ISO timestamps. */
  addedAt: string;
  lastOpened: string;
}

export interface AppConfig {
  humanActor: string;
  humanAllowlist: string[];
  pollIntervalMs: number;
  projects: ProjectEntry[];
  /**
   * Manual board ordering, kept app-local (NOT in beads): projectId → columnId →
   * ordered bead ids. Lets users drag beads within a column to set work order.
   */
  orders: Record<string, Record<string, string[]>>;
  /** Opt-in: show the gamification XP/level layer (off by default). */
  gamification: boolean;
  /**
   * True once the human actor was saved from Settings. Until then the actor
   * follows the computed default, even if an older version wrote it to disk.
   */
  humanActorChosen?: boolean;
}

/**
 * The built-in demo dataset, surfaced as an always-available pseudo-project.
 * It has no filesystem path; the store resolver maps it to the in-memory store.
 */
export const DEMO_PROJECT = {
  id: "demo",
  name: "Demo",
  path: null,
} as const;
export type DemoProject = typeof DEMO_PROJECT;

export class ConfigError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "ConfigError";
    this.code = code;
  }
}

/**
 * SCOTTY_READ_ONLY=1 (or "true") supplies the default for new browser sessions.
 * The session cookie overrides that default when the user changes the mode.
 * In the effective read-only mode, project writes are refused server-side and
 * editing controls are disabled. App settings remain available.
 */
export const VIEWER_MODE_COOKIE = "scotty-viewer-mode";

export function isReadOnly(request?: Request): boolean {
  // This is a browser preference, not an authorization boundary. A session
  // cookie lets one browser override the launch default without affecting others.
  const cookie = request?.headers.get("cookie")?.split(";").map((v) => v.trim())
    .find((v) => v.startsWith(`${VIEWER_MODE_COOKIE}=`))?.slice(VIEWER_MODE_COOKIE.length + 1);
  if (cookie === "read-only") return true;
  if (cookie === "editing") return false;
  const v = process.env.SCOTTY_READ_ONLY;
  return v === "1" || v === "true";
}

/**
 * Focus-view lane chips: SCOTTY_LANE_PREFIX names a label prefix (e.g. "ctx:")
 * whose values partition work into lanes/teams/areas. When set, the Focus view
 * offers one filter chip per lane label found on the visible beads. Unset →
 * no chips (the feature is invisible).
 */
export function lanePrefix(): string | null {
  return process.env.SCOTTY_LANE_PREFIX || null;
}

function configDir(): string {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "bead-me-up-scotty");
}
function configFile(): string {
  return path.join(configDir(), "config.json");
}

function osUserName(): string {
  try {
    return os.userInfo().username || "you";
  } catch {
    return "you";
  }
}

/** git's user.name as seen from the launch directory, or null without git or a name. */
function gitUserName(): string | null {
  try {
    const name = execFileSync("git", ["config", "--get", "user.name"], {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return name || null;
  } catch {
    return null;
  }
}

let defaultActor: string | undefined;
function defaults(): AppConfig {
  // Same order as bd's own actor (`bd --help`, --actor): BEADS_ACTOR, then git
  // user.name, then the OS user. If Scotty stamped writes with the OS name
  // while `bd update --claim` used the git name, bd would refuse to let the UI
  // close beads the user claimed from the CLI.
  const humanActor = defaultActor ??= process.env.BEADS_ACTOR || gitUserName() || osUserName();
  return {
    humanActor,
    humanAllowlist: [humanActor],
    // Fallback refresh interval. The SSE change stream (see lib/beads-watch)
    // drives fast updates; this interval only backstops a dropped stream.
    pollIntervalMs: 30000,
    projects: [],
    orders: {},
    gamification: false,
  };
}

// ---- helpers -------------------------------------------------------------

function hasBeads(p: string): boolean {
  try {
    return fs.existsSync(path.join(p, ".beads"));
  } catch {
    return false;
  }
}
function realpathOrSelf(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}
function sameDir(a: string, b: string): boolean {
  return realpathOrSelf(a) === realpathOrSelf(b);
}
function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "project"
  );
}
function makeId(absPath: string, taken: Set<string>): string {
  const base = slug(path.basename(absPath));
  let id = base;
  while (taken.has(id) || id === DEMO_PROJECT.id) {
    id = `${base}-${Math.random().toString(36).slice(2, 6)}`;
  }
  return id;
}
function makeEntry(inputPath: string, taken: Set<string>): ProjectEntry {
  const abs = path.resolve(inputPath);
  const now = new Date().toISOString();
  return {
    id: makeId(abs, taken),
    name: path.basename(abs) || abs,
    path: abs,
    addedAt: now,
    lastOpened: now,
  };
}

/** Drop malformed registry entries so a bad config file never crashes startup. */
function sanitizeProjects(input: unknown): ProjectEntry[] {
  if (!Array.isArray(input)) return [];
  const out: ProjectEntry[] = [];
  const seen = new Set<string>();
  for (const it of input) {
    if (!it || typeof it !== "object") continue;
    const e = it as Record<string, unknown>;
    if (typeof e.id !== "string" || typeof e.path !== "string") continue;
    if (e.id === DEMO_PROJECT.id || seen.has(e.id)) continue;
    seen.add(e.id);
    out.push({
      id: e.id,
      path: e.path,
      name: typeof e.name === "string" && e.name ? e.name : path.basename(e.path) || e.path,
      addedAt: typeof e.addedAt === "string" ? e.addedAt : new Date().toISOString(),
      lastOpened: typeof e.lastOpened === "string" ? e.lastOpened : new Date().toISOString(),
    });
  }
  return out;
}

// ---- load / persist ------------------------------------------------------

type StoredConfig = Partial<AppConfig> & { repoPath?: string };

function readConfigFile(file: string): StoredConfig {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Scotty config must be a JSON object");
    }
    return parsed as StoredConfig;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

/** Apply one operation to the latest config with an exclusive, cross-process lock. */
function updateConfig<T>(apply: (cfg: AppConfig) => T): T {
  const file = configFile();
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.mkdirSync(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new ConfigError("Scotty configuration is locked. Retry in a moment.", "config_busy");
    }
    throw error;
  }
  try {
    const stored = readConfigFile(file);
    const cfg = normalizeConfig(stored);
    const legacy = legacyProjectPath(stored);
    if (legacy) cfg.projects.push(makeEntry(legacy, new Set()));
    const result = apply(cfg);

    // Readers see either the old snapshot or the new one. Retain unknown keys.
    const tmp = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify({ ...stored, ...cfg }, null, 2), { flag: "wx", mode: 0o600 });
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    return result;
  } finally {
    fs.rmdirSync(lock);
  }
}

function actorSettings(stored: Partial<Pick<AppConfig, "humanActor" | "humanAllowlist" | "humanActorChosen">> | null, d: AppConfig) {
  // An old, unchosen OS actor is a stale default, not a preference.
  const staleActor = !stored?.humanActorChosen && stored?.humanActor === osUserName() && d.humanActor !== stored.humanActor;
  const allowlist = stored?.humanAllowlist;
  return {
    humanActor: staleActor ? d.humanActor : stored?.humanActor || d.humanActor,
    humanAllowlist: !allowlist?.length ? d.humanAllowlist
      : staleActor && !allowlist.includes(d.humanActor) ? [...allowlist, d.humanActor] : allowlist,
  };
}

const registrationSchema = z.object({
  projects: z.array(z.object({
    id: z.string().regex(PROJECT).refine(id => id !== DEMO_PROJECT.id),
    path: z.string().max(4096).refine(p => path.isAbsolute(p) && path.normalize(p) === p && !p.includes("\0")),
    name: z.string().optional(),
  })).max(4096),
  humanActor: z.string().optional(),
  humanActorChosen: z.boolean().optional(),
  humanAllowlist: z.array(z.string()).optional(),
});

/** Read one persisted snapshot, without migrating, caching or touching projects. */
export function readDashboardRegistration(requireCanonicalPaths: boolean) {
  const stored = registrationSchema.parse(readJson(configRoot(), ["bead-me-up-scotty", "config.json"], 1024 * 1024));
  const ids = new Set<string>();
  const paths = new Set<string>();
  const projects = stored.projects.map(project => {
    if (ids.has(project.id)) throw new Error("Duplicate registered project");
    ids.add(project.id);
    if (requireCanonicalPaths) {
      const canonical = fs.realpathSync(project.path);
      if (paths.has(canonical)) throw new Error("Ambiguous registered project path");
      paths.add(canonical);
    }
    return { ...project, name: project.name || path.basename(project.path) || project.path };
  });
  const allowlist = stored.humanAllowlist;
  const humanAllowlist = allowlist?.length && (stored.humanActorChosen || stored.humanActor !== osUserName())
    ? allowlist : actorSettings(stored, defaults()).humanAllowlist;
  return { projects, humanAllowlist };
}

function normalizeConfig(stored: StoredConfig): AppConfig {
  const d = defaults();
  return {
    ...actorSettings(stored, d),
    pollIntervalMs: typeof stored.pollIntervalMs === "number" ? stored.pollIntervalMs : d.pollIntervalMs,
    projects: sanitizeProjects(stored.projects),
    orders: stored.orders && typeof stored.orders === "object" && !Array.isArray(stored.orders) ? stored.orders : {},
    gamification: typeof stored.gamification === "boolean" ? stored.gamification : d.gamification,
    humanActorChosen: stored.humanActorChosen === true,
  };
}

// One-time migration of the legacy single project, when no registry exists yet.
function legacyProjectPath(stored: StoredConfig): string | undefined {
  if (stored.projects !== undefined) return;
  const legacy = (typeof stored.repoPath === "string" && stored.repoPath) || process.env.BEADS_REPO || process.cwd();
  if (hasBeads(legacy)) return legacy;
}

export function getConfig(): AppConfig {
  const stored = readConfigFile(configFile());
  // Recheck the migration under the same lock as explicit mutations.
  return legacyProjectPath(stored) ? updateConfig(cfg => cfg) : normalizeConfig(stored);
}

/**
 * The actor to close a bead as. bd refuses to close a claimed bead as anyone
 * but its assignee. Before 0.3.1 Scotty wrote as the OS user, so beads people
 * assigned to themselves then still carry that name. It is the same person on
 * this machine, so close those as it rather than failing — #61 in reverse.
 * Every other assignee (a teammate, an agent) keeps bd's protection.
 */
export function closeActor(assignee: string | null | undefined): string {
  const { humanActor } = getConfig();
  return assignee && assignee !== humanActor && assignee === osUserName() ? assignee : humanActor;
}

/** Update global settings (actor / allowlist / poll). Project registry has its own mutators. */
export function saveConfig(
  patch: Partial<Pick<AppConfig, "humanActor" | "humanAllowlist" | "pollIntervalMs" | "gamification">>,
): AppConfig {
  return updateConfig(cfg => {
    Object.assign(cfg, patch);
    if (patch.humanActor !== undefined) cfg.humanActorChosen = true;
    return cfg;
  });
}

// ---- project registry ----------------------------------------------------

export function listProjects(): ProjectEntry[] {
  return getConfig().projects;
}

export function getProject(id: string): ProjectEntry | DemoProject | undefined {
  if (id === DEMO_PROJECT.id) return DEMO_PROJECT;
  return getConfig().projects.find((p) => p.id === id);
}

/** Add (or re-touch) a project by folder path. Validates a `.beads` dir exists. */
export function addProject(inputPath: string): ProjectEntry {
  const abs = path.resolve(inputPath);
  if (!hasBeads(abs)) {
    throw new ConfigError(`No .beads directory found in ${abs}`, "no_beads");
  }
  return updateConfig(cfg => {
    const existing = cfg.projects.find((p) => sameDir(p.path, abs));
    if (existing) {
      existing.lastOpened = new Date().toISOString();
      return existing;
    }
    const entry = makeEntry(abs, new Set(cfg.projects.map((p) => p.id)));
    cfg.projects.push(entry);
    return entry;
  });
}

export function removeProject(id: string): void {
  updateConfig(cfg => {
    cfg.projects = cfg.projects.filter((p) => p.id !== id);
    // Drop any saved board ordering for the removed project so it can't orphan.
    delete cfg.orders[id];
  });
}

export function touchProject(id: string, expectedPath: string): void {
  updateConfig(cfg => {
    const p = cfg.projects.find((x) => x.id === id && x.path === expectedPath);
    if (!p) throw new ConfigError(`Unknown project: ${id}`, "unknown_project");
    p.lastOpened = new Date().toISOString();
  });
}

export function renameProject(id: string, name: string): ProjectEntry | undefined {
  return updateConfig(cfg => {
    const p = cfg.projects.find((x) => x.id === id);
    if (p) p.name = name;
    return p;
  });
}

// ---- manual board ordering ------------------------------------------------

/** All saved column orders for a project: columnId → ordered bead ids. */
export function getColumnOrders(projectId: string): Record<string, string[]> {
  return getConfig().orders[projectId] ?? {};
}

/** Reorder the supplied IDs without discarding hidden cards' saved ranks. */
export function setColumnOrder(
  projectId: string,
  columnId: string,
  ids: string[],
): Record<string, string[]> {
  return updateConfig(cfg => {
    if (projectId !== DEMO_PROJECT.id && !cfg.projects.some(p => p.id === projectId)) {
      throw new ConfigError(`Unknown project: ${projectId}`, "unknown_project");
    }
    const proj = { ...(cfg.orders[projectId] ?? {}) };
    proj[columnId] = mergeColumnOrder(proj[columnId] ?? [], ids);
    cfg.orders = { ...cfg.orders, [projectId]: proj };
    return proj;
  });
}
