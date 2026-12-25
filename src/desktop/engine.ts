import { agentInfo, labelOf, registerAgents, toolName } from "../core/agents.js";
import { forApp } from "../core/appwords.js";
import { inTurn, writeAtomic } from "../core/files.js";
import { checkForUpdate, type UpdateInfo } from "../core/update.js";
import { roleChoices } from "../core/roles.js";
import { PROVIDER_PRESETS, resolveProvider } from "../core/providers.js";
import { KeyError, KeyStore } from "../core/keys.js";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { execFileCapture, type Exec } from "../adapters/process.js";
import type { Adapters, AgentAdapter } from "../adapters/types.js";
import { applyQuick, describeEvent, deskList, doctorCommand, initCommand, makeAdapters, memoryCommand, repoDirFor } from "../cli/commands.js";
import { syncAgentFiles } from "../core/agentfiles.js";
import { Brain, CONVENTIONS_FILE, stripFrontmatter } from "../core/brain.js";
import { CLAUDE_ALIASES, CODEX_SHORT_NAMES, EFFORTS, MODEL_CATALOG } from "../core/models.js";
import { NO_AGENTS_APP_MESSAGE, readyToRun, teamFromAgents, teamNotes } from "../core/team.js";
import { findSkills, SKILL_BUDGET } from "../core/skills.js";
import { applyProviderOffice, officeProviders, presetFor, providerOffice, SHORT_ID, softwareTeam, softwareTeamLean } from "../core/presets.js";
import { agentsUsed, soloNote } from "../core/solo.js";
import { setOnly } from "../core/useonly.js";
import { brakeHit, brakeUsed, goOnBrake, limitUsed, type LimitUsed, newBrake, readBrake, restBrake, startBrake, ticketBrake } from "../core/brake.js";
import { planOf, PLANS } from "../core/plans.js";
import { pressPlan } from "../core/planpress.js";
import { formatTokens, lean, LEAN, quickByDefault } from "../core/saving.js";
import { copyMemory, ownFolder, sameFolder } from "../core/apart.js";
import { AboutYou, MAX_LINE, refuseSecret } from "../core/aboutyou.js";
import { projectMap } from "../core/projectmap.js";
import { describeDisagreement } from "../core/memory.js";
import { FolderError, folderPlaces, listFolder, searchFolders, type FolderEntry, type FolderListing, type FolderPlace } from "../core/folders.js";
import { Connect, CONNECTABLE, type Connectable, ConnectError, type ConnectJob, type Program, signedOutOf, type Way } from "../core/connect.js";
import { findTools, installSteps, freshWindowsPath, type ToolStatus } from "../core/tools.js";
import { checkModels, defaultRecipe, hasNoAgents, loadRecipe, OFFICE_ID, onlyAgent, parseRecipe, LocalUrl, MAX_OFFICES, Recipe, RECIPE_FILE, RecipeError, recipeToYaml } from "../core/recipe.js";
import { type Attached, AttachedError, attachedTo, copyAttached, readAttached, readPicture, saveAttached, sweepAttached, unsaveAttached } from "../core/attached.js";
import { checkSeers, forSeers, routeSeen } from "../core/seers.js";
import { approvesPlan, chatContext, chatTurn, CONTINUE, rememberRequest, runToResume, saveTicketTurn, smallReply } from "../core/chat.js";
import { recipeForRoute, route, type Route } from "../core/router.js";
import { type LimitReading, newestLimits, UsageStore } from "../core/usage.js";
import { type Look, LOOKS } from "../office/look.js";
import { checkOfficeReady, emptyOffice, findOffice, listed, listOffices, mainOffice, officeDir, officeNeeds, type OfficeNeed, recipeForOffice, requireOffice, startInOffice } from "../core/offices.js";
import { addOffice, addStartingOffices, companyOf, missingOffices, officesFromRooms, putInOffice, removeOffice, updateOffice } from "../core/company.js";
import { ConversationStore, type Conversation } from "../core/conversation.js";
import { TOLD, type Browse, type Browsing, Runner, type RunnerOptions } from "../core/runner.js";
import { AGENTS, type AgentName } from "../core/schemas.js";
import { RunStore, STATE_DIR, type RunEvent, type RunState, alive } from "../core/store.js";
import { checkChanges, describeWarnings, type SafetyWarning } from "../core/safety.js";
import { logFile, logProblem, problemReport } from "../core/applog.js";
import { abortCatchUp, catchUp, changedFiles, commitWork, movedSince, conflictsLeft, conflictsWithoutMarkers, discardChanges, dropOpenMerge, finishCatchUp, hasCommits, KeepError, KeepRefused, keepChanges, undoInfo, undoKeep, type UndoInfo, runChanges, shownDiff, wouldClash, type RunChanges } from "../core/git.js";
import { jsonSchemaFor } from "../core/schemas.js";
import { WorkReport } from "../core/schemas.js";
import type { OtherWork } from "../core/prompts.js";
import { deskModelFor } from "../core/team.js";
import { DeployError, deployInfo, deploySummary, runDeploy, type DeployInfo, type DeployRecord } from "../core/deploy.js";
import { firstCommit, firstCommitInfo, StartGitError, type FirstCommitInfo } from "../core/startgit.js";
import { account, createProject, ghProgram, GitHubError, lookThroughHistory, nameFor, type GitHubAccount, type HistoryLook } from "../core/github.js";
import { listIssues, readIssue, withoutUnseen, type IssueLine, type IssueRef, type IssueText } from "../core/issues.js";
import { branchNameFor, openPull, pullText, readPull, repoOf, type PullRequest, type PullState } from "../core/pullrequest.js";
import { addRemote, commitCount, commitFromReport, gitHelperFor, keptOnto, pushBranch, PushError, pushAs, pushStatus, recentSubjects, remoteUrl, stepForward, viaGh, writeCommitMessage, type PushStatus } from "../core/gitops.js";
import { waitingOn, type Waiting } from "../office/server.js";
import { oneSessionFor } from "../core/onesession.js";
import { changeAllowed, checkChange, NeedsYes, type Ask } from "../core/asks.js";
import { claudeSays } from "../core/claudeplan.js";
import { mcpChoices, tickMcp } from "../core/mcp.js";
import { atWork, limits, limitsNow, loadAllowed, mayWork, officeRests, onlyOne, planClash, saveAllowed, workRecipe, type AtWork } from "../core/limiter.js";
import { moveMember } from "../core/solo.js";
import { type Crew, crewOf } from "../core/pm.js";
import { mainMember, notOnOneAgent, moveRun, oneAgentEach, otherAi } from "../core/officeai.js";
import { type InstallStep, missingPackages } from "../core/packages.js";
import { type BrowserTest, brokenForBuilder, brokenPoints, EXPECTED_TOKENS, notTested, type OpenHands, serveTools, TEST_TOKENS, type TestPoint, TestSession } from "../core/browsertest.js";
import { withoutPassword } from "../core/pagegate.js";
import { portsInUse } from "../core/ports.js";
import { AccountError, databasesOf, envMark, sameEnv, TestAccounts } from "../core/testaccount.js";
import { MAX_PAGES, PAGE_WIDTHS, type PageCheck, pageProblems, pagesToOpen, type PageShot, type PageTaker, tidyErrors } from "../core/pages.js";
import { bothVersions, clearPreview, filesToLookAt, findFrontend, mergeData, NO_DATA, packagesFirst, PREVIEW_BASE, PreviewData, previewServer, readData, sharedChange } from "../core/preview.js";
import { probe, runCommand, testsToRun } from "../core/qa.js";
import { envFiles, LeftBehind, missingToStart, type StartWith, suggestStart, type Trial, TryError, TryIt, type TryInstall } from "../core/tryit.js";
import { pmBuildNotes, pmProblem, pmProblems, pmSettings, SIZES, usesPm, type PmStart, type PmState, type Size } from "../core/pm.js";
import { type Away, AWAY_AT, AWAY_TICKETS, AwayError, awayStop, newAway } from "../core/away.js";
import { builtOn, goalReady, type GoalDraft, loadDraft, MAX_PARTS, openBefore, readSplit, saveDraft, SPLIT_SCHEMA, splitPrompt } from "../core/goal.js";
import { LiveSteps, type LiveView } from "../core/live.js";
import { dropSent, savingSent, sentFor, sentView, sweepSent } from "../core/sent.js";
import { PICKS } from "../core/pmsettings.js";
import { MEANING_SCHEMA, meaningPrompt, type Place, PLACES, readMeaning, RuleBook } from "../core/rules.js";
import { type Judged, scorecard } from "../core/scorecard.js";
import { CHECKER, choices, type Choice, compare, LimitReached, MAX_PRACTICE, practise, type Practised, practiceEstimate, practiceRules, PracticeStore, type Round, startOf, tooOld } from "../core/practice.js";
import { lastOf, picksModel, type Trial as HaikuTurn, trialOf, trialProblem, usualModel } from "../core/trial.js";
import { lineNotesForBuilder, readLineNotes } from "../core/linenotes.js";
import { answersFor, atBrake, AUTO_SHIPPED, chatTicket, chatTicketTask, checkTicket, type Column, columnOf, FINISHED, type TicketPm, inLine, leftBehind, mayGoOn, MAX_INFO_ROUNDS, nextUp, pickedModel, SENT_BACK, shipsItself, STATUS_LABEL, TicketError, ticketFor, ticketOfRun, ticketLabel, TicketStore, ticketTask, WAITS_ON_YOU, type Ticket, type TicketStatus, type Why, WHYS } from "../core/tickets.js";

/** What a run used so far, over everyone who worked on it. */
function tokensOf(run: RunState): number {
  return Object.values(run.cost ?? {}).reduce((sum, c) => sum + (c?.tokens ?? 0), 0);
}

/** A plain commit subject from a task, for when no agent writes the message. */
function commitSubject(task: string): string {
  const line = firstLineOf(task).replace(/\.$/, "");
  return line.length > 72 ? `${line.slice(0, 71).trimEnd()}…` : line || "Changes from ai-connectors";
}

function firstLineOf(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find(Boolean) ?? "changes";
  return line.length > 72 ? line.slice(0, 71) + "…" : line;
}

/** Past this many, each new rule costs every ticket more than it is likely to save. */
const MAX_RULES = 20;

/** A line that waits for your Keep: about you, or a rule from a fix you asked for on a ticket. */
export interface Learned {
  text: string;
  rule: boolean;
  ticket: string | null;
}

/** The names the app's page keeps things under. */
const KEPT_NAME = /^aic\.[\w.-]+$/;
/** Under this name: Haiku's turn on small tickets, "on:" and since when, or "no" when you turned it down. And the turn whose end you were told about. */
const HAIKU = "aic.haiku", HAIKU_TOLD = "aic.haiku.told";

/** Under this name and the project's id: its line of tickets is stopped. */
const LINE_STOPPED = "aic.line-stopped.";

/** A problem to show the person, with the HTTP status the server should answer with. */
export class AppError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    /** A word the app's page can act on, like "clash" for changes that need bringing up to date. */
    readonly code?: string,
    /** The question to put to the person first. Their yes sends its id back. */
    readonly ask?: Ask,
  ) {
    super(message);
  }
}

/** The ids of what the person said yes to, as the page sends them. */
const yeses = (allow: unknown): string[] => (Array.isArray(allow) ? allow.filter((x): x is string => typeof x === "string") : []);

export interface Project {
  id: string;
  name: string;
  path: string;
}

export interface StartOptions {
  task: string;
  /** One agent does it with no plan step; the other reviews it once. */
  quick?: boolean;
  by?: AgentName;
  review?: boolean;
  here?: boolean;
  /** With token saving: the whole plan, build and review even for a small task. */
  full?: boolean;
  /** Send the task to this office. Leave out for the main office. */
  office?: string;
}

/** What a project is busy with right now. */
interface Slot {
  run: string | null;
  error: string | null;
  /** For a chat message: which conversation, who the router gave it to, and the steps so far. */
  chat: {
    conversation: string;
    message: string;
    agent: AgentName;
    reviewer: AgentName | null;
    name: string | null;
    reviewerName: string | null;
    reason: string;
    steps: string[];
  } | null;
  /** Ends the work when the person presses Stop. */
  stop: AbortController;
  stopping: boolean;
  /** The ticket this run works on, if any. */
  ticket?: string | null;
  /** The run id, kept after the run ends so the ticket can be moved on. */
  last?: string | null;
  /** How much of the 5-hour limit its ticket used, as last heard. */
  limit?: LimitUsed;
  /** You told the ticket something: it stops at the next good moment and goes on with your words. */
  told?: boolean;
  /** What it does right now. Only here, never on disk. */
  live?: LiveSteps;
  /** For a chat message: the conversation and the run it goes on with, known before the router and the run have started. */
  about?: { conversation: string | null; run: string | null };
  /** It worked while you were away, so what you press on another ticket waits for it instead of being turned down. */
  away?: boolean;
}

/** What a project's tickets look like at a glance, for the sidebar and notices. */
export interface TicketGlance {
  /** How many wait on you. One that ships on its own isn't counted. */
  waiting: number;
  open: number;
  latest: { id: string; title: string; status: TicketStatus; label: string; note: string; at: string; shipsItself: boolean } | null;
  /** You pressed Stop while you were away, so no ticket starts until you start the line again. */
  stopped: boolean;
}

/** A ticket as the Tickets page shows it. */
export type ShownTicket = Ticket & {
  /** Haiku builds it, how its small tickets went so far, and which model checks it or would build it instead. */
  haiku?: { n: number; well: number; check: boolean; usual: string };
  /** Its AI reached a usage limit: the other AI its office can move to, by name. */
  moveTo: string | null;
  /** The pictures you sent with it, like "T-12/1.png", until it closes. */
  pictures: string[];
  /** A goal's ticket: the one it is built on, which you have to keep first, and the ones built on it. */
  first: string | null;
  later: string[];
  /** For one still to do: what keeps the line from starting it, when that isn't plain from the board. */
  held: string | null;
  /** The board column it is in. */
  column: Column;
  /** It only waits for the checkout, and ships without you. */
  shipsItself: boolean;
  /** It failed, but its work or plan is there to go on with. */
  goesOn: boolean;
  /** Its project's packages are being installed right now. */
  installing: boolean;
  /** While it works: how much of the 5-hour limit it used, once Claude Code said so. */
  limit: LimitUsed | null;
  /** Changes from its runs that it no longer points you to, since it was closed or started over. */
  saved: SavedWork[];
  /** Its work was kept on your branch: Undo can take it back, or did already. */
  undo: { done: boolean } | null;
  /** Where its changes were kept already, if they were: approving then only finishes the ticket. Not set while it ships. */
  kept: { target: string | null; commit: string | null } | null;
};

/** Work a ticket left behind: how many files, on which branch and in which folder, and whether the team had finished it. */
export interface SavedWork {
  run: string;
  branch: string;
  path: string;
  files: number;
  finished: boolean;
}

/** What one office is doing, for the project list. */
export interface OfficeGlance {
  /** Who it has to hire before it can take work. */
  needs: OfficeNeed;
  id: string;
  name: string;
  running: string | null;
  stopping: boolean;
  /** Why its last run failed. Gone once the office works again. */
  error: string | null;
  /** What its newest run waits on you for, when you can answer it now. */
  waiting: Waiting | null;
}

/** What Try it needs from you before it starts: your first yes in this project, a start command, or packages. */
export interface TryAsk {
  /** You haven't agreed yet that a ticket's code runs with your keys and your database. */
  first: boolean;
  /** Env files the ticket's copy would borrow, and the ones it can't because git wouldn't ignore them there. */
  files: string[];
  held: string[];
  start: string;
  url: string;
  /** The start command is the one in Settings, so it is changed there. */
  fromSettings: boolean;
  install: TryInstall | null;
}

/** Events worth a line in the chat while it works. */
const LIVE = new Set<RunEvent["type"]>([
  "step.started",
  "step.finished",
  "swap",
  "handoff",
  "retry",
  "usage.warning",
  "budget",
  "split",
  "helper.dropped",
  "plans.merged",
  "plans.ready",
  "parts.merged",
  "memory.saved",
  "qa.started",
  "qa.finished",
]);
const MAX_LIVE = 40;

/** One event as a short line for the chat: the first line only, without the terminal's markers. */
export function liveLine(e: RunEvent): string | null {
  if (!LIVE.has(e.type)) return null;
  const text = describeEvent(e);
  if (!text) return null;
  const first = text.split("\n")[0]!.replace(/^[>!$\s]+/, "").trim();
  return first.length > 220 ? first.slice(0, 217) + "..." : first;
}

export interface EngineOptions {
  /** Where the app keeps its list of projects. */
  configDir: string;
  /** Stand-in CLIs for tests. */
  adapters?: (recipe: Recipe) => Adapters;
  /** Runs git and PowerShell for the first-run check; a stand-in for tests. */
  exec?: Exec;
  platform?: NodeJS.Platform;
  /** The folder the project finder starts from; a stand-in for tests. */
  home?: string;
  /** How long an edit or a command may take to end once you told the ticket something. A stand-in for tests. */
  tellGraceMs?: number;
  /** How long after a usage limit resets the app picks a paused task back up. A stand-in for tests. */
  limitGraceMs?: number;
  /** Opens an address in the person's browser. */
  openUrl?: (url: string) => void;
  /** Takes pictures of a ticket's pages in a window nobody sees. Only the desktop app has one. */
  takePictures?: PageTaker;
  /** Lends QA a window nobody sees to use a ticket's app in. The same. */
  openHands?: OpenHands;
  /** Keeps the computer from going to sleep, or lets it again. The same. */
  keepAwake?: (on: boolean) => void;
}

/** Wait this long after a limit's reset time before picking a task back up, so the CLI sees the new window. */
const LIMIT_GRACE_MS = 60_000;
/** An edit or a command gets this long to end before Tell it now stops the session. */
const TELL_GRACE_MS = 10_000;
/** What a run left "running" by a closed app or a crash says once the app finds it. */
export const INTERRUPTED_REASON = "The app or the computer closed while this task was running. Your work so far is saved, so pick it up to carry on";

/** A ticket that starts again from nothing. */
const FRESH: Partial<Ticket> = { questions: [], run: null, more: [], plan: null, checklist: [], ticks: undefined, pm: undefined, tokens: undefined, installOk: false };
/** T-5, or T-5 and T-6. */
const names = (list: ReadonlyArray<{ id: string }>) => (list.length > 1 ? `${list.slice(0, -1).map((t) => t.id).join(", ")} and ${list.at(-1)!.id}` : (list[0]?.id ?? ""));

/** The team is on a ticket with one of these. */
const WORKS: TicketStatus[] = ["planning", "planned", "in-progress", "in-qa", "pm-review"];

/** Whether the install steps you were shown are still the ones to run. */
function sameSteps(shown: unknown, steps: InstallStep[]): boolean {
  return Array.isArray(shown) && JSON.stringify(shown.map((s) => [s?.dir, s?.command])) === JSON.stringify(steps.map((s) => [s.dir, s.command]));
}

function tryProblem(err: unknown): never {
  throw err instanceof TryError ? new AppError(err.message, 409) : err;
}

/** The longest an install of a project's packages may take. */
const INSTALL_MS = 20 * 60_000;
const NEEDS_PACKAGES = "This project's packages aren't installed, so its tests can't run. No AI has started.";

const MEMORY_FILE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,80}\.md$/;
const MAX_TASK = 4000;
const MAX_NOTE = 200_000;

export interface GitHubState extends GitHubAccount {
  install: { command: string; maker: string; link: string };
  job: ConnectJob | null;
}

export interface PullInfo {
  title: string;
  body: string;
  github: GitHubState;
  repo: string | null;
  /** The branch it would go into, and the commit yours is at. */
  base: string | null;
  head: string | null;
  remote: string | null;
  blocked: string | null;
}

export interface PublishInfo extends HistoryLook {
  github: GitHubState;
  name: string;
  branch: string | null;
  head: string | null;
  commits: number;
  blocked: string | null;
}

/**
 * The programs a project's agents run through: Claude Code for Claude and any agent on a provider's
 * Anthropic-style address (like DeepSeek's), Codex for Codex. An agent on an OpenAI-style API needs neither.
 */
export function toolsNeeded(recipe: Recipe): Array<"claude" | "codex"> {
  const needs = new Set<"claude" | "codex">();
  for (const a of agentsUsed(recipe)) {
    const type = agentInfo(a).type;
    if (type === "claude" || type === "codex") needs.add(type);
  }
  return (["claude", "codex"] as const).filter((t) => needs.has(t));
}

/** One agent as the settings screens show it. */
export interface AgentChoice {
  id: AgentName;
  label: string;
  /** What runs it: "Claude Code", "Codex", "Claude Code on DeepSeek" or "the Kimi API". */
  tool: string;
  type: "claude" | "codex" | "custom-api";
  provider: string | null;
}

export function agentChoices(recipe: Recipe): AgentChoice[] {
  return Object.keys(recipe.agents).map((id) => {
    const a = agentInfo(id);
    return { id, label: labelOf(id), tool: toolName(id), type: a.type, provider: a.provider };
  });
}

export function providerChoices(recipe: Recipe): Array<{ id: string; label: string; tool: string }> {
  const out: Array<{ id: string; label: string; tool: string }> = [];
  for (const a of agentChoices(recipe)) {
    if (!a.provider || out.some((p) => p.id === a.provider)) continue;
    const p = resolveProvider(a.provider, recipe.providers);
    out.push({ id: a.provider, label: p?.label ?? a.provider, tool: p?.anthropicUrl ? "Claude Code" : `the ${p?.label ?? a.provider} API` });
  }
  return out;
}

/**
 * The model menus: the built-in catalogs, and for each added agent its provider's models (and its own),
 * so a DeepSeek member picks a DeepSeek model instead of typing one.
 */
export function modelMenus(recipe: Recipe) {
  const catalog: Record<string, Array<{ name: string; latest: string; versions: Array<{ id: string; label: string }> }>> = { ...MODEL_CATALOG };
  const efforts: Record<string, string[]> = { ...EFFORTS };
  for (const a of agentChoices(recipe)) {
    if (a.id === "claude" || a.id === "codex") continue;
    const p = a.provider ? resolveProvider(a.provider, recipe.providers) : null;
    const own = recipe.agents[a.id]?.model;
    const names = [...new Set([...(own ? [own.split(":")[0]!] : []), ...(p?.models ?? [])].filter(Boolean))];
    catalog[a.id] = names.map((n) => ({ name: n, latest: n, versions: [] }));
    efforts[a.id] = a.type === "custom-api" ? [] : a.type === "codex" ? [...EFFORTS.codex] : [...EFFORTS.claude];
  }
  return { claude: [...CLAUDE_ALIASES], codex: Object.keys(CODEX_SHORT_NAMES), catalog, efforts };
}

/** An agent a new team member can run on that the project doesn't have yet: a provider's strong or fast model. */
export interface NewAgentChoice extends AgentChoice {
  /** The entry added under agents when a member that uses it is saved. */
  entry: { provider: string; model: string; label: string; type?: "custom-api" };
  /** The provider's key is saved here or set in the environment (or it needs none). */
  keyReady: boolean;
}

/**
 * Agents on the providers from Settings > AI keys that a new member could run on, for
 * providers whose models run through Claude Code. DeepSeek gives ds-pro and ds-flash, as its whole-office preset does,
 * and ds-api: the same provider's plain API, text only, for a member who plans, reviews, designs or answers.
 */
export function newAgentChoices(recipe: Recipe, keyReady: (env: string | null) => boolean): NewAgentChoice[] {
  const out: NewAgentChoice[] = [];
  for (const pid of officeProviders(recipe.providers)) {
    const p = resolveProvider(pid, recipe.providers)!;
    const office = providerOffice(pid, [], recipe.providers);
    registerAgents(office.agents, recipe.providers);
    for (const [id, entry] of Object.entries(office.agents)) {
      if (recipe.agents[id]) continue;
      out.push({ id, label: entry.label, tool: toolName(id), type: "claude", provider: pid, entry, keyReady: keyReady(p.apiKeyEnv ?? null) });
    }
    // The plain API: reads only what's sent to it, so it can't write code, but costs no Claude Code session.
    const api = `${SHORT_ID[pid.toLowerCase()] ?? pid.toLowerCase()}-api`;
    if (!recipe.agents[api]) {
      const entry = { provider: pid, type: "custom-api" as const, model: p.models[1] ?? p.models[0]!, label: `${p.label} API` };
      registerAgents({ [api]: entry }, recipe.providers);
      out.push({ id: api, label: "Text only: plans, reviews, answers", tool: toolName(api), type: "custom-api", provider: pid, entry, keyReady: keyReady(p.apiKeyEnv ?? null) });
    }
  }
  return out;
}

/** One provider's key as the app shows it. The key itself never leaves the engine. */
export interface KeyRow {
  /** The provider's id, like deepseek. */
  id: string;
  label: string;
  /** The environment variable it reads, like DEEPSEEK_API_KEY. The app saves under the same name. */
  env: string;
  /** A key is saved in the app (~/.ai-connectors/keys.json). */
  saved: boolean;
  /** The environment variable is set, so it wins over a saved key. */
  fromEnv: boolean;
  /** Its models can run a whole office (it has an Anthropic-style address). */
  office: boolean;
  /** Agents in this project that run on it. */
  usedBy: string[];
  note: string | null;
}

/** The known providers that take a key, then any the project adds, one row per key name. */
export function keyRows(recipe: Recipe, store: KeyStore, env: NodeJS.ProcessEnv = process.env): KeyRow[] {
  const ids = [...Object.keys(PROVIDER_PRESETS), ...Object.keys(recipe.providers).filter((id) => !PROVIDER_PRESETS[id])];
  const offices = new Set(officeProviders(recipe.providers));
  const rows: KeyRow[] = [];
  for (const id of ids) {
    const p = resolveProvider(id, recipe.providers);
    if (!p?.apiKeyEnv || rows.some((r) => r.env === p.apiKeyEnv)) continue;
    rows.push({
      id,
      label: p.label,
      env: p.apiKeyEnv,
      saved: store.has(p.apiKeyEnv),
      fromEnv: !!env[p.apiKeyEnv]?.trim(),
      office: offices.has(id),
      usedBy: Object.entries(recipe.agents).filter(([, a]) => a.provider === id).map(([agent]) => agent),
      note: p.note,
    });
  }
  return rows;
}

/** What keeping a run's changes did. */
interface Kept {
  target: string;
  files: number;
  message: string;
  messageBy: string | null;
  commit: string | null;
}

/** What keeping and pushing in one press did. */
interface KeptAndPushed extends Kept {
  pushed: number | null;
  to: string | null;
  pushError: string | null;
}

/** The office a piece of work runs in. Projects without offices have one: the implied main office. */
interface OfficeRef {
  id: string;
  name: string;
  /** Whether the project lists offices, so messages can name the office. */
  hasOffices: boolean;
  /** Whether it is the project's main (development) office. */
  main: boolean;
}

function isFinished(run: RunState): run is RunState & { worktree: NonNullable<RunState["worktree"]> } {
  return run.status === "done" && !!run.worktree;
}

const NOT_ON_GITHUB = "Issues come from projects on github.com only. Publish this one first.";

function asGitHub(err: Error): never {
  throw new AppError(err.message, err instanceof GitHubError ? 409 : 500);
}

const AUTOPILOT_OFF = "QA and the project manager signed it off. It waits for your OK.";

/** Where a run's changes went, as far as its record says. */
function alreadyKept(c: NonNullable<RunState["changes"]>): string {
  return `Its changes were already kept on ${keptAt(c)}.`;
}

function keptAt(c: NonNullable<RunState["changes"]>): string {
  return `${c.target}${c.commit ? ` (commit ${c.commit.slice(0, 7)})` : ""}`;
}

/** Something has to wait: the checkout or the office is in use right now. Never a reason to fail a ticket. */
class BusyError extends AppError {
  constructor(message: string) {
    super(message, 409);
  }
}

/** A keep turned back before anything changed. The ticket stays yours to approve. */
/** The changes hold a file that looks like a key or a password, or a huge one: they wait for you to look. */
export class SafetyHoldError extends AppError {
  constructor(
    message: string,
    readonly warnings: SafetyWarning[],
  ) {
    super(message, 409, "safety");
  }
}

const CATCH_UP_SCHEMA = jsonSchemaFor(WorkReport);

/** What the builder is asked when bringing its changes up to date left conflicts. */
export function catchUpPrompt(task: string, target: string, conflicts: string[], plan: string | null): string {
  return [
    "You built changes for this task on your own branch. Since then, the person's branch moved on, and merging it into yours left conflicts.",
    `<task>${task}</task>`,
    ...(plan ? [`<plan>${plan}</plan>`] : []),
    `The merge of ${target} into your branch is open in this folder. These files have conflict markers (<<<<<<<, =======, >>>>>>>):`,
    ...conflicts.map((f) => `- ${f}`),
    "Sort out every conflict: keep what both sides meant, so the person's newer work and your task's changes both stay. Remove every marker.",
    "Change only what the conflicts need. Don't commit or run git merge, git rebase or git reset: ai-connectors finishes the merge.",
    "Report what you did in the summary, and list the files you changed.",
  ].join("\n");
}

class KeepRefusedError extends AppError {
  constructor(message: string) {
    super(message, 409);
  }
}

/** The changes are merged, but the run's own record of it couldn't be written. */
class KeptNotSavedError extends AppError {
  constructor(target: string, why: string) {
    super(`The changes are kept on ${target}, but I couldn't save that to the run: ${why}`, 500);
  }
}

/** How shipping a ticket ended: what its record should say. */
interface Shipped {
  status: "shipped" | "deployed" | "failed";
  note: string;
}

/** What goes with a Keep: the push and the deploy, each only if it was asked for, and the branch and commit that were looked at. */
interface Sends {
  branch: string | null;
  head: string | null;
  remote: string | null;
  deploy: string | null;
  /** Keep files that look like a key or a password too. */
  anyway: boolean;
}

/** What you ticked beside Keep. A push or a deploy counts only together with the branch and commit you were shown. */
function sendsOf(confirmed: unknown): Sends {
  const c = (confirmed ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const s: Sends = { branch: str(c.branch), head: str(c.head), remote: str(c.remote), deploy: str(c.deploy), anyway: c.anyway === true };
  if ((s.remote || s.deploy) && !(s.branch && s.head)) throw new AppError("Say which branch and commit to push or deploy.", 400);
  return s;
}

/** A problem with the pictures, as the app says it. */
function asApp<T>(go: () => T): T {
  try {
    return go();
  } catch (err) {
    throw err instanceof AttachedError ? new AppError(err.message, 409) : err;
  }
}

/**
 * Everything the desktop app can do, without any HTTP or Electron in the way.
 * Each method takes a project id from the app's own list, never a raw path,
 * so the window can only touch folders the person added.
 */
export class AppEngine {
  /** What each office is busy with, by slotKey. An office's slot stays after its work ends, to show its error. */
  private running = new Map<string, Slot>();
  /**
   * Offices with work starting or going, by slotKey. Checked and set in one step, so two clicks can't
   * start two runs in one office; offices of one project work at the same time.
   */
  private busy = new Map<string, OfficeRef>();

  /**
   * Projects whose checkout is held while git work (keep, push, deploy, discard) runs on it. Kept apart
   * from `busy`, so letting go never clears a run's slot. Only the main office waits for it: simple
   * offices never touch git.
   */
  private held = new Set<string>();
  /**
   * Offices whose run just ended and whose ticket is still being moved on, by slotKey. The same ticket may
   * go on in a new run there (its plan was approved, say), so nothing else takes the office yet.
   */
  private moving = new Map<string, { slot: Slot; main: boolean }>();

  /** Offices whose run just ended, by slotKey, until the tickets that waited for it had their look. */
  private ending = new Set<string>();

  private slotKey(id: string, office: string): string {
    return `${id}\u0000${office}`;
  }

  /** The slot keys of a project's offices that have, or had, a slot. */
  private keysOf(id: string): string[] {
    const pre = this.slotKey(id, "");
    return [...this.running.keys()].filter((k) => k.startsWith(pre));
  }

  /** By project, the offices that share a limited plan and work one at a time. As the last look at the team found it. */
  private turns = new Map<string, Set<string>>();

  /** The office that has its turn now, when this one has to wait for it. */
  private othersTurn(id: string, office: string): string | null {
    const turns = this.turns.get(id);
    if (!turns?.has(office)) return null;
    const pre = this.slotKey(id, "");
    for (const k of [...this.busy.keys(), ...this.moving.keys()]) {
      const other = k.startsWith(pre) ? k.slice(pre.length) : office;
      if (other !== office && turns.has(other)) return this.busy.get(k)?.name ?? other;
    }
    return null;
  }

  /** Who may work on this computer's plan, out of the saved team. */
  private async atWork(p: Project, saved: Recipe): Promise<AtWork> {
    const work = await workRecipe(p.path, saved);
    this.turns.set(p.id, new Set(work.turns));
    return work;
  }

  /** The recipe new work starts with. Throws when the office it goes to rests, or another program works here already. */
  private async forWork(p: Project, office?: string | null): Promise<Recipe> {
    const saved = await loadRecipe(p.path);
    const work = await this.atWork(p, saved);
    await mayWork(p.path, saved, work, office);
    return work.recipe;
  }

  /** Whether an office can't take work now. A ticket going on in the office its last run just left passes that run's slot as `own`. */
  private busyIn(id: string, office: OfficeRef, own?: Slot): boolean {
    const key = this.slotKey(id, office.id);
    const moving = this.moving.get(key);
    return this.busy.has(key) || (!!moving && moving.slot !== own) || (office.main && this.held.has(id)) || !!this.othersTurn(id, office.id);
  }

  private anyBusy(id: string): boolean {
    if (this.held.has(id)) return true;
    const pre = this.slotKey(id, "");
    for (const k of this.busy.keys()) if (k.startsWith(pre)) return true;
    return false;
  }

  /** Whether the main office has work going, or git work runs on the checkout. */
  private mainBusy(id: string, own?: Slot): boolean {
    if (this.held.has(id)) return true;
    const pre = this.slotKey(id, "");
    for (const [k, o] of this.busy) if (o.main && k.startsWith(pre)) return true;
    for (const [k, m] of this.moving) if (m.main && m.slot !== own && k.startsWith(pre)) return true;
    return false;
  }

  /** Whether the tickets that wait for the checkout are going to ship on their own: work goes on that looks at them when it ends. */
  shipsSoon(id: string): boolean {
    const pre = this.slotKey(id, "");
    return this.mainBusy(id) || this.ships.has(id) || [...this.ending].some((k) => k.startsWith(pre));
  }

  /** The office that works on this conversation or this run right now, if any. */
  private officeAt(id: string, conversation: string | null, run: string | null): OfficeRef | null {
    for (const k of this.keysOf(id)) {
      const s = this.running.get(k)!;
      const office = this.busy.get(k);
      if (!office) continue;
      if (conversation && (s.about?.conversation === conversation || s.chat?.conversation === conversation)) return office;
      if (run && (s.about?.run === run || s.run === run)) return office;
    }
    return null;
  }

  /** The slot a project without offices shows: a busy one first, else the one that worked last. There is only one, unless it had offices before. */
  private shownSlot(id: string, want: (s: Slot) => boolean = () => true): Slot | undefined {
    let rest: Slot | undefined;
    for (const k of this.keysOf(id)) {
      const s = this.running.get(k)!;
      if (!want(s)) continue;
      if (this.busy.has(k)) return s;
      rest = s;
    }
    return rest;
  }

  /** The office with this id (or the main office), as the slots see it. Throws a RecipeError for an office that isn't there. */
  private officeIn(recipe: Recipe, given?: string | null): OfficeRef {
    const main = mainOffice(recipe);
    const o = given ? requireOffice(recipe, given) : main;
    return { id: o.id, name: o.name, hasOffices: recipe.offices.length > 0, main: o.id === main.id };
  }

  /** The project's office with this id, or its main office. */
  private async officeFor(p: Project, given?: string | null): Promise<OfficeRef> {
    const recipe = await loadRecipe(p.path).catch(() => defaultRecipe());
    await this.atWork(p, recipe);
    try {
      return this.officeIn(recipe, given);
    } catch (err) {
      throw new AppError((err as Error).message);
    }
  }

  /** The office a saved run works in: the one it started in, or the main office. An office removed since keeps its own slot. The main office when the run started may still change the checkout, so it counts as main. */
  private async officeOfRun(p: Project, state: Pick<RunState, "office"> & Partial<Pick<RunState, "recipe">>): Promise<OfficeRef> {
    const recipe = await loadRecipe(p.path).catch(() => defaultRecipe());
    await this.atWork(p, recipe);
    const main = mainOffice(recipe);
    const id = state.office ?? main.id;
    return { id, name: findOffice(recipe, id)?.name ?? id, hasOffices: recipe.offices.length > 0, main: id === main.id || (!!state.recipe && id === mainOffice(state.recipe).id) };
  }

  /** Whether the project lists offices. Without offices, busy is checked first, exactly as before offices existed. */
  private async listsOffices(p: Project): Promise<boolean> {
    return loadRecipe(p.path)
      .then((r) => r.offices.length > 0)
      .catch(() => false);
  }

  /** "<Office> is already working on a task." when the project has offices; the old wording when it has none. */
  private busyError(id: string, o: OfficeRef, plain: string): AppError {
    const first = this.busy.has(this.slotKey(id, o.id)) ? null : this.othersTurn(id, o.id);
    if (first) return new AppError(`${first} is working now, and offices take turns on your plan. ${o.name} can start after it, or let them work at the same time in Settings.`, 409);
    return new AppError(o.hasOffices ? `${o.name} is already working on a task. Wait for it to finish first.` : plain, 409);
  }

  /**
   * Hold your checkout while git work runs on it, so no main-office run and no other git work starts
   * meanwhile. Refuses when the main office is busy. The check and the hold are one step, with no await
   * between them, and the hold is let go only by the work that took it. `own` is the run that just ended,
   * when its own ticket ships. `quiet` is for the work that goes through the waiting tickets: it goes on to
   * the next one by itself, so letting go doesn't ask for another look.
   */
  private async withCheckout<T>(id: string, work: () => Promise<T>, opts: { own?: Slot; quiet?: boolean } = {}): Promise<T> {
    if (this.mainBusy(id, opts.own)) throw new BusyError("Wait for the running task to finish first.");
    this.held.add(id);
    try {
      return await work();
    } finally {
      this.held.delete(id);
      // Tickets may have come in meanwhile, or waited for the changes you just kept or threw away.
      if (!opts.quiet) this.flows.set(this.slotKey(id, "\u0000pump"), this.pumpTickets(id).catch(() => undefined));
    }
  }

  constructor(private readonly opts: EngineOptions) {
    this.trials = new TryIt(opts.configDir, opts.openUrl);
  }

  private readonly trials: TryIt;

  /** Tasks waiting out a usage limit, by project and run: the timer that picks each back up. */
  private wakes = new Map<string, ReturnType<typeof setTimeout>>();
  /** Projects whose saved runs this app has looked over once since it started. */
  private looked = new Set<string>();

  /**
   * Once per project after the app starts: a run still marked running that no program is driving was
   * cut off by a closed app or a crash, so it becomes a paused run you can pick up; a run waiting out a
   * usage limit gets its timer back.
   */
  private async lookOver(p: Project): Promise<void> {
    if (this.looked.has(p.id)) return;
    this.looked.add(p.id);
    const store = new RunStore(p.path);
    const live = new Set(this.keysOf(p.id).map((k) => this.running.get(k)?.run).filter((r): r is string => !!r));
    for (const runId of await store.ids().catch(() => [] as string[])) {
      const r = await store.load(runId).catch(() => null);
      if (!r) continue;
      if (r.status === "done" && r.worktree && !r.changes && existsSync(r.worktree.path)) await dropOpenMerge(r.worktree.path).catch((err: Error) => logProblem("open merge", err));
      if (r.status === "running" && !live.has(r.id) && !alive(r.pid, r.updatedAt)) {
        const fresh = await store.load(r.id).catch(() => null);
        if (fresh?.status !== "running") continue;
        fresh.status = "paused";
        fresh.reason = INTERRUPTED_REASON;
        fresh.updatedAt = new Date().toISOString();
        await store.save(fresh).catch(() => undefined);
        await store.event(r.id, { type: "run.finished", status: "paused", reason: INTERRUPTED_REASON }).catch(() => undefined);
      } else if (r.status === "paused" && r.resumeAt) {
        this.wakeAt(p.id, r.id, r.resumeAt);
      }
    }
    // Tickets whose work was cut off wait for you again. The ones this app worked on itself are moved on by their run.
    const own = new Set(this.keysOf(p.id).map((k) => this.running.get(k)?.ticket));
    const tickets = new TicketStore(p.path);
    for (const t of await tickets.list().catch(() => [] as Ticket[])) {
      if (!WORKS.includes(t.status) || own.has(t.id) || (t.run && live.has(t.run))) continue;
      // Cut off before the ticket knew its run: the run made since it left the line.
      const since = t.history.filter((h) => h.status === "new").at(-1)?.at ?? t.createdAt;
      const r = t.run ? await store.load(t.run).catch(() => null) : ((await store.list().catch(() => [] as RunState[])).find((x) => ticketOfRun(x) === t.id && x.createdAt >= since) ?? null);
      // Another program still works on it, or it goes on by itself once a limit resets.
      if (r?.status === "running" || (r?.status === "paused" && r.resumeAt)) continue;
      const done = r?.status === "done" && r.worktree && !r.changes;
      await tickets
        .move(
          t.id,
          done ? "needs-approval" : "failed",
          done
            ? t.status === "in-qa" ? "The app closed while QA was testing it. The changes are ready, and you can test it again." : "The app closed just as the team finished. Look it over, then keep it or throw it away."
            : `The app or the computer closed while the team worked on it. ${r ? "What it made so far is saved, and Try again goes on from there." : "Try again starts it."}`,
          { run: r?.id ?? null, shipWhenFree: false, ...(done ? { summary: reportOf(r) } : {}) },
        )
        .catch(() => undefined);
    }
  }

  /** After a run ends: if it paused to wait out a usage limit, pick it back up once the limit resets. */
  private async afterPause(id: string, run: string): Promise<void> {
    const p = await this.project(id).catch(() => null);
    if (!p) return;
    const saved = await new RunStore(p.path).load(run).catch(() => null);
    if (saved?.status === "paused" && saved.resumeAt) this.wakeAt(id, run, saved.resumeAt);
  }

  private wakeAt(id: string, run: string, at: string, extraMs = 0): void {
    const key = `${id}\u0000${run}`;
    const old = this.wakes.get(key);
    if (old) clearTimeout(old);
    const grace = this.opts.limitGraceMs ?? LIMIT_GRACE_MS;
    const ms = Math.min(Math.max(0, Date.parse(at) - Date.now()) + grace + extraMs, 2 ** 31 - 1);
    const timer = setTimeout(() => {
      this.wakes.delete(key);
      void this.wake(id, run, at);
    }, ms);
    timer.unref?.();
    this.wakes.set(key, timer);
  }

  private async wake(id: string, run: string, at: string): Promise<void> {
    const p = await this.project(id).catch(() => null);
    if (!p) return;
    const saved = await new RunStore(p.path).load(run).catch(() => null);
    // Picked up by hand, thrown away, or paused again for another reason: nothing to do.
    if (saved?.status !== "paused" || saved.resumeAt !== at) return;
    const tickets = await new TicketStore(p.path).list();
    if (!mayGoOn(saved, tickets)) {
      // Its ticket was closed or started over meanwhile: going on would be paid work nobody asked for.
      saved.resumeAt = null;
      saved.reason = "Its ticket was closed or has a newer run, so this one doesn't go on by itself";
      await new RunStore(p.path).save(saved).catch(() => undefined);
      return;
    }
    try {
      const own = tickets.find((t) => t.run === run);
      if (own) this.refuseTaken(id, own.id);
      await this.resume(id, run);
    } catch {
      // The office is busy with something else: look again in a few minutes.
      this.wakeAt(id, run, at, 5 * 60_000);
    }
  }

  /**
   * Stop everything before the app closes: each running task's agents are ended and the task pauses
   * where it was, so it can be picked up next time instead of running on with nobody watching.
   */
  async stopAll(timeoutMs = 8_000): Promise<void> {
    this.closing = true;
    this.quit.abort();
    for (const a of this.away.values()) a.at = null;
    this.away.clear();
    this.wakeLock();
    for (const t of this.wakes.values()) clearTimeout(t);
    this.wakes.clear();
    this.link?.end();
    const trial = this.trials.end().catch((err: Error) => logProblem("try it", err));
    const ids = new Set<string>();
    if (this.practising) {
      this.practising.stop.abort();
      ids.add(this.practising.project);
    }
    for (const [k, slot] of this.running) {
      if (!this.busy.has(k)) continue;
      slot.stopping = true;
      slot.stop.abort();
      ids.add(k.split("\u0000")[0]!);
    }
    // A keep or an update of your files that is under way gets to its end.
    const until = Date.now() + timeoutMs;
    const held = async () => { while (this.held.size && Date.now() < until) await new Promise((r) => setTimeout(r, 50)); };
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all([trial, held(), ...[...ids].map((id) => this.settle(id).catch(() => undefined))]),
      new Promise((r) => (timer = setTimeout(r, timeoutMs))),
    ]);
    if (timer) clearTimeout(timer);
  }

  private get listFile(): string {
    return join(this.opts.configDir, "projects.json");
  }

  private async load(): Promise<Project[]> {
    if (!existsSync(this.listFile)) return [];
    try {
      const data = JSON.parse(await readFile(this.listFile, "utf8")) as { projects?: Project[] };
      return Array.isArray(data.projects) ? data.projects : [];
    } catch {
      return [];
    }
  }

  private get lookFile(): string {
    return join(this.opts.configDir, "look.json");
  }

  /** Light, dark or the computer's own. Kept here because the window's own storage starts empty each time the app opens. */
  look(): Look {
    try {
      const { look } = JSON.parse(readFileSync(this.lookFile, "utf8")) as { look?: Look };
      return look && LOOKS.includes(look) ? look : "system";
    } catch {
      return "system";
    }
  }

  async saveLook(look: unknown): Promise<{ look: Look }> {
    if (!LOOKS.includes(look as Look)) throw new AppError("Pick light, dark or the same as this computer.");
    await mkdir(this.opts.configDir, { recursive: true });
    await writeFile(this.lookFile, JSON.stringify({ look }) + "\n");
    return { look: look as Look };
  }

  private get keptFile(): string {
    return join(this.opts.configDir, "kept.json");
  }

  /** What the app's page remembers, like the chat's width and the last project. Kept here for the same reason as the look. */
  kept(): Record<string, string> {
    try {
      const all = JSON.parse(readFileSync(this.keptFile, "utf8")) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => KEPT_NAME.test(e[0]) && typeof e[1] === "string"));
    } catch {
      return {};
    }
  }

  /** Change some of it; null takes one out. Written in one go, so a save just before the app closes isn't cut off. */
  keepChoices(changes: Record<string, unknown>): { ok: true } {
    const all = this.kept();
    for (const [name, value] of Object.entries(changes)) {
      if (!KEPT_NAME.test(name) || (value !== null && typeof value !== "string")) throw new AppError("The app doesn't keep that.");
      if (value === null) delete all[name];
      else all[name] = value;
    }
    mkdirSync(this.opts.configDir, { recursive: true });
    writeFileSync(this.keptFile, JSON.stringify(all) + "\n");
    return { ok: true };
  }

  /** The newest plan reading for Claude Code and Codex in any project: they sign in once on this computer, so a limit is the same everywhere. */
  async planLimits(): Promise<ReturnType<typeof newestLimits>> {
    let newest: ReturnType<typeof newestLimits> = {};
    for (const p of await this.load()) {
      const { claude, codex } = await new UsageStore(join(p.path, STATE_DIR)).load();
      newest = newestLimits(newest, { ...(claude && { claude }), ...(codex && { codex }) });
    }
    return newest;
  }

  private async save(projects: Project[]): Promise<void> {
    await mkdir(this.opts.configDir, { recursive: true });
    await writeAtomic(this.listFile, JSON.stringify({ projects }, null, 2) + "\n");
  }

  async projects(): Promise<
    Array<
      Project & { exists: boolean; setUp: boolean; noAgents: boolean; needs: OfficeNeed; noHistory: boolean; isApp: boolean; deploys: boolean; running: string | null; stopping: boolean; error: string | null; waiting: Waiting | null; tickets: TicketGlance | null; offices: OfficeGlance[]; keep: string[]; unlisted: { id: string; stopping: boolean } | null; /** The other projects that keep their memory in the same folder. */ shares: string[]; /** Lines about you, and rules from your fixes, that a task here offers, waiting for Keep. */ learned: Learned[]; /** The offices where a ticket's model can be picked. */ picks: string[] }
    >
  > {
    const memories = new Map<string, string>();
    const list = await Promise.all(
      (await this.load()).map(async (p) => {
        const exists = existsSync(p.path);
        const setUp = exists && existsSync(join(p.path, RECIPE_FILE));
        if (setUp) await this.lookOver(p).catch(() => undefined);
        const tickets = setUp ? await this.ticketGlance(p.id, p.path) : null;
        const recipe = setUp ? await loadRecipe(p.path).catch(() => defaultRecipe()) : null;
        if (recipe) memories.set(p.id, new Brain(p.path, recipe.brain).baseDir);
        // Set up with no AI agents yet: the office has only the brain, so the app says to add one.
        const noAgents = !!recipe && hasNoAgents(recipe);
        const keep = recipe?.team ? await this.newlyResting(p, recipe) : [];
        const waits = recipe?.offices.length ? await this.officesWaiting(p, recipe, tickets?.all) : null;
        const offices = (recipe?.offices ?? []).map((o): OfficeGlance => {
          const key = this.slotKey(p.id, o.id);
          const s = this.running.get(key);
          return { id: o.id, name: o.name, needs: officeNeeds(recipe!, o), running: s?.run ?? null, stopping: !!s?.stopping && this.busy.has(key), error: s?.error ?? null, waiting: waits?.get(o.id) ?? null };
        });
        // Work in an office that was removed since: it has no line of its own, but can still be stopped.
        const gone = offices.length ? this.keysOf(p.id).find((k) => this.busy.has(k) && !offices.some((o) => k === this.slotKey(p.id, o.id))) : undefined;
        // With offices, the project's own fields are the main office's.
        const slot = this.shownSlot(p.id);
        const main = offices[0] ?? { running: slot?.run ?? null, stopping: !!slot?.stopping && this.anyBusy(p.id), error: slot?.error ?? null };
        const idle = offices.length ? !this.mainBusy(p.id) : !main.running && !this.anyBusy(p.id);
        return {
          ...p,
          exists,
          keep,
          picks: recipe ? listOffices(recipe).filter((o) => o.flow !== "simple" && !emptyOffice(recipe, o) && picksModel(recipe.offices.length ? recipeForOffice(recipe, o.id) : recipe)).map((o) => o.id) : [],
          isApp: exists && isAppSource(p.path),
          setUp,
          noAgents,
          needs: recipe && officeNeeds(recipe, mainOffice(recipe)),
          noHistory: setUp && !(await this.hasHistory(p.path)),
          deploys: !!recipe?.deploy.command,
          running: main.running,
          stopping: main.stopping,
          error: main.error,
          waiting: !setUp || !idle ? null : waits ? ([...waits.values()].find((w) => w) ?? null) : await this.waitingFor(p.path, tickets?.all),
          offices,
          unlisted: gone ? { id: gone.slice(this.slotKey(p.id, "").length), stopping: this.running.get(gone)!.stopping } : null,
          tickets: tickets ? { waiting: tickets.waiting, open: tickets.open, latest: tickets.latest, stopped: tickets.stopped } : null,
        };
      }),
    );
    const waiting = new AboutYou().all().waiting;
    return list.map((p) => ({ ...p, learned: waiting.filter((l) => (l.rule ? l.rule.path === p.path : l.project === basename(p.path))).map((l) => ({ text: l.text, rule: !!l.rule, ticket: l.rule?.ticket ?? null })), shares: list.filter((o) => o.id !== p.id && memories.has(o.id) && memories.has(p.id) && sameFolder(memories.get(o.id)!, memories.get(p.id)!)).map((o) => o.name) }));
  }

  /** Keep a rule that came from a fix, in the words you left it in: for its project, or for all of them. */
  async keepRule(raw: { text?: unknown; as?: unknown; where?: unknown }): Promise<{ lines: string[] }> {
    const you = new AboutYou(), line = you.all().waiting.find((l) => l.rule && l.text === raw.text);
    if (!line) throw new AppError("That rule isn't waiting any more.", 409);
    const words = typeof raw.as === "string" ? raw.as.replace(/\s+/g, " ").trim() : line.text;
    if (!words) throw new AppError("Write the rule first.");
    if (words.length > MAX_LINE) throw new AppError(`Keep a rule under ${MAX_LINE} characters.`);
    try {
      refuseSecret(words);
      if (raw.where === "every") {
        you.add(words);
        you.settled(line.text);
        return { lines: ["Every project's AI knows it now."] };
      }
    } catch (err) {
      throw new AppError((err as Error).message);
    }
    const p = (await this.load()).find((x) => x.path === line.rule!.path);
    if (!p) throw new AppError("That project isn't in the app any more.", 409);
    if ((await new Brain(p.path, (await loadRecipe(p.path)).brain).rules()) >= MAX_RULES) throw new AppError(`This project has ${MAX_RULES} rules, and every ticket reads them all. Take one out on the Memory page first.`);
    const lines = await this.remember(p.id, words, "rule");
    you.settled(line.text);
    return { lines };
  }

  /** What the team knows about you, in every project, and your say in it. */
  aboutYou(change?: { do?: unknown; text?: unknown }) {
    const you = new AboutYou();
    if (change) {
      const act = change.do, text = String(change.text ?? "");
      if (act !== "keep" && act !== "refuse" && act !== "remove" && act !== "add") throw new AppError("Keep, refuse, remove or add a line.");
      try {
        you[act](text);
      } catch (err) {
        throw new AppError((err as Error).message);
      }
    }
    const { lines, waiting } = you.all();
    return { lines, waiting };
  }

  /** The folder a project gets in an Obsidian vault: one of its own, also next to another project with the same name. */
  private async ownFolderOf(p: Project, taken: string[] = []): Promise<string> {
    const others = await Promise.all((await this.load()).filter((o) => o.id !== p.id).map((o) => loadRecipe(o.path).then((r) => r.brain.folder, () => "")));
    return ownFolder(p.name, [...others, ...taken]);
  }

  /** Gives every project that shares this one's memory folder a copy of its own. The shared folder stays as it is. */
  async splitMemory(id: string): Promise<{ lines: string[] }> {
    const p = await this.project(id);
    const from = new Brain(p.path, (await loadRecipe(p.path)).brain);
    const sharing: { p: Project; recipe: Recipe; runs: Set<string> }[] = [];
    for (const o of await this.load()) {
      const recipe = await loadRecipe(o.path).catch(() => null);
      if (recipe && sameFolder(new Brain(o.path, recipe.brain).baseDir, from.baseDir)) sharing.push({ p: o, recipe, runs: new Set(await new RunStore(o.path).ids()) });
    }
    if (sharing.length < 2) throw new AppError("No other project shares this memory.", 409);
    const busy = sharing.find((s) => this.anyBusy(s.p.id));
    if (busy) throw new AppError(`${busy.p.name} is working. Do this once it's done.`, 409);
    // Every copy is made before any project moves to its own.
    const moves: { p: Project; recipe: Recipe }[] = [];
    for (const s of sharing) {
      const recipe = structuredClone(s.recipe);
      recipe.brain.folder = await this.ownFolderOf(s.p, moves.map((m) => m.recipe.brain.folder));
      const chats = new Set((await new ConversationStore(s.p.path).list()).map((c) => c.id));
      const others = new Set(sharing.filter((o) => o !== s).flatMap((o) => [...o.runs]));
      await copyMemory(from, new Brain(s.p.path, recipe.brain), { runs: s.runs, chats }, others);
      moves.push({ p: s.p, recipe });
    }
    for (const m of moves) {
      const saved = await this.saveRecipe(m.p, m.recipe, "This setup");
      // Work you go back to later writes to the new folder too.
      const store = new RunStore(m.p.path);
      for (const run of await store.list()) {
        if (!sameFolder(new Brain(m.p.path, run.recipe.brain).baseDir, from.baseDir)) continue;
        run.recipe.brain.folder = saved.brain.folder;
        await store.save(run);
      }
      const brain = new Brain(m.p.path, saved.brain);
      await brain.ensure();
      if (saved.brain.agentFiles) await syncAgentFiles(m.p.path, brain);
    }
    return { lines: [`${moves.map((m) => m.p.name).join(" and ")} each have their own memory now. The shared one is still in ${from.baseDir}.`] };
  }

  private withHistory = new Set<string>();
  /** Whether builds get their own branch here: a git project with a commit. Asked until it's true, as it stays so. */
  private async hasHistory(path: string): Promise<boolean> {
    if (!this.withHistory.has(path) && (await hasCommits(path))) this.withHistory.add(path);
    return this.withHistory.has(path);
  }

  /** What the newest run that isn't a ticket's (of one office, when given) waits on you for: a plan to approve, plans to pick from or changes to keep. A push you can make any time isn't counted. */
  private async waitingFor(dir: string, tickets: readonly Ticket[] = [], office?: { id: string; mainId: string }, own = false): Promise<Waiting | null> {
    try {
      const store = new RunStore(dir);
      const last = (await store.list()).find((r) => !(own ? ticketFor : answersFor)(r, tickets) && (!office || (r.office ?? office.mainId) === office.id));
      return last ? await this.runWaiting(last, dir) : null;
    } catch {
      return null;
    }
  }

  private async runWaiting(run: RunState, dir: string): Promise<Waiting | null> {
    const w = await waitingOn(run, dir).catch(() => null);
    return w && w.kind !== "push" ? w : null;
  }

  /**
   * With offices: what the newest run of each office waits on you for, the main office's first. Nothing
   * while that office works, and no changes to keep while the main office or git work uses the checkout.
   */
  private async officesWaiting(p: Project, recipe: Recipe, tickets: readonly Ticket[] = []): Promise<Map<string, Waiting | null>> {
    const mainId = mainOffice(recipe).id;
    const newest = new Map<string, RunState | null>([[mainId, null]]);
    for (const r of await new RunStore(p.path).list().catch(() => [] as RunState[])) {
      const office = r.office ?? mainId;
      // A ticket's run is the ticket's business: it says itself when it waits on you.
      if (!answersFor(r, tickets) && !newest.get(office)) newest.set(office, r);
    }
    const out = new Map<string, Waiting | null>();
    for (const [office, run] of newest) {
      const w = run ? await this.runWaiting(run, p.path) : null;
      const busy = this.busyIn(p.id, { id: office, name: office, hasOffices: true, main: office === mainId });
      out.set(office, busy || (w?.kind === "keep" && this.mainBusy(p.id)) ? null : w);
    }
    return out;
  }

  async addProject(path: string): Promise<Project> {
    if (typeof path !== "string" || !path.trim()) throw new AppError("Choose a project folder.");
    const dir = resolve(path.trim());
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new AppError(`There's no folder at ${dir}.`);
    const root = await repoDirFor(dir);
    const projects = await this.load();
    const found = projects.find((p) => p.path === root);
    if (found) return found;
    const project = { id: createHash("sha256").update(root).digest("hex").slice(0, 12), name: basename(root) || root, path: root };
    projects.push(project);
    await this.save(projects);
    return project;
  }

  async removeProject(id: string): Promise<void> {
    if (this.trials.current()?.project === id) await this.stopTrying(id);
    const projects = await this.load();
    await this.save(projects.filter((p) => p.id !== id));
    await this.testAccounts.remove(id);
    await this.testAccounts.unconfirm(id);
  }

  async project(id: string): Promise<Project> {
    const p = (await this.load()).find((x) => x.id === id);
    if (!p) throw new AppError("That project isn't in the app's list.", 404);
    if (!existsSync(p.path)) throw new AppError(`The folder ${p.path} isn't there any more.`, 404);
    return p;
  }

  /** The Obsidian vault's folder, relative to the project, when the vault sits inside it. */
  private async vaultInside(dir: string): Promise<string[]> {
    try {
      const rel = relative(resolve(dir), new Brain(dir, (await loadRecipe(dir)).brain).vaultDir);
      return rel && !rel.startsWith("..") && !isAbsolute(rel) ? [rel] : [];
    } catch {
      return [];
    }
  }

  /** The office's look for this project: kept with the app's own files, not in the project folder. */
  private designFile(id: string): string {
    return join(this.opts.configDir, "office", `${id}.json`);
  }

  async officeDesign(id: string): Promise<OfficeDesign | null> {
    const p = await this.project(id);
    let design: OfficeDesign;
    try {
      design = cleanOfficeDesign(JSON.parse(await readFile(this.designFile(p.id), "utf8")));
    } catch {
      return null;
    }
    return this.roomsToOffices(p, design).catch(() => design);
  }

  /**
   * Once, for a design made before offices: rooms you made and named, or put agents in, become the company's
   * offices, and the people you put in them work there. The rooms keep their looks, linked to their offices.
   * Nothing happens when the project already lists offices, or the design has no work rooms.
   */
  private async roomsToOffices(p: Project, design: OfficeDesign): Promise<OfficeDesign> {
    const rooms = design.rooms.filter((r) => r.kind === "work" && !r.office);
    if (!rooms.length || !existsSync(join(p.path, RECIPE_FILE))) return design;
    const recipe = await loadRecipe(p.path);
    if (recipe.offices.length) return design;
    const links = officesFromRooms(recipe, rooms, design.main);
    if (!links.length) return design;
    await this.saveRecipe(p, recipe, "Those offices");
    for (const r of design.rooms) {
      const office = links.find((l) => l.room === r.id)?.office;
      if (office) {
        r.office = office;
        r.agents = [];
      }
    }
    // The main office's name and what happens there now live with the company.
    design.main = { ...design.main, name: "", about: "" };
    return this.saveOfficeDesign(p.id, design);
  }

  /** Checks a changed recipe like Save does, then writes it and the brain's Team.md. */
  private async saveRecipe(p: Project, recipe: Recipe, what: string, allow?: unknown): Promise<Recipe> {
    let checked: Recipe, change: ReturnType<typeof checkChange>;
    try {
      // A saved file that can't be read has nothing to compare with.
      const before = await loadRecipe(p.path).catch(() => recipe);
      change = checkChange(before, recipe, yeses(allow), await limitsNow(p.path));
      checked = parseRecipe(recipeToYaml(change.recipe));
      checkModels(checked, what);
    } catch (err) {
      if (err instanceof NeedsYes) throw new AppError(err.message, 409, "ask", err.ask);
      throw new AppError((err as Error).message);
    }
    await saveAllowed(p.path, change.allowed);
    await writeFile(join(p.path, RECIPE_FILE), recipeToYaml(checked));
    await new Brain(p.path, checked.brain).writeTeam(checked).catch(() => undefined);
    return checked;
  }

  /** The company as the office picture shows it: the offices and who works in each. */
  async company(id: string) {
    const p = await this.project(id);
    return companyOf(await loadRecipe(p.path));
  }

  /**
   * A change to the company from the office picture: add an office, rename one or say what it does, remove one,
   * or put a team member in an office. Saved straight away, like the Team page's Save.
   */
  async changeCompany(id: string, office: string | null, action: "add" | "update" | "remove" | "member", raw: unknown) {
    const p = await this.project(id);
    const recipe = await loadRecipe(p.path);
    const b = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const text = (v: unknown) => (typeof v === "string" ? v : undefined);
    let added: string | null = null;
    try {
      if (action === "add") {
        const main = b.main && typeof b.main === "object" ? (b.main as Record<string, unknown>) : {};
        added = addOffice(recipe, { name: text(b.name) ?? "", purpose: text(b.purpose), flow: text(b.flow), main: { name: text(main.name), purpose: text(main.purpose) } }).id;
      } else if (action === "update") updateOffice(recipe, office ?? "", { name: text(b.name), purpose: text(b.purpose), web: typeof b.web === "boolean" ? b.web : undefined });
      else if (action === "remove") removeOffice(recipe, office ?? "");
      else putInOffice(recipe, text(b.name) ?? "", office ?? "");
    } catch (err) {
      if (err instanceof RecipeError) throw new AppError(err.message);
      throw err;
    }
    const saved = await this.saveRecipe(p, recipe, "That change", b.allow);
    return { ...companyOf(saved), added };
  }

  /** The ready-made offices this project lacks, added empty. The main office keeps the name you gave it in the picture. */
  async addFive(id: string, allow?: unknown) {
    const p = await this.project(id);
    const main = (await this.officeDesign(id))?.main;
    const recipe = await loadRecipe(p.path);
    const { added, left } = addStartingOffices(recipe, main && { name: main.name, purpose: main.about });
    if (added.length) await this.saveRecipe(p, recipe, "Those offices", allow);
    const lines = [added.length ? `Added ${listed(added)}. Nobody works there yet.` : "Nothing was added.", ...(left.length ? [`A project holds ${MAX_OFFICES} offices, so ${listed(left)} didn't fit.`] : [])];
    return { ...(await this.settings(id)), lines };
  }

  async saveOfficeDesign(id: string, body: unknown): Promise<OfficeDesign> {
    const p = await this.project(id);
    const design = cleanOfficeDesign(body);
    await mkdir(join(this.opts.configDir, "office"), { recursive: true });
    await writeFile(this.designFile(p.id), JSON.stringify(design, null, 2) + "\n");
    return design;
  }

  async settings(id: string) {
    const p = await this.project(id);
    const recipe = await loadRecipe(p.path);
    const brain = new Brain(p.path, recipe.brain);
    const skills = safeSkills(p.path, this.opts.home);
    const keyReady = (env: string | null) => !env || !!process.env[env]?.trim() || this.keys.has(env);
    const newAgents = newAgentChoices(recipe, keyReady);
    // Model menus cover the agents a new member could run on too, so a DeepSeek member picks a DeepSeek model.
    const withNew = { ...recipe, agents: { ...recipe.agents, ...Object.fromEntries(newAgents.map((a) => [a.id, { ...recipe.agents.claude, ...a.entry, model: a.entry.model }])) } } as Recipe;
    return {
      recipe,
      // No AI agents yet: the office has only the brain until you add one.
      noAgents: hasNoAgents(recipe),
      // The ready-made offices the Team page can add.
      missingOffices: listOffices(recipe).length < MAX_OFFICES ? missingOffices(recipe).map((o) => o.name) : [],
      // Jobs a new agent can start from (a front-end developer and so on), with the skills found here.
      roles: roleChoices(skills),
      // Agents on your providers a new member can run on; saving a member that uses one adds it under agents.
      newAgents,
      fromFile: existsSync(join(p.path, RECIPE_FILE)),
      // The folder this project gets when you pick an Obsidian vault.
      ownFolder: await this.ownFolderOf(p),
      // Where the shared memory is, and whether that folder is already an Obsidian vault.
      brain: { dir: brain.baseDir, vault: brain.vaultDir, obsidian: existsSync(join(brain.vaultDir, ".obsidian")) },
      desks: deskList(recipe),
      teamNotes: recipe.team ? [...teamNotes(recipe, true), ...(recipe.pm?.on ? [...pmProblems(recipe), ...pmBuildNotes(recipe)] : [])] : [],
      // What PM mode can't do with this team; the Settings card shows it while PM mode is ticked.
      pmProblems: recipe.team ? pmProblems(recipe) : [],
      // Who writes the code when the PM is on another AI than the devs; shown the same way.
      pmBuildNotes: recipe.team ? pmBuildNotes(recipe) : [],
      fromAgents: teamFromAgents(recipe),
      // Each office's main agent, whose AI everyone there works on, and the offices that aren't set up that way yet.
      mains: Object.fromEntries(listOffices(recipe).flatMap((o) => { const m = mainMember(recipe, o.id); return m ? [[o.id, { name: m.name, cli: m.cli }]] : []; })),
      limiter: await this.limiter(p, recipe),
      // Connected tools set up for Claude Code here, for best quality. Names and what they run, never their settings.
      mcp: await mcpChoices(p.path, this.opts.home),
      mixed: recipe.team?.members.length ? notOnOneAgent(recipe).map((o) => o.name) : [],
      // What each plan choice sets.
      plans: PLANS,
      // Which of them the settings come to, or null for a mix of your own.
      plan: planOf(recipe),
      // The usage brake as it counts now, also when the file leaves it to the plan.
      ticketBrake: ticketBrake(recipe),
      // Skills on this computer that the agents and members can be given.
      skills,
      // Characters of a skill that go into a prompt. Subagents load theirs whole, so then there's no such limit.
      skillCap: recipe.pm?.on && !recipe.saving?.oneSession ? null : recipe.saving?.on ? LEAN.skillEach : SKILL_BUDGET,
      // Ready-made teams, with the skills found here ticked. Nothing is saved until you press Save.
      presets: { software: presetFor(softwareTeam(skills), onlyAgent(recipe) ?? "claude"), softwareCodex: presetFor(softwareTeam(skills), "codex"), softwareLean: presetFor(softwareTeamLean(skills), onlyAgent(recipe) ?? "claude") },
      models: modelMenus(withNew),
      // Every agent a member or step can run on: Claude, Codex and any the project adds (like ds-pro).
      agentList: agentChoices(recipe),
      // Providers the added agents run on, for "Only DeepSeek" under Which AI does the work.
      providers: providerChoices(recipe),
      onlyAgent: onlyAgent(recipe),
      // Provider keys on this computer: saved or not, never the key itself.
      keys: keyRows(recipe, this.keys),
      // Whole-office presets on one provider, for the Team page's buttons.
      offices: officeProviders(recipe.providers).map((pid) => {
        const o = providerOffice(pid, [], recipe.providers);
        const [pro, flash] = o.fallback as [string, string];
        const p = resolveProvider(pid, recipe.providers)!;
        return {
          id: pid,
          label: p.label,
          strong: o.agents[pro]!.model,
          fast: o.agents[flash]!.model,
          env: p.apiKeyEnv,
          keyReady: !p.apiKeyEnv || !!process.env[p.apiKeyEnv]?.trim() || this.keys.has(p.apiKeyEnv),
          on: onlyAgent(recipe) === pid || recipe.only === pid,
        };
      }),
    };
  }

  /**
   * Where saved provider keys live: ~/.ai-connectors/keys.json, or AI_CONNECTORS_KEYS_FILE. The same
   * place the agents read from, so a key saved here is used on the next step.
   */
  private get keys(): KeyStore {
    return new KeyStore();
  }

  /** Each provider's key: saved in the app, set in the environment, or missing. */
  async keyList(id: string): Promise<{ keys: KeyRow[] }> {
    const p = await this.project(id);
    const recipe = await loadRecipe(p.path);
    return { keys: keyRows(recipe, this.keys) };
  }

  private async keyRowFor(id: string, provider: string): Promise<{ recipe: Recipe; row: KeyRow }> {
    const p = await this.project(id);
    const recipe = await loadRecipe(p.path);
    const row = keyRows(recipe, this.keys).find((r) => r.id === provider);
    if (!row) throw new AppError(`There's no provider called "${provider}" that takes a key.`, 404);
    return { recipe, row };
  }

  /**
   * Save a provider's key on this computer, outside every project. The answer says whether it's saved,
   * never what it is.
   */
  async saveKey(id: string, provider: string, raw: unknown): Promise<{ keys: KeyRow[]; message: string }> {
    const { recipe, row } = await this.keyRowFor(id, provider);
    if (typeof raw !== "string") throw new AppError("Paste the key first.");
    try {
      this.keys.set(row.env, raw);
    } catch (err) {
      if (err instanceof KeyError) throw new AppError(err.message);
      throw new AppError("The key couldn't be saved on this computer.", 500);
    }
    const message = row.fromEnv
      ? `Saved your ${row.label} key. ${row.env} is also set on this computer, and that one is used while it's set.`
      : `Saved your ${row.label} key on this computer. Every project here can use it.`;
    return { keys: keyRows(recipe, this.keys), message };
  }

  async removeKey(id: string, provider: string): Promise<{ keys: KeyRow[]; message: string }> {
    const { recipe, row } = await this.keyRowFor(id, provider);
    const had = this.keys.remove(row.env);
    const message = had ? `Removed the ${row.label} key saved in the app.` : `No ${row.label} key was saved in the app.`;
    return { keys: keyRows(recipe, this.keys), message: row.fromEnv ? `${message} ${row.env} is still set on this computer.` : message };
  }

  /** The whole office on one provider, like `ai-connectors team preset deepseek`. Saved straight away. */
  async office(id: string, raw: unknown, allow?: unknown) {
    const p = await this.project(id);
    const current = await loadRecipe(p.path);
    const pick = typeof raw === "string" ? officeProviders(current.providers).find((k) => k === raw.toLowerCase()) : undefined;
    if (!pick) throw new AppError(`Pick a provider that can run the whole office: ${officeProviders(current.providers).join(", ")}.`);
    let lines: string[];
    try {
      lines = applyProviderOffice(current, pick, safeSkills(p.path, this.opts.home)).lines;
    } catch (err) {
      throw new AppError((err as Error).message);
    }
    await this.saveRecipe(p, current, "That team", allow);
    const settings = await this.settings(id);
    const row = settings.keys.find((k) => k.id === pick);
    if (row && !row.saved && !row.fromEnv) lines.push(`Add your ${row.label} key in Settings, under Your AIs, before you send a task.`);
    return { ...settings, lines };
  }

  /** What pressing Pro or Max would change, to look over first. It saves nothing: Save sends the recipe back. */
  async planPress(id: string, plan: unknown, team?: unknown): Promise<{ recipe: Recipe; changes: string[] }> {
    const p = await this.project(id);
    if (plan !== "pro" && plan !== "max") throw new AppError("Pick pro or max.");
    const recipe = await loadRecipe(p.path);
    // The low-usage team is Pro with its own team in place of yours.
    return pressPlan(plan === "pro" && team === "low-usage" ? { ...recipe, team: null } : recipe, plan, safeSkills(p.path, this.opts.home));
  }

  /** Use one AI only ("claude" or "codex"), or both again (null). Team members move with the closest model. */
  async only(id: string, raw: unknown, allow?: unknown) {
    const p = await this.project(id);
    const current = await loadRecipe(p.path);
    // claude, codex, null for both, or a provider or agent the project adds, like deepseek.
    const extra = [...providerChoices(current).map((c) => c.id), ...Object.keys(current.agents)];
    const pick = raw === null ? null : typeof raw === "string" ? (["claude", "codex", ...extra].find((k) => k === raw) ?? undefined) : undefined;
    if (pick === undefined) throw new AppError(`Pick claude, codex${extra.length ? `, ${[...new Set(extra)].filter((k) => k !== "claude" && k !== "codex").join(", ")}` : ""}, or null for both.`);
    let change: ReturnType<typeof setOnly>;
    try {
      change = setOnly(current, pick);
    } catch (err) {
      throw new AppError((err as Error).message);
    }
    const { recipe, moved } = change;
    await this.saveRecipe(p, recipe, "That choice", allow);
    return { ...(await this.settings(id)), moved, onlyNote: pick ? soloNote(pick) : null };
  }

  /** Check a whole recipe from the settings screens and write it to ai-connectors.yaml. */
  async saveSettings(id: string, raw: unknown, allow?: unknown) {
    const p = await this.project(id);
    // Saving looks at which AI each office is on, so an office may leave the only one there was.
    const only = raw && typeof raw === "object" ? (raw as { only?: string | null }).only : null;
    const parsed = Recipe.safeParse(only ? { ...(raw as object), only: null } : raw);
    if (parsed.success && only) parsed.data.only = only;
    if (!parsed.success) {
      throw new AppError(parsed.error.issues.map((i) => `${i.path.join(".") || "settings"}: ${i.message}`).join("\n"));
    }
    await this.saveRecipe(p, parsed.data, "This setup", allow);
    return this.settings(id);
  }

  /** Every office on one main agent: its workers move to the project manager's AI, once you've seen who moves. */
  async oneAgent(id: string, allow?: unknown) {
    const p = await this.project(id);
    const { recipe, lines } = oneAgentEach(await loadRecipe(p.path));
    if (!yeses(allow).includes("one-agent")) {
      const ask: Ask = { id: "one-agent", title: "Put each office on one main agent?", text: "The project manager runs the office, and the others work for it on the same AI. This changes:", points: lines, tick: null, yes: "Change it", no: "Leave it as it is" };
      throw new AppError(ask.title, 409, "ask", ask);
    }
    await this.saveRecipe(p, recipe, "That change", allow);
    return this.settings(id);
  }

  /** Tick a connected tool for best quality as the page showed it, or take its tick away. */
  async tickTool(id: string, body: { name?: unknown; hash?: unknown; on?: unknown }) {
    const p = await this.project(id);
    const ok = await tickMcp(p.path, String(body.name), String(body.hash), body.on === true, this.opts.home);
    if (!ok) throw new AppError("That tool's settings changed since you looked. Look at it again, then tick it.", 409);
    return this.settings(id);
  }

  /** Who rests in a project from before the limiter, by worker and office, until you say once whether they keep working. */
  private async newlyResting(p: Project, recipe: Recipe): Promise<string[]> {
    const allowed = await loadAllowed(p.path);
    if (allowed.asked) return [];
    const { resting, offices } = atWork(recipe, { allowed, claude: await claudeSays() });
    return [...resting.filter((r) => !offices.includes(r.office)).map((r) => r.name), ...offices.map((id) => `the ${findOffice(recipe, id)?.name ?? id} office`)];
  }

  /** Who works on this plan, what you allowed, and what the app has to ask about it, for Settings and the Team page. */
  private async limiter(p: Project, recipe: Recipe) {
    const now = await limitsNow(p.path);
    const { allowed, claude } = now;
    const work = atWork(recipe, now);
    const name = (oid: string) => findOffice(recipe, oid)?.name ?? oid;
    const offices = listOffices(recipe).filter((o) => { const m = mainMember(recipe, o.id); return m && limits(recipe, m.cli, now); });
    return {
      on: recipe.team?.members.length ? offices.length > 0 : limits(recipe, onlyAgent(recipe) ?? "claude", now),
      resting: work.resting.filter((r) => !work.offices.includes(r.office)).map((r) => r.name),
      offices: work.offices.map((oid) => ({ id: oid, name: name(oid) })),
      allowed: { workers: allowed.workers, offices: allowed.offices.map((oid) => ({ id: oid, name: name(oid) })), together: allowed.together },
      two: offices.length - work.offices.length > 1,
      clash: planClash(recipe, now),
      plan: claude.plan,
    };
  }

  /** A change to who may work on this plan. More work needs your yes to its warning first. */
  async changeLimiter(id: string, change: unknown, allow?: unknown) {
    const p = await this.project(id);
    const recipe = await loadRecipe(p.path);
    let next: ReturnType<typeof changeAllowed>;
    try {
      next = changeAllowed(recipe, String(change), yeses(allow), await limitsNow(p.path));
    } catch (err) {
      if (err instanceof NeedsYes) throw new AppError(err.message, 409, "ask", err.ask);
      throw new AppError((err as Error).message);
    }
    await saveAllowed(p.path, next.allowed);
    if (recipeToYaml(next.recipe) !== recipeToYaml(recipe)) await writeFile(join(p.path, RECIPE_FILE), recipeToYaml(next.recipe));
    await this.atWork(p, next.recipe);
    // An office that may work now has its line looked at.
    void this.pumpTickets(p.id).catch(() => undefined);
    return this.settings(id);
  }

  async setUp(id: string): Promise<string[]> {
    const p = await this.project(id);
    const lines: string[] = [];
    await initCommand(p.path, { check: this.adaptersFor(defaultRecipe()) }, (l) => lines.push(l));
    return lines;
  }

  async memory(id: string) {
    const p = await this.project(id);
    const recipe = await loadRecipe(p.path);
    const brain = new Brain(p.path, recipe.brain);
    await brain.ensure();
    const dir = join(brain.baseDir, "Memory");
    const names = (await readdir(dir)).filter((f) => MEMORY_FILE.test(f)).sort();
    const files = await Promise.all(names.map(async (name) => ({ name, text: await readFile(join(dir, name), "utf8") })));
    return {
      folder: dir,
      agentFiles: recipe.brain.agentFiles,
      files: files.map((f) => ({ ...f, lines: countLines(f.text) })),
      // Pairs with a rule in them are settled on the rules card.
      disagree: (await brain.disagreements()).filter((d) => ![d.yes.file, d.no.file].includes(CONVENTIONS_FILE)).map(describeDisagreement),
      history: await brain.history(30),
      size: await brain.memorySize(),
      // What every AI gets of the code, before it looks at any.
      map: await projectMap(p.path).catch(() => ""),
    };
  }

  async searchMemory(id: string, query: string) {
    if (typeof query !== "string" || !query.trim()) throw new AppError("Type something to look for.");
    const p = await this.project(id);
    const recipe = await loadRecipe(p.path);
    return new Brain(p.path, recipe.brain).search(query.slice(0, 200), 40);
  }

  async undoMemory(id: string, change: number): Promise<string[]> {
    if (!Number.isInteger(change) || change < 1) throw new AppError("Pick a change to undo.");
    const p = await this.project(id);
    const recipe = await loadRecipe(p.path);
    const brain = new Brain(p.path, recipe.brain);
    let done;
    try {
      done = await brain.undo(change, "you");
    } catch (err) {
      throw new AppError((err as Error).message);
    }
    const lines = [`${done.what}.`];
    if (recipe.brain.agentFiles) {
      const { changed } = await syncAgentFiles(p.path, brain);
      if (changed.length) lines.push(`Copied the shared memory into ${changed.join(" and ")}.`);
    }
    return lines;
  }

  async saveMemoryFile(id: string, name: string, text: string, base: string | null = null): Promise<{ lines: string[]; text: string }> {
    if (!MEMORY_FILE.test(name)) throw new AppError("A memory note's name can use letters, numbers, spaces, dots, dashes and underscores, and must end in .md.");
    if (typeof text !== "string" || text.length > MAX_NOTE) throw new AppError("That note is too long.");
    const p = await this.project(id);
    const recipe = await loadRecipe(p.path);
    const brain = new Brain(p.path, recipe.brain);
    await brain.ensure();
    const done = await brain.saveMemoryEdit(name, text, base);
    if (!done.change) return { lines: [`${name} hasn't changed.`], text: done.text };
    const lines = [`Saved ${name}.`];
    if (done.added) lines.push(`Kept ${done.added} ${done.added === 1 ? "line" : "lines"} added while you were editing.`);
    if (recipe.brain.agentFiles) {
      const { changed } = await syncAgentFiles(p.path, brain);
      if (changed.length) lines.push(`Copied the shared memory into ${changed.join(" and ")}.`);
    }
    return { lines, text: done.text };
  }

  async remember(id: string, text: string, kind: "lesson" | "rule"): Promise<string[]> {
    if (typeof text !== "string" || !text.trim()) throw new AppError("Write the line to remember.");
    const p = await this.project(id);
    const lines: string[] = [];
    await memoryCommand(p.path, "add", [text], { rule: kind === "rule", from: "you" }, (l) => lines.push(l)).catch((err: Error) => {
      throw err instanceof RecipeError ? new AppError(err.message) : err;
    });
    return lines;
  }

  /** Runs the checks. With live, each agent also gets two tiny real prompts (uses a little of each plan). */
  async checks(id: string, live = false): Promise<{ ok: boolean; lines: string[] }> {
    const p = await this.project(id);
    const lines: string[] = [];
    const recipe = await loadRecipe(p.path).catch(() => null);
    const ok = await doctorCommand(p.path, (l) => lines.push(l), recipe ? this.adaptersFor(recipe) : undefined, { live });
    return { ok, lines };
  }

  /** The project finder: the places to start from, and the folders inside one folder. */
  async folders(path?: string | null): Promise<{ places: FolderPlace[]; listing: FolderListing | null }> {
    const opts = { home: this.opts.home, platform: this.opts.platform };
    const places = folderPlaces(opts);
    if (!path) return { places, listing: null };
    try {
      return { places, listing: await listFolder(path) };
    } catch (err) {
      if (err instanceof FolderError) throw new AppError(err.message, 404);
      throw err;
    }
  }

  /** Folders under the home folder whose name contains the words typed. */
  async findFolders(query: string): Promise<{ folders: FolderEntry[] }> {
    if (query.trim().length > 200) throw new AppError("That search is too long.");
    return { folders: await searchFolders(query, { home: this.opts.home }) };
  }

  /**
   * The first-run check: Claude Code, Codex and git, each with how to install it if missing.
   * Asking again on Windows first picks up tools installed since the app opened.
   */
  /** The tools the last check found, so a run that needs a missing one can say so before it starts. */
  private toolsSeen: Set<string> | null = null;
  private signedOut = new Set<string>();

  async tools(again = false, forget = again): Promise<{ ok: boolean; platform: NodeJS.Platform; tools: ToolStatus[]; alone: AgentName | null }> {
    const exec = this.opts.exec ?? execFileCapture;
    const platform = this.opts.platform ?? process.platform;
    // Signed in again from a terminal, maybe: a press on Check again takes the program's word for it.
    if (forget) this.refused.clear();
    if (again && platform === "win32") {
      const path = await freshWindowsPath(exec, process.env.PATH ?? process.env.Path ?? "");
      if (path) process.env.PATH = path;
    }
    // Where both makers' installers put it on macOS and Linux, which an app opened from the Dock may not have on its PATH.
    const own = join(this.opts.home ?? homedir(), ".local", "bin");
    if (process.platform !== "win32" && platform !== "win32" && !(process.env.PATH ?? "").split(":").includes(own) && existsSync(own)) process.env.PATH = [process.env.PATH, own].filter(Boolean).join(":");
    if (again) void claudeSays(true);
    const tools = await findTools({ adapters: this.adaptersFor(defaultRecipe()), exec, platform });
    // The program can't see that its sign-in was ended from another place: only a refused step shows it.
    for (const t of tools) if (t.signIn?.state === "in" && this.refused.has(t.name as Connectable)) t.signIn.state = "ended";
    // One AI is enough: with only Claude Code (or only Codex), the other one becomes optional.
    const claude = tools.find((t) => t.name === "claude")!;
    const codex = tools.find((t) => t.name === "codex")!;
    const alone: AgentName | null = claude.ok && !codex.ok ? "claude" : codex.ok && !claude.ok ? "codex" : null;
    if (alone) {
      const other = alone === "claude" ? codex : claude;
      other.required = false;
      other.optional = `Optional. Without it, ai-connectors uses only ${alone === "claude" ? "Claude" : "Codex"}: it plans, builds and checks its own work.`;
    }
    this.signedOut = new Set(tools.filter((t) => t.signIn?.state === "out" || t.signIn?.state === "ended").map((t) => t.name));
    this.toolsSeen = new Set(tools.filter((t) => t.ok).map((t) => t.name));
    return { ok: claude.ok || codex.ok, platform, tools, alone };
  }

  /** The version that's running, from package.json. */
  version(): string {
    try {
      return (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: string }).version ?? "0.0.0";
    } catch {
      return "0.0.0";
    }
  }

  /** Whether a newer release is out, looked up at most once a day. */
  update(fetchFn?: typeof fetch): Promise<UpdateInfo> {
    return checkForUpdate(this.version(), fetchFn ? { fetch: fetchFn } : {});
  }

  /** A report to paste into an issue: versions, this computer, the tools found and the newest problems. Keys are blanked out. */
  async report(): Promise<{ text: string; file: string }> {
    const version = this.version();
    const found = await this.tools().catch(() => null);
    const tools = found ? found.tools.map((t) => `${t.label}: ${t.ok ? t.version ?? "found" : `not ready (${t.problem ?? "missing"})`}`) : [];
    return { text: problemReport({ version, electron: process.versions.electron, tools }), file: logFile() };
  }

  /** Stop before a run that needs an AI the last check didn't find, and say how to go on. */
  private needTools(recipe: Recipe): void {
    if (!this.toolsSeen) return;
    const missing = toolsNeeded(recipe).filter((t) => !this.toolsSeen!.has(t));
    if (!missing.length) return;
    const names = missing.map((t) => (t === "claude" ? "Claude Code" : "Codex"));
    const have = AGENTS.find((a) => this.toolsSeen!.has(a));
    // Switching to only Claude or only Codex helps a project on the two built-in AIs, not one on a provider.
    const onProvider = agentsUsed(recipe).some((a) => agentInfo(a).provider);
    throw new AppError(
      `This project uses ${names.join(" and ")}, which ${missing.length > 1 ? "aren't" : "isn't"} on this computer.` +
        (have && missing.length === 1 && !onProvider ? ` In Settings, under Which AI does the work, pick Only ${have === "claude" ? "Claude" : "Codex"}, or install ${names[0]} and press Check again.` : " Install it, then press Check again."),
      409,
    );
  }

  adaptersFor(recipe: Recipe): Adapters {
    const all = this.opts.adapters ? this.opts.adapters(recipe) : makeAdapters(recipe);
    for (const a of Object.values(all)) this.watchSignIn(a);
    return all;
  }

  /** AIs whose sign-in the last step was refused for. */
  private refused = new Set<Connectable>();
  private watched = new WeakSet<AgentAdapter>();

  private watchSignIn(a: AgentAdapter): void {
    if (!a.program || this.watched.has(a)) return;
    this.watched.add(a);
    const run = a.run.bind(a);
    a.run = async (req) => {
      const o = await run(req);
      const out = o.kind === "error" ? signedOutOf(o.message) : null;
      if (out) this.refused.add(out);
      else if (o.kind === "ok" && (a.type === "claude" || a.type === "codex")) this.refused.delete(a.type);
      return o;
    };
  }

  private link: Connect | null = null;

  private get connector(): Connect {
    return (this.link ??= new Connect({
      dir: join(this.opts.configDir, "sign-in"),
      exec: this.opts.exec ?? execFileCapture,
      ...(this.opts.platform ? { platform: this.opts.platform } : {}),
      program: (ai) => (ai === "github" ? ghProgram() : (this.adaptersFor(defaultRecipe())[ai].program ?? ai)),
      onConnected: (ai) => {
        if (ai !== "github") this.refused.delete(ai);
        // Another account can be on another plan.
        if (ai === "claude") void claudeSays(true);
      },
      afterInstall: async (ai) => {
        const { tools } = await this.tools(true, false);
        return ai === "github" ? (await account(this.opts.exec ?? execFileCapture)).here : tools.some((t) => t.name === ai && t.ok);
      },
    }));
  }

  /** The sign-ins and installs under way, and the ones that failed. */
  connecting(): Record<Connectable, ConnectJob | null> {
    return this.connector.jobs();
  }

  /** A press on Connect, Install or Cancel. It names an AI and an act; which command that is stays in the app. */
  async connect(body: Record<string, unknown>): Promise<Record<Connectable, ConnectJob | null>> {
    const ai: Program | undefined = body.ai === "github" ? "github" : CONNECTABLE.find((a) => a === body.ai);
    if (!ai) throw new AppError("Pick Claude Code or Codex.");
    const act = body.do;
    try {
      if (act === "cancel") this.connector.cancel(ai);
      else if (act === "sign-in" || act === "window") {
        if (ai !== "github") await this.notWorking(ai);
        this.connector.signIn(ai, (ai === "github" ? "own" : body.way === undefined ? "plan" : String(body.way)) as Way, act === "window");
      } else if (act === "install") this.connector.install(ai);
      else throw new AppError("That isn't something to do with a sign-in.");
    } catch (err) {
      throw err instanceof ConnectError ? new AppError(err.message, 409) : err;
    }
    return this.connecting();
  }

  /** Another account in the middle of a ticket would end or bill it wrongly. */
  private async notWorking(ai: Connectable): Promise<void> {
    const ids = new Set([...this.busy.keys()].map((k) => k.split("\u0000")[0]!));
    for (const id of ids) {
      const recipe = await this.project(id).then((p) => loadRecipe(p.path)).catch(() => null);
      if (!recipe || toolsNeeded(recipe).includes(ai)) throw new AppError(`${ai === "claude" ? "Claude Code" : "Codex"} is working on a ticket. Wait for it, or stop it first.`, 409);
    }
  }

  /** Start a task in the background. Answers with the run id as soon as the run exists. */
  async start(id: string, opts: StartOptions): Promise<{ run: string }> {
    const task = typeof opts.task === "string" ? opts.task.trim() : "";
    if (!task) throw new AppError("Say what you want done.");
    if (task.length > MAX_TASK) throw new AppError(`Keep the task under ${MAX_TASK} characters.`);
    const p = await this.project(id);
    const plain = "A task is already running in this project. Wait for it to finish first.";
    if (this.anyBusy(id) && !(await this.listsOffices(p))) throw new AppError(plain, 409);
    let recipe: Recipe;
    let where: OfficeRef;
    try {
      recipe = await this.forWork(p, opts.office);
      where = this.officeIn(recipe, opts.office);
    } catch (err) {
      throw new AppError((err as Error).message);
    }
    if (this.busyIn(id, where)) throw this.busyError(id, where, plain);
    try {
      // Plan with only the office's members, and say so now if there is no such office.
      if (opts.office || recipe.offices.length) {
        recipe = recipeForOffice(recipe, opts.office);
        checkOfficeReady(recipe);
      }
      recipe.approvePlan ??= true;
      // With token saving, a small task runs as a quick ask unless you ask for the full run.
      const quick = !!opts.quick || (!opts.full && quickByDefault(task, recipe));
      applyQuick(recipe, { quick, by: quick ? opts.by : undefined, review: quick ? opts.review : undefined, here: quick ? opts.here : undefined }, task);
      // Someone for every step, before the run starts in the background.
      readyToRun(recipe);
    } catch (err) {
      throw new AppError((err as Error).message);
    }
    this.needTools(recipe);
    return this.launch(id, where, (onEvent, signal) => this.begin(new Runner({ repoDir: p.path, home: this.opts.home, others: (r: string) => this.othersAt(p, r), ...this.pagesOf(p), adapters: this.adaptersFor(recipe), onEvent, signal }), p.path, task, recipe, opts.office));
  }

  /** Start a run: in the office's own copy of the recipe when the project has offices, as before when it has none. */
  private begin(runner: Runner, repoDir: string, task: string, recipe: Recipe, office?: string | null, ticket?: { pm: PmStart | null; points: string[]; stack?: { ticket: string; commit: string }; outside?: boolean }): Promise<RunState> {
    const extra = ticket ? { ...ticket, ticket: true } : {};
    return office || recipe.offices.length ? startInOffice(runner, repoDir, task, recipe, office, extra) : runner.start(task, recipe, extra);
  }

  /** Pick up a paused, failed or stopped run. */
  async resume(id: string, run?: string, extraRounds?: number, pick?: number): Promise<{ run: string }> {
    const p = await this.project(id);
    if (this.anyBusy(id) && !(await this.listsOffices(p))) throw new AppError("A task is already running in this project.", 409);
    const store = new RunStore(p.path);
    // A run another office is working on right now isn't one to pick up.
    const live = new Set(this.keysOf(id).map((k) => this.running.get(k)?.run).filter((r): r is string => !!r));
    const tickets = run ? [] : await new TicketStore(p.path).list();
    const target = run ?? (await store.list()).find((r) => r.status !== "done" && !live.has(r.id) && mayGoOn(r, tickets))?.id;
    if (!target) throw new AppError("There's nothing to pick up.");
    const saved = await store.load(target).catch(() => null);
    if (!saved) throw new AppError("That run isn't in this project.", 404);
    if (pick !== undefined && (!saved.plans || pick < 1 || pick > saved.plans.length)) throw new AppError("That plan isn't one of the ones waiting.");
    const where = await this.officeOfRun(p, saved);
    if (this.busyIn(id, where)) throw this.busyError(id, where, "A task is already running in this project.");
    return this.launch(id, where, (onEvent, signal) =>
      new Runner({ repoDir: p.path, home: this.opts.home, others: (r: string) => this.othersAt(p, r), ...this.pagesOf(p), awayStopAt: this.awayStopAt(id), adapters: this.adaptersFor(saved.recipe), onEvent, signal }).resume(target, { extraRounds, pick }),
    );
  }

  /**
   * Answer a plan that's waiting: approve it, or send it back with what to change. When the plan came from
   * a chat message, the answer goes through the same conversation, so the reply lands there.
   */
  async approve(id: string, run: string, feedback?: string | null): Promise<{ run: string; conversation: string | null }> {
    const text = typeof feedback === "string" ? feedback.trim() : "";
    if (text.length > MAX_TASK) throw new AppError(`Keep it under ${MAX_TASK} characters.`);
    const p = await this.project(id);
    if (this.anyBusy(id) && !(await this.listsOffices(p))) throw new AppError("A task is already running in this project.", 409);
    const saved = await this.loadRun(p, run);
    const where = await this.officeOfRun(p, saved);
    if (this.busyIn(id, where)) throw this.busyError(id, where, "A task is already running in this project.");
    if (saved.status !== "paused" || !saved.approval) throw new AppError("That run isn't waiting for a plan to be approved.", 409);
    const conversation = await this.conversationFor(p, run);
    if (conversation) {
      // The run goes on in its own office's slot, not the main office's.
      const res = await this.chat(id, text || "Approved. Go ahead and make the changes.", conversation, where.hasOffices ? where.id : null);
      return { run: res.run ?? run, conversation: res.conversation };
    }
    const res = await this.launch(id, where, (onEvent, signal) =>
      new Runner({ repoDir: p.path, home: this.opts.home, others: (r: string) => this.othersAt(p, r), ...this.pagesOf(p), awayStopAt: this.awayStopAt(id), adapters: this.adaptersFor(saved.recipe), onEvent, signal }).resume(run, text ? { feedback: text } : { approve: true }),
    );
    return { run: res.run, conversation: null };
  }

  /** What is being tried in this project, or last failed to start here. */
  trial(id: string): Trial | null {
    const t = this.trials.current();
    return t?.project === id ? t : null;
  }

  /**
   * Try a finished run's changes before you keep them: start its version of your app, and open its page in your
   * browser. Answers with what it needs from you first, if anything; then it goes on in the background.
   */
  async tryIt(id: string, raw: unknown): Promise<{ trial: Trial | null; ask: TryAsk | null }> {
    const body = (raw ?? {}) as { run?: unknown; ok?: unknown; start?: unknown; url?: unknown; change?: unknown; skip?: unknown; steps?: unknown };
    const p = await this.project(id);
    const saved = await this.loadRun(p, body.run as string);
    if (saved.status !== "done" || !saved.worktree || saved.changes || !existsSync(saved.worktree.path)) throw new AppError("That run has no finished changes to try.", 409);
    const copy = saved.worktree.path;
    // Your .env files go only into a copy this app made itself, whatever the run's file says.
    if (resolve(dirname(copy)) !== resolve(p.path, STATE_DIR, "worktrees")) throw new AppError("That run has no copy of its own to try.", 409);
    const ticket = ticketFor(saved, await new TicketStore(p.path).list());
    const { qa } = await loadRecipe(p.path).catch(() => defaultRecipe());
    const notes = await this.trials.notes();
    const set: StartWith | null = qa?.start && qa.url ? { start: qa.start, url: qa.url } : null;
    let use = set ?? notes.start[id] ?? null;
    let told: StartWith | null = null;
    if (!set && typeof body.start === "string" && typeof body.url === "string") {
      const start = body.start.replace(/\s*\n\s*/g, " ").trim(), url = LocalUrl.safeParse(body.url);
      if (!start || start.length > MAX_TASK) throw new AppError("Say which command starts your app.");
      if (!url.success) throw new AppError("Give the page's address on this computer, like http://localhost:3000.");
      use = told = { start, url: url.data };
    }
    const install = body.skip === true ? null : missingToStart(p.path, copy);
    const first = !notes.agreed.includes(id) && body.ok !== true;
    if (first || !use || body.change === true || (install && !sameSteps(body.steps, install.steps))) {
      const shown = use ?? suggestStart(p.path) ?? { start: "", url: "" };
      return { trial: this.trial(id), ask: { first: !notes.agreed.includes(id), ...(await envFiles(p.path, copy)), ...shown, fromSettings: !!set, install } };
    }
    if (!notes.agreed.includes(id) || told) await this.trials.agree(id, told);
    // Looked at last, with nothing awaited before it starts, so a Keep or an AI that began meanwhile is seen.
    if (this.held.has(id)) throw new BusyError("Wait for the work on your project folder to finish first.");
    if (ticket) this.refuseTaken(id, ticket.id);
    if (this.keysOf(id).some((k) => this.busy.has(k) && [this.running.get(k)!].some((s) => s.run === saved.id || s.about?.run === saved.id || (!!ticket && s.ticket === ticket.id)))) throw new AppError("The team is working on these changes. Try them once it finishes.", 409);
    const run = (at: string) => this.installAll(at, install!.steps);
    try {
      this.trials.begin({
        ...use, project: id, run: saved.id, ticket: ticket?.id ?? null, repo: p.path, copy,
        ...(install ? { install: () => (install.where === "copy" ? run(copy) : this.withCheckout(id, () => run(p.path))) } : {}),
      });
    } catch (err) {
      throw new AppError((err as Error).message, 409);
    }
    return { trial: this.trial(id), ask: null };
  }

  /** Stop what is being tried in this project. */
  async stopTrying(id: string): Promise<{ trial: Trial | null; ask: null }> {
    if (this.trial(id)?.state === "installing") throw new AppError("The packages are being installed. Wait for that to finish first.", 409);
    if (this.trial(id)) await this.trials.end().catch(tryProblem);
    return { trial: this.trial(id), ask: null };
  }

  /** Before anything else happens to a run's copy: stop trying it, with your .env files out of it again. */
  private async endTrial(saved: RunState, wait = false): Promise<void> {
    if (!saved.worktree) return;
    const t = this.trials.current();
    if (t?.run === saved.id && t.state === "installing" && !wait) throw new AppError("Its packages are being installed. Wait for that to finish first.", 409);
    await this.trials.end({ run: saved.id, copy: saved.worktree.path }).catch(tryProblem);
  }

  /** What a run needs to have its pages pictured, where the app can. */
  private pagesOf(p: Project): Pick<RunnerOptions, "pages" | "browse" | "previewData" | "sketches"> {
    return {
      ...(this.opts.takePictures ? { pages: (state: RunState, asked: string[], stopped: () => boolean) => this.takePages(p, state, asked, stopped), previewData: (state: RunState, text: string) => this.keepPreviewData(p, state, text), sketches: (state: RunState, pages: string[]) => this.drawSketches(p, state, pages) } : {}),
      ...(this.opts.openHands ? { browse: (...a: Parameters<Browse>) => this.browse(p, ...a) } : {}),
    };
  }

  /** Where this app itself answers, so no page of yours can reach it. */
  ownPort = 0;

  /** How the app can start a ticket's version by itself, or why it can't. */
  private async startable(p: Project, state: RunState): Promise<{ use: StartWith; copy: string } | string> {
    const copy = state.worktree!.path;
    if (resolve(dirname(copy)) !== resolve(p.path, STATE_DIR, "worktrees")) return "this ticket has no copy of its own.";
    const { qa } = await loadRecipe(p.path).catch(() => defaultRecipe());
    const notes = await this.trials.notes();
    const use: StartWith | null = qa.start && qa.url ? { start: qa.start, url: qa.url } : (notes.start[p.id] ?? null);
    if (!use || !notes.agreed.includes(p.id)) return "press Try it once in this project to turn this on.";
    if (missingToStart(p.path, copy)) return "packages are missing. Try it can install them.";
    if ((await probe(use.url, 1500)) !== null) return `something is running at ${use.url} already, probably your own copy.`;
    return { use, copy };
  }

  /** You said this project uses test data, and this ticket's version doesn't bring other settings of its own. */
  private async onTestData(p: Project, state: RunState): Promise<boolean> {
    return (await this.testAccounts.isTestData(p.id, p.path)) && sameEnv(p.path, state.worktree!.path, (await envFiles(p.path, state.worktree!.path)).files);
  }

  /** The test accounts, and which projects use test data. */
  private get testAccounts(): TestAccounts {
    return new TestAccounts(this.opts.configDir);
  }

  /**
   * Let QA use a ticket's version of your app: started like for its pictures, in a window that signs in by itself. QA
   * presses and types only where you said the data is test data. Elsewhere it opens pages nobody has to sign in for.
   */
  private async browse(p: Project, state: RunState, o: Parameters<Browse>[1], work: (b: Browsing) => Promise<void>): Promise<BrowserTest> {
    const at = new Date().toISOString();
    const before = o.only ? (state.qa?.browser?.points ?? []) : [];
    const none = (note: string): BrowserTest => ({ ...notTested(note, at), points: before });
    const ready = await this.startable(p, state);
    if (typeof ready === "string") return none(`Not tested in a browser: ${ready}`);
    const { use, copy } = ready;
    const testData = await this.onTestData(p, state);
    const account = testData ? await this.testAccounts.get(p.id) : null;
    const mode = testData ? "use" : "look";
    const seen = state.qa?.pages?.pages ?? [];
    // Nothing for QA to see, so no tokens go to finding that out.
    if (!testData && seen.length && seen.every((x) => x.login || x.behind)) return none("Not tested in a browser: its pages are behind your login, and QA goes there only once you say in Settings that this project uses test data.");
    const ticket = ticketFor(state, await new TicketStore(p.path).list());
    const texts = state.writeUp?.doneWhen.length ? state.writeUp.doneWhen : (ticket?.acceptance ?? []);
    const title = state.writeUp?.title || ticket?.title || commitSubject(state.task);
    const points: TestPoint[] = o.only
      ? before.map((x, i) => (o.only!.includes(i) ? { ...x } : x))
      : (texts.length ? texts : [title]).map((text) => ({ text, went: "not reached", saw: "", steps: "" }));
    const folder = this.picturesOf(p, state.id);
    await mkdir(folder, { recursive: true });
    try {
      const inUse = await portsInUse();
      return await this.trials.during({ ...use, project: p.id, run: state.id, repo: p.path, copy, stopped: o.stopped }, async (live) => {
        const hands = await this.opts.openHands!({ base: use.url, mode, own: [this.ownPort], before: inUse, account, hide: live.hide });
        try {
          const session = new TestSession(hands, points, { mode, canLook: o.canLook, limit: o.limit, only: o.only, gone: live.over, file: (n) => join(folder, `t${n}.png`) });
          const server = await serveTools(session);
          try {
            await work({ session, tools: server.tools, mode, title, signedIn: hands.signedIn, loginFailed: hands.loginFailed });
          } finally {
            await server.close();
          }
          // A point that was tested again and got no result is no longer known to be broken, nor to work.
          for (const i of o.only ?? []) if (points[i] && !session.recorded.has(i)) Object.assign(points[i], { went: "not reached", picture: false });
          const note = hands.loginFailed ? `The test account couldn't sign in: ${hands.loginFailed}.` : null;
          return { mode, points, note, tokens: 0, by: o.by, at, ...(session.over || session.full ? { cut: true } : {}), ...(hands.held.length ? { held: hands.held.slice(0, 5) } : {}) };
        } finally {
          await hands.close();
        }
      });
    } catch (err) {
      if (err instanceof LeftBehind) throw err;
      return none(`Not tested in a browser: the app didn't start. ${(err as Error).message}`);
    }
  }

  /**
   * The folder of a run's page pictures, beside its copy and so ignored by git. Those that may show real people's data
   * go to the app's own folder, away from where the team works.
   */
  private picturesOf(p: Project, run: string, onlyYou = false): string {
    if (onlyYou) return join(this.opts.configDir, "pictures", p.id.replace(/[^\w-]/g, "_"), basename(run));
    return join(p.path, STATE_DIR, "worktrees", `${basename(run)}-pages`);
  }

  /**
   * Start a ticket's version by itself, picture the pages it changed and stop it again. It runs an AI's code with your
   * .env files before you looked at it, so only where you said yes to that in Try it, and only the way you start it there.
   * Throws when something borrowed is still in the copy.
   */
  private async takePages(p: Project, state: RunState, asked: string[], stopped: () => boolean): Promise<PageCheck> {
    const safe = await this.previewPages(p, state, asked, stopped);
    if (safe) return safe;
    const none = (note: string, failed = false): PageCheck => ({ pages: [], note, ...(failed ? { failed } : {}) });
    const testData = await this.onTestData(p, state), account = await this.testAccounts.get(p.id);
    const folder = this.picturesOf(p, state.id);
    for (const mine of [true, false]) await rm(this.picturesOf(p, state.id, mine), { recursive: true, force: true });
    const ready = await this.startable(p, state);
    if (typeof ready === "string") return none(`No pictures of the changed pages: ${ready}`);
    const { use, copy } = ready;
    try {
      const inUse = await portsInUse();
      return await this.trials.during({ ...use, project: p.id, run: state.id, repo: p.path, copy, stopped }, async (at) => {
        const seen = await this.opts.takePictures!({ base: use.url, pages: pagesToOpen(use.url, asked), folder, privately: this.picturesOf(p, state.id, !testData), stopped: at.over, own: [this.ownPort], before: inUse, account, clicks: testData });
        const hide = (text: string) => withoutPassword(at.hide(text), account?.password);
        const pages = seen.map((s) => ({ ...s, errors: tidyErrors(s.errors.map(hide)), ...(s.behind && !testData ? { onlyYou: true, errors: [] } : {}) }));
        return { pages, note: null, ...(pages.some((s) => s.problem) && !pages.some((s) => s.onlyYou) ? { output: withoutPassword(at.output(), account?.password) } : {}) };
      });
    } catch (err) {
      if (err instanceof LeftBehind) throw err;
      const said = (err as { output?: string }).output;
      return { ...none(`No pictures: the app didn't start. ${(err as Error).message}`, true), ...(said ? { output: said } : {}) };
    }
  }

  /** A project's previews: outside the project, so nothing there finds its way back to your .env files by looking in the folders above. */
  private previewFolder(p: Project, run?: string): string {
    return join(this.opts.configDir, "preview", p.id.replace(/[^\w-]/g, "_"), ...(run ? [basename(run)] : []));
  }

  /** The made-up data this project's pages get. */
  private async previewData(p: Project): Promise<PreviewData> {
    const text = await readFile(join(this.previewFolder(p), "data.json"), "utf8").catch(() => "");
    return (text && readData(text)) || NO_DATA;
  }

  /** Keep what a builder made up. Not from a ticket that someone else wrote: the next tickets would show it. */
  private async keepPreviewData(p: Project, state: RunState, text: string): Promise<boolean> {
    const more = state.outside ? null : readData(text);
    if (!more) return false;
    const file = join(this.previewFolder(p), "data.json");
    await inTurn(file, async () => {
      await mkdir(dirname(file), { recursive: true });
      await writeAtomic(file, JSON.stringify(mergeData(await this.previewData(p), more), null, 2) + "\n");
    });
    return true;
  }

  /** One preview is made at a time, whichever office asks. */
  private previewing: Promise<unknown> = Promise.resolve();

  /**
   * The pages a ticket changed, before and after, with made-up data. No .env file, backend or database takes part, so it
   * needs no yes from you, but for files that run on your computer while it is made. looked: you saw those.
   * null when this project's pages can't be drawn this way.
   */
  private async previewPages(p: Project, state: RunState, asked: string[], stopped: () => boolean, looked = false): Promise<PageCheck | null> {
    const copy = state.worktree!.path, base = state.worktree!.base;
    const changed = await changedFiles(copy, base).catch(() => [] as string[]);
    const front = findFrontend(copy, changed);
    if (!front) return null;
    const none = (note: string, more: Partial<PageCheck> = {}): PageCheck => ({ pages: [], note, preview: true, ...more });
    const look = looked || front.kind === "files" ? [] : filesToLookAt(copy, front.dir, changed);
    if (look.length) return none(`No preview yet: this ticket changes ${look.slice(0, 5).join(", ")}, which ${look.length === 1 ? "runs" : "run"} on your computer while a preview is made. Look at ${look.length === 1 ? "it" : "them"} first, then press Show preview.`, { look });
    const shared = front.kind === "files" ? null : sharedChange(p.path, front.dir, changed);
    if (shared) return none(`No preview: ${shared} belongs to a package that your pages share, and the preview would show its old version.`);
    const first = packagesFirst(copy, p.path, front);
    if (first) return none(`No preview: packages are missing. Run \`${first.command}\`${first.dir ? ` in ${first.dir}` : " in your project's folder"}, then press Show preview.`);
    const turn = this.previewing.then(() => this.drawPreview(p, state, asked, stopped, { copy, base, front }));
    this.previewing = turn.catch(() => undefined);
    return turn;
  }

  private async drawPreview(p: Project, state: RunState, asked: string[], stopped: () => boolean, o: { copy: string; base: string; front: NonNullable<ReturnType<typeof findFrontend>> }): Promise<PageCheck> {
    const folder = this.previewFolder(p, state.id), pictures = this.picturesOf(p, state.id);
    const end = new AbortController();
    const watch = setInterval(() => stopped() && end.abort(), 500);
    try {
      const { before, after } = await bothVersions({ repo: p.path, copy: o.copy, base: o.base, front: o.front, folder, signal: end.signal });
      if (stopped()) return { pages: [], note: "The preview was stopped.", preview: true };
      const pages = pagesToOpen(PREVIEW_BASE, asked);
      const said = after.output.split(o.copy).join("").split(folder).join("").trim();
      if (!after.files) {
        // Broken by the ticket when the version before it could be made; otherwise it says nothing about the change.
        return before?.files
          ? { pages: pages.slice(0, 1).map((page): PageShot => ({ page, login: false, problem: "can't be shown: the frontend doesn't build", sideways: 0, errors: [], pictures: [] })), note: null, preview: true, output: said }
          : { pages: [], note: "No preview: the frontend couldn't be built, before the ticket's change either.", failed: true, preview: true, output: said };
      }
      const data = await this.previewData(p);
      const take = async (files: string, name: string) => {
        const server = previewServer(files, data);
        const seen = await this.opts.takePictures!({ base: PREVIEW_BASE, pages, folder: pictures, privately: pictures, stopped, own: [], before: null, account: null, clicks: false, preview: { answer: server.answer, storage: data.storage }, name });
        return { seen, missing: server.missing };
      };
      const now = await take(after.files, "");
      const was = before?.files && !stopped() ? await take(before.files, "b").catch(() => null) : null;
      const shots = await Promise.all(now.seen.map(async (s, i) => {
        const old = was?.seen[i];
        const same = !!old && s.pictures.length > 0 && s.pictures.length === old.pictures.length && (await Promise.all(s.pictures.map(async (x, n) => (await readFile(x.file)).equals(await readFile(old.pictures[n]!.file))))).every(Boolean);
        return { ...s, errors: tidyErrors(s.errors.filter((e) => !/Failed to load resource|^[A-Z]+ \S+ answered \d+$/.test(e))), ...(old?.pictures.length && !same ? { before: old.pictures } : {}), ...(same ? { same } : {}) };
      }));
      return { pages: shots, note: null, preview: true, ...(now.missing.length ? { missing: now.missing } : {}) };
    } catch (err) {
      return { pages: [], note: `No preview: ${(err as Error).message.split("\n")[0]}`, failed: true, preview: true };
    } finally {
      clearInterval(watch);
      for (const name of ["after", "after-code", "before-code"]) await clearPreview(join(folder, name)).catch(() => undefined);
    }
  }

  /** Picture a ticket's sketches, in the same window as a preview: they reach nothing. */
  private async drawSketches(p: Project, state: RunState, pages: string[]): Promise<string | null> {
    const folder = join(this.previewFolder(p, state.id), "sketches"), pictures = this.picturesOf(p, state.id);
    await rm(folder, { recursive: true, force: true });
    await mkdir(folder, { recursive: true });
    for (const [i, html] of pages.entries()) await writeFile(join(folder, `${i + 1}.html`), html);
    const server = previewServer(folder, NO_DATA);
    const seen = await this.opts.takePictures!({ base: PREVIEW_BASE, pages: pages.map((_, i) => `/${i + 1}.html`), folder: pictures, privately: pictures, stopped: () => false, own: [], before: null, account: null, clicks: false, preview: { answer: server.answer, storage: {} }, name: "s" });
    return seen.every((s) => s.pictures.length) ? folder : null;
  }

  /** Show preview: draw a finished ticket's pages again, also when it changed files that run while that is done. You looked at them. */
  async showPreview(id: string, ticket: string): Promise<Ticket> {
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status !== "needs-approval" || !t.run) throw new AppError("Only a ticket that waits for your approval has a preview.", 409);
    if (!this.opts.takePictures) throw new AppError("A preview needs the desktop app.", 409);
    const saved = await this.loadRun(p, t.run);
    if (!saved.worktree || saved.changes) throw new AppError("That ticket has no changes left to show.", 409);
    const where = await this.officeOfRun(p, saved);
    if (this.busyIn(id, where)) throw this.busyError(id, where, "Another task is running in this project. Show the preview once that finishes.");
    await this.endTrial(saved);
    for (const mine of [true, false]) await rm(this.picturesOf(p, saved.id, mine), { recursive: true, force: true });
    const pages = await this.previewPages(p, saved, saved.pm?.pages ?? [], () => false, true);
    if (!pages) throw new AppError("The preview works for Vite and plain HTML pages, and this ticket changed neither.", 409);
    // Read again: you may have closed the ticket meanwhile.
    const now = await this.loadRun(p, t.run);
    if (now.worktree && !now.changes) await new RunStore(p.path).save({ ...now, qa: { ...(now.qa ?? { tests: null, page: null }), pages } });
    return (await store.get(t.id))!;
  }

  /** One of a run's page pictures, as the ticket shows it. when: before for the page as it was, sketch for a design to pick from. */
  async pagePicture(id: string, run: string, page: number, width: number, when: string | null = null): Promise<Buffer> {
    const p = await this.project(id);
    const saved = await this.loadRun(p, run);
    if (!Number.isInteger(page) || page < 1 || page > MAX_PAGES || !(PAGE_WIDTHS as readonly number[]).includes(width)) throw new AppError("There is no such picture.", 404);
    const name = `${when === "before" ? "b" : when === "sketch" ? "s" : ""}${page}-${width}.png`;
    return readFile(join(this.picturesOf(p, saved.id, true), name)).catch(() => readFile(join(this.picturesOf(p, saved.id), name))).catch(() => {
      throw new AppError("There is no such picture.", 404);
    });
  }

  /** The picture of a point that QA found broken in the browser. */
  async testPicture(id: string, run: string, point: number): Promise<Buffer> {
    const p = await this.project(id);
    const saved = await this.loadRun(p, run);
    if (!Number.isInteger(point) || !saved.qa?.browser?.points[point - 1]?.picture) throw new AppError("There is no such picture.", 404);
    return readFile(join(this.picturesOf(p, saved.id), `t${point}.png`)).catch(() => {
      throw new AppError("There is no such picture.", 404);
    });
  }

  /** Save a new ticket's pictures. When that can't be done the ticket closes, so sending it again makes no second one. */
  private async withPictures(p: Project, ticket: string, save: () => Promise<unknown>): Promise<void> {
    try {
      await save();
    } catch (err) {
      const why = `Its pictures couldn't be saved: ${(err as Error).message}`;
      await new TicketStore(p.path).move(ticket, "closed", why);
      throw new AppError(`${ticket} didn't start. ${why}`, 409);
    }
  }

  /** A picture you attached, as the chat and the ticket show it. */
  async attached(id: string, ref: string): Promise<Attached> {
    const p = await this.project(id);
    const got = await readPicture(p.path, ref);
    if (!got) throw new AppError("That picture isn't kept any more.", 404);
    return got;
  }

  /** When the app opens: delete the pictures whose ticket is finished, a question's after a week, and what the AIs were sent after 30 days. */
  async tidyPictures(): Promise<void> {
    for (const p of await this.load().catch(() => [] as Project[])) {
      const finished = (await new TicketStore(p.path).list()).filter((t) => FINISHED.includes(t.status)).map((t) => t.id);
      await sweepAttached(p.path, finished);
      await sweepSent(p.path).catch((err: Error) => logProblem("saved text", err));
      await new PracticeStore(p.path).sweep().catch((err: Error) => logProblem("practice", err));
    }
    // A copy that a crash left behind.
    if (!this.practising) await rm(this.practiceFolder, { recursive: true, force: true }).catch(() => undefined);
  }

  /** When the app opens: take back what a crash left in a ticket's copy. */
  async tidyTrials(): Promise<void> {
    for (const wrong of await this.trials.sweep().catch((err: Error) => [err.message])) logProblem("try it", new Error(wrong));
  }

  /** What a finished run changed, file by file, with the diff. */
  async changes(
    id: string,
    run: string,
  ): Promise<RunChanges & { truncated: boolean; branch: string | null; kept: RunState["changes"]; by: Record<string, string[]>; qa: RunState["qa"]; warnings: SafetyWarning[]; clash: boolean | null; behind: boolean; summary: string }> {
    const p = await this.project(id);
    const saved = await this.loadRun(p, run);
    const qa = saved.qa ?? null;
    const summary = reportOf(saved);
    if (!saved.worktree) return { files: [], diff: "", truncated: false, target: null, branch: null, kept: saved.changes ?? null, by: {}, qa, warnings: [], clash: null, behind: false, summary };
    try {
      const changes = await runChanges(saved.worktree, p.path);
      const warnings = await checkChanges(saved.worktree.path, changes).catch(() => []);
      // Would Keep clash with what's on your branch now? Then the card offers to bring the changes up to date first.
      const stacked = !!(await this.keepFirst(p, saved));
      const clash = saved.changes || stacked ? null : await wouldClash(p.path, saved.worktree).catch(() => null);
      return { ...changes, ...shownDiff(changes.diff), branch: saved.worktree.branch, kept: saved.changes ?? null, by: await whoChanged(new RunStore(p.path), run, saved), qa, warnings, clash, behind: !saved.changes && !stacked && (await movedSince(p.path, saved.worktree.base).catch(() => false)), summary };
    } catch (err) {
      throw new AppError(`I couldn't read the changes: ${(err as Error).message}`, 500);
    }
  }

  /**
   * Keep a finished run's changes: commit them under your own git name and merge the branch into
   * the branch your project is on. The agent or member that handles git writes the commit message.
   * anyway: you looked at the files the safety check named and keep them all the same.
   */
  async keep(id: string, run: string, anyway = false): Promise<Kept> {
    const p = await this.project(id);
    return this.withCheckout(id, () => this.keepHeld(p, run, anyway));
  }

  /**
   * Bring a finished run's changes up to date with your branch, so Keep can go through: your branch is
   * merged into the run's own branch (your checkout isn't touched). Where both changed the same lines,
   * the member who built it sorts the conflicts out; if any are left, nothing changes.
   */
  async catchUp(id: string, run: string): Promise<{ target: string; conflicts: number; by: string | null; tests: boolean | null }> {
    const p = await this.project(id);
    return this.yourTurn(id, async () => {
      const saved = await this.loadRun(p, run);
      if (saved.status !== "done" || !saved.worktree || saved.changes) throw new AppError("That run has no finished changes to bring up to date.", 409);
      const first = await this.keepFirst(p, saved);
      if (first) throw new AppError(`This is built on ${first.id}. Keep ${first.id} first, then bring this one up to date.`, 409);
      await this.endTrial(saved);
      const wt = saved.worktree;
      let res;
      try {
        res = await catchUp(p.path, wt, commitSubject(saved.task));
      } catch (err) {
        throw new AppError((err as Error).message, 409);
      }
      let by: string | null = null;
      if (res.conflicts.length) {
        // A binary file, or one deleted on one side, has no markers to sort out: leave those to you.
        const person = await conflictsWithoutMarkers(wt.path, res.conflicts);
        if (person.length) {
          await abortCatchUp(wt.path);
          throw new AppError(
            `${person.length === 1 ? `${person[0]} was` : `${person.length} files (${person.slice(0, 4).join(", ")}${person.length > 4 ? ", …" : ""}) were`} changed on both sides in a way that can't be merged line by line, like a picture or a file one side deleted. Nothing changed: the run's branch is as it was. Merge it by hand, or throw the changes away.`,
            409,
          );
        }
        const coder = await this.coderOf(p, saved);
        by = coder.name;
        const own = this.adaptersFor(saved.recipe)[coder.agent];
        const adapter = own && savingSent(own, p.path, saved, { name: coder.name, job: "bring up to date" });
        const prompt = catchUpPrompt(saved.task, res.target, res.conflicts, saved.baton.plan ?? null);
        const outcome = adapter
          ? await adapter.run({ prompt, cwd: wt.path, access: "write", schema: CATCH_UP_SCHEMA, model: deskModelFor(saved.recipe, coder.agent, 1), signal: this.quit.signal }).catch((e: Error) => ({ kind: "error" as const, message: e.message }))
          : { kind: "error" as const, message: `${coder.name} isn't set up` };
        const left = await conflictsLeft(wt.path, res.conflicts);
        if (outcome.kind !== "ok" || left.length) {
          await abortCatchUp(wt.path);
          const why = outcome.kind !== "ok" ? `${coder.name} couldn't finish: ${outcome.message}` : `${left.length === 1 ? `${left[0]} still has` : `${left.length} files still have`} conflicts in it`;
          throw new AppError(`I couldn't bring the changes up to date with ${res.target} (${why}). Nothing changed: the run's branch is as it was.`, 409);
        }
        await finishCatchUp(p.path, wt.path, res.target);
      }
      // From now on the changes are what the run adds on top of your branch as it is now.
      saved.worktree = { ...wt, base: res.base };
      await new RunStore(p.path).save(saved);
      await new Brain(p.path, saved.recipe.brain)
        .logDecision(saved, `Brought the changes up to date with ${res.target}${res.conflicts.length ? `; ${by} sorted out ${res.conflicts.length} conflict${res.conflicts.length === 1 ? "" : "s"}` : ""}.`)
        .catch(() => undefined);
      // What it was tested against has changed, so the tests run again. No AI, no tokens.
      const { runner } = await this.runnerFor(p, run, () => undefined, new AbortController().signal);
      const tests = (await runner.retest(run)).qa?.tests;
      return { target: res.target, conflicts: res.conflicts.length, by, tests: tests && !tests.missing ? tests.passed : null };
    });
  }

  /**
   * What the project's other offices are working on right now, for a run's prompts: each running task,
   * its office and the files it has changed so far. The run asking is left out.
   */
  private async othersAt(p: Project, run: string): Promise<OtherWork[]> {
    const out: OtherWork[] = [];
    const store = new RunStore(p.path);
    for (const k of this.keysOf(p.id)) {
      const other = this.running.get(k)?.run;
      if (!other || other === run || !this.busy.has(k)) continue;
      const st = await store.load(other).catch(() => null);
      if (!st || st.status !== "running") continue;
      const files = st.worktree ? await changedFiles(st.worktree.path, st.worktree.base).catch(() => [] as string[]) : [];
      const office = this.busy.get(k);
      out.push({ office: office?.name ?? "Another office", task: st.task, files: files.slice(0, 12) });
    }
    return out;
  }

  /** Who built a run: the lead of its last build step, or the recipe's builder. */
  private async coderOf(p: Project, saved: RunState): Promise<{ agent: AgentName; name: string }> {
    const buildPhases = new Set(saved.recipe.phases.filter((ph) => ph.kind === "build").map((ph) => ph.name));
    const events = await new RunStore(p.path).events(saved.id).catch(() => [] as RunEvent[]);
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if (e.type === "step.finished" && e.role === "author" && buildPhases.has(e.phase) && e.lead !== false) return { agent: e.agent, name: e.name ?? labelOf(e.agent) };
    }
    const author = saved.recipe.phases.find((ph) => ph.kind === "build")?.author ?? "codex";
    return { agent: author, name: labelOf(author) };
  }

  /** The commit message for a finished run: its own report's, the git helper's, or the task's first line. */
  private async messageFor(p: Project, saved: RunState & { worktree: NonNullable<RunState["worktree"]> }): Promise<{ message: string; messageBy: string | null }> {
    const fallback = commitSubject(saved.task);
    let message = fallback;
    let messageBy: string | null = null;
    const helper = gitHelperFor(saved.recipe);
    if (saved.recipe.saving?.oneSession) {
      message = commitFromReport(fallback, saved.baton.history, saved.pm?.commit);
    } else if (helper) {
      try {
        const changes = await runChanges(saved.worktree, p.path);
        if (changes.files.length) {
          const adapters = this.adaptersFor(saved.recipe);
          const written = await writeCommitMessage(
            savingSent(adapters[helper.agent] ?? adapters.claude, p.path, saved, { name: helper.name, job: "commit message" }),
            helper,
            saved.worktree.path,
            { task: saved.task, plan: saved.baton.plan ?? null, files: changes.files, diff: changes.diff, recent: await recentSubjects(p.path), about: helper.about },
            fallback,
          );
          if (written) {
            message = written;
            messageBy = helper.name;
          }
        }
      } catch {
        // A commit message is a nicety: keep the changes with the plain one.
      }
    }
    return { message, messageBy };
  }

  /** Keep, for work that already holds the checkout. */
  private async keepHeld(p: Project, run: string, anyway = false): Promise<Kept> {
    const saved = await this.loadRun(p, run);
    if (!isFinished(saved)) throw new AppError("That run has no finished changes to keep.", 409);
    const first = await this.keepFirst(p, saved);
    if (first) throw new KeepRefusedError(`This is built on ${first.id}, which you haven't kept yet. Keep ${first.id} first.`);
    await this.endTrial(saved);
    if (!anyway) {
      // A key, a password file or a huge file in the changes waits for you to look before it lands in your branch.
      const warnings = await checkChanges(saved.worktree.path, await runChanges(saved.worktree, p.path)).catch(() => []);
      if (warnings.length) throw new SafetyHoldError(describeWarnings(warnings), warnings);
    }
    const { message, messageBy } = await this.messageFor(p, saved);
    let res: { target: string; commit: string | null; files: number };
    try {
      res = await keepChanges(p.path, saved.worktree, message, await this.vaultInside(p.path));
    } catch (err) {
      if (err instanceof KeepRefused) throw new KeepRefusedError(err.message);
      if (err instanceof KeepError) throw new AppError((err as Error).message, 409, "clash");
      throw new AppError((err as Error).message, 500);
    }
    await this.closeRun(
      p,
      saved,
      { kept: true, target: res.target, commit: res.commit },
      `Kept the changes from ${saved.worktree.branch}: merged into ${res.target}${messageBy ? ` (commit message by ${messageBy})` : ""}`,
    ).catch((err: Error) => {
      throw new KeptNotSavedError(res.target, err.message);
    });
    return { target: res.target, files: res.files, message, messageBy, commit: res.commit };
  }

  /** What the first commit of a folder without git would hold. It changes nothing. */
  async gitStart(id: string): Promise<FirstCommitInfo> {
    const p = await this.project(id);
    return firstCommitInfo(p.path, await this.vaultInside(p.path));
  }

  /** Start git with the files you ticked on that list. Only ever called from your press on it. */
  async startGit(id: string, picked: unknown): Promise<{ branch: string; files: number }> {
    const p = await this.project(id);
    const o = (picked ?? {}) as { name?: unknown; email?: unknown; files?: unknown; seen?: unknown };
    const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    // An office may be changing the files right here, as there's no copy of its own to work in.
    if ([...this.busy.keys()].some((k) => k.startsWith(this.slotKey(id, "")))) throw new BusyError("Wait for the running task to finish first.");
    return this.withCheckout(id, async () => {
      try {
        const { branch, files } = await firstCommit(p.path, { name: String(o.name ?? ""), email: String(o.email ?? ""), files: names(o.files), seen: names(o.seen) }, await this.vaultInside(p.path));
        return { branch, files };
      } catch (err) {
        throw new AppError((err as Error).message, err instanceof StartGitError ? 409 : 500);
      }
    });
  }

  /** GitHub's own tool on this computer: whether it's here, who is signed in, and how to get it. */
  async github(): Promise<GitHubState> {
    const steps = installSteps("github", this.opts.platform ?? process.platform);
    return { ...(await account(this.opts.exec ?? execFileCapture)), install: { command: steps.install[0]!, maker: steps.maker, link: steps.link }, job: this.connector.github() };
  }

  /** The look through a project's commits, kept for the commit it ended at. */
  private pasts = new Map<string, { head: string; look: HistoryLook }>();

  private async lookThrough(p: Project, head: string): Promise<HistoryLook> {
    const had = this.pasts.get(p.id);
    if (had?.head === head) return had.look;
    const look = await lookThroughHistory(p.path, head);
    this.pasts.set(p.id, { head, look });
    return look;
  }

  /** What publishing this project would send, and what stands in the way of making it public. It changes nothing. */
  async publishInfo(id: string): Promise<PublishInfo> {
    const p = await this.project(id);
    const [st, github] = await Promise.all([pushStatus(p.path), this.github()]);
    const info: PublishInfo = { github, name: nameFor(basename(p.path)), branch: st.branch, head: st.head, commits: st.ahead, found: [], records: false, blocked: null };
    if (st.remote) return { ...info, blocked: `This project already has a place to go: ${st.remote.url}. Use Push to GitHub.` };
    if (!st.head) return { ...info, blocked: "This project has no commits yet. Press Start git on the Office page first." };
    if (!st.branch) return { ...info, blocked: st.blocked };
    info.commits = await commitCount(p.path, st.head);
    return github.login ? { ...info, ...(await this.lookThrough(p, st.head)) } : info;
  }

  /**
   * Make the project on GitHub and push your branch. Only ever called from your press on the box that showed what goes.
   * Private unless `public` was chosen there, and it never changes a project that exists.
   */
  async publish(id: string, picked: unknown): Promise<{ url: string; public: boolean; pushed: number; problem: string | null }> {
    const p = await this.project(id);
    const o = (picked ?? {}) as { name?: unknown; public?: unknown; head?: unknown };
    const isPublic = o.public === true;
    return this.withCheckout(id, async () => {
      const st = await pushStatus(p.path);
      if (st.remote) throw new AppError("This project already has a place to go. Use Push to GitHub.", 409);
      if (!st.branch || !st.head) throw new AppError(st.blocked ?? "There's nothing to publish yet.", 409);
      if (o.head !== st.head) throw new AppError("Your branch changed since you looked. Look again first.", 409);
      const exec = this.opts.exec ?? execFileCapture;
      const { login } = await account(exec);
      if (!login) throw new AppError("Sign in to GitHub first.", 409);
      if (isPublic && (await this.lookThrough(p, st.head)).found.length) throw new AppError("Something in this project's commits looks like a password or a key, so it can only be private.", 409);
      const made = await createProject(exec, login, String(o.name ?? "").trim(), isPublic).catch((err: Error) => { throw new AppError(err.message, err instanceof GitHubError ? 409 : 500); });
      await addRemote(p.path, "origin", made.push);
      const res = { url: made.url, public: isPublic, pushed: 0, problem: null };
      try {
        const { pushed } = await pushBranch(p.path, { remote: "origin", branch: st.branch, head: st.head }, viaGh(true));
        const recipe = await loadRecipe(p.path).catch(() => defaultRecipe());
        await new Brain(p.path, recipe.brain).logNote(`Published to ${made.url} (${isPublic ? "public" : "private"})`).catch(() => undefined);
        return { ...res, pushed };
      } catch (err) {
        return { ...res, problem: `The project is on GitHub, but your commits aren't there yet. Press Push to GitHub to try again. ${(err as Error).message}` };
      }
    });
  }

  /** What a push would send to GitHub (or any remote), and where. It changes nothing. */
  async pushInfo(id: string): Promise<PushStatus> {
    const p = await this.project(id);
    return pushStatus(p.path);
  }

  /**
   * Push your branch. Only ever called from your press on the push card, with the remote, branch and
   * newest commit you were shown; if any of them changed since, nothing is pushed. Never forces.
   */
  async push(id: string, confirmed: unknown): Promise<{ pushed: number; to: string }> {
    const p = await this.project(id);
    return this.withCheckout(id, () => this.pushHeld(p, confirmed));
  }

  /** Push, for work that already holds the checkout. */
  private async pushHeld(p: Project, confirmed: unknown): Promise<{ pushed: number; to: string }> {
    const c = (confirmed ?? {}) as { remote?: unknown; branch?: unknown; head?: unknown; anyway?: unknown };
    if (typeof c.remote !== "string" || typeof c.branch !== "string" || typeof c.head !== "string") {
      throw new AppError("Say which remote, branch and commit to push.", 400);
    }
    try {
      const res = await pushBranch(p.path, { remote: c.remote, branch: c.branch, head: c.head }, viaGh());
      const recipe = await loadRecipe(p.path).catch(() => defaultRecipe());
      await new Brain(p.path, recipe.brain).logNote(`Pushed ${res.pushed} commit${res.pushed === 1 ? "" : "s"} to ${res.to}`).catch(() => undefined);
      return { pushed: res.pushed, to: res.to };
    } catch (err) {
      throw new AppError((err as Error).message, err instanceof PushError ? 409 : 500);
    }
  }

  /**
   * Finish a run that isn't a ticket's: keep its changes, then push and deploy only what you ticked. The
   * same steps as a ticket's, with the same checks.
   */
  async finish(id: string, run: string, confirmed: unknown): Promise<Shipped> {
    const p = await this.project(id);
    const sends = sendsOf(confirmed);
    return this.withCheckout(id, async () => {
      await this.endTrial(await this.loadRun(p, run));
      const res = await this.shipSteps(p, run, sends, "");
      return { ...res, note: res.note.trim() };
    });
  }

  /**
   * Keep and push, for work that already holds the checkout. You were shown the remote, the branch and the
   * commits already waiting; if any of that changed, nothing is kept or pushed. After the keep, it
   * pushes only if the branch moved by exactly the keep, so nothing you didn't see goes out.
   */
  private async keepAndPushHeld(p: Project, run: string, c: { remote: string; branch: string; head: string; anyway: boolean }): Promise<KeptAndPushed> {
    const before = await pushStatus(p.path);
    // Nothing waiting to go yet is fine: the keep adds the commits that go.
    if (before.blocked && !(before.remote && before.ahead === 0)) throw new KeepRefusedError(`${before.blocked} Nothing was kept or pushed.`);
    if (before.remote?.name !== c.remote || before.branch !== c.branch || before.head !== c.head) {
      throw new KeepRefusedError("Your branch changed since you looked, so nothing was kept or pushed. Look again.");
    }
    const kept = await this.keepHeld(p, run, c.anyway);
    const after = await pushStatus(p.path);
    const movedByKeep =
      !after.blocked &&
      after.remote?.name === c.remote &&
      after.branch === c.branch &&
      !!after.head &&
      (kept.commit ? after.head === kept.commit : after.head === c.head) &&
      (await keptOnto(p.path, kept, c.branch, c.head));
    if (!kept.commit && !after.ahead) return { ...kept, pushed: null, to: null, pushError: "No files changed, so there was nothing new to push." };
    if (!movedByKeep) {
      return { ...kept, pushed: null, to: null, pushError: "The changes are kept, but your branch isn't where I expected, so I didn't push. Press Push to GitHub to see what would go." };
    }
    try {
      const pushed = await this.pushHeld(p, { remote: c.remote, branch: c.branch, head: after.head });
      return { ...kept, pushed: pushed.pushed, to: pushed.to, pushError: null };
    } catch (err) {
      return { ...kept, pushed: null, to: null, pushError: (err as Error).message };
    }
  }

  /** What Deploy would run, and where. It changes nothing. */
  async deployInfo(id: string): Promise<DeployInfo> {
    const p = await this.project(id);
    return deployInfo(p.path, await loadRecipe(p.path).catch(() => defaultRecipe()));
  }

  /**
   * Run your deploy command. Only ever called from your press on the deploy card, with the command
   * and commit you were shown; if either changed since, nothing runs. Never runs on its own.
   */
  async deploy(id: string, confirmed: unknown): Promise<DeployRecord & { summary: string }> {
    const p = await this.project(id);
    return this.withCheckout(id, () => this.deployHeld(p, confirmed));
  }

  /** Deploy, for work that already holds the checkout. */
  private async deployHeld(p: Project, confirmed: unknown): Promise<DeployRecord & { summary: string }> {
    const c = (confirmed ?? {}) as { command?: unknown; head?: unknown };
    if (typeof c.command !== "string" || !(typeof c.head === "string" || c.head === null)) {
      throw new AppError("Say which command and commit to deploy.", 400);
    }
    try {
      const recipe = await loadRecipe(p.path);
      const res = await runDeploy(p.path, recipe, { command: c.command, head: c.head });
      const summary = deploySummary(res);
      await new Brain(p.path, recipe.brain).logNote(summary).catch(() => undefined);
      return { ...res, summary };
    } catch (err) {
      throw new AppError((err as Error).message, err instanceof DeployError ? 409 : 500);
    }
  }

  /** Throw away a finished run's changes: delete its worktree and branch. Your own branch is untouched. */
  async discard(id: string, run: string): Promise<{ ok: true }> {
    const p = await this.project(id);
    return this.yourTurn(id, async () => {
      const saved = await this.loadRun(p, run);
      if (!saved.worktree || saved.status === "running") throw new AppError("That run has no changes to throw away.", 409);
      // The whole copy goes, with anything borrowed that couldn't be taken back.
      await this.endTrial(saved).catch((err) => {
        if (!(err instanceof AppError) || this.trials.current()?.state === "installing") throw err;
      });
      await discardChanges(p.path, saved.worktree);
      await this.closeRun(p, saved, { kept: false, target: null, commit: null }, `Threw away the changes on ${saved.worktree.branch}`);
      return { ok: true } as const;
    });
  }

  private async loadRun(p: Project, run: string): Promise<RunState> {
    if (typeof run !== "string" || !/^[A-Za-z0-9._-]+$/.test(run)) throw new AppError("That run isn't in this project.", 404);
    const saved = await new RunStore(p.path).load(run).catch(() => null);
    if (!saved) throw new AppError("That run isn't in this project.", 404);
    return saved;
  }

  private async closeRun(p: Project, state: RunState, outcome: { kept: boolean; target: string | null; commit: string | null }, decision: string): Promise<void> {
    state.changes = { ...outcome, at: new Date().toISOString() };
    state.worktree = null;
    if (state.qa?.pages) delete state.qa.pages;
    for (const point of state.qa?.browser?.points ?? []) delete point.picture;
    for (const mine of [true, false]) await rm(this.picturesOf(p, state.id, mine), { recursive: true, force: true }).catch(() => undefined);
    await clearPreview(this.previewFolder(p, state.id)).catch(() => undefined);
    state.baton = { ...state.baton, next: outcome.kept ? `The changes are merged into ${outcome.target}.` : "The changes were thrown away." };
    state.updatedAt = new Date().toISOString();
    await new RunStore(p.path).save(state);
    const brain = new Brain(p.path, state.recipe.brain);
    await brain.writeRun(state).catch(() => undefined);
    await brain.logDecision(state, decision).catch(() => undefined);
  }

  /** The conversation whose newest reply came from this run, if any. */
  private async conversationFor(p: Project, run: string): Promise<string | null> {
    const store = new ConversationStore(p.path);
    for (const c of await store.list()) {
      const full = await store.load(c.id).catch(() => null);
      const last = full ? [...full.turns].reverse().find((t) => t.from === "ai") : null;
      if (last?.run === run) return c.id;
    }
    return null;
  }

  /**
   * Stop the work going on in one office, or with no office, in every office of the project. It pauses
   * where it was, so it can be picked back up. Each office has its own Stop, so the others keep working.
   * While you're away it also stops the line: work that others have goes on, and no ticket starts after it.
   */
  stop(id: string, office?: string | null): { stopping: true; line: boolean } {
    const keys = (office ? [this.slotKey(id, office)] : this.keysOf(id)).filter((k) => this.busy.has(k) && this.running.has(k));
    if (!keys.length) throw new AppError("Nothing is running in this project.", 409);
    for (const k of keys) {
      const slot = this.running.get(k)!;
      slot.stopping = true;
      slot.stop.abort();
    }
    const line = this.away.has(id);
    if (line) {
      this.endAway(id, "You pressed Stop.");
      this.keepChoices({ [LINE_STOPPED + id]: "1" });
    }
    return { stopping: true, line };
  }

  /** The project's conversations, one of them in full, and what the chat is busy with. */
  async chats(id: string, conversation?: string) {
    const p = await this.project(id);
    const store = new ConversationStore(p.path);
    const list = await store.list();
    const pick = conversation ?? list[0]?.id;
    let current = null;
    if (pick) {
      try {
        current = await store.load(pick);
      } catch {
        throw new AppError("That conversation isn't in this project.", 404);
      }
    }
    const recipe = await loadRecipe(p.path).catch(() => null);
    // What each office's chat is busy with, by office id. A conversation doesn't record its office, so
    // the office it is working in right now is the one whose pending message belongs to it.
    const pre = this.slotKey(id, "");
    const byOffice: Record<string, NonNullable<Slot["chat"]> & { stopping: boolean }> = {};
    const slotOf = new Map<string, Slot>();
    for (const k of this.keysOf(id)) {
      const s = this.running.get(k)!;
      slotOf.set(k.slice(pre.length), s);
      if (s.chat && this.busy.has(k)) byOffice[k.slice(pre.length)] = { ...s.chat, stopping: s.stopping };
    }
    let slot: Slot | undefined;
    if (recipe?.offices.length) {
      // With offices: only the slot working for this conversation; never another conversation's message or error.
      const mine = pick ? Object.keys(byOffice).find((o) => byOffice[o]!.conversation === pick) : undefined;
      slot = mine ? slotOf.get(mine) : undefined;
    } else {
      slot = this.shownSlot(id, (s) => !!s.chat) ?? this.shownSlot(id);
    }
    return {
      conversations: list,
      current,
      pending: slot?.chat ? { ...slot.chat, stopping: slot.stopping } : null,
      pendingByOffice: byOffice,
      error: slot?.error ?? null,
    };
  }

  /**
   * A chat message that asks for a change becomes a ticket, or joins the conversation's own ticket until you keep
   * that one. null: it's a question, something to remember, or an answer to a run that waits the old way.
   */
  private async chatToTicket(p: Project, text: string, conversation: string | null, office: string | null, pictures: Attached[], now = false, model?: unknown): Promise<{ conversation: string; run: null; ticket: string } | null> {
    if (rememberRequest(text)) return null;
    const chats = new ConversationStore(p.path);
    const c = conversation ? await chats.load(conversation).catch(() => null) : null;
    if (conversation && !c) return null;
    if (c && (await runToResume(c, text, p.path))) return null;
    const recipe = await loadRecipe(p.path).catch(() => null);
    if (!recipe || hasNoAgents(recipe)) return null;
    let where: OfficeRef;
    let r;
    try {
      where = this.officeIn(recipe, office);
      r = (pictures.length ? routeSeen : route)(text, recipe.offices.length ? recipeForOffice(recipe, office) : recipe);
    } catch (err) {
      if (err instanceof AttachedError) throw new AppError(err.message, 409);
      return null;
    }
    // The pictures are there before the team hears of the message, and gone again when it doesn't go through.
    let refs: string[] = [];
    const attach = async <T>(ticket: string, go: () => Promise<T>): Promise<T> => {
      refs = await saveAttached(p.path, ticket, pictures);
      return go().catch(async (err: unknown) => {
        await unsaveAttached(p.path, refs);
        throw err;
      });
    };
    const said = async (chat: Conversation, ticket: string, reply: string) => {
      await saveTicketTurn(p.path, recipe, chat, text, ticket, reply, refs);
      return { conversation: chat.id, run: null, ticket };
    };
    const store = new TicketStore(p.path);
    const mine = c ? ((await store.list()).find((t) => t.chat?.conversation === c.id && (t.office ?? mainOffice(recipe).id) === where.id) ?? null) : null;
    const open = mine && !FINISHED.includes(mine.status) && mine.status !== "on-github" && !(await this.keptRun(p, mine)) ? mine : null;
    if (now) {
      // Whatever it says, it only reaches the team: your yes to a plan, Keep, Push and Deploy stay on their own buttons.
      if (!c || !open || !WORKS.includes(open.status)) throw new AppError("That ticket isn't working right now, so there is nothing to interrupt. Press Send instead.", 409);
      this.refuseTaken(p.id, open.id);
      const say = r.text || text;
      if (!(await attach(open.id, () => store.add(open.id, say, `You told it: ${say.length > 300 ? `${say.slice(0, 297)}...` : say}`)))) throw new AppError(`${open.id} just ended. Press Send instead.`, 409);
      this.lineGoesOn(p.id);
      this.interrupt(p.id, open.id);
      return said(c, open.id, `Told ${open.id}. It goes on with your words.`);
    }
    // Asked with a question mark, it's a question, unless it asks for something ("can you keep the logo?"). The
    // words alone don't say: "When they log in" is a fine answer.
    const asks = r.kind === "question" && /\?\s*$/.test(text) && !/^(?:can|could|would|will) you\b/i.test(text);
    const small = c && mine && !pictures.length ? await this.answerSmall(p, c, mine, text) : null;
    if (small) {
      await saveTicketTurn(p.path, recipe, c!, text, mine!.id, small, [], true);
      return { conversation: c!.id, run: null, ticket: mine!.id };
    }
    if (c && open && !asks && !/^(?:@\S+\s+)?\/(?:ask|do|plan)\b/i.test(text)) {
      // It waits on you, so this is your answer.
      if (open.status === "needs-info") {
        await attach(open.id, () => this.answerTicket(p.id, open.id, text));
        return said(c, open.id, `Sent your answer to ${open.id}.`);
      }
      if (open.status === "needs-go-ahead" && open.brake && /^(?:please )?stop(?: here| it| there)?(?: please)?[.!]*$/i.test(text.trim())) {
        await this.stopHere(p.id, open.id);
        return said(c, open.id, `Stopped ${open.id}. Its work is saved.`);
      }
      if (open.status === "needs-go-ahead") {
        const yes = approvesPlan(text);
        await attach(open.id, () => this.goAheadTicket(p.id, open.id, yes ? {} : { note: text, change: !!open.plan }));
        return said(c, open.id, yes ? `${open.id} goes ahead.` : `Told the team on ${open.id}.`);
      }
      if (open.status === "failed" && CONTINUE.test(text)) {
        await attach(open.id, () => this.retryTicket(p.id, open.id));
        return said(c, open.id, `Picked ${open.id} back up.`);
      }
    }
    if (r.kind === "question") return null;
    this.refuseEmpty(recipe, office);
    if (!r.text) throw new AppError("Say what you'd like after the @name or /command.");
    if (c && open) {
      this.refuseTaken(p.id, open.id);
      const add = r.text;
      if (await attach(open.id, () => store.add(open.id, add))) {
        this.lineGoesOn(p.id);
        // It goes on in the work it has, with what you added.
        if (open.status === "failed") await this.retryTicket(p.id, open.id);
        else await this.pumpTickets(p.id).catch(() => undefined);
        return said(c, open.id, `Added to ${open.id}.`);
      }
    }
    // "Fix it" after a question with pictures: the ticket gets them too.
    const same = (x: string) => x.replace(/(^|\s)\/(?:ask|do|plan)\b\s*/gi, "$1").trim();
    const yours = c?.turns.filter((x) => x.from === "you") ?? [];
    const before = yours.filter((x) => x.pictures && same(x.text) === same(text)).at(-1) ?? yours.at(-1);
    return this.makeChatTicket(p, recipe, c ?? chats.create(text), text, r, where, said, asApp(() => pickedModel(model)), async (ticket) => {
      if (before?.pictures && !before.ticket) await copyAttached(p.path, before.pictures, ticket);
      refs = await saveAttached(p.path, ticket, pictures);
    });
  }

  /**
   * The app's own answer to a short reply about a finished ticket, or null when the team should have it. It only says
   * which button does what: a reply never keeps, throws away or undoes anything.
   */
  private async answerSmall(p: Project, c: Conversation, t: Ticket, text: string): Promise<string | null> {
    const small = smallReply(text);
    // "Looks good" right after an answer may be a yes to what that answer said. A thank you is only that.
    if (!small || (small !== "thanks" && c.turns.at(-1)?.ticket !== t.id)) return null;
    const over = FINISHED.includes(t.status) || t.status === "on-github", waits = t.status === "needs-approval" && !t.more?.length;
    if (!over && !waits) return null;
    if (small !== "undo") return waits ? `${t.id} waits for you: press Keep when you're happy with it, or say what to change. Nothing is kept until then.` : `${t.id} is finished, so no work started. Say what you want next and the team takes it.`;
    if (waits) {
      // With work added since, "undo that" may mean only the last part.
      if (t.history.filter((h) => h.status === "needs-approval").length > 1) return null;
      return `${t.id} isn't kept yet, so your own code hasn't changed. Press Throw it away to drop it.`;
    }
    const was = t.run ? (await new RunStore(p.path).load(t.run).catch(() => null))?.changes : null;
    if (!was?.kept || !was.commit) return null;
    return was.undone ? `${t.id} is undone already.` : `Press Undo to take ${t.id} off your branch. It shows you what goes first. Nothing is undone yet.`;
  }

  /** Stops work for an office with nobody in it before any AI starts. The page opens the job that is missing. */
  private refuseEmpty(recipe: Recipe, office?: string | null): void {
    if (hasNoAgents(recipe)) throw new AppError(NO_AGENTS_APP_MESSAGE, 409, "hire");
    const empty = emptyOffice(recipe, office ? requireOffice(recipe, office) : mainOffice(recipe));
    if (empty) throw new AppError(empty, 409, "hire");
  }

  /** Make a ticket of a chat message and put it in its office's line. */
  private async makeChatTicket(
    p: Project,
    recipe: Recipe,
    c: Conversation,
    text: string,
    r: Route,
    where: OfficeRef,
    said: (chat: Conversation, ticket: string, reply: string) => Promise<{ conversation: string; run: null; ticket: string }>,
    model: string | undefined,
    attach: (ticket: string) => Promise<void>,
  ): Promise<{ conversation: string; run: null; ticket: string }> {
    this.needTools(recipe);
    const store = new TicketStore(p.path);
    const plan = /^(?:@.+\s)?\/plan\b/i.test(text);
    // The router reads it again when the work starts, by the usage at that time.
    const say = `/${plan || r.kind === "big" ? "plan" : "do"} ${text.replace(/^\/(?:do|plan)\b\s*/i, "")}`;
    const t = await store.create({ ...chatTicket(r.text, where.hasOffices ? where.id : null), chat: { conversation: c.id, say, ...(plan ? { plan } : {}) }, ...(model ? { model } : {}) });
    await this.withPictures(p, t.id, () => attach(t.id));
    this.lineGoesOn(p.id);
    const done = await said(c, t.id, `This is ticket ${t.id} now.`);
    // It is in line, also when the line can't be looked at: the next look starts it.
    await this.pumpTickets(p.id).catch(() => undefined);
    return done;
  }

  /** Whether a ticket's changes are on your branch already, whatever its status says. */
  private async keptRun(p: Project, t: Ticket): Promise<boolean> {
    return !!t.run && !!(await new RunStore(p.path).load(t.run).catch(() => null))?.changes?.kept;
  }

  /**
   * Stop a ticket's work to hand it what you said: at once between two steps, or when the edit or command going on ends,
   * within 10 seconds. ticketAfterRun picks it up again. Work that isn't running hears it when it next goes on.
   */
  private interrupt(id: string, ticket: string): void {
    const slot = this.keysOf(id).filter((k) => this.busy.has(k)).map((k) => this.running.get(k)!).find((s) => s.ticket === ticket);
    if (!slot || slot.told || slot.stopping) return;
    slot.told = true;
    if (!slot.live?.busy) return slot.stop.abort(TOLD);
    slot.live.add({ who: null, text: "Finishing this step, then it hears you", busy: false, between: true }, new Date().toISOString());
    setTimeout(() => slot.stop.abort(TOLD), this.opts.tellGraceMs ?? TELL_GRACE_MS).unref?.();
  }

  /** Send one chat message. `now` interrupts the conversation's ticket with it. Answers once the router has picked who handles it; the reply lands in the conversation. */
  async chat(id: string, message: string, conversation?: string | null, office?: string | null, attached?: unknown, now = false, model?: unknown): Promise<{ conversation: string; run: string | null; ticket?: string }> {
    const pictures = asApp(() => readAttached(attached));
    const text = typeof message === "string" ? message.trim() : "";
    if (!text) throw new AppError(pictures.length ? "Say in a few words what you want with the pictures." : "Type a message first.");
    if (text.length > MAX_TASK) throw new AppError(`Keep the message under ${MAX_TASK} characters.`);
    const p = await this.project(id);
    const plain = "I'm still working on the last message in this project.";
    // One message at a time per conversation, so the second of two joins the ticket the first one made.
    const asTicket = await inTurn(`${p.path}\u0000chat ${conversation ?? ""}`, () => this.chatToTicket(p, text, conversation ?? null, office ?? null, pictures, now, model));
    if (asTicket) return asTicket;
    if (now) throw new AppError("There is no working ticket in this conversation to interrupt. Press Send instead.", 409);
    const offices = await this.listsOffices(p);
    if (!offices && this.anyBusy(id)) throw new AppError(plain, 409);
    // One conversation, and one run, goes on in one place at a time, whichever office the message is for.
    const free = (run: string | null) => {
      const at = this.officeAt(id, conversation ?? null, run);
      if (at) throw this.busyError(id, at, plain);
    };
    free(null);
    let resumes: string | null = null;
    if (conversation) {
      const store = new ConversationStore(p.path);
      const c = await store.load(conversation).catch(() => {
        throw new AppError("That conversation isn't in this project.", 404);
      });
      if (!rememberRequest(text)) resumes = (await runToResume(c, text, p.path))?.run ?? null;
    }
    // A run that goes on does so in its own office, whatever the message says.
    const resumed = resumes ? await new RunStore(p.path).load(resumes).catch(() => null) : null;
    const ownOffice = resumed ? await this.officeOfRun(p, resumed) : null;
    let recipe: Recipe;
    let where: OfficeRef;
    try {
      const saved = await loadRecipe(p.path);
      const work = await this.atWork(p, saved);
      // Work that started already goes on, with the team it began with. A note for the shared memory needs nobody.
      if (resumed) await onlyOne(p.path, saved, work, ownOffice?.id);
      else if (!rememberRequest(text)) await mayWork(p.path, saved, work, office);
      recipe = work.recipe;
      recipe.approvePlan ??= true;
      where = ownOffice ?? this.officeIn(recipe, office);
    } catch (err) {
      throw new AppError((err as Error).message);
    }
    free(resumes);
    // With offices, only the office the message goes to has to be free.
    if (this.busyIn(id, where)) throw this.busyError(id, where, plain);
    // "remember that ..." only writes to the shared memory, so it's done at once, with no run.
    // It works with only the brain; anything else needs an agent.
    if (!rememberRequest(text) && !resumed) this.refuseEmpty(recipe, office);
    const key = this.slotKey(id, where.id);
    if (rememberRequest(text)) {
      if (pictures.length) throw new AppError("The shared memory keeps words only. Take the pictures off, or say in words what to remember.");
      this.busy.set(key, where);
      try {
        const res = await chatTurn(text, { repoDir: p.path, home: this.opts.home, recipe, adapters: this.adaptersFor(recipe), conversation: conversation ?? null });
        return { conversation: res.conversation.id, run: null };
      } finally {
        this.busy.delete(key);
        this.checkoutFree(id);
      }
    }
    this.needTools(recipe);
    let convId = conversation ?? "";
    const result = await this.launch(id, where, (onEvent, signal) =>
      chatTurn(text, {
        repoDir: p.path,
        home: this.opts.home,
        recipe,
        adapters: this.adaptersFor(recipe),
        conversation: conversation ?? null,
        ...(pictures.length ? { pictures } : {}),
        ...(office && !ownOffice ? { office } : {}),
        others: (r: string) => this.othersAt(p, r),
        signal,
        onEvent: (e) => {
          onEvent(e);
          const live = this.running.get(key)?.chat;
          const line = live ? liveLine(e) : null;
          if (live && line) {
            live.steps.push(line);
            if (live.steps.length > MAX_LIVE) live.steps.splice(0, live.steps.length - MAX_LIVE);
          }
        },
        onRoute: ({ conversation: c, route: r }) => {
          convId = c.id;
          const slot = this.running.get(key);
          if (slot) {
            slot.chat = {
              conversation: c.id,
              message: text,
              agent: r.agent,
              reviewer: r.reviewer,
              name: r.name ?? null,
              reviewerName: r.reviewerName ?? null,
              reason: r.reason,
              steps: [],
            };
          }
        },
      }),
      { about: { conversation: conversation ?? null, run: resumes } },
    );
    return { conversation: convId, run: result.run };
  }

  /**
   * Run work in the background, one piece of work per office: offices of one project work at the same
   * time, each with its own slot and its own Stop. `go` gets an event handler to pass on to its Runner,
   * and the promise answers with the run id as soon as the run exists.
   */
  private async launch(
    id: string,
    office: OfficeRef,
    go: (onEvent: (e: RunEvent) => void, signal: AbortSignal) => Promise<unknown>,
    slotExtra: Partial<Slot> = {},
    own?: Slot,
  ): Promise<{ run: string }> {
    const key = this.slotKey(id, office.id);
    if (this.busyIn(id, office, own)) throw this.busyError(id, office, "A task is already running in this project. Wait for it to finish first.");
    this.busy.set(key, office);
    const slot: Slot = { run: null, error: null, chat: null, stop: new AbortController(), stopping: false, ...(this.away.has(id) ? { away: true } : {}), ...slotExtra };
    this.wakeLock();
    // Put back last, so the offices' slots stay in the order they last worked.
    this.running.delete(key);
    this.running.set(key, slot);
    let gotId!: (run: string) => void;
    const started = new Promise<string>((r) => (gotId = r));
    const done = Promise.resolve()
      .then(() =>
        go((e) => {
          if (e.type === "run.started" || e.type === "run.resumed") {
            slot.run = e.run;
            slot.last = e.run;
            gotId(e.run);
          }
          this.ticketEvent(id, slot, e);
        }, slot.stop.signal),
      )
      .then(() => undefined)
      .catch((err: Error) => {
        slot.error = err.message;
        logProblem("task", err);
      })
      .finally(() => {
        slot.run = null;
        slot.chat = null;
        // A ticket's run that started has its ticket moved on next (afterRun), and the office waits for that.
        if (slot.last && slot.ticket) this.moving.set(key, { slot, main: office.main });
        if (slot.last) this.ending.add(key);
        this.busy.delete(key);
        this.wakeLock();
        if (slot.last && !slot.stopping) void this.afterPause(id, slot.last).catch(() => undefined);
      });
    const first = await Promise.race([started, done.then(() => null)]);
    if (!first) {
      if (this.running.get(key) === slot) this.running.delete(key);
      this.checkoutFree(id);
      throw new AppError(slot.error ?? "The run stopped before it started.");
    }
    this.finished.set(key, done);
    // Once the run ends, move its ticket on (if it has one) and start the next ticket in line.
    this.flows.set(
      key,
      done
        .then(() => this.afterRun(id, key, slot))
        .catch(() => undefined)
        .finally(() => this.ending.delete(key)),
    );
    return { run: first };
  }

  private finished = new Map<string, Promise<void>>();
  private flows = new Map<string, Promise<void>>();

  // ---- Working while you're away -------------------------------------------------------------------

  /** The projects whose tickets go on without you. Only in memory, so it is off each time the app starts. */
  private away = new Map<string, Away>();
  /** Why it stopped by itself, until you switch it on again. */
  private awayEnded = new Map<string, string>();
  /** Projects where it stopped by itself and you haven't pressed anything since: no ticket starts there. */
  private resting = new Set<string>();
  /** Your presses that wait for the running ticket, by project: nothing new starts before them. */
  private queued = new Map<string, number>();
  /** Projects where no ticket starts for a moment, while part of a goal is thrown away. */
  private still = new Set<string>();
  /** Set off when the app closes: it ends the AIs that work outside a run, like one sorting out a clash. */
  private readonly quit = new AbortController();
  private closing = false;
  private awake = false;

  /** Switch it on or off. On, finished tickets don't hold the line; nothing is kept, pushed or deployed until you're back. */
  async setAway(id: string, raw: unknown) {
    const b = (raw ?? {}) as { on?: unknown; at?: unknown; tickets?: unknown };
    const p = await this.project(id);
    const was = this.away.get(id);
    if (b.on !== true) {
      // The ticket that is running goes on: you are here to look at it.
      if (was) was.at = null;
      this.away.delete(id);
      this.awayEnded.delete(id);
      this.lineGoesOn(id);
      this.here(id);
    } else {
      if (!(await this.hasHistory(p.path))) throw new AppError("This needs git: without it the team changes your files directly, and each ticket would build on work you haven't seen.", 409);
      let next: Away;
      try {
        next = newAway(b);
      } catch (err) {
        throw new AppError((err as Error).message, err instanceof AwayError ? 400 : 500);
      }
      if (was) Object.assign(was, { at: next.at, tickets: next.tickets });
      else {
        const why = await this.awayWhy(p, next);
        if (why) throw new AppError(why, 409);
        this.away.set(id, next);
        this.lineGoesOn(id);
        this.here(id);
      }
      this.awayEnded.delete(id);
      for (const k of this.busy.keys()) if (k.startsWith(this.slotKey(id, ""))) this.running.get(k)!.away = true;
    }
    this.wakeLock();
    await this.pumpTickets(id).catch(() => undefined);
    return this.awayView(id);
  }

  private awayView(id: string) {
    const a = this.away.get(id);
    return { on: !!a, at: a?.at ?? AWAY_AT, tickets: a?.tickets ?? AWAY_TICKETS, ended: this.awayEnded.get(id) ?? null, stopped: this.lineStopped(id) };
  }

  private async awayWhy(p: Project, a: Away): Promise<string | null> {
    const recipe = await loadRecipe(p.path).catch(() => defaultRecipe());
    const agents = recipe.team ? recipe.team.members.map((m) => m.cli) : recipe.only ? [recipe.only] : ["claude", "codex"];
    return awayStop(a, agents, await this.planLimits(), recipe.usage.warnAt, new Date());
  }

  /** It stops by itself. Another office's ticket stops at the same percentage, as its own numbers come in. */
  private endAway(id: string, why: string): void {
    if (!this.away.delete(id)) return;
    this.awayEnded.set(id, why);
    this.resting.add(id);
    this.wakeLock();
  }

  /** You pressed something in this project, so you are here: its line goes on the usual way. */
  here(id: string): void {
    this.resting.delete(id);
  }

  /** You pressed Stop while you were away. Kept with the app's choices, so closing the app doesn't set the line going. */
  private lineStopped(id: string): boolean {
    return LINE_STOPPED + id in this.kept();
  }

  /** You started the line again, or asked for work. Other presses, like closing a ticket, leave it stopped. */
  private lineGoesOn(id: string): void {
    if (!this.lineStopped(id)) return;
    this.keepChoices({ [LINE_STOPPED + id]: null });
    this.awayEnded.delete(id);
    this.resting.delete(id);
  }

  /** For a run: where the 5-hour limit stops it, as long as it goes on without you. */
  private awayStopAt(id: string): () => number | null {
    let a = this.away.get(id);
    return () => (a = this.away.get(id) ?? a)?.at ?? null;
  }

  /** The computer stays awake only while a ticket is being worked on without you. */
  private wakeLock(): void {
    const on = [...this.away.keys()].some((id) => this.anyBusy(id));
    if (on !== this.awake) this.opts.keepAwake?.((this.awake = on));
  }

  /** How a ticket ended while you were away: too many failures or a limit end it. */
  private async noteAway(id: string, slot: Slot): Promise<void> {
    const a = this.away.get(id);
    const p = a && slot.ticket && slot.last ? await this.project(id).catch(() => null) : null;
    if (!a || !p) return;
    const t = await new TicketStore(p.path).get(slot.ticket!);
    const run = await new RunStore(p.path).load(slot.last!).catch(() => null);
    for (const [agent, c] of Object.entries(run?.cost ?? {})) if (c.steps || c.tokens) a.used.add(agent);
    if (t?.status === "failed") a.failed++;
    else if (t && !WORKS.includes(t.status)) a.failed = 0;
    if (run?.brake?.away) this.endAway(id, `Your 5-hour limit reached ${run.brake.away}%, where you said to stop.`);
    else if (run?.status === "paused" && run.resumeAt) this.endAway(id, "An AI reached its usage limit. The ticket it was on goes on by itself once the limit resets.");
  }

  /**
   * Work on your checkout that you pressed for. While a ticket runs that started without you, it waits for that ticket
   * to end and goes before the next one, so you can keep finished work without stopping the line.
   */
  private async yourTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
    const waits = () => this.mainBusy(id) && ([...this.busy.keys(), ...this.moving.keys()].some((k) => k.startsWith(this.slotKey(id, "")) && (this.running.get(k)?.away || this.moving.get(k)?.slot.away)) || (this.queued.get(id) ?? 0) > 1);
    this.queued.set(id, (this.queued.get(id) ?? 0) + 1);
    try {
      while (waits()) {
        await new Promise((r) => setTimeout(r, 100));
        if (this.closing) throw new AppError("The app is closing, so nothing was changed.", 409);
      }
      return await this.withCheckout(id, work);
    } finally {
      const left = this.queued.get(id)! - 1;
      if (left) this.queued.set(id, left);
      else this.queued.delete(id);
      if (!left) this.flows.set(this.slotKey(id, "\u0000turn"), this.pumpTickets(id).catch(() => undefined));
    }
  }

  // ---- One goal, many tickets ----------------------------------------------------------------------

  /** Why the last split came to nothing, by project, until the next one. */
  private splitFailed = new Map<string, string>();
  private splitting = new Set<string>();

  /** The list that waits for your OK, or how making it stands. */
  async goal(id: string): Promise<{ working: boolean; failed: string | null; draft: GoalDraft | null }> {
    const p = await this.project(id);
    return { working: this.splitting.has(id), failed: this.splitFailed.get(id) ?? null, draft: await loadDraft(p.path) };
  }

  /** Split a goal into tickets: one read-only call to whoever answers questions. Nothing starts until you OK the list. */
  async splitGoal(id: string, raw: unknown): Promise<{ working: boolean }> {
    const b = (raw ?? {}) as { message?: unknown; office?: unknown };
    const text = typeof b.message === "string" ? b.message.trim() : "";
    if (!text) throw new AppError("Say what you want done first.");
    if (text.length > MAX_TASK) throw new AppError(`Keep the message under ${MAX_TASK} characters.`);
    const p = await this.project(id);
    if (await loadDraft(p.path)) throw new AppError("There is a list waiting for your OK already. Make its tickets or throw it away first.", 409);
    const office = typeof b.office === "string" && b.office ? b.office : null;
    let recipe: Recipe, where: OfficeRef, r: Route;
    try {
      recipe = await this.forWork(p, office);
      where = this.officeIn(recipe, office);
      this.refuseEmpty(recipe, office);
      if (recipe.offices.length) recipe = recipeForOffice(recipe, office);
      r = route(`/ask ${text.replace(/^\/(?:ask|do|plan)\b\s*/i, "")}`, recipe, { limits: await new UsageStore(join(p.path, STATE_DIR)).load() });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError((err as Error).message);
    }
    this.needTools(recipe);
    if (this.busyIn(id, where)) throw this.busyError(id, where, "A task is already running in this project. Split the goal once it's done.");
    const key = this.slotKey(id, where.id), slot: Slot = { run: null, error: null, chat: null, stop: new AbortController(), stopping: false };
    this.busy.set(key, where);
    this.running.delete(key);
    this.running.set(key, slot);
    this.splitting.add(id);
    this.splitFailed.delete(id);
    const done = this.split(p, recipe, r, where.hasOffices ? where.id : null, slot.stop.signal)
      .catch((err: Error) => void this.splitFailed.set(id, slot.stopping ? "You stopped it." : err.message))
      .finally(() => {
        this.busy.delete(key);
        this.splitting.delete(id);
        return this.pumpTickets(id).catch(() => undefined);
      });
    this.finished.set(this.slotKey(id, "\u0000goal"), done.then(() => undefined));
    return { working: true };
  }

  private async split(p: Project, recipe: Recipe, r: Route, office: string | null, signal: AbortSignal): Promise<void> {
    const adapter = this.adaptersFor(recipe)[r.agent];
    if (!adapter) throw new Error(`${labelOf(r.agent)} isn't set up here.`);
    const memory = [new AboutYou().forPrompt(), await new Brain(p.path, recipe.brain).readMemory({ focus: r.text }).catch(() => "")].filter(Boolean).join("\n\n");
    const res = await adapter.run({ prompt: splitPrompt(r.text, memory), cwd: p.path, access: "read", schema: SPLIT_SCHEMA, model: deskModelFor(recipeForRoute(recipe, r), r.agent, 1), light: recipe.saving?.lightStart, signal });
    if (res.limits) await new UsageStore(join(p.path, STATE_DIR)).record(r.agent, res.limits).catch(() => undefined);
    if (res.kind !== "ok") throw new Error(res.message);
    const list = readSplit(res.output);
    if (!list) throw new Error("It didn't come back as a list of tickets. Try again, or send the message as one ticket.");
    await saveDraft(p.path, { message: r.text, office, ...list, tokens: res.tokens ?? null, at: new Date().toISOString() });
  }

  /** Make the tickets from the list as you left it, all or none. They build on each other in this order. */
  async makeGoal(id: string, raw: unknown): Promise<Ticket[]> {
    const p = await this.project(id);
    return inTurn(`${p.path}\u0000goal`, async () => {
      const d = await loadDraft(p.path);
      if (!d) throw new AppError("There is no list waiting any more.", 409);
      const list = (raw as { tickets?: unknown } | null)?.tickets;
      if (!Array.isArray(list) || !list.length) throw new AppError("Leave at least one ticket in the list.");
      if (list.length > MAX_PARTS) throw new AppError(`Keep it to ${MAX_PARTS} tickets.`);
      const inputs = list.map((t: Record<string, unknown> | null, i) => {
        try {
          return checkTicket({ title: t?.title, description: t?.description, acceptance: t?.acceptance, type: "change", priority: "normal", ...(d.office ? { office: d.office } : {}) });
        } catch (err) {
          throw new AppError(`Ticket ${i + 1}: ${(err as Error).message}`);
        }
      });
      if (d.office) await this.officeFor(p, d.office);
      const store = new TicketStore(p.path), goal = `G-${Date.now().toString(36)}`, out: Ticket[] = [];
      for (const [i, input] of inputs.entries()) out.push(await store.create({ ...input, ...(inputs.length > 1 ? { goal: { id: goal, title: d.title, n: i + 1, of: inputs.length } } : {}) }));
      await saveDraft(p.path, null);
      this.lineGoesOn(id);
      await this.pumpTickets(id).catch(() => undefined);
      return out;
    });
  }

  async dropGoal(id: string): Promise<{ ok: true }> {
    const p = await this.project(id);
    await saveDraft(p.path, null);
    this.splitFailed.delete(id);
    return { ok: true };
  }

  /** For tests and for quitting: wait until every office's current run in a project ends, and any ticket work they set off. */
  async settle(id: string): Promise<void> {
    const pre = this.slotKey(id, "");
    const pending = () => [...this.finished, ...this.flows].filter(([k]) => k.startsWith(pre)).map(([, v]) => v);
    for (;;) {
      const a = pending();
      const c = this.ticketWrites;
      await Promise.all(a);
      await c;
      const b = pending();
      if (b.length === a.length && b.every((x, i) => x === a[i]) && this.ticketWrites === c) return;
    }
  }

  // ---- Tickets ----------------------------------------------------------------------------------

  /** Ticket writes go one at a time, so a status from an event never lands after a later one. */
  private ticketWrites: Promise<unknown> = Promise.resolve();

  private queueTicket(fn: () => Promise<unknown>): Promise<unknown> {
    const next = this.ticketWrites.then(fn).catch(() => undefined);
    this.ticketWrites = next;
    return next;
  }

  private async ticketGlance(id: string, dir: string): Promise<TicketGlance & { all: Ticket[] }> {
    const all = await new TicketStore(dir).list().catch(() => [] as Ticket[]);
    const latest = [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    const last = latest?.history[latest.history.length - 1];
    const soon = this.shipsSoon(id);
    return {
      waiting: all.filter((t) => WAITS_ON_YOU.includes(t.status) && !shipsItself(t, soon)).length,
      open: all.filter((t) => !FINISHED.includes(t.status)).length,
      latest: latest ? { id: latest.id, title: latest.title, status: latest.status, label: ticketLabel(latest, soon), note: last?.note ?? "", at: latest.updatedAt, shipsItself: shipsItself(latest, soon) } : null,
      stopped: this.lineStopped(id),
      all,
    };
  }

  /** What the work going on does right now, by run and by ticket. From memory alone, so the window can ask often. */
  live(id: string): { runs: Record<string, LiveView>; tickets: Record<string, LiveView> } {
    const runs: Record<string, LiveView> = {}, tickets: Record<string, LiveView> = {};
    for (const k of this.keysOf(id)) {
      const s = this.running.get(k)!;
      if (!this.busy.has(k) || !s.live) continue;
      if (s.run) runs[s.run] = s.live.view();
      if (s.ticket) tickets[s.ticket] = s.live.view();
    }
    return { runs, tickets };
  }

  /** Your tickets, newest first, the ones to do in the order they run (`line`), and whether finished tickets ship on their own. */
  async tickets(id: string): Promise<{ /** Haiku just lost small tickets, and you haven't pressed OK on that. */ haikuLost?: boolean; away: ReturnType<AppEngine["awayView"]>; tickets: ShownTicket[]; line: string[]; autoShip: boolean; labels: typeof STATUS_LABEL; checkoutBusy: boolean }> {
    const p = await this.project(id);
    const recipe = await loadRecipe(p.path).catch(() => defaultRecipe());
    const runs = new RunStore(p.path);
    const all = await new TicketStore(p.path).list();
    const soon = this.shipsSoon(id);
    const past = await runs.list().catch(() => [] as RunState[]);
    const saved = await this.savedWork(p, all, past);
    const mainId = mainOffice(recipe).id, stopped = this.lineStopped(id);
    const held = (t: Ticket): string | null => {
      if (t.status !== "new") return null;
      if (stopped) return "The line is stopped. Start it again at the top of Tickets.";
      const on = this.away.has(id) ? null : all.find((x) => atBrake(x) && (x.office ?? mainId) === (t.office ?? mainId));
      return on ? `Waits for your answer on ${on.id}, which paused before using more of your limit.` : null;
    };
    const trial = await this.haikuTrial().catch(() => null);
    const tickets = await Promise.all(
      all.map(async (t): Promise<ShownTicket> => {
        const run = t.run && !FINISHED.includes(t.status) ? await runs.load(t.run).catch(() => null) : null;
        const changes = this.taken.get(this.takeKey(p.id, t.id)) !== "ship" ? run?.changes : null;
        const slot = this.keysOf(id).filter((k) => this.busy.has(k)).map((k) => this.running.get(k)!).find((s) => s.ticket === t.id);
        const limit = WORKS.includes(t.status) ? (slot?.limit ?? (run?.brake && brakeUsed(run.brake) ? limitUsed(run.brake) : null)) : null;
        const was = past.find((r) => r.id === t.run)?.changes;
        const undo = was?.kept && was.commit && !this.taken.has(this.takeKey(p.id, t.id)) ? { done: !!was.undone } : null;
        const on = run?.stack && !run.changes ? all.find((x) => x.id === run.stack!.ticket) : null;
        const first = on && !past.find((r) => r.id === on.run)?.changes?.kept ? on.id : null;
        const later = t.goal && !was?.kept ? builtOn(t, all, (x) => past.find((r) => r.id === x.run)).map((x) => x.id) : [];
        const moves = run && !slot ? this.moveTo(run) : null;
        const part = run?.pm?.haiku, crew = part && !part.left && !t.model ? crewOf(run!.recipe) : null;
        return { ...t, ...(crew ? { haiku: { n: trial?.n ?? 0, well: trial?.well ?? 0, check: part!.check, usual: usualModel(crew, pmSettings(run!.recipe)) } } : {}), moveTo: moves && labelOf(moves), first, later, held: held(t), limit, undo, saved: saved.get(t.id) ?? [], column: columnOf(t, soon), shipsItself: shipsItself(t, soon), installing: t.status === "needs-install" && this.installing.has(id), goesOn: t.status === "failed" && !!((await this.unfinished(p, t)) ?? (await this.finishedWork(p, t))), kept: changes?.kept ? { target: changes.target, commit: changes.commit } : null, ...(run ? { tokens: tokensOf(run) } : {}), pictures: FINISHED.includes(t.status) ? [] : (await attachedTo(p.path, t.id)).map((f) => `${t.id}/${basename(f)}`) };
      }),
    );
    const lost = trial?.stage === "back" && this.kept()[HAIKU_TOLD] !== this.haikuSince();
    return { ...(lost ? { haikuLost: true } : {}), away: this.awayView(id), tickets, line: inLine(all).map((t) => t.id), autoShip: !!recipe.tickets?.autoShip, labels: STATUS_LABEL, checkoutBusy: this.mainBusy(id) };
  }

  /** Every ticket of these projects with its runs. */
  private async judged(projects: Project[]): Promise<Judged[]> {
    const items: Judged[] = [];
    for (const p of projects) {
      const tickets = await new TicketStore(p.path).list(), byTicket = new Map<string, RunState[]>();
      for (const r of tickets.length ? await new RunStore(p.path).list().catch(() => [] as RunState[]) : []) {
        const t = ticketFor(r, tickets);
        if (t) byTicket.set(t.id, [...(byTicket.get(t.id) ?? []), r]);
      }
      for (const ticket of tickets) items.push({ project: p.id, ticket, runs: byTicket.get(ticket.id) ?? [] });
    }
    return items;
  }

  /** How your finished tickets went, in this project or in all of them. It only reads what is saved. */
  async results(id: string, o: { all?: boolean; days?: number | null } = {}) {
    const mine = await this.project(id), projects = await this.load();
    const every = await this.judged(projects), own = every.filter((x) => x.project === mine.id);
    const names = new Map(projects.map((p) => [p.id, p.name]));
    const card = scorecard(o.all ? every : own, { days: o.days ?? null });
    const named = <T extends { project: string }>(l: T) => ({ ...l, name: names.get(l.project) ?? "" });
    return { ...card, ask: card.ask.map(named), said: card.said.map(named), ...(await this.modelAdvice(mine, own, every)) };
  }

  /** The offices of a recipe where a ticket's model can be picked. */
  private pickOffices(recipe: Recipe): Recipe[] {
    const copies = recipe.offices.length ? listOffices(recipe).filter((x) => x.flow !== "simple" && !emptyOffice(recipe, x)).map((x) => recipeForOffice(recipe, x.id)) : [recipe];
    return copies.filter(picksModel);
  }

  /** What Results says about which model builds: Haiku's turn on small tickets, and best quality when normal ones go badly. */
  private async modelAdvice(p: Project, own: Judged[], every: Judged[]) {
    const recipe = await loadRecipe(p.path).catch(() => null), offices = recipe ? this.pickOffices(recipe) : [];
    const office = offices.find((r) => !trialProblem(r)) ?? offices[0];
    const since = this.haikuSince(), settings = office && pmSettings(office), usual = office && usualModel(crewOf(office)!, settings!);
    if (!office || !settings || !usual || usual === "Haiku") return { haiku: null, best: null };
    const was = scorecard(every, { days: null }).models.find((m) => m.size === "small" && m.model === usual);
    const trial = since ? trialOf(every, since) : null;
    const normal = lastOf(own, "normal", usual);
    const bad = normal.filter((well) => !well).length;
    return {
      haiku: { stage: trial?.stage ?? (this.kept()[HAIKU] === "no" ? ("quiet" as const) : ("offer" as const)), n: trial?.n ?? 0, well: trial?.well ?? 0, usual, was: was ? { n: was.n, well: was.well, percent: was.percent } : null, problem: trialProblem(office) },
      best: !settings.best && bad >= 2 ? { n: normal.length, well: normal.length - bad, usual } : null,
    };
  }

  /** Since when Haiku has its turn on small tickets, or null. */
  private haikuSince(): string | null {
    const v = this.kept()[HAIKU];
    return v?.startsWith("on:") ? v.slice(3) : null;
  }

  private trialSeen: { at: number; since: string; trial: HaikuTurn } | null = null;

  /** How Haiku's turn goes, in all your projects together. The board asks every few seconds, so a fresh answer is used again. */
  private async haikuTrial(fresh = false): Promise<HaikuTurn | null> {
    const since = this.haikuSince();
    if (!since) return null;
    if (fresh || !this.trialSeen || this.trialSeen.since !== since || Date.now() - this.trialSeen.at > 5000) this.trialSeen = { at: Date.now(), since, trial: trialOf(await this.judged(await this.load()), since) };
    return this.trialSeen.trial;
  }

  /** What a new ticket's run hears of it. */
  private async haikuFirst(): Promise<Pick<PmStart, "haiku">> {
    const trial = await this.haikuTrial(true);
    return trial && trial.stage !== "back" ? { haiku: { check: trial.stage === "checking" } } : {};
  }

  /** Your press on Haiku's box in Results. try: it gets small tickets from now on, counted from none. */
  async setHaiku(id: string, body: { do?: unknown; usual?: unknown }): Promise<{ ok: true }> {
    const p = await this.project(id);
    if (body.do === "stop" || body.do === "no") return this.keepChoices({ [HAIKU]: "no" });
    if (body.do === "seen") return this.keepChoices({ [HAIKU_TOLD]: this.haikuSince() });
    if (body.do !== "try") throw new AppError("Pick Try Haiku or Not now.");
    const recipe = await loadRecipe(p.path), offices = this.pickOffices(recipe);
    if (!offices.length) throw new AppError("This works where one Claude session does the whole office's work.");
    if (offices.every(trialProblem)) {
      const problem = trialProblem(offices[0]!)!;
      if (problem.kind === "qa") throw new AppError("Hire a QA worker first. The first 5 tickets need someone to check them.");
      // Your own pick on the Team page wins, so it goes only when you say so.
      if (body.usual !== true) throw new AppError(`${problem.name} has a model you picked on the Team page, and that wins.`);
      const at = offices[0]!.team!.members.find((m) => m.name === problem.name)!, main = mainOffice(recipe).id;
      for (const m of recipe.team!.members) if (m.name === at.name && (m.office ?? main) === (at.office ?? main)) m.model = null;
      await this.saveRecipe(p, recipe, "That change");
    }
    return this.keepChoices({ [HAIKU]: `on:${new Date().toISOString()}`, [HAIKU_TOLD]: null });
  }

  /** The model you want on one ticket. It wins from its next step on, and work going on now hears it at once. */
  async pickModel(id: string, ticket: string, raw: unknown): Promise<Ticket> {
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    if (FINISHED.includes(t.status)) throw new AppError("That ticket is finished.", 409);
    this.refuseTaken(p.id, t.id);
    let model: string | undefined;
    if (raw === "usual") {
      const recipe = t.run ? (await this.loadRun(p, t.run)).recipe : recipeForOffice(await loadRecipe(p.path), t.office), crew = crewOf(recipe);
      if (!crew) throw new AppError("This ticket has no model to pick.");
      model = usualModel(crew, pmSettings(recipe)).toLowerCase();
    } else {
      try {
        model = pickedModel(raw);
      } catch (err) {
        throw new AppError((err as Error).message);
      }
    }
    if (!model) throw new AppError("Pick a model.");
    const moved = await store.move(t.id, t.status, `You picked ${model.replace(/^./, (c) => c.toUpperCase())} for it.`, { model });
    if (WORKS.includes(t.status)) this.interrupt(p.id, t.id);
    return moved ?? t;
  }

  /** What each step of a ticket was sent, what it opened by itself, and where its tokens went. Reads only what is saved. */
  async sent(id: string, ticket: string) {
    const p = await this.project(id), { t } = await this.ticketOf(p, ticket);
    return { ticket: t.id, title: t.title, on: (await loadRecipe(p.path)).brain.keepSent, steps: (await sentFor(p.path, t.id)).map(sentView) };
  }

  // ---- Your rules, kept short -------------------------------------------------------------------

  private async ruleBook(p: Project): Promise<{ book: RuleBook; recipe: Recipe; brain: Brain }> {
    const recipe = await loadRecipe(p.path), brain = new Brain(p.path, recipe.brain);
    const book = new RuleBook(p.path, brain, {
      read: async () => pmSettings(await loadRecipe(p.path)).rules,
      save: async (rules) => {
        const now = await loadRecipe(p.path);
        await this.saveRecipe(p, { ...now, pm: { ...pmSettings(now), rules } }, "That rule");
      },
    });
    return { book, recipe, brain };
  }

  /** The adapter that looks at the rules' meaning: Claude's own, on Haiku. */
  private lookAdapter(recipe: Recipe): AgentAdapter | null {
    return this.adaptersFor(recipe).claude ?? null;
  }

  /** What your rules take in every session, and the ones that say the same or clash. It uses no AI. */
  async rules(id: string) {
    const p = await this.project(id), { book } = await this.ruleBook(p);
    return { ...(await book.view()), looking: this.looking.has(p.id) };
  }

  /** The projects whose rules an AI looks at now. */
  private looking = new Set<string>();

  /** Your press on the rules card: take a rule out, settle a pair, take the last press back, or ask an AI to look at their meaning. */
  async setRules(id: string, body: { do?: unknown; key?: unknown; text?: unknown; where?: unknown; raw?: unknown }) {
    const p = await this.project(id), { book, recipe, brain } = await this.ruleBook(p);
    const how = body.do;
    if (how === "look") await this.lookAtRules(p, book, recipe);
    else {
      if ((how !== "remove" || !PLACES.includes(body.where as Place)) && how !== "first" && how !== "second" && how !== "write" && how !== "both" && how !== "undo") throw new AppError("Pick what to do.");
      try {
        await (how === "remove" ? book.remove(body.where as Place, String(body.raw ?? "")) : how === "undo" ? book.undo() : book.settle(String(body.key ?? ""), how, String(body.text ?? "")));
      } catch (err) {
        throw err instanceof AppError ? err : new AppError((err as Error).message, 409);
      }
      if (how !== "both" && recipe.brain.agentFiles) await syncAgentFiles(p.path, brain).catch((err: Error) => logProblem("rules", err));
    }
    return this.rules(id);
  }

  private async lookAtRules(p: Project, book: RuleBook, recipe: Recipe): Promise<void> {
    const adapter = this.lookAdapter(recipe), lines = await book.forLook();
    if (lines.length < 2) throw new AppError("There are fewer than 2 rules, so nothing to compare.", 409);
    if (this.looking.has(p.id)) throw new AppError("An AI is looking at them already.", 409);
    this.looking.add(p.id);
    // An empty folder of its own: it gets the rules and none of your code.
    const cwd = await mkdtemp(join(tmpdir(), "ai-connectors-rules-"));
    try {
      const check = adapter && (await adapter.check());
      if (!check?.ok) throw new AppError("This needs Claude Code. Connect it in Settings first.", 409);
      const out = await adapter!.run({ prompt: meaningPrompt(lines), cwd, access: "read", schema: MEANING_SCHEMA, model: "haiku", signal: this.quit.signal, ...(tooOld(check.version) ? { light: true } : { practice: true }) });
      if (out.limits) await new UsageStore(join(p.path, STATE_DIR)).record("claude", out.limits).catch(() => undefined);
      const pairs = out.kind === "ok" ? readMeaning(lines, out.output) : null;
      if (!pairs) throw new AppError(out.kind === "ok" ? "The answer didn't fit, so nothing changed. Try again." : `It couldn't look: ${out.message}`, 409);
      await book.saveLook(lines, pairs);
    } finally {
      this.looking.delete(p.id);
      await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  // ---- Practice ---------------------------------------------------------------------------------

  /** The practice going on, one at a time in the whole app. Only your press starts one. */
  private practising: { project: string; stop: AbortController; ticket: string; step: "build" | "check"; n: number; of: number } | null = null;

  /** The office a practice goes by: the first one where one Claude session does the work. */
  private practiceOffice(recipe: Recipe): { recipe: Recipe; adapter: AgentAdapter; crew: Crew } | null {
    const office = this.pickOffices(recipe)[0], crew = office && crewOf(office);
    const adapter = crew && this.adaptersFor(recipe)[crew.pm.agent];
    return adapter ? { recipe: office, adapter, crew } : null;
  }

  private async practiceChoices(p: Project): Promise<Array<Choice & { base: string }>> {
    const all = await Promise.all(choices(await this.judged([p])).slice(0, 40).map(async (c) => ({ ...c, base: await startOf(p.path, c.commit) })));
    return all.filter((c): c is Choice & { base: string } => !!c.base);
  }

  /** What the Practice view shows: your tickets, what a practice would take, and how the last one did next to the mark. It uses no AI. */
  async practice(id: string) {
    const p = await this.project(id), saved = await loadRecipe(p.path), office = this.practiceOffice(saved), store = new PracticeStore(p.path);
    const { picked, mark, rounds } = await store.load(), found = office ? await this.practiceChoices(p) : [];
    const on = this.practising;
    const rules = office && (await practiceRules(p.path, new Brain(p.path, saved.brain), office.recipe));
    const last = rounds.at(-1) ?? null, first = rounds.find((r) => r.id === mark) ?? null;
    return {
      problem: !office ? "Practice needs an office where one Claude agent does the work. Other AIs can't be kept from running commands." : null,
      on: on && { here: on.project === p.id, ticket: on.ticket, step: on.step, n: on.n, of: on.of },
      choices: found.map((c) => ({ id: c.ticket.id, title: c.ticket.title, points: c.ticket.acceptance.length, estimate: Object.fromEntries(PICKS.map((m) => [m, practiceEstimate(c, office!.recipe, m)])) })),
      picked: picked.filter((t) => found.some((c) => c.ticket.id === t)),
      max: MAX_PRACTICE,
      usual: office ? usualModel(office.crew, pmSettings(office.recipe)).toLowerCase() : "sonnet",
      percent: !!office?.recipe.saving?.oneSession,
      rules: rules && { n: rules.n, changed: !!last && last.rules.mark !== rules.mark },
      mark: first,
      last,
      compared: first && last && first !== last ? compare(first, last) : null,
    };
  }

  /** Your press in the Practice view. */
  async setPractice(id: string, body: { do?: unknown; tickets?: unknown; model?: unknown }): Promise<{ ok: true }> {
    const p = await this.project(id), store = new PracticeStore(p.path);
    if (body.do === "stop") {
      if (this.practising?.project === p.id) this.practising.stop.abort();
      return { ok: true };
    }
    if (body.do === "mark") {
      await store.change((x) => {
        const last = x.rounds.at(-1);
        if (last) x.mark = last.id;
      });
      return { ok: true };
    }
    if (body.do !== "start" && body.do !== "go") throw new AppError("Pick what to do.");
    if (this.closing) throw new AppError("The app is closing.", 409);
    if (this.practising) throw new AppError("A practice is going on already. Wait for it, or stop it first.", 409);
    if (this.anyBusy(p.id)) throw new AppError("The team is working on this project. Practise once that's done, so your limit goes to one thing at a time.", 409);
    // From here on nothing else can start one, also while the lines below wait.
    const on = (this.practising = { project: p.id, stop: new AbortController(), ticket: "", step: "build" as const, n: 1, of: 1 } as NonNullable<AppEngine["practising"]>);
    try {
      const saved = await loadRecipe(p.path), office = this.practiceOffice(saved);
      if (!office) throw new AppError("Practice needs an office where one Claude agent does the work.", 409);
      const check = await office.adapter.check();
      if (!check.ok) throw new AppError(check.message ?? "Claude Code can't start.", 409);
      if (tooOld(check.version)) throw new AppError("Practice needs Claude Code 2.1.248 or newer, which can keep an AI from running anything. Update Claude Code, then try again.", 409);
      const found = await this.practiceChoices(p);
      let round: Round | undefined;
      if (body.do === "go") {
        round = (await store.load()).rounds.at(-1);
        if (!round || round.results.length >= round.tickets.length) throw new AppError("There is nothing left to practise in the last one.", 409);
        goOnBrake(round.brake);
        round.ask = null;
      } else {
        const usual = usualModel(office.crew, pmSettings(office.recipe)).toLowerCase();
        const model = pickedModel(body.model) ?? PICKS.find((m) => m === usual) ?? "sonnet";
        const tickets = Array.isArray(body.tickets) ? [...new Set(body.tickets.map(String))] : [];
        if (!tickets.length || tickets.length > MAX_PRACTICE || !tickets.every((t) => found.some((c) => c.ticket.id === t))) throw new AppError(`Pick 1 to ${MAX_PRACTICE} tickets from the list.`);
        const rules = await practiceRules(p.path, new Brain(p.path, saved.brain), office.recipe);
        const at = new Date();
        round = { id: String(at.getTime()), at: at.toISOString(), model, rules: { n: rules.n, mark: rules.mark }, tickets, results: [], ask: null, brake: newBrake(ticketBrake(office.recipe)) };
      }
      const now = round;
      await store.change((x) => {
        x.rounds = [...x.rounds.filter((r) => r.id !== now.id), now];
        x.picked = now.tickets;
        x.mark ??= now.id;
      });
      on.of = now.tickets.length;
      const work = this.practiseAll(p, saved, office, found, now, on).finally(() => (this.practising = null));
      this.flows.set(this.slotKey(p.id, "\u0000practice"), work);
      return { ok: true };
    } catch (err) {
      this.practising = null;
      throw err;
    }
  }

  private async practiseAll(p: Project, saved: Recipe, office: NonNullable<ReturnType<AppEngine["practiceOffice"]>>, found: Array<Choice & { base: string }>, round: Round, on: NonNullable<AppEngine["practising"]>): Promise<void> {
    const store = new PracticeStore(p.path), usage = new UsageStore(join(p.path, STATE_DIR)), agent = office.crew.pm.agent;
    const put = (edit: (r: Round) => void) => store.change((x) => x.rounds.filter((r) => r.id === round.id).forEach(edit));
    let reading: LimitReading | undefined;
    startBrake(round.brake, (await usage.load())[agent], new Date());
    let ask: string | null = null;
    try {
      for (const ticket of round.tickets.filter((t) => !round.results.some((r) => r.ticket === t))) {
        if (brakeHit(round.brake)) {
          ask = `This practice used ${brakeUsed(round.brake)}% of your 5-hour limit, so it waits for you. Go on gives it ${round.brake.step}% more.`;
          break;
        }
        const c = found.find((x) => x.ticket.id === ticket);
        Object.assign(on, { ticket, step: "build", n: round.results.length + 1 });
        const gone: Practised = { ticket, title: ticket, at: new Date().toISOString(), end: "failed", said: "Its starting code isn't in git any more.", points: [], tokens: 0 };
        const { result, diff } = c
          ? await practise({
              ticket: c.ticket, repo: p.path, base: c.base, folder: join(this.practiceFolder, `${p.id.replace(/[^\w-]/g, "_")}-${Date.now()}`), recipe: office.recipe, crew: office.crew, adapter: office.adapter, model: round.model,
              memory: (await practiceRules(p.path, new Brain(p.path, saved.brain), office.recipe, !!c.ticket.issue)).memory,
              estimate: practiceEstimate(c, office.recipe, round.model),
              signal: on.stop.signal,
              onLimits: (r) => readBrake(round.brake, (reading = r)),
              onStep: (step) => (on.step = step),
            })
          : { result: gone, diff: "" };
        await store.saveDiff(round.id, ticket, diff).catch((err: Error) => logProblem("practice", err));
        round.results.push(result);
        await put((r) => Object.assign(r, { results: round.results, brake: round.brake }));
      }
    } catch (err) {
      ask = on.stop.signal.aborted ? "It was stopped." : err instanceof LimitReached ? `Claude's limit is reached: ${err.message}` : `It couldn't go on: ${(err as Error).message}`;
      if (!on.stop.signal.aborted && !(err instanceof LimitReached)) logProblem("practice", err as Error);
    }
    restBrake(round.brake);
    await put((r) => Object.assign(r, { ask, brake: round.brake })).catch((err: Error) => logProblem("practice", err));
    if (reading) await usage.record(agent, reading).catch(() => undefined);
  }

  private get practiceFolder(): string {
    return join(this.opts.configDir, "practice");
  }

  /** The changes of one ticket in the mark and in the last practice, side by side. */
  async practiceDiffs(id: string, ticket: string) {
    const p = await this.project(id), store = new PracticeStore(p.path), { rounds, mark } = await store.load();
    const one = async (r: Round | undefined) => {
      const result = r?.results.find((x) => x.ticket === ticket);
      if (!r || !result) return null;
      const diff = await store.diff(r.id, ticket);
      return { at: r.at, model: r.model, result, gone: diff === null, ...shownDiff(diff ?? "") };
    };
    const last = rounds.at(-1);
    return { ticket, mark: last?.id === mark ? null : await one(rounds.find((r) => r.id === mark)), last: await one(last) };
  }

  /** Delete the saved text of one ticket, or of the whole project. */
  async deleteSent(id: string, ticket?: string): Promise<{ ok: true }> {
    const p = await this.project(id);
    await dropSent(p.path, ticket === undefined ? undefined : (await this.ticketOf(p, ticket)).t.id);
    return { ok: true };
  }

  /** Your answer to why a ticket was closed or undone. */
  async judgeTicket(id: string, ticket: string, why: unknown, said?: unknown): Promise<Ticket> {
    const p = await this.project(id);
    if (!WHYS.includes(why as Why)) throw new AppError("Pick one of the three answers.");
    const { store } = await this.ticketOf(p, ticket);
    const t = await store.judge(ticket, why as Why);
    if (!t) throw new AppError("That ticket isn't closed.", 409);
    this.trialSeen = null;
    // Your own sentence on what was wrong is offered as a rule, with no AI in between.
    if (why === "bad" && typeof said === "string" && !t.issue && (await loadRecipe(p.path)).brain.learn) new AboutYou().offer(said, basename(p.path), { ticket: t.id, path: p.path });
    return t;
  }

  /** How many files each left-behind run changes, by run and when it was last saved: asking git every few seconds would be slow. */
  private leftFiles = new Map<string, number>();

  /** The work that closed and started-over tickets left behind, by ticket. */
  private async savedWork(p: Project, tickets: Ticket[], runs?: RunState[]): Promise<Map<string, SavedWork[]>> {
    const out = new Map<string, SavedWork[]>();
    for (const r of runs ?? (await new RunStore(p.path).list().catch(() => []))) {
      const t = ticketFor(r, tickets);
      if (!t || !r.worktree || !leftBehind(r, t) || !existsSync(r.worktree.path)) continue;
      const key = [p.id, r.id, r.updatedAt].join("\u0000");
      const files = this.leftFiles.get(key) ?? (await changedFiles(r.worktree.path, r.worktree.base).then((f) => f.length, () => 0));
      this.leftFiles.set(key, files);
      if (files) out.set(t.id, [...(out.get(t.id) ?? []), { run: r.id, branch: r.worktree.branch, path: r.worktree.path, files, finished: r.status === "done" }]);
    }
    return out;
  }

  /** Put the tickets still to do in your order. Critical ones stay on top whatever it says. */
  async orderTickets(id: string, ids: unknown): Promise<{ line: string[] }> {
    const p = await this.project(id);
    if (!Array.isArray(ids) || ids.length > 5000 || !ids.every((t) => typeof t === "string" && /^T-\d+$/.test(t))) throw new AppError("That isn't an order for the tickets to do.");
    const store = new TicketStore(p.path);
    await store.order(ids as string[]);
    return { line: inLine(await store.list()).map((t) => t.id) };
  }

  private async ticketOf(p: Project, ticket: string): Promise<{ store: TicketStore; t: Ticket }> {
    const store = new TicketStore(p.path);
    const t = typeof ticket === "string" ? await store.get(ticket) : null;
    if (!t) throw new AppError("That ticket isn't in this project.", 404);
    return { store, t };
  }

  /** Submit a ticket. It's checked first, so the PM always gets a proper write-up, then it joins the queue. */
  async createTicket(id: string, raw: unknown): Promise<Ticket> {
    const p = await this.project(id);
    if (!existsSync(join(p.path, RECIPE_FILE))) throw new AppError("Set this project up first, then submit tickets.", 409);
    const team = await loadRecipe(p.path).catch(() => defaultRecipe());
    const to = (raw as { office?: unknown } | null)?.office;
    // An office that isn't there is told apart below.
    if (typeof to !== "string" || !to || findOffice(team, to)) this.refuseEmpty(team, typeof to === "string" ? to : null);
    const pictures = asApp(() => readAttached((raw as { pictures?: unknown } | null)?.pictures));
    let input;
    // Made from an issue: which one is all it takes from the page beside your own fields, and it can't be shaken off later.
    const number = (raw as { issue?: unknown } | null)?.issue;
    let issue: IssueRef | null = null;
    if (number !== undefined && number !== null) {
      const repo = await this.issuesAt(p);
      if (!repo) throw new AppError(NOT_ON_GITHUB, 409);
      if (!Number.isSafeInteger(number) || (number as number) < 1) throw new AppError("Pick an issue from the list.");
      issue = { repo, number: number as number };
    }
    try {
      input = checkTicket(raw);
      if (issue) {
        const { title, description, acceptance, area } = input;
        input = { ...input, issue, title: withoutUnseen(title), description: withoutUnseen(description), acceptance: acceptance.map(withoutUnseen), area: withoutUnseen(area) };
        const recipe = await loadRecipe(p.path);
        if ((input.office ? findOffice(recipe, input.office) : mainOffice(recipe))?.flow === "simple") throw new AppError("An issue goes to a development office, where its plan waits for your yes and its changes for your Keep.", 409);
      }
      if (pictures.length) {
        const recipe = await loadRecipe(p.path);
        const own = recipe.offices.length ? recipeForOffice(recipe, input.office) : recipe;
        asApp(() => checkSeers(own));
      }
      const saved = await loadRecipe(p.path);
      if (input.office) requireOffice(saved, input.office);
      const rests = officeRests(saved, await this.atWork(p, saved), input.office);
      if (rests) throw new RecipeError(rests);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError((err as Error).message, err instanceof TicketError || err instanceof RecipeError ? 400 : 500);
    }
    const t = await new TicketStore(p.path).create(input);
    await this.withPictures(p, t.id, () => saveAttached(p.path, t.id, pictures));
    this.lineGoesOn(id);
    // It is in line now, also when the line can't be looked at: the next look starts it.
    await this.pumpTickets(id).catch(() => undefined);
    return (await new TicketStore(p.path).get(t.id)) ?? t;
  }

  /** Where this project's issues are: the one on github.com that your branch pushes to. */
  private async issuesAt(p: Project): Promise<string | null> {
    const { remote } = await pushStatus(p.path);
    return remote ? repoOf(await remoteUrl(p.path, remote.name)) : null;
  }

  /** The open issues of this project on GitHub, by title. No AI sees any of it. */
  async issues(id: string): Promise<{ github: GitHubState; repo: string | null; issues: IssueLine[]; blocked: string | null }> {
    const p = await this.project(id);
    const [repo, github] = await Promise.all([this.issuesAt(p), this.github()]);
    const none = { github, repo, issues: [], blocked: repo ? null : NOT_ON_GITHUB };
    if (!repo || !github.login) return none;
    return { ...none, issues: await listIssues(this.opts.exec ?? execFileCapture, repo).catch(asGitHub) };
  }

  /** One issue in full, for you to read and change before it becomes a ticket. */
  async issue(id: string, number: unknown): Promise<IssueText> {
    const p = await this.project(id), n = Number(number), repo = await this.issuesAt(p);
    if (!Number.isSafeInteger(n) || n < 1) throw new AppError("Pick an issue from the list.");
    if (!repo) throw new AppError(NOT_ON_GITHUB, 409);
    return readIssue(this.opts.exec ?? execFileCapture, repo, n).catch(asGitHub);
  }

  /** The projects whose packages are being installed. */
  private installing = new Set<string>();

  /**
   * Install the packages a ticket waits for, on your press: exactly the commands and folders you were shown, one
   * after the other, with the checkout held. Then every ticket that waited for them starts. `skip` starts this one without.
   */
  async installTicket(id: string, ticket: string, raw: unknown): Promise<Ticket> {
    const body = (raw ?? {}) as { steps?: unknown; skip?: unknown };
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status !== "needs-install") throw new AppError("That ticket isn't waiting for packages.", 409);
    if (this.installing.has(id)) throw new AppError("The packages are already being installed.", 409);
    this.refuseTaken(id, t.id);
    this.lineGoesOn(id);
    const go = (which: string, note: string) => store.move(which, "new", note, { install: [], installOk: true });
    if (body.skip === true) {
      await go(t.id, "You said to start without the packages, so tests that need them won't run.");
    } else {
      const steps = missingPackages(p.path);
      if (steps.length && !sameSteps(body.steps, steps)) {
        await store.move(t.id, "needs-install", NEEDS_PACKAGES, { install: steps });
        throw new AppError("What has to be installed changed since you looked. Look again.", 409);
      }
      if (steps.length) {
        if (this.mainBusy(id)) throw new BusyError("Wait for the running task to finish first.");
        this.installing.add(id);
        const done = this.withCheckout(id, async () => {
          const failed = await this.installAll(p.path, steps);
          this.installing.delete(id);
          if (failed) await store.move(t.id, "needs-install", failed, { install: missingPackages(p.path) });
          else for (const w of await store.list()) if (w.status === "needs-install") await go(w.id, "The packages are installed.");
        }).catch((err: Error) => logProblem("install", err)).finally(() => this.installing.delete(id));
        this.flows.set(this.slotKey(id, "\u0000install"), done);
        return (await store.get(t.id))!;
      }
      await go(t.id, "The packages are there now.");
    }
    await this.pumpTickets(id).catch(() => undefined);
    return (await store.get(t.id))!;
  }

  /** Run the install commands. Answers with what went wrong, or null when all went through. */
  private async installAll(at: string, steps: InstallStep[]): Promise<string | null> {
    for (const s of steps) {
      const res = await runCommand(s.command, join(at, s.dir), INSTALL_MS);
      if (res.passed) continue;
      const what = `\`${s.command}\` in ${s.dir || "the project's folder"}`;
      const why = res.missing ? "couldn't run on this computer" : res.timedOut ? `took longer than ${INSTALL_MS / 60_000} minutes, so I stopped it` : `failed (exit code ${res.code})`;
      return `${what} ${why}.${res.output ? `\n${res.output.split("\n").slice(-8).join("\n").slice(-800)}` : ""}`;
    }
    return null;
  }

  /** Answer the PM's questions. The PM plans again with your answers. */
  async answerTicket(id: string, ticket: string, answer: unknown): Promise<Ticket> {
    const text = typeof answer === "string" ? answer.trim() : "";
    if (!text) throw new AppError("Write your answer to the project manager's questions.");
    if (text.length > MAX_TASK) throw new AppError(`Keep it under ${MAX_TASK} characters.`);
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status !== "needs-info" || !t.run) throw new AppError("That ticket isn't waiting on an answer.", 409);
    const where = await this.loadRun(p, t.run).then((s) => this.officeOfRun(p, s)).catch(() => this.officeFor(p));
    // Only the ticket's own office has to be free.
    if (this.busyIn(id, where)) throw this.busyError(id, where, "Another task is running in this project. Answer once it finishes.");
    this.refuseTaken(p.id, t.id);
    const answers = [...t.answers, text];
    const feedback = `Answers from the ticket's author:\n${text}\n\nPlan again with these answers. Ask only what is still missing.`;
    try {
      await this.launch(
        id,
        where,
        async (onEvent, signal) => {
          // The office is taken by now, so nothing else can start there while the ticket moves.
          const moved = await store.move(t.id, "planning", "You answered; the project manager is planning again.", { answers, questions: [] });
          if (moved?.status === "closed") throw new Error("You closed it.");
          const { runner } = await this.runnerFor(p, t.run!, onEvent, signal);
          return runner.resume(t.run!, { feedback });
        },
        { ticket: t.id },
      );
    } catch (err) {
      await store.move(t.id, "needs-info", `I couldn't send your answer: ${(err as Error).message}`, { answers: t.answers, questions: t.questions });
      throw err;
    }
    return (await store.get(t.id))!;
  }

  /**
   * PM mode: go ahead with a ticket the PM stopped to ask about: a big ticket's plan and estimate, a token
   * limit it reached, work that turned out bigger, or a worker that kept failing. A note goes to the PM, and
   * a size changes the ticket's size (while it waits on its plan).
   */
  /** Move a ticket's office to your other AI after its own reached a usage limit, and go on there. The ticket never moves by itself. */
  async moveTicket(id: string, ticket: string, allow?: unknown): Promise<Ticket> {
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    const saved = t.run ? await this.loadRun(p, t.run) : null;
    const to = saved && this.moveTo(saved);
    if (!saved || !to) throw new AppError("That ticket isn't waiting for a usage limit any more.", 409);
    const where = await this.officeOfRun(p, saved);
    if (this.busyIn(id, where)) throw this.busyError(id, where, "Another task is running in this project. Move the office once it finishes.");
    this.refuseTaken(p.id, t.id);
    const recipe = await loadRecipe(p.path);
    const main = mainMember(recipe, where.id);
    if (main && main.cli !== to) {
      recipe.team!.members = recipe.team!.members.map((m) => (m === main ? moveMember(m, to) : m));
      this.needTools({ ...recipe, only: null, team: { ...recipe.team!, members: recipe.team!.members.map((m) => moveMember(m, to)) } });
      await this.saveRecipe(p, recipe, "That move", allow);
    }
    moveRun(saved, to);
    await new RunStore(p.path).save(saved);
    await this.launch(
      id,
      where,
      async (onEvent, signal) => {
        if ((await store.move(t.id, "in-progress", `You moved the office to ${labelOf(to)}. It goes on there with the work so far.`))?.status === "closed") throw new Error("You closed it.");
        return (await this.runnerFor(p, saved.id, onEvent, signal)).runner.resume(saved.id, {});
      },
      { ticket: t.id },
    );
    return (await store.get(t.id))!;
  }

  /** The AI a run that stopped at a usage limit can move to, or null. */
  private moveTo(run: RunState): AgentName | null {
    const main = run.status === "paused" && run.pm && run.exhausted.length ? crewOf(run.recipe)?.pm.agent : null;
    const to = main ? otherAi(main) : null;
    return to && run.exhausted.includes(main!) && (!this.toolsSeen || this.toolsSeen.has(to)) && !this.signedOut.has(to) ? to : null;
  }

  async goAheadTicket(id: string, ticket: string, raw: unknown): Promise<Ticket> {
    const body = (raw ?? {}) as { note?: unknown; size?: unknown; change?: unknown; sketch?: unknown };
    const sketch = [1, 2, 3].includes(body.sketch as number) ? (body.sketch as number) : undefined;
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length > MAX_TASK) throw new AppError(`Keep it under ${MAX_TASK} characters.`);
    const size = SIZES.includes(body.size as Size) ? (body.size as Size) : undefined;
    if (body.size !== undefined && body.size !== null && body.size !== "" && !size) throw new AppError("Pick a size: small, normal or big.");
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status !== "needs-go-ahead" || !t.run) throw new AppError("That ticket isn't waiting for your go-ahead.", 409);
    const where = await this.loadRun(p, t.run).then((s) => this.officeOfRun(p, s)).catch(() => this.officeFor(p));
    if (this.busyIn(id, where)) throw this.busyError(id, where, "Another task is running in this project. Go ahead once it finishes.");
    this.refuseTaken(p.id, t.id);
    // A note that changes the plan has it written again; any other note goes along with your yes.
    const change = body.change === true && !!note;
    const said = change ? "You asked for changes to the plan." : size ? `You said go ahead as a ${size} ticket.` : sketch ? `You picked sketch ${sketch}.` : "You said go ahead.";
    try {
      await this.launch(
        id,
        where,
        async (onEvent, signal) => {
          const moved = await store.move(t.id, change ? "planning" : "in-progress", `${said} The ${change ? "team plans it again" : "team carries on"}.`, { plan: null, brake: null, ...(size ? { size } : {}) });
          if (moved?.status === "closed") throw new Error("You closed it.");
          const { runner } = await this.runnerFor(p, t.run!, onEvent, signal);
          // What you said while it worked waited for this too.
          const more = [...(await store.takeMore(t.id)), ...(note ? [note] : [])].join("\n\n");
          return runner.resume(t.run!, { ...(change ? {} : { approve: true }), ...(more === note ? {} : { more }), ...(note ? { feedback: note } : {}), ...(size ? { size } : {}), ...(sketch ? { sketch } : {}) });
        },
        { ticket: t.id },
      );
    } catch (err) {
      await store.move(t.id, "needs-go-ahead", `I couldn't pass on your go-ahead: ${(err as Error).message}`, { plan: t.plan ?? null });
      throw err;
    }
    return (await store.get(t.id))!;
  }

  /**
   * Approve a ticket that QA and the PM signed off: keep its changes, then push them (never forced) and run
   * the deploy command, each only if you ticked it. Nothing else runs.
   * A file that looks like a key or a password holds it, unless you said to keep it anyway.
   */
  async approveTicket(id: string, ticket: string, confirmed: unknown): Promise<Ticket> {
    const p = await this.project(id);
    await this.pressed(p, ticket, "ship", () => this.approveTaken(p, ticket, confirmed));
    return (await new TicketStore(p.path).get(ticket))!;
  }

  private async approveTaken(p: Project, ticket: string, confirmed: unknown): Promise<void> {
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status !== "needs-approval" || !t.run) throw new AppError("That ticket isn't waiting for your approval.", 409);
    const sends = sendsOf(confirmed);
    await this.yourTurn(p.id, async () => {
      // Looked at again now that the checkout is held.
      const now = await store.get(t.id);
      if (now?.status !== "needs-approval" || !now.run) throw new AppError("That ticket isn't waiting for your approval.", 409);
      if (now.more?.length) throw new AppError("What you added goes to the team first. Look at the ticket again once that's done.", 409);
      // Before anything is kept, so a copy that isn't clean yet turns the press down and the ticket stays as it is.
      await this.endTrial(await this.loadRun(p, now.run));
      await this.shipHeld(p, store, now, sends, "You approved it.");
    });
  }

  /** The pull request a finished ticket would become. It changes nothing, here or on GitHub. */
  async pullInfo(id: string, ticket: string): Promise<PullInfo> {
    const p = await this.project(id);
    const { t } = await this.ticketOf(p, ticket);
    const [st, github] = await Promise.all([pushStatus(p.path), this.github()]);
    const repo = st.remote ? repoOf(await remoteUrl(p.path, st.remote.name)) : null;
    const base = st.remote && st.upstream ? st.upstream.slice(st.remote.name.length + 1) : null;
    const blocked = !repo ? "Pull requests work for projects on github.com only."
      : !base || !st.head ? (st.blocked ?? "Push your branch first.")
        : st.ahead ? `Push your branch first: ${st.ahead} commit${st.ahead === 1 ? "" : "s"} on ${st.branch} ${st.ahead === 1 ? "isn't" : "aren't"} on GitHub yet, and would be in the pull request too.`
          : null;
    const run = t.summary || !t.run ? null : await this.loadRun(p, t.run).catch(() => null);
    return { ...pullText({ title: t.title, summary: t.summary || (run ? reportOf(run) : ""), acceptance: t.acceptance, ...(t.issue && t.issue.repo === repo ? { closes: t.issue.number } : {}) }), github, repo, base, head: st.head, remote: st.remote?.name ?? null, blocked };
  }

  /**
   * Open a pull request in place of Keep. Only ever called from your press, with the text you saw. It sends the ticket's
   * work as one new branch to the project your branch pushes to, and leaves your own branch as it is.
   */
  async openPull(id: string, ticket: string, raw: unknown): Promise<Ticket> {
    const p = await this.project(id);
    const o = (raw ?? {}) as Record<string, unknown>;
    const title = typeof o.title === "string" ? o.title.trim() : "", body = typeof o.body === "string" ? o.body : "";
    if (!title || title.length > 250 || /[\r\n]/.test(title)) throw new AppError("Give the pull request a title of one line, up to 250 characters.");
    if (body.length > 60_000) throw new AppError("The pull request's text is too long for GitHub.");
    await this.pressed(p, ticket, "ship", async () => {
      const { store, t } = await this.ticketOf(p, ticket);
      if (t.status !== "needs-approval" || !t.run) throw new AppError("That ticket isn't waiting for your approval.", 409);
      if (t.more?.length) throw new AppError("What you added goes to the team first. Look at the ticket again once that's done.", 409);
      const saved = await this.loadRun(p, t.run);
      if (!isFinished(saved) || saved.changes) throw new AppError("That ticket has no finished changes to send.", 409);
      const first = await this.keepFirst(p, saved);
      if (first) throw new AppError(`This is built on ${first.id}, which isn't in your branch yet. Finish ${first.id} first.`, 409);
      const info = await this.pullInfo(id, ticket);
      if (info.blocked || !info.repo || !info.base || !info.remote) throw new AppError(info.blocked ?? "There's nowhere to send it.", 409);
      if (o.branch !== info.base || o.head !== info.head) throw new AppError("Your branch changed since you looked. Look again first.", 409);
      if (!info.github.login) throw new AppError("Sign in to GitHub first.", 409);
      await this.endTrial(saved);
      const hold = (warnings: SafetyWarning[]) => { if (warnings.length && o.anyway !== true) throw new SafetyHoldError(describeWarnings(warnings), warnings); };
      hold(await checkChanges(saved.worktree.path, await runChanges(saved.worktree, p.path)).catch(() => []));
      const open = (await changedFiles(saved.worktree.path, "HEAD")).length > 0;
      const commit = await commitWork(p.path, saved.worktree, open ? (await this.messageFor(p, saved)).message : "");
      if (commit === saved.worktree.base) throw new AppError("That ticket changed no files, so there's nothing to open a pull request with.", 409);
      // All of every file this time, and of every commit on the way: once it's on GitHub, it's out.
      hold((await lookThroughHistory(p.path, commit, info.head!)).found);
      try {
        const branch = await pushAs(p.path, info.remote, commit, branchNameFor(t.id, t.title));
        const number = await openPull(this.opts.exec ?? execFileCapture, info.repo, { title, body, head: branch, base: info.base });
        const pr: PullRequest = { number, url: `https://github.com/${info.repo}/pull/${number}`, repo: info.repo, branch, base: info.base, remote: info.remote };
        await store.move(t.id, "on-github", `Opened as pull request #${number}. It goes into ${info.base} when you merge it on GitHub.`, { pr, shipWhenFree: false });
        await new Brain(p.path, saved.recipe.brain).logDecision(saved, `Opened pull request #${number} for ${t.id}, ${t.title}`).catch(() => undefined);
      } catch (err) {
        throw new AppError((err as Error).message, err instanceof PushError || err instanceof GitHubError ? 409 : 500);
      }
    });
    return (await new TicketStore(p.path).get(ticket))!;
  }

  private async pullOf(p: Project, ticket: string) {
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status !== "on-github" || !t.pr) throw new AppError("That ticket has no open pull request.", 409);
    // The ticket is a file in the project folder, so what it says goes to git and gh only when it's the project's own.
    const remotes = (await pushStatus(p.path)).remote;
    if (remotes?.name !== t.pr.remote || repoOf(await remoteUrl(p.path, t.pr.remote)) !== t.pr.repo || !Number.isSafeInteger(t.pr.number) || !/^[\w][\w./-]*$/.test(t.pr.base)) throw new AppError("The pull request belongs to another project than the one your branch pushes to now.", 409);
    const now = await readPull(this.opts.exec ?? execFileCapture, t.pr).catch((err: Error) => { throw new AppError(err.message, 409); });
    return { store, t, pr: t.pr, now };
  }

  /** How a ticket's pull request stands on GitHub. It only looks. */
  async pullState(id: string, ticket: string): Promise<{ state: PullState["state"] }> {
    return { state: (await this.pullOf(await this.project(id), ticket)).now.state };
  }

  /** After you merged it on GitHub: bring your branch up to date, only as a plain step forward, and close the ticket. */
  async getLatest(id: string, ticket: string): Promise<Ticket> {
    const p = await this.project(id);
    await this.pressed(p, ticket, "ship", () => this.yourTurn(id, async () => {
      const { store, t, pr, now } = await this.pullOf(p, ticket);
      if (now.state !== "merged") throw new AppError("The pull request isn't merged on GitHub yet.", 409);
      const st = await pushStatus(p.path);
      if (st.branch !== pr.base) throw new AppError(`Your project is on ${st.branch ?? "no branch"}. Switch to ${pr.base} first.`, 409);
      await stepForward(p.path, pr.remote, pr.base, now.commit).catch((err: Error) => { throw new AppError(err.message, err instanceof PushError ? 409 : 500); });
      const saved = t.run ? await this.loadRun(p, t.run).catch(() => null) : null;
      if (saved?.worktree && !saved.changes) {
        await discardChanges(p.path, saved.worktree);
        await this.closeRun(p, saved, { kept: true, target: pr.base, commit: null }, `Pull request #${pr.number} for ${t.id} is in ${pr.base}`);
      }
      await store.move(t.id, "shipped", `Merged on GitHub as pull request #${pr.number}, and your ${pr.base} has it now.`, { questions: [] });
    }));
    return (await new TicketStore(p.path).get(ticket))!;
  }

  /** A pull request that was closed without merging: the ticket waits for you here again, with its work. */
  async takeBack(id: string, ticket: string): Promise<Ticket> {
    const p = await this.project(id);
    await this.pressed(p, ticket, "ship", async () => {
      const { store, t, pr, now } = await this.pullOf(p, ticket);
      if (now.state !== "closed") throw new AppError(now.state === "open" ? "The pull request is still open on GitHub. Close it there first." : "It's merged on GitHub already. Press Get the latest.", 409);
      await store.move(t.id, "needs-approval", `Pull request #${pr.number} was closed on GitHub without merging, so it waits here again.`, { pr: null });
    });
    return (await new TicketStore(p.path).get(ticket))!;
  }

  /** Test it: QA uses a finished ticket's app in the browser now. It only records; nothing is fixed until you press Fix these. */
  async testTicket(id: string, ticket: string): Promise<Ticket> {
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status !== "needs-approval" || !t.run) throw new AppError("Only a ticket that waits for your approval can be tested.", 409);
    if (!this.opts.openHands) throw new AppError("Testing in a browser needs the desktop app.", 409);
    const saved = await this.loadRun(p, t.run);
    if (!saved.worktree || saved.changes) throw new AppError("That ticket has no changes left to test.", 409);
    const where = await this.officeOfRun(p, saved);
    if (this.busyIn(id, where)) throw this.busyError(id, where, "Another task is running in this project. Test it once that finishes.");
    this.refuseTaken(p.id, t.id);
    await this.endTrial(saved);
    const ready = await this.startable(p, saved);
    if (typeof ready === "string") throw new AppError(`It can't be tested yet: ${ready}`, 409);
    await this.launch(
      id,
      where,
      async (onEvent, signal) => {
        if ((await store.move(t.id, "in-qa", "QA is testing it in the browser."))?.status === "closed") throw new Error("You closed it.");
        return (await this.runnerFor(p, saved.id, onEvent, signal)).runner.testNow(saved.id);
      },
      { ticket: t.id },
    );
    return (await store.get(t.id))!;
  }

  /** Fix these: what QA found broken in the browser goes to the team, and only that is tested again after. */
  async fixTicket(id: string, ticket: string): Promise<Ticket> {
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status !== "needs-approval" || !t.run) throw new AppError("That ticket isn't waiting for your approval.", 409);
    this.refuseTaken(p.id, t.id);
    const saved = await this.loadRun(p, t.run);
    if (!saved.worktree || !brokenPoints(saved.qa?.browser).length) throw new AppError("QA found nothing broken in the browser.", 409);
    const where = await this.officeOfRun(p, saved);
    if (this.busyIn(id, where)) throw this.busyError(id, where, "Another task is running in this project. Send these once that finishes.");
    await store.move(t.id, t.status, "You sent what QA found broken back to the team.", { more: [...(t.more ?? []), brokenForBuilder(saved.qa!.browser!)], shipWhenFree: false });
    await this.doMore(id, p, store, (await store.get(t.id))!);
    return (await store.get(t.id))!;
  }

  /** What Settings shows about testing in a browser. Never the password. */
  /** Send your comments on lines of a finished ticket's changes to the team, all as one fix. It waits its turn when the office is busy. */
  async commentTicket(id: string, ticket: string, raw: unknown): Promise<Ticket> {
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status !== "needs-approval" || !t.run) throw new AppError("That ticket isn't waiting for your approval.", 409);
    this.refuseTaken(p.id, t.id);
    const saved = await this.loadRun(p, t.run);
    if (!saved.worktree || saved.changes) throw new AppError("That ticket has no changes left to comment on.", 409);
    let notes;
    try {
      notes = readLineNotes(raw);
    } catch (err) {
      throw new AppError((err as Error).message);
    }
    await store.move(t.id, t.status, `You commented on ${notes.length === 1 ? "a line" : `${notes.length} lines`} of the changes. The team fixes ${notes.length === 1 ? "it" : "them"} next.`, { more: [...(t.more ?? []), lineNotesForBuilder(notes)], shipWhenFree: false });
    this.lineGoesOn(id);
    await this.pumpTickets(id).catch(() => undefined);
    return (await store.get(t.id))!;
  }

  async browserTest(id: string) {
    const p = await this.project(id);
    const agreed = (await this.trials.notes()).agreed.includes(id);
    return { account: await this.testAccounts.shown(id), testData: await this.testAccounts.isTestData(id, p.path), databases: databasesOf(p.path), mark: envMark(p.path), tried: agreed, tokens: { ...EXPECTED_TOKENS, most: TEST_TOKENS } };
  }

  /** Save or remove the test account, or say whether the project's data is test data. */
  async saveBrowserTest(id: string, raw: unknown) {
    const b = (raw ?? {}) as { account?: unknown; testData?: unknown; mark?: unknown };
    const p = await this.project(id);
    try {
      if (b.account === null) await this.testAccounts.remove(id);
      else if (b.account && typeof b.account === "object") await this.testAccounts.save(id, b.account);
      if (b.testData === true) await this.testAccounts.confirm(id, p.path, b.mark);
      else if (b.testData === false) await this.testAccounts.unconfirm(id);
    } catch (err) {
      if (err instanceof AccountError) throw new AppError(err.message);
      throw err;
    }
    return this.browserTest(id);
  }

  /**
   * Close a ticket: its changes, if any, are thrown away, unless they were kept already. Your own branch is untouched.
   * Refused from before it ships until how that ended is saved, and while its run works or the ticket is moved on.
   */
  /**
   * Close a ticket and throw its changes away. When later tickets of its goal are built on it, their code holds its code,
   * so you say what happens to them: "close" throws the rest of the goal away too, "restart" builds them again without it.
   */
  async closeTicket(id: string, ticket: string, later?: unknown): Promise<Ticket> {
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    const on = (await this.keptRun(p, t)) ? [] : await this.laterThan(p, t);
    if (!on.length) return this.pressed(p, ticket, "close", () => this.closeTaken(p, ticket));
    if (later !== "close" && later !== "restart") throw new AppError(`${names(on)} ${on.length === 1 ? "is" : "are"} built on ${t.id}. Say what happens to ${on.length === 1 ? "it" : "them"} first.`, 409, "later");
    const works = on.find((x) => WORKS.includes(x.status));
    if (works) throw new AppError(`The team is working on ${works.id}, which is built on this one. Press Stop first.`, 409);
    // No ticket starts in the middle of this: one that starts again would build on the work that is just going.
    this.still.add(id);
    try {
      // The last one first, so nothing is ever left standing on work that is gone.
      for (const x of [...on].reverse()) {
        await this.pressed(p, x.id, "close", async () => {
          const saved = await new RunStore(p.path).load(x.run!).catch(() => null);
          if (saved?.worktree && !saved.changes) await this.discard(id, saved.id);
          if (later === "close") await store.move(x.id, "closed", `Closed with ${t.id}, which it was built on. Its changes were thrown away.`, { questions: [] });
          else await store.move(x.id, "new", `${t.id}, which it was built on, was thrown away, so it starts again.`, FRESH);
        });
      }
      if (later === "close") for (const x of await store.list()) if (x.goal?.id === t.goal!.id && x.goal.n > t.goal!.n && x.status === "new") await store.move(x.id, "closed", `Closed with ${t.id}, an earlier part of the same goal.`, { questions: [] });
      return await this.pressed(p, ticket, "close", () => this.closeTaken(p, ticket));
    } finally {
      this.still.delete(id);
      await this.pumpTickets(id).catch(() => undefined);
    }
  }

  /** What Undo would take back from a kept ticket, what it can't, and why it can't right now. It changes nothing. */
  async undoInfo(id: string, ticket: string): Promise<TicketUndo> {
    const p = await this.project(id);
    const { t } = await this.ticketOf(p, ticket);
    const { saved, kept } = await this.keptWork(p, t);
    const info = await undoInfo(p.path, kept, await this.vaultInside(p.path));
    const tickets = await new TicketStore(p.path).list();
    const after = (await new RunStore(p.path).list())
      .filter((r) => r.id !== saved.id && r.changes?.kept && r.changes.commit && !r.changes.undone && r.changes.target === kept.target && r.changes.at > saved.changes!.at)
      .map((r) => { const x = ticketFor(r, tickets); return x ? `${x.id} ${x.title}` : commitSubject(r.task); });
    const later = await this.laterThan(p, t);
    if (later.length && !info.blocked) {
      const last = later.at(-1)!;
      info.blocked = `${names(later)} ${later.length === 1 ? "is" : "are"} built on it. ${FINISHED.includes(last.status) ? "Undo" : "Throw away"} ${last.id} first${later.length > 1 ? ", then the ones before it" : ""}.`;
    }
    return { ...info, after, deployed: t.status === "deployed", database: info.files.filter((f) => DATABASE_FILE.test(f)), packages: info.files.some((f) => PACKAGE_FILE.test(f)) };
  }

  /**
   * Undo a kept ticket: one new commit on your branch takes its work back. Only ever called from your press on the
   * box that showed what goes, with the commit your branch was at; if that changed, nothing is undone. Never pushes or deploys.
   */
  async undoTicket(id: string, ticket: string, confirmed: unknown): Promise<Ticket> {
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    return this.pressed(p, ticket, "close", () => this.yourTurn(id, async () => {
      const { saved, kept } = await this.keptWork(p, t);
      const later = await this.laterThan(p, t);
      if (later.length) throw new AppError(`${names(later)} ${later.length === 1 ? "is" : "are"} built on it, so undo or throw away ${later.at(-1)!.id} first.`, 409);
      const shared = await this.vaultInside(p.path);
      const { pushed } = await undoInfo(p.path, kept, shared);
      let done: { commit: string };
      try {
        done = await undoKeep(p.path, kept, (confirmed as { head?: unknown } | null)?.head, shared);
      } catch (err) {
        throw new AppError((err as Error).message, err instanceof KeepError ? 409 : 500);
      }
      saved.changes = { ...saved.changes!, undone: { commit: done.commit, at: new Date().toISOString() } };
      await new RunStore(p.path).save(saved);
      await new Brain(p.path, saved.recipe.brain).logDecision(saved, `Undid ${t.id}, ${t.title}: its changes are no longer on ${kept.target}`).catch(() => undefined);
      const note = `Undone: a new commit on ${kept.target} (${done.commit.slice(0, 7)}) takes its changes back.${pushed ? " The remote still has them until you push." : ""}${t.status === "deployed" ? " What you deployed stays as it is until you deploy again." : ""}`;
      return (await store.move(t.id, "closed", note, { questions: [] }))!;
    }));
  }

  /** The run whose work was kept for this ticket and is still there to take back. */
  private async keptWork(p: Project, t: Ticket): Promise<{ saved: RunState; kept: { target: string; commit: string } }> {
    const saved = t.run ? await new RunStore(p.path).load(t.run).catch(() => null) : null;
    const c = saved?.changes;
    // The record sits in the project folder, so what goes to git from it is a commit's name and nothing else.
    if (!saved || !c?.kept || !c.commit || !/^[0-9a-f]{40,64}$/.test(c.commit) || !c.target) throw new AppError("That ticket has no kept changes to undo.", 409);
    if (c.undone) throw new AppError("That ticket is undone already.", 409);
    return { saved, kept: { target: c.target, commit: c.commit } };
  }

  /** Stop at the usage brake: the ticket ends, and the work so far stays on its branch. */
  async stopHere(id: string, ticket: string): Promise<Ticket> {
    const p = await this.project(id);
    return this.pressed(p, ticket, "close", () => this.closeTaken(p, ticket, true));
  }

  private async closeTaken(p: Project, ticket: string, keep = false): Promise<Ticket> {
    const id = p.id;
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status === "closed") return t;
    if (keep && !(t.status === "needs-go-ahead" && t.brake)) throw new AppError("That ticket isn't waiting at the usage brake.", 409);
    const its = (s?: Slot) => !!s && (s.ticket === t.id || (!!t.run && (s.run === t.run || s.last === t.run)));
    if (this.keysOf(id).some((k) => this.busy.has(k) && its(this.running.get(k)))) throw new AppError("The team is working on this ticket. Press Stop first.", 409);
    const pre = this.slotKey(id, "");
    if ([...this.moving].some(([k, m]) => k.startsWith(pre) && its(m.slot))) throw new BusyError("The team is moving this ticket on right now. Try again in a moment.");
    let what = "Any changes it made were thrown away.";
    const saved = t.run ? await new RunStore(p.path).load(t.run).catch(() => null) : null;
    if (keep) what = saved && !saved.worktree && (saved.workDir || !(await this.hasHistory(p.path))) ? `Anything it changed so far is in ${saved.workDir ?? "your project's folder"}.` : "It hadn't changed any files yet.";
    if (saved?.changes?.kept) what = `Its changes stay on ${keptAt(saved.changes)}.`;
    else if (saved?.worktree && !saved.changes && !FINISHED.includes(t.status)) {
      const { branch } = saved.worktree;
      const left = (why: string) => `Its changes weren't thrown away${why}. They are still on ${branch}.`;
      if (saved.status === "running") what = left("");
      else if (keep && (await changedFiles(saved.worktree.path, saved.worktree.base).catch(() => ["?"])).length) what = `The work so far is saved on ${branch}.`;
      else await this.discard(id, saved.id).catch((err: Error) => (what = left(err instanceof BusyError ? ", because your project folder was in use" : `: ${err.message.replace(/\.$/, "")}`)));
    }
    if (t.pr && t.status === "on-github") what += ` Pull request #${t.pr.number} is still there on GitHub: close it there if you don't want it.`;
    const closed = (await store.move(t.id, "closed", `Closed. ${what}`, { questions: [] }))!;
    const earlier = ((await this.savedWork(p, [closed])).get(t.id) ?? []).filter((s) => s.run !== t.run);
    if (!earlier.length) return closed;
    closed.history.at(-1)!.note = `Closed.${t.run ? ` ${what}` : ""} Work from an earlier run is still saved on ${earlier.map((s) => s.branch).join(" and ")}.`;
    await store.save(closed);
    return closed;
  }

  /** A ticket's run that didn't finish, when its work and plan are still there to go on with. */
  private async unfinished(p: Project, t: Ticket): Promise<RunState | null> {
    const saved = t.run ? await new RunStore(p.path).load(t.run).catch(() => null) : null;
    return saved && saved.status !== "done" && saved.status !== "running" && !saved.changes && (!saved.worktree || existsSync(saved.worktree.path)) ? saved : null;
  }

  /** A failed ticket's run that did finish, when its changes are still there to keep or were kept already. */
  private async finishedWork(p: Project, t: Ticket): Promise<RunState | null> {
    const saved = t.run ? await new RunStore(p.path).load(t.run).catch(() => null) : null;
    return saved?.status === "done" && (saved.changes ? saved.changes.kept : !!saved.worktree && existsSync(saved.worktree.path)) ? saved : null;
  }

  /**
   * Try a failed ticket again: it goes on in its earlier run, with the work and the plan it has. Finished work
   * only waits for you again. A ticket with nothing to go on with starts from a new plan.
   */
  async retryTicket(id: string, ticket: string): Promise<Ticket> {
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status !== "failed") throw new AppError("Only a failed ticket can be tried again.", 409);
    this.refuseTaken(id, t.id);
    let moved: Ticket;
    if (await this.finishedWork(p, t)) {
      moved = (await store.move(t.id, "needs-approval", "Its work is finished already, so nothing ran again. Look it over, then keep it or throw it away.", { shipWhenFree: false }))!;
    } else {
      const saved = await this.unfinished(p, t);
      if (saved?.status === "paused" && (saved.brake?.ask || saved.pm?.ask || ((t.chat || t.issue) && saved.approval))) {
        // It waits for your answer: going on without one would be a yes you didn't give.
        moved = (await store.move(t.id, "needs-go-ahead", saved.brake?.ask ?? saved.pm?.ask?.text ?? "The plan is ready. Say go ahead, or what to change.", { brake: saved.brake?.ask ?? null, plan: saved.approval?.plan ?? null }))!;
      } else {
        const note = saved ? "Back in line to go on where it stopped, with the work and the plan it has." : "Back in line to try again.";
        this.lineGoesOn(id);
        moved = (await store.move(t.id, "new", note, { questions: [], installOk: false, ...(saved ? {} : { run: null, more: [] }) }))!;
      }
    }
    await this.pumpTickets(id);
    return (await store.get(t.id)) ?? moved;
  }

  /** Start a failed ticket over from a new plan. What it made before stays on its own branch. */
  async startOverTicket(id: string, ticket: string): Promise<Ticket> {
    const p = await this.project(id);
    const { store, t } = await this.ticketOf(p, ticket);
    if (t.status !== "failed") throw new AppError("Only a failed ticket can start over.", 409);
    this.refuseTaken(id, t.id);
    const later = await this.laterThan(p, t);
    if (later.length) throw new AppError(`${names(later)} ${later.length === 1 ? "is" : "are"} built on it. Try again goes on with the work it has, or throw it away.`, 409);
    const saved = t.run ? await new RunStore(p.path).load(t.run).catch(() => null) : null;
    const kept = saved?.worktree && !saved.changes ? ` The earlier work stays on ${saved.worktree.branch}.` : "";
    this.lineGoesOn(id);
    const moved = (await store.move(t.id, "new", `You started it over, from a new plan.${kept}`, FRESH))!;
    await this.pumpTickets(id);
    return (await store.get(t.id)) ?? moved;
  }

  /** Go on in a ticket's earlier run, with what you added to the ticket since. */
  private async goOn(id: string, p: Project, store: TicketStore, t: Ticket, saved: RunState, free: () => boolean): Promise<"started" | "not now"> {
    const where = await this.officeOfRun(p, saved);
    if (!free() || this.busyIn(id, where) || this.taken.has(this.takeKey(id, t.id))) return "not now";
    const more = t.more?.join("\n\n");
    try {
      await this.launch(
        id,
        where,
        async (onEvent, signal) => {
          if ((await store.move(t.id, "in-progress", "Picked up where it stopped.", { more: [] }))?.status === "closed") throw new Error("You closed it.");
          return (await this.runnerFor(p, saved.id, onEvent, signal)).runner.resume(saved.id, more ? { more } : {});
        },
        { ticket: t.id },
      );
      return "started";
    } catch (err) {
      await store.move(t.id, "failed", `I couldn't pick it up: ${(err as Error).message}`, { more: t.more ?? [] });
      return "not now";
    }
  }

  private async runnerFor(p: Project, run: string, onEvent: (e: RunEvent) => void, signal: AbortSignal) {
    const saved = await this.loadRun(p, run);
    // No AI works in a copy that has your .env files in it.
    await this.endTrial(saved, true);
    return { saved, runner: new Runner({ repoDir: p.path, home: this.opts.home, others: (r: string) => this.othersAt(p, r), ...this.pagesOf(p), awayStopAt: this.awayStopAt(p.id), adapters: this.adaptersFor(saved.recipe), onEvent, signal }) };
  }

  /** The pump going on in each project, and whether another was asked for since it last looked. */
  private pumps = new Map<string, { again: boolean; done: Promise<void> }>();

  /**
   * Start the next ticket in line in every office that is free. One pump goes at a time per project, so
   * two offices finishing together can't both pick the same ticket. Asking while one is going makes it
   * look once more, so nothing is missed.
   */
  private pumpTickets(id: string): Promise<void> {
    this.checkoutFree(id);
    return this.pumpQueues(id);
  }

  private pumpQueues(id: string): Promise<void> {
    return this.oneAtATime(this.pumps, id, () => this.pumpOnce(id));
  }

  /** Do this once at a time per project. Asking while it is going on makes it go once more. */
  private oneAtATime(all: Map<string, { again: boolean; done: Promise<void> }>, id: string, work: () => Promise<void>): Promise<void> {
    const going = all.get(id);
    if (going) {
      going.again = true;
      return going.done;
    }
    const mine = { again: true, done: Promise.resolve() };
    all.set(id, mine);
    mine.done = (async () => {
      try {
        while (mine.again) {
          mine.again = false;
          await work().catch((err: Error) => {
            // Look again if that was asked for; otherwise whoever asked hears about it.
            if (!mine.again) throw err;
          });
        }
      } finally {
        all.delete(id);
      }
    })();
    return mine.done;
  }

  private async pumpOnce(id: string): Promise<void> {
    const p = await this.project(id).catch(() => null);
    if (!p || !existsSync(join(p.path, RECIPE_FILE))) return;
    const store = new TicketStore(p.path);
    // You may have installed the packages yourself meanwhile.
    const unpacked = this.installing.has(id) ? [] : (await store.list()).filter((t) => t.status === "needs-install");
    if (unpacked.length && !missingPackages(p.path).length) for (const t of unpacked) await store.move(t.id, "new", "The packages are there now.", { install: [] });
    const waiting = (await store.list()).filter((t) => t.status === "new" || (t.status === "needs-approval" && t.more?.length));
    if (!waiting.length) return;
    // A recipe that can't be read fails its tickets when they start, below.
    const recipe = await loadRecipe(p.path).catch(() => defaultRecipe());
    const work = await this.atWork(p, recipe);
    const mainId = mainOffice(recipe).id;
    // Every office with a ticket in line, also one that was removed since: its tickets fail with the reason.
    let failed: Error | null = null;
    for (const office of new Set(waiting.map((t) => t.office ?? mainId))) {
      // Its tickets wait until you let the office work.
      if (officeRests(recipe, work, office)) continue;
      // One office's trouble doesn't keep the others waiting; it is passed on once they had their turn.
      await this.pumpOffice(id, p, store, recipe, office).catch((err: Error) => {
        failed ??= err;
      });
    }
    if (failed) throw failed;
  }

  /**
   * Start the next ticket in one office's line, when the office is free. Critical tickets go first. While
   * a ticket there waits for your approval, its changes aren't kept yet, so the next one waits too, rather
   * than build on a branch that's about to change. Other offices' tickets go on.
   */
  private async pumpOffice(id: string, p: Project, store: TicketStore, recipe: Recipe, office: string): Promise<void> {
    const mainId = mainOffice(recipe).id;
    const key = this.slotKey(id, office);
    const free = () => !this.busy.has(key) && !this.moving.has(key) && !(office === mainId && this.mainBusy(id)) && !this.othersTurn(id, office);
    // With offices, a ticket the PM has questions about holds its office's line as well.
    // While you're away, what waits for you holds nobody up: each ticket has a branch of its own.
    const away = () => this.away.get(id);
    while (free()) {
      if (this.still.has(id) || this.resting.has(id) || this.lineStopped(id) || (office === mainId && this.queued.has(id))) return;
      const holds: TicketStatus[] = away() ? ["needs-install"] : recipe.offices.length ? WAITS_ON_YOU : ["needs-approval", "needs-install"];
      const all = await store.list();
      // What you added to a finished ticket goes first: it is the ticket this office is on.
      const added = all.find((t) => t.status === "needs-approval" && t.more?.length && t.run && !(away() && t.issue) && (t.office ?? mainId) === office && !this.taken.has(this.takeKey(id, t.id)));
      if (added) return void (await this.doMore(id, p, store, added));
      // One at its usage pause holds the line too: the next would use its own share of the same limit.
      if (all.some((t) => (holds.includes(t.status) || (!away() && atBrake(t))) && (t.office ?? mainId) === office)) return;
      // So does one that waits out a usage limit: the next would meet the same limit, and then both would go on by themselves.
      for (const t of all) {
        if (!WORKS.includes(t.status) || !t.run || (t.office ?? mainId) !== office) continue;
        const run = await new RunStore(p.path).load(t.run).catch(() => null);
        if (run?.status === "paused" && run.resumeAt) return;
      }
      // A signed-off ticket of another office that waits for the checkout ships before the main office goes on.
      if (!away() && office === mainId && all.some((t) => t.status === "needs-approval" && t.shipWhenFree)) return;
      // A run of yours waiting on you in this office (a plan, or changes to keep) goes first too.
      // What a closed or started-over ticket left behind doesn't hold the line.
      if (!away() && (await this.waitingFor(p.path, all, recipe.offices.length ? { id: office, mainId } : undefined, true))) return;
      const t = nextUp(all.filter((x) => goalReady(x, all, !!away()) && !(away() && x.issue)), office, mainId);
      const a = t && away();
      if (a) {
        const why = await this.awayWhy(p, a);
        if (why) return this.endAway(id, why);
        a.started++;
      }
      // A ticket that couldn't start is out of line now, so the next one can go.
      if (!t) return;
      const got = await this.startTicket(id, p, store, t, free);
      if (a && got !== "started") a.started--;
      if (got !== "refused") return;
    }
  }

  /** Start one ticket's run. "refused" means the ticket can't be worked on as it is, and failed with the reason. */
  private async startTicket(id: string, p: Project, store: TicketStore, t: Ticket, free: () => boolean): Promise<"started" | "refused" | "not now"> {
    let recipe: Recipe;
    let where: OfficeRef;
    let pm: PmStart | null = null;
    let pmNote: string | null = null;
    let named: string | null = null;
    let chat: { route: Route; planFirst: boolean; conversation: string; office: string | null; workDir: string | null } | null = null;
    try {
      recipe = await this.forWork(p, t.office);
      where = this.officeIn(recipe, t.office);
      const simple = (t.office ? findOffice(recipe, t.office) : mainOffice(recipe))?.flow === "simple";
      // Only the ticket's office takes part (and an office that was removed since fails the ticket, below).
      if (t.office || recipe.offices.length) {
        recipe = recipeForOffice(recipe, t.office);
        checkOfficeReady(recipe);
      }
      const install = simple || !recipe.qa?.tests || t.installOk ? [] : missingPackages(p.path);
      if (install.length) {
        await store.move(t.id, "needs-install", NEEDS_PACKAGES, { install });
        return "refused";
      }
      const before = await this.unfinished(p, t);
      if (before) {
        this.needTools(before.recipe);
        return await this.goOn(id, p, store, t, before, free);
      }
      // With pictures, the ones who can look at them do the work. In PM mode that is the PM.
      if (!usesPm(recipe) && (await attachedTo(p.path, t.id)).length) Object.assign(recipe, forSeers(recipe));
      // The PM always plans first, and the run stops after the plan so questions can come back.
      const everyPlan = recipe.approvePlan === true;
      recipe.approvePlan = true;
      if (t.chat) {
        const limits = await new UsageStore(join(p.path, STATE_DIR)).load();
        const r = route(t.chat.say, recipe, { limits });
        const c = await new ConversationStore(p.path).load(t.chat.conversation).catch(() => null);
        // Its own message is the task, so the conversation is what came before it.
        const at = c ? c.turns.findIndex((x) => x.ticket === t.id) - 1 : -1;
        const conversation = c && at > 0 ? await chatContext(p.path, { ...c, turns: c.turns.slice(0, at) }, lean(recipe).chat.history) : "";
        // With no history there's no branch to look over before you keep it, so the plan is what you look over.
        const planFirst = everyPlan || !!t.chat.plan || (!simple && !(await this.hasHistory(p.path)));
        chat = { route: r, planFirst, conversation, office: where.hasOffices ? where.id : null, workDir: simple ? await officeDir(p.path, where.id) : null };
        recipe.approvePlan = planFirst || r.kind === "big";
      }
      applyQuick(recipe, { quick: false }, ticketTask(t));
      this.needTools(recipe);
      // PM mode: one PM calls the team as subagents. A team it doesn't fit keeps the full team's way.
      if (recipe.pm?.on && !simple) {
        const problem = pmProblem(recipe);
        if (problem) pmNote = `Project manager mode is on, but ${problem}, so the full team works this ticket.`;
        else pm = { size: t.size ?? null, ...(t.model ? { model: t.model } : await this.haikuFirst()) };
      }
      // An issue's plan waits for your yes, so without a plan before the building there is nothing to say yes to.
      if (t.issue && !pm && recipe.phases.findIndex((x) => x.kind === "plan") !== 0) throw new Error("a ticket from an issue shows you its plan before anything is built, and this team starts without one. Add a plan step first.");
      if (chat) {
        // The PM takes it, whoever you named, and hears the name.
        if (pm) {
          const said = t.chat!.say.replace(/^\/\w+\s+/, ""), at = /^@(.+?)[,:]?\s*(?:\/\w+\s*)?$/.exec(said.slice(0, said.length - chat.route.text.length))?.[1]?.toLowerCase();
          named = recipe.team?.members.find((m) => m.name.toLowerCase() === at)?.name ?? null;
        } else {
          pmNote = null;
          recipe = recipeForRoute(recipe, chat.route);
          recipe.phases = recipe.phases.map((x) => (x.kind === "build" ? { ...x, worktree: !simple } : x));
        }
      }
    } catch (err) {
      await store.move(t.id, "failed", `I couldn't start it: ${(err as Error).message}`);
      return "refused";
    }
    let stack: { ticket: string; commit: string } | undefined;
    try {
      stack = await this.stackFor(p, t, await store.list());
    } catch (err) {
      await store.move(t.id, "failed", `I couldn't start it: ${(err as Error).message}`);
      return "refused";
    }
    // A task of yours may have taken the office meanwhile. The ticket stays in line, and goes once that ends.
    if (!free() || this.busyIn(id, where) || this.taken.has(this.takeKey(id, t.id))) return "not now";
    const note = chat && !pm ? `${chat.route.name ?? labelOf(chat.route.agent)} picked it up.` : pm && oneSessionFor(recipe) ? "The team picked it up in one session." : pm ? "The project manager picked it up and is sizing it." : (pmNote ?? "The project manager picked it up and is planning it.");
    try {
      // launch takes the office at once, before the ticket moves.
      const { run } = await this.launch(
        id,
        where,
        async (onEvent, signal) => {
          if ((await store.move(t.id, "planning", note, { more: [] }))?.status === "closed") throw new Error("You closed it.");
          const runner = new Runner({ repoDir: p.path, home: this.opts.home, others: (r: string) => this.othersAt(p, r), ...this.pagesOf(p), awayStopAt: this.awayStopAt(id), adapters: this.adaptersFor(recipe), onEvent, signal });
          if (!chat) return this.begin(runner, p.path, ticketTask(t), recipe, t.office, { pm: pm && t.sketch ? { ...pm, sketch: true } : pm, points: t.acceptance, ...(stack ? { stack } : {}), outside: !!t.issue });
          const task = chatTicketTask(t) + (named ? `\n\nThe person named ${named} for this.` : "") + (pm && chat.conversation ? `\n\nEarlier in the chat:\n${chat.conversation}` : "");
          return runner.start(task, recipe, {
            ticket: true,
            conversation: chat.conversation,
            routed: !pm && chat.route.kind !== "big",
            writeUp: { planFirst: chat.planFirst },
            ...(chat.office ? { office: chat.office, workDir: chat.workDir } : {}),
            ...(pm ? { pm } : {}),
          });
        },
        { ticket: t.id },
      );
      await this.queueTicket(() => store.move(t.id, "planning", note, { run }));
      return "started";
    } catch (err) {
      await store.move(t.id, "failed", `I couldn't start it: ${(err as Error).message}`);
      return "not now";
    }
  }

  /** What a goal's ticket builds on: the nearest one before it that is finished and not kept yet. Its work is committed on its own branch first. */
  private async stackFor(p: Project, t: Ticket, all: Ticket[]): Promise<{ ticket: string; commit: string } | undefined> {
    const on = openBefore(t, all).at(-1);
    if (!on) return undefined;
    const run = await this.loadRun(p, on.run!);
    if (run.status !== "done" || !run.worktree || run.changes) throw new AppError(`the work of ${on.id}, which it builds on, isn't there any more.`);
    // No AI's copy keeps your .env files, and none may go into a commit.
    await this.endTrial(run, true);
    return { ticket: on.id, commit: await commitWork(p.path, run.worktree, commitSubject(run.task)) };
  }

  /** The tickets built on this one, and whether their work can go now. Read fresh, for a press that would pull the ground from under them. */
  private async laterThan(p: Project, t: Ticket): Promise<Ticket[]> {
    if (!t.goal) return [];
    const runs = new Map((await new RunStore(p.path).list()).map((r) => [r.id, r]));
    return builtOn(t, await new TicketStore(p.path).list(), (x) => (x.run ? runs.get(x.run) : undefined));
  }

  /** The ticket whose work has to be kept before this run's, or null. */
  private async keepFirst(p: Project, run: RunState): Promise<Ticket | null> {
    if (!run.stack || run.changes) return null;
    const on = await new TicketStore(p.path).get(run.stack.ticket);
    return on && !(await this.keptRun(p, on)) ? on : null;
  }

  /** Turn a run's events into the ticket's status as the work moves along. */
  private ticketEvent(id: string, slot: Slot, e: RunEvent): void {
    if (e.type === "limit.used") {
      slot.limit = { used: e.used, of: e.of };
      return;
    }
    if (e.type === "live") {
      (slot.live ??= new LiveSteps()).add(e, e.at);
      if (slot.told && !slot.live.busy) slot.stop.abort(TOLD);
      return;
    }
    if (e.type === "session.lost") {
      void this.queueTicket(async () => {
        const p = slot.ticket ? await this.project(id).catch(() => null) : null;
        const store = p && new TicketStore(p.path), t = store && (await store.get(slot.ticket!));
        if (t && !FINISHED.includes(t.status)) await store.move(t.id, t.status, `${e.name}'s session couldn't be picked up again, so a new one goes on from the work so far.`);
      });
      return;
    }
    if (e.type === "model.changed") {
      void this.queueTicket(async () => {
        const p = slot.ticket ? await this.project(id).catch(() => null) : null;
        const store = p && new TicketStore(p.path), t = store && (await store.get(slot.ticket!));
        if (t && !FINISHED.includes(t.status)) await store.move(t.id, t.status, e.text);
      });
      return;
    }
    if (e.type === "run.resumed" && !slot.ticket) {
      // A ticket's run picked up from somewhere else (the chat's plan card, say) still moves the ticket.
      const run = e.run;
      void this.queueTicket(async () => {
        const p = await this.project(id).catch(() => null);
        if (!p) return;
        const t = (await new TicketStore(p.path).list()).find((x) => x.run === run && !FINISHED.includes(x.status));
        if (t) slot.ticket = t.id;
      });
    }
    if (e.type === "pm.sized" || e.type === "pm.tokens") {
      void this.queueTicket(async () => {
        if (!slot.ticket) return;
        const p = await this.project(id).catch(() => null);
        if (!p) return;
        const store = new TicketStore(p.path);
        const t = await store.get(slot.ticket);
        if (!t || FINISHED.includes(t.status) || t.status === "failed") return;
        const was = t.pm ?? { size: null, sizeBy: null, estimate: null, tokens: 0, limit: null, workers: {}, ask: null };
        if (e.type === "pm.tokens") {
          await store.move(t.id, t.status, t.history[t.history.length - 1]!.note, { pm: { ...was, tokens: e.tokens, limit: e.limit } });
          return;
        }
        const pm = { ...was, size: e.size, sizeBy: e.by, estimate: e.estimate, limit: e.limit };
        const note = `${e.name} sized it ${e.size}${e.by === "you" ? " (your pick)" : ""}: ${e.why.replace(/\.$/, "")}. Estimate ${formatTokens(e.estimate)} tokens, limit ${formatTokens(e.limit)}.`;
        await store.move(t.id, "planned", note, { pm });
      });
      return;
    }
    let next: { status: TicketStatus; note: string } | null = null;
    if (e.type === "step.started") {
      if (e.role === "review") next = { status: "pm-review", note: "The project manager is checking it against the \"done when\" list." };
      else if (/plan/i.test(e.phase) && e.role === "author") next = { status: "planning", note: "The project manager is planning it." };
      else next = { status: "in-progress", note: e.role === "fix" ? "The team is fixing what the review found." : "The team is building it." };
    } else if (e.type === "qa.started") next = { status: "in-qa", note: "QA is running the checks." };
    else if (e.type === "qa.finished" && e.passed === false) next = { status: "in-progress", note: "QA found a problem; the team is fixing it." };
    if (!next) return;
    const n = next;
    void this.queueTicket(async () => {
      if (!slot.ticket) return;
      const p = await this.project(id).catch(() => null);
      if (!p) return;
      const store = new TicketStore(p.path);
      const t = await store.get(slot.ticket);
      if (!t || FINISHED.includes(t.status) || t.status === "failed") return;
      // In PM mode a review is QA's check, which the PM called.
      if (t.pm && n.status === "pm-review") {
        await store.move(t.id, "in-qa", "QA is checking it with fresh eyes.");
        return;
      }
      // While the plan is still being written, a review of it is the PM checking its own plan.
      const status = n.status === "pm-review" && (t.status === "planning" || t.status === "new") ? "planning" : n.status;
      await store.move(t.id, status, status === n.status ? n.note : t.history[t.history.length - 1]!.note);
    });
  }

  /** A run ended: move its ticket on, then start the next ticket in line. */
  private async afterRun(id: string, key: string, slot: Slot): Promise<void> {
    try {
      await this.moveTicketOn(id, slot);
      await this.noteAway(id, slot);
    } finally {
      if (this.moving.get(key)?.slot === slot) this.moving.delete(key);
    }
    await this.pumpTickets(id);
  }

  private async moveTicketOn(id: string, slot: Slot): Promise<void> {
    await this.ticketWrites;
    const run = slot.last;
    const p = await this.project(id).catch(() => null);
    if (!p || !run) return;
    const store = new TicketStore(p.path);
    const t = slot.ticket ? await store.get(slot.ticket) : (await store.list()).find((x) => x.run === run && !FINISHED.includes(x.status));
    if (t && !FINISHED.includes(t.status)) {
      if (t.run !== run) await store.move(t.id, t.status, t.history[t.history.length - 1]!.note, { run });
      await this.ticketAfterRun(id, p, store, (await store.get(t.id))!, run, slot.error, slot).catch(async (err: Error) => {
        // It shipped, and only writing that down failed: the next look at waiting tickets writes it.
        if (this.unsaved.has(this.shipKey(p, t))) return;
        await store.move(t.id, "failed", `Something went wrong moving it on: ${err.message}`);
      });
    }
  }

  private async ticketAfterRun(id: string, p: Project, store: TicketStore, t: Ticket, run: string, error: string | null, own: Slot): Promise<void> {
    const saved = await new RunStore(p.path).load(run).catch(() => null);
    if (!saved) {
      await store.move(t.id, "failed", error ? `It stopped: ${error}` : "Its run is gone.");
      return;
    }
    // PM mode: the ticket shows its size, estimate and running token total, and waits when the PM asks you.
    if (t.chat) {
      const { title, doneWhen } = saved.writeUp?.title ? saved.writeUp : { title: t.title, doneWhen: t.acceptance }, tokens = tokensOf(saved);
      if (title !== t.title || doneWhen.join("\n") !== t.acceptance.join("\n") || tokens !== t.tokens) t = (await store.move(t.id, t.status, t.history[t.history.length - 1]!.note, { title, acceptance: doneWhen, tokens })) ?? t;
    }
    // Each point's answer from the newest check. A point that nobody answered stays null once the work is done.
    const ticks = saved.ticks || saved.status === "done" ? t.acceptance.map((_, i) => saved.ticks?.[i] ?? null) : undefined;
    if (JSON.stringify(ticks) !== JSON.stringify(t.ticks)) t = (await store.move(t.id, t.status, t.history[t.history.length - 1]!.note, { ticks })) ?? t;
    const pmNow = pmView(saved.pm);
    if (pmNow) t = (await store.move(t.id, t.status, t.history[t.history.length - 1]!.note, { pm: pmNow })) ?? t;
    if (saved.status === "paused" && saved.brake?.ask) {
      await store.move(t.id, "needs-go-ahead", saved.brake.ask, { questions: [], plan: null, brake: saved.brake.ask });
      return;
    }
    if (saved.status === "paused" && saved.pm?.ask) {
      await store.move(t.id, "needs-go-ahead", saved.pm.ask.text, { questions: [], brake: null, plan: saved.pm.ask.kind === "plan" ? (saved.approval?.plan ?? null) : null });
      return;
    }
    if (saved.status === "paused" && saved.approval) {
      const waits = !!(t.chat || t.issue) && !saved.pm && !saved.approval.questions;
      const fresh = waits && t.chat ? [] : unique(saved.baton.openQuestions).filter((q) => !t.asked.includes(q));
      const rounds = t.history.filter((h) => h.status === "needs-info").length;
      if (fresh.length && rounds < MAX_INFO_ROUNDS) {
        await store.move(t.id, "needs-info", `The project manager needs ${fresh.length === 1 ? "one answer" : `${fresh.length} answers`} before the team starts.`, {
          questions: fresh,
          asked: [...t.asked, ...fresh],
        });
        return;
      }
      if (waits) {
        await store.move(t.id, "needs-go-ahead", "The plan is ready. Nothing in your files has changed yet: say go ahead, or what to change.", { questions: [], brake: null, plan: saved.approval.plan });
        return;
      }
      await store.move(t.id, "planned", "The plan is ready; the team starts building.", { questions: [] });
      await this.launch(id, await this.officeOfRun(p, saved), (onEvent, signal) => this.runnerFor(p, run, onEvent, signal).then((r) => r.runner.resume(run, { approve: true })), { ticket: t.id }, own);
      return;
    }
    if (saved.status === "paused" && saved.plans?.length) {
      const first = saved.plans[0]!;
      await store.move(t.id, "planning", `Plans came back from ${saved.plans.map((x) => x.name).join(" and ")}; the project manager went with ${first.name}'s.`);
      await this.launch(id, await this.officeOfRun(p, saved), (onEvent, signal) => this.runnerFor(p, run, onEvent, signal).then((r) => r.runner.resume(run, { pick: 1 })), { ticket: t.id }, own);
      return;
    }
    if (saved.status === "done" && saved.workDir) {
      // A simple office works in its own folder: there are no changes to keep, push or deploy.
      const full = await loadRecipe(p.path).catch(() => defaultRecipe());
      const name = (saved.office && findOffice(full, saved.office)?.name) || saved.office || "the office";
      await store.move(t.id, "shipped", `Done in the ${name} office; nothing to keep.`);
      return;
    }
    if (saved.status === "done") {
      const summary = reportOf(saved);
      const more = (await store.get(t.id))?.more;
      if (more?.length) return this.doMore(id, p, store, t, own);
      const checklist = [...testsToRun(saved.qa), ...(saved.checklist ?? [])];
      if (checklist.length || t.checklist?.length) t = (await store.move(t.id, t.status, t.history[t.history.length - 1]!.note, { checklist })) ?? t;
      const yours = checklist.length ? ` ${checklist.length === 1 ? "One thing is" : `${checklist.length} things are`} left that only you can check.` : "";
      const no = ticks?.filter((x) => x?.result === "failed").length ?? 0;
      const unmet = no ? ` ${no === 1 ? "One point of its list isn't" : `${no} points of its list aren't`} met.` : "";
      const broken = !no && brokenPoints(saved.qa?.browser).length ? " QA found something broken in the browser." : "";
      if (!saved.worktree && !saved.changes) {
        await store.move(t.id, "shipped", "Done, right in your folder: it has no git history, so there was no branch to keep.", { summary });
        return;
      }
      if (t.chat) {
        const files = saved.worktree ? await changedFiles(saved.worktree.path, saved.worktree.base).catch(() => null) : null;
        if (files && !files.length) {
          await discardChanges(p.path, saved.worktree!).then(() => this.closeRun(p, saved, { kept: false, target: null, commit: null }, "Finished with no files changed")).catch(() => undefined);
          await store.move(t.id, "shipped", "Done. No files needed to change.", { summary });
          return;
        }
        await store.move(t.id, "needs-approval", `It's done.${pageProblems(saved.qa?.pages).length ? " A page it changed still has a problem." : ""}${unmet}${broken}${yours} Look it over, then keep it or throw it away.`, { summary, shipWhenFree: false });
        return;
      }
      const recipe = await loadRecipe(p.path).catch(() => defaultRecipe());
      // Autopilot doesn't ship a point that isn't met, a page that is still wrong, or a change the app didn't start with.
      const pages = unmet + broken + (pageProblems(saved.qa?.pages).length ? " A page it changed still has a problem." : saved.qa?.pages?.failed ? " The app didn't start with its changes." : "");
      if (t.priority === "critical" || t.issue || !recipe.tickets?.autoShip || this.away.has(id) || this.lineStopped(id) || yours || pages) {
        await store.move(
          t.id,
          "needs-approval",
          t.priority === "critical"
            ? `QA and the project manager signed it off.${pages}${broken}${yours} It's critical, so it waits for your approval before it's kept, pushed and deployed.`
            : yours || pages || broken
              ? `QA and the project manager signed it off.${pages}${broken}${yours} It waits for your approval.`
              : AUTOPILOT_OFF,
          { shipWhenFree: false },
        );
        return;
      }
      await this.take(id, t.id, "ship", () => this.withCheckout(id, () => this.autopilot(p, store, t.id), { own })).catch(async (err: Error) => {
        if (!(err instanceof BusyError)) throw err;
        // It waits as a ticket you can approve, so it is never lost; shipWaiting takes it once the checkout is free.
        await store.move(
          t.id,
          "needs-approval",
          `QA and the project manager signed it off. It waits for the work in your project folder to finish (${mainOffice(recipe).name}'s task, or a keep, push or deploy), then ships on its own. You can also approve it yourself once that's done.`,
          { shipWhenFree: true },
        );
      });
      return;
    }
    // Waiting out a usage limit is no failure: the app picks the run back up by itself once the limit resets.
    if (saved.status === "paused" && saved.resumeAt) {
      await store.move(t.id, t.status, `Waiting for a usage limit to reset. ${forApp(saved.reason) ?? ""}`.trim());
      return;
    }
    if (saved.status === "paused" && own.told && !own.stopping) return this.doMore(id, p, store, t, own, true);
    const why = forApp(saved.reason || error)?.replace(/\.$/, "");
    await store.move(t.id, "failed", saved.status === "paused" ? `It paused: ${why ?? "the team couldn't finish it"}. Try again goes on from there.` : `It stopped: ${why ?? "the run didn't finish"}.`);
  }

  /** Go on with what you added to a ticket, on the branch it already has. */
  private async doMore(id: string, p: Project, store: TicketStore, t: Ticket, own?: Slot, told = false): Promise<void> {
    const saved = await this.loadRun(p, t.run!);
    // Before the ticket moves, so what you added is still on it if this can't be stopped.
    await this.endTrial(saved, true);
    await this.launch(
      id,
      await this.officeOfRun(p, saved),
      async (onEvent, signal) => {
        const more = await store.takeMore(t.id);
        if ((await store.move(t.id, "in-progress", told ? "Going on with your words." : SENT_BACK))?.status === "closed") throw new Error("You closed it.");
        return (await this.runnerFor(p, saved.id, onEvent, signal)).runner.resume(saved.id, { more: more.join("\n\n"), ...(told ? { told } : {}) });
      },
      { ticket: t.id },
      own,
    );
  }

  /** The projects where waiting tickets are being shipped, one after the other. */
  private ships = new Map<string, { again: boolean; done: Promise<void> }>();

  /** The checkout may be free now: ship the tickets that wait for it. Goes on in the background; settle waits for it. */
  private checkoutFree(id: string): void {
    const done = this.oneAtATime(this.ships, id, () => this.shipWaiting(id)).catch(() => undefined);
    this.flows.set(this.slotKey(id, "\u0000ships"), done);
  }

  /**
   * How shipping ended for tickets whose record couldn't be written, by shipKey. Their keep, push and deploy
   * are done, so the next try only writes it down.
   */
  private unsaved = new Map<string, Shipped>();

  /**
   * The tickets being shipped (from before the checkout is held until how it ended is saved) or closed right
   * now, by takeKey. One of the two goes at a time, so a ticket never ships after you were told it is closed.
   */
  private taken = new Map<string, "ship" | "close">();

  private takeKey(id: string, ticket: string): string {
    return [id, ticket].join("\u0000");
  }

  private refuseTaken(id: string, ticket: string): void {
    const by = this.taken.get(this.takeKey(id, ticket));
    if (by) throw new BusyError(by === "ship" ? "This ticket is being shipped right now. Wait until that's done." : "This ticket is being closed right now.");
  }

  /** Ship or close a ticket with nothing else doing so meanwhile. The check and the mark are one step, with no await between them. */
  private async take<T>(id: string, ticket: string, by: "ship" | "close", work: () => Promise<T>): Promise<T> {
    this.refuseTaken(id, ticket);
    const key = this.takeKey(id, ticket);
    this.taken.set(key, by);
    try {
      return await work();
    } finally {
      this.taken.delete(key);
    }
  }

  /** Your own press on a ticket. Whatever passed the ticket by while it was taken gets another look, also after a refusal. */
  private async pressed<T>(p: Project, ticket: string, by: "ship" | "close", work: () => Promise<T>): Promise<T> {
    this.refuseTaken(p.id, ticket);
    try {
      return await this.take(p.id, ticket, by, work);
    } finally {
      // What you asked for is done (or refused) by now, so trouble with the line isn't its failure.
      await this.pumpTickets(p.id).catch(() => undefined);
    }
  }

  private shipKey(p: Project, t: Ticket): string {
    return [p.id, t.id, t.run].join("\u0000");
  }

  /**
   * Ship the signed-off tickets that wait for the checkout, oldest first, as long as it stays free. Each is
   * tried once: one that can't be written down waits for the next time work ends or a ticket changes.
   */
  private async shipWaiting(id: string): Promise<void> {
    if (this.mainBusy(id)) return;
    const p = await this.project(id).catch(() => null);
    if (!p) return;
    const store = new TicketStore(p.path);
    const waits = (t: Ticket): boolean => {
      const key = this.shipKey(p, t);
      // You closed it meanwhile: it stays closed.
      if (FINISHED.includes(t.status)) this.unsaved.delete(key);
      return this.unsaved.has(key) || (!this.away.has(id) && t.status === "needs-approval" && !!t.shipWhenFree && !!t.run);
    };
    const waiting = (await store.list()).filter(waits).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    let moved = false;
    for (const t of waiting) {
      // You are approving or closing it: whoever does so looks here again when that ends.
      if (this.taken.has(this.takeKey(id, t.id))) continue;
      try {
        await this.take(id, t.id, "ship", () => this.withCheckout(id, () => this.autopilot(p, store, t.id, waits), { quiet: true }));
        moved = true;
      } catch (err) {
        // Taken again: the rest go when that ends.
        if (err instanceof BusyError) break;
      }
    }
    // Those tickets held their offices' queues.
    if (moved) await this.pumpQueues(id);
  }

  /**
   * Ship a ticket on autopilot, with the checkout held. The ticket and the settings are read here, right before
   * it ships: you may have closed or approved the ticket, or turned autopilot off, while it waited.
   */
  private async autopilot(p: Project, store: TicketStore, ticket: string, still: (t: Ticket) => boolean = () => true): Promise<void> {
    const t = await store.get(ticket);
    if (!t?.run || !still(t)) return;
    if (!this.unsaved.has(this.shipKey(p, t))) {
      if (FINISHED.includes(t.status)) return;
      const yours = (note: string) => store.move(t.id, "needs-approval", note, { shipWhenFree: false });
      const saved = await this.loadRun(p, t.run).catch(() => null);
      if (!saved) {
        await store.move(t.id, "failed", "It was signed off, but I can't read its run, so I can't keep its changes. Try again to start it over.", { shipWhenFree: false });
        return;
      }
      if (saved.changes?.kept) {
        // The app closed while it shipped, or you kept it yourself.
        await yours(`${alreadyKept(saved.changes)} A push or deploy may already have run; I can't tell. Approving only finishes the ticket: use Push or Deploy if you still want that.`);
        return;
      }
      const recipe = await loadRecipe(p.path).catch(() => defaultRecipe());
      if (!recipe.tickets?.autoShip) {
        await yours(AUTOPILOT_OFF);
        return;
      }
      const st = await pushStatus(p.path);
      try {
        await this.shipHeld(p, store, t, { branch: st.branch, head: st.head, remote: st.remote?.name ?? null, deploy: recipe.deploy?.command ?? null, anyway: false }, AUTO_SHIPPED);
      } catch (err) {
        if (!(err instanceof KeepRefusedError)) throw err;
        await yours(`QA and the project manager signed it off, but it couldn't be kept yet: ${err.message} Press Keep once that's sorted.`);
      }
      return;
    }
    await this.shipHeld(p, store, t, sendsOf(null), "");
  }

  /**
   * Keep, push and deploy a signed-off ticket, then write down how it ended. The ticket is taken, and the checkout
   * held from the keep to the deploy, so nothing else gets in between. A keep that is refused before anything changed
   * is thrown as a KeepRefusedError and leaves the ticket as it was.
   */
  private async shipHeld(
    p: Project,
    store: TicketStore,
    t: Ticket,
    sends: Sends,
    why: string,
  ): Promise<void> {
    const key = this.shipKey(p, t);
    let end = this.unsaved.get(key);
    if (!end) {
      try {
        end = await this.shipSteps(p, t.run!, sends, why);
      } catch (err) {
        if (err instanceof SafetyHoldError) {
          // Never shipped on its own with a key or a password file in it: it waits for you.
          await store.move(t.id, "needs-approval", `${err.message} Press Keep to keep it anyway, or throw it away.`);
          return;
        }
        if (err instanceof KeepRefusedError) throw err;
        if (err instanceof AppError && err.code === "clash") {
          await store.move(t.id, "needs-approval", `${err.message} Bring it up to date first, or throw it away.`, { shipWhenFree: false });
          return;
        }
        const e = err as Error;
        end = { status: "failed", note: err instanceof KeptNotSavedError ? `${why} ${e.message}` : `${why} It couldn't be kept: ${e.message}` };
      }
      this.unsaved.set(key, end);
    }
    await store.move(t.id, end.status, end.note);
    this.unsaved.delete(key);
  }

  /** The steps of shipping, each only if the one before it went through. A step that fails fails the ticket. */
  private async shipSteps(p: Project, run: string, { branch, head, remote, deploy, anyway }: Sends, why: string): Promise<Shipped> {
    const { changes } = await this.loadRun(p, run);
    // Kept before, by you or before the app closed. Your checkout may be anywhere by now, so nothing is pushed or deployed from it.
    if (changes?.kept) return { status: "shipped", note: `${why} ${alreadyKept(changes)} Nothing was pushed or deployed now: use Push or Deploy if you still want that.` };
    let kept: Kept;
    let pushNote: string;
    if (remote && branch && head) {
      const res = await this.keepAndPushHeld(p, run, { remote, branch, head, anyway });
      kept = res;
      if (res.pushError) return { status: "failed", note: `${why} Kept on ${kept.target}, but not pushed: ${res.pushError}` };
      pushNote = ` and pushed ${res.pushed} commit${res.pushed === 1 ? "" : "s"} to ${res.to}`;
    } else {
      const now = await pushStatus(p.path);
      if (deploy && (now.branch !== branch || now.head !== head)) throw new KeepRefusedError("Your branch changed since you looked, so nothing was kept or deployed. Look again.");
      kept = await this.keepHeld(p, run, anyway);
      pushNote = now.remote ? ". Not pushed" : ". There's no remote to push to";
    }
    const keptNote = `${why} Kept on ${kept.target}${pushNote}.`;
    const recipe = await loadRecipe(p.path).catch(() => defaultRecipe());
    if (!deploy || !recipe.deploy?.command) {
      return { status: "shipped", note: `${keptNote}${recipe.deploy?.command ? " Not deployed." : " No deploy command is set."}` };
    }
    if (deploy !== recipe.deploy.command) {
      return { status: "shipped", note: `${keptNote} The deploy command changed since you looked, so it didn't run.` };
    }
    // Only what you looked at plus this keep goes out: a commit that landed meanwhile wasn't on show.
    if (!(await keptOnto(p.path, kept, branch!, head!))) return { status: "shipped", note: `${keptNote} Your branch moved while I kept them, so I didn't deploy: press Deploy to see what would go.` };
    try {
      const res = await this.deployHeld(p, { command: deploy, head: kept.commit ?? head });
      return res.ok ? { status: "deployed", note: `${keptNote} ${res.summary}` } : { status: "failed", note: `${keptNote} The deploy failed: ${res.summary}` };
    } catch (err) {
      return { status: "failed", note: `${keptNote} The deploy didn't run: ${(err as Error).message}` };
    }
  }
}

export type TicketUndo = UndoInfo & {
  /** Work kept later, which may build on this. */
  after: string[];
  deployed: boolean;
  /** Files that change a database: what they did there stays. */
  database: string[];
  /** It changed which packages the project uses. */
  packages: boolean;
};
const DATABASE_FILE = /(^|\/)migrat(e|ions?)\/|\.sql$|\.prisma$/i;
const PACKAGE_FILE = /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|requirements\.txt|pyproject\.toml|go\.mod|Gemfile|composer\.json)$/;

/** What the team said it did, in its last report that isn't a review. */
function reportOf(run: RunState): string {
  return run.baton.history.filter((h) => h.role !== "review").at(-1)?.summary ?? run.baton.summary;
}

function countLines(text: string): number {
  return stripFrontmatter(text)
    .split("\n")
    .filter((l) => l.startsWith("- ")).length;
}

/**
 * Is this folder ai-connectors' own source code? Easy to add by mistake right after cloning it,
 * and a task there changes ai-connectors itself, so the app says so.
 */
function safeSkills(repoDir: string, home: string | undefined) {
  try {
    return findSkills(repoDir, home).map((s) => ({ name: s.name, description: s.description, from: s.from }));
  } catch {
    return [];
  }
}

export function isAppSource(dir: string): boolean {
  try {
    return (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: unknown }).name === "ai-connectors";
  } catch {
    return false;
  }
}

export interface OfficeDesign {
  theme: string;
  classic: boolean;
  /** "auto" grows the room with the team; otherwise a size the office knows, like "big". */
  room: string;
  /**
   * A piece placed in a room you added has in: that room's id, x counted from the room's left edge, and z counted
   * from the room's back edge as if it stood at the main office's back wall.
   */
  items: { k: string; x: number; z: number; r: number; in?: string }[];
  desks: Record<string, [number, number]>;
  /** Rooms around the main office, named and described by you, each on the side you chose. At most one is the break room. */
  rooms: OfficeRoom[];
  /** Your name for the main office, what happens there, and its look. */
  main: { name: string; about: string; look?: OfficeLook; size?: [number, number] };
  /** The look of the whole office, for every room without its own. */
  look?: OfficeLook;
}

/** A room's own look. Only what you changed is kept. */
export interface OfficeLook {
  color?: string;
  floor?: string;
  desk?: string;
  /** Any color, like "#aabbcc": the walls, the floor and the desk tops. */
  wall?: string;
  ground?: string;
  top?: string;
}

/** The sides a room can stand on; "right" is left off, since it's where rooms always stood. */
const OFFICE_SIDES = ["right", "left", "front", "back"];
/** The size you can pick for a room, in metres out from the office. */
export const OFFICE_ROOM_SIZE = { min: 6, max: 20 };
const OFFICE_COLORS = ["sky", "mint", "lemon", "peach", "rose", "lilac", "slate", "sand"];
const OFFICE_FLOORS = ["carpet", "wood", "tiles", "stone", "parquet", "checker", "concrete", "grass"];
const OFFICE_DESKS = ["oak", "walnut", "white", "black"];
const OFFICE_GAMES = ["pickleball", "videogame", "chess", "pingpong", "foosball", "darts", "arcade"];

function officeLook(raw: unknown): OfficeLook | null {
  if (!raw || typeof raw !== "object") return null;
  const l = raw as Record<string, unknown>;
  const out: OfficeLook = {};
  if (typeof l.color === "string" && OFFICE_COLORS.includes(l.color)) out.color = l.color;
  if (typeof l.floor === "string" && OFFICE_FLOORS.includes(l.floor)) out.floor = l.floor;
  if (typeof l.desk === "string" && OFFICE_DESKS.includes(l.desk)) out.desk = l.desk;
  for (const k of ["wall", "ground", "top"] as const) {
    const v = l[k];
    if (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) out[k] = v.toLowerCase();
  }
  return Object.keys(out).length ? out : null;
}

function officeSize(v: unknown): number | null {
  if (v === null || v === undefined || v === "" || v === "auto") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(OFFICE_ROOM_SIZE.max, Math.max(OFFICE_ROOM_SIZE.min, Math.round(n))) : null;
}

/** A place on the floor, on its half-metre grid. */
const half = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 400 ? Math.round(v * 2) / 2 : null);
const between = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** The box of a room you drew. The page also checks that no two rooms share floor. */
function officeBox(raw: unknown, kind: string): [number, number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const [x0, z0, x1, z1] = raw.map(half);
  if (x0 == null || z0 == null || x1 == null || z1 == null) return null;
  const w = x1 - x0, d = z1 - z0, min = kind === "break" ? [9.5, 5.5] : [4, 4];
  return w < min[0]! || d < min[1]! || w > 40 || d > 40 ? null : [x0, z0, x1, z1];
}

/** The games you picked for the break room, each once; left off when it's only the arcade machines it always had. */
function officeGames(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const out: string[] = [];
  for (const g of raw) if (typeof g === "string" && OFFICE_GAMES.includes(g) && !out.includes(g)) out.push(g);
  return out.length === 1 && out[0] === "arcade" ? null : out;
}

export interface OfficeRoom {
  id: string;
  name: string;
  about: string;
  /** work: agents work here. break: agents at a usage limit wait here. */
  kind: "work" | "break";
  /** Who works here, by the names on the Team page. An agent works in one room only. */
  agents: string[];
  /** Which side of the main office the room stands on. Left off for the right. */
  side?: "left" | "front" | "back";
  /** How far the room reaches out from the office, in metres. Left off when it grows by itself. */
  size?: number;
  look?: OfficeLook;
  /** Where it stands on a floor you shaped yourself: left, back, right and front edge, in metres. */
  box?: [number, number, number, number];
  /** The break room's games. Left off when it's only the arcade machines. */
  games?: string[];
  /** The company's office this room is, by its id in ai-connectors.yaml. Its name, purpose and people come from there. */
  office?: string;
}

/** One line of your own words: no control characters, cut to length. */
function officeWords(v: unknown, n: number): string {
  // eslint-disable-next-line no-control-regex
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n) : "";
}

/** The office's rooms, cleaned the same way the office page cleans them. */
export function cleanOfficeRooms(raw: unknown): OfficeRoom[] {
  const out: OfficeRoom[] = [];
  const ids = new Set<string>();
  const taken = new Set<string>();
  const offices = new Set<string>();
  let hasBreak = false;
  const list = Array.isArray(raw) ? raw.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];
  for (const r of list.slice(0, 8)) {
    let id = typeof r.id === "string" && /^r\d{1,4}$/.test(r.id) && !ids.has(r.id) ? r.id : null;
    for (let n = 1; !id; n++) if (!ids.has(`r${n}`)) id = `r${n}`;
    ids.add(id);
    const kind = r.kind === "break" && !hasBreak ? "break" : "work";
    if (kind === "break") hasBreak = true;
    const agents: string[] = [];
    if (kind === "work") {
      for (const a of Array.isArray(r.agents) ? r.agents.slice(0, 80) : []) {
        const w = officeWords(a, 60);
        if (w && !taken.has(w.toLowerCase())) {
          taken.add(w.toLowerCase());
          agents.push(w);
        }
      }
    }
    const room: OfficeRoom = { id, name: officeWords(r.name, 40), about: officeWords(r.about, 200), kind, agents };
    // One room for each office: a second room naming the same office is an ordinary room.
    if (kind === "work" && typeof r.office === "string" && OFFICE_ID.test(r.office) && !offices.has(r.office)) {
      offices.add(r.office);
      room.office = r.office;
    }
    if (typeof r.side === "string" && OFFICE_SIDES.indexOf(r.side) > 0) room.side = r.side as OfficeRoom["side"];
    const size = officeSize(r.size), look = officeLook(r.look), games = kind === "break" ? officeGames(r.games) : null;
    if (size) room.size = size;
    const box = officeBox(r.box, kind);
    if (box) room.box = box;
    if (look) room.look = look;
    if (games) room.games = games;
    out.push(room);
  }
  return out;
}

// Rooms can stand on every side, so a desk you moved into a far room can be a few hundred metres out.
const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1000 ? Math.round(v * 100) / 100 : null);

/**
 * Keeps only the shape the office reads: a theme name, a room size, furniture with a spot and a turn, and desk spots.
 * The office itself checks names against its own lists and keeps everything inside the room.
 */
export function cleanOfficeDesign(raw: unknown): OfficeDesign {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new AppError("The office design should be an object.");
  const d = raw as Record<string, unknown>;
  const out: OfficeDesign = {
    theme: typeof d.theme === "string" && /^[a-z]{1,20}$/.test(d.theme) ? d.theme : "classic",
    classic: d.classic !== false,
    room: typeof d.room === "string" && /^[a-z]{1,20}$/.test(d.room) ? d.room : "auto",
    items: [],
    desks: {},
    rooms: cleanOfficeRooms(d.rooms),
    main: { name: "", about: "" },
  };
  const main = d.main && typeof d.main === "object" ? (d.main as Record<string, unknown>) : {};
  out.main = { name: officeWords(main.name, 40), about: officeWords(main.about, 200) };
  const mainLook = officeLook(main.look);
  if (mainLook) out.main.look = mainLook;
  const [w, depth] = Array.isArray(main.size) ? main.size.map(half) : [];
  if (w != null && depth != null) out.main.size = [between(w, 12, 40), between(depth, 10, 40)];
  const look = officeLook(d.look);
  if (look) out.look = look;
  const roomIds = new Set(out.rooms.map((r) => r.id));
  for (const it of Array.isArray(d.items) ? d.items.slice(0, 150) : []) {
    if (!it || typeof it !== "object") continue;
    const { k, x, z, r, in: inRoom } = it as Record<string, unknown>;
    const fx = finite(x), fz = finite(z);
    if (typeof k !== "string" || !/^[a-z]{1,20}$/.test(k) || fx === null || fz === null) continue;
    // A piece in a room that's gone goes with it.
    if (inRoom !== undefined && (typeof inRoom !== "string" || !roomIds.has(inRoom))) continue;
    const piece: OfficeDesign["items"][number] = { k, x: fx, z: fz, r: ((Math.round(finite(r) ?? 0) % 4) + 4) % 4 };
    if (typeof inRoom === "string") piece.in = inRoom;
    out.items.push(piece);
  }
  const desks = d.desks && typeof d.desks === "object" && !Array.isArray(d.desks) ? (d.desks as Record<string, unknown>) : {};
  for (const id of Object.keys(desks).slice(0, 80)) {
    const v = desks[id];
    if (!/^(claude|codex)(#\d{1,2})?$/.test(id) || !Array.isArray(v)) continue;
    const x = finite(v[0]), dz = finite(v[1]);
    if (x !== null && dz !== null) out.desks[id] = [x, dz];
  }
  return out;
}

/**
 * Who changed each file in a run: the members (or agents) whose build steps said they changed it.
 * Reviews and plans don't change files, so only build work counts.
 */
export async function whoChanged(store: RunStore, run: string, state: RunState): Promise<Record<string, string[]>> {
  const events = await store.events(run).catch(() => [] as RunEvent[]);
  const kinds = new Map(state.recipe.phases.map((ph) => [ph.name, ph.kind]));
  const by: Record<string, string[]> = {};
  for (const e of events) {
    if (e.type !== "step.finished" || e.role === "review" || kinds.get(e.phase) !== "build" || !e.files?.length) continue;
    const who = e.name ?? (e.agent === "claude" ? "Claude" : "Codex") + (e.worker && e.worker > 1 ? ` ${e.worker}` : "");
    for (const f of e.files) {
      const list = (by[f.replace(/\\/g, "/")] ??= []);
      if (!list.includes(who)) list.push(who);
    }
  }
  return by;
}

function unique(xs: string[]): string[] {
  return [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
}

/** What a PM ticket shows from its run: size, estimate, tokens so far, and what the PM asks. */
export function pmView(pm: PmState | null | undefined): TicketPm | null {
  if (!pm) return null;
  return {
    size: pm.size,
    sizeBy: pm.sizeBy,
    estimate: pm.sizing?.estimateTokens ?? pm.start ?? null,
    tokens: pm.tokens,
    limit: pm.limit,
    workers: { ...pm.workers },
    ask: pm.ask ? { ...pm.ask } : null,
    ...(pm.ask?.kind === "sketch" && pm.sketch ? { sketches: pm.sketch.titles } : {}),
  };
}
