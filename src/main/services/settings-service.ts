import {
  CLOZE_PREFETCH_CONCURRENCY,
  CLOZE_PREFETCH_LOOKAHEAD,
  DEFAULT_INTERVAL_MODIFIER,
  MAX_INTERVAL_MODIFIER,
  MIN_INTERVAL_MODIFIER,
} from '../../domain/srs';
import { DEFAULT_REWRITE_LIMITS } from '../../shared/contracts/settings';
import { rewriteLimitsSchema } from '../boundary/rewrite-limits';
import { z } from 'zod';
import { err, ok, type Result } from '../../shared/contracts/result';
import type { AppSettings, PromptId, ShortcutId } from '../../shared/contracts/settings';
import type { DbHandle } from '../boundary/db/connection';
import { getAllSettings, setSettings } from '../boundary/db/repos/settings-repo';
import * as Sketch from '../boundary/http-sketch';
import * as Gw from '../boundary/llm-gateway';
import { ALL_PROMPT_IDS, loadAllDefaultPrompts } from '../boundary/llm-gateway/prompts';

export type GetSettingsResult = Readonly<{
  settings: AppSettings;
  defaultPrompts: Readonly<Record<PromptId, string>>;
  defaultShortcuts: Readonly<Record<ShortcutId, string>>;
}>;
export type SettingsServiceOptions = Readonly<{ promptsDir?: string; timeoutMs?: number }>;

export const DEFAULT_SHORTCUTS: Readonly<Record<ShortcutId, string>> = {
  'nav.newCards': 'Ctrl+1',
  'nav.library': 'Ctrl+2',
  'nav.revision': 'Ctrl+3',
  'nav.practice': 'Ctrl+4',
  'nav.search': 'Ctrl+K',
  'nav.settings': 'Ctrl+,',
  'modal.close': 'Escape',
  'card.submit': 'Ctrl+Enter',
  'card.clear': 'Ctrl+L',
  'card.new': 'Ctrl+N',
  'practice.clear': 'Ctrl+Q',
  'revision.flip': 'Space',
  'revision.forget': 'F',
  'revision.hard': 'H',
  'revision.easy': 'E',
  'revision.undo': 'Ctrl+Z',
  'revision.shuffle': 'Ctrl+Tab',
  'revision.edit': 'Ctrl+E',
  'revision.save': 'Ctrl+S',
  'revision.cancel': 'Escape',
  'tab.usefulExpressions': 'Alt+1',
  'tab.dailyWords': 'Alt+3',
  'tab.glossary': 'Alt+2',
  'tab.readyVersions': 'Alt+4',
};
export const DEFAULT_SETTINGS: AppSettings = {
  skipSplashScreen: false,
  theme: 'system',
  themeColor: 'monochrome',
  autoDownloadUpdates: false,
  sketchEngineUrl: 'https://api.sketchengine.eu/bonito/run.cgi',
  sketchEngineKey: '',
  sketchEngineValidUntil: '',
  sketchEnabled: true,
  allowAiOnlyFallback: false,
  srsIntervalModifier: DEFAULT_INTERVAL_MODIFIER,
  clozeLookahead: CLOZE_PREFETCH_LOOKAHEAD,
  clozeConcurrency: CLOZE_PREFETCH_CONCURRENCY,
  sketchExcerptCount: 1,
  sketchCheckedAt: '',
  aiUrl: 'https://bak.cabo.lol/v1',
  aiKey: '',
  aiModel: 'gemini-3.8-flash',
  semanticMatchDistance: 1.4,
  ...DEFAULT_REWRITE_LIMITS,
  developerMode: false,
  showPipelineInspector: false,
  llmRefinement: false,
  practiceUsageCount: 0,
  customPrompts: {},
  customShortcuts: DEFAULT_SHORTCUTS,
};

const ALL_SHORTCUT_IDS = Object.keys(DEFAULT_SHORTCUTS) as readonly ShortcutId[];
const PROMPT_SET = new Set<string>(ALL_PROMPT_IDS);
const SHORTCUT_SET = new Set<string>(ALL_SHORTCUT_IDS);
const optStr = z.string().optional();
const scVal = z.string().trim().min(1).optional();
const recShape = <K extends string, V extends z.ZodTypeAny>(ks: readonly K[], v: V) =>
  z.object(Object.fromEntries(ks.map((k) => [k, v])) as Record<K, V>).strict();
const patchSchema = z
  .object({
    skipSplashScreen: z.boolean().optional(),
    theme: z.enum(['system', 'light', 'dark']).optional(),
    themeColor: scVal.transform((value) => (value === 'colorful' ? 'violet' : value)),
    autoDownloadUpdates: z.boolean().optional(),
    sketchEngineUrl: optStr,
    sketchEngineKey: optStr,
    sketchEngineValidUntil: optStr,
    sketchEnabled: z.boolean().optional(),
    allowAiOnlyFallback: z.boolean().optional(),
    srsIntervalModifier: z
      .number()
      .finite()
      .min(MIN_INTERVAL_MODIFIER)
      .max(MAX_INTERVAL_MODIFIER)
      .optional(),
    clozeLookahead: z.number().int().nonnegative().safe().nullable().optional(),
    clozeConcurrency: z.number().int().min(1).max(10).optional(),
    sketchExcerptCount: z.number().int().min(1).max(3).optional(),
    sketchCheckedAt: z.union([z.literal(''), z.string().datetime()]).optional(),
    aiUrl: optStr,
    aiKey: optStr,
    aiModel: optStr,
    semanticMatchDistance: z.number().finite().min(0.1).max(2.0).optional(),
    ...rewriteLimitsSchema.partial().shape,
    developerMode: z.boolean().optional(),
    showPipelineInspector: z.boolean().optional(),
    llmRefinement: z.boolean().optional(),
    practiceUsageCount: z.number().int().min(0).optional(),
    customPrompts: recShape(ALL_PROMPT_IDS, optStr).optional(),
    customShortcuts: recShape(ALL_SHORTCUT_IDS, scVal).optional(),
  })
  .strict();

type Patch = z.infer<typeof patchSchema>;
const toValErr = (message: string, e: z.ZodError): Result<never> =>
  err({
    code: 'VALIDATION_ERROR',
    message,
    issues: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  });
function mergeMap<T extends Record<string, string | undefined>>(
  base: T,
  allowed: ReadonlySet<string>,
  dropEmpty: boolean,
  patch?: Readonly<Record<string, unknown>>,
): T {
  const out: Record<string, string | undefined> = { ...base };
  if (patch === undefined) return out as T;
  for (const [k, v] of Object.entries(patch)) {
    if (!allowed.has(k) || typeof v !== 'string') continue;
    const t = v.trim();
    if (t.length === 0) {
      if (dropEmpty) Reflect.deleteProperty(out, k);
    } else out[k] = dropEmpty ? v : t;
  }
  return out as T;
}
function applyPatch(base: AppSettings, patch: Patch): AppSettings {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined && k !== 'customPrompts' && k !== 'customShortcuts') out[k] = v;
  }
  out['customPrompts'] = mergeMap(base.customPrompts, PROMPT_SET, true, patch.customPrompts);
  out['customShortcuts'] = {
    ...mergeMap(base.customShortcuts, SHORTCUT_SET, false, patch.customShortcuts),
    'modal.close': 'Escape',
  };
  return out as unknown as AppSettings;
}
export async function loadAppSettings(db: DbHandle): Promise<Result<AppSettings>> {
  const raw = await getAllSettings(db);
  if (!raw.ok) return raw;
  const known: Record<string, unknown> = {};
  for (const k of Object.keys(DEFAULT_SETTINGS))
    if (Object.hasOwn(raw.value, k)) known[k] = raw.value[k];
  // Old backups can contain retired prompt overrides with incompatible response schemas.
  const prompts = known['customPrompts'];
  if (prompts !== null && typeof prompts === 'object' && !Array.isArray(prompts)) {
    known['customPrompts'] = Object.fromEntries(
      Object.entries(prompts).filter(
        ([key]) => key !== 'practice-pure-listener' && key !== 'generate-revision-cloze',
      ),
    );
  }
  const parsed = patchSchema.safeParse(known);
  return parsed.success
    ? ok(applyPatch(DEFAULT_SETTINGS, parsed.data))
    : toValErr('Stored settings are invalid', parsed.error);
}
export async function getSettings(
  db: DbHandle,
  opts?: SettingsServiceOptions,
): Promise<Result<GetSettingsResult>> {
  const [sRes, pRes] = await Promise.all([
    loadAppSettings(db),
    loadAllDefaultPrompts(opts?.promptsDir),
  ]);
  if (!sRes.ok) return sRes;
  return pRes.ok
    ? ok({ settings: sRes.value, defaultPrompts: pRes.value, defaultShortcuts: DEFAULT_SHORTCUTS })
    : pRes;
}
export async function saveSettings(db: DbHandle, patch: unknown): Promise<Result<AppSettings>> {
  const parsed = patchSchema.safeParse(patch);
  if (!parsed.success) return toValErr('Invalid settings patch', parsed.error);
  const cur = await loadAppSettings(db);
  if (!cur.ok) return cur;
  const merged = applyPatch(cur.value, parsed.data);
  const special: Record<string, unknown> = {
    customPrompts: merged.customPrompts,
    customShortcuts: merged.customShortcuts,
  };
  const toWrite: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed.data))
    if (v !== undefined) toWrite[k] = special[k] ?? v;
  const saved = await setSettings(db, toWrite);
  return saved.ok ? ok(merged) : saved;
}
export async function buildLlmGatewayConfig(
  db: DbHandle,
  opts?: SettingsServiceOptions,
): Promise<Result<Gw.LlmGatewayConfig>> {
  const res = await loadAppSettings(db);
  if (!res.ok) return res;
  return ok(llmConfigFor(res.value, opts));
}
export function llmConfigFor(
  { aiUrl, aiKey, aiModel, customPrompts }: AppSettings,
  opts?: SettingsServiceOptions,
): Gw.LlmGatewayConfig {
  return {
    aiUrl,
    aiKey,
    aiModel,
    customPrompts,
    ...(opts?.promptsDir !== undefined ? { promptsDir: opts.promptsDir } : {}),
    ...(opts?.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
  };
}
export const validateSettingsAiApi = (
  i: Gw.ValidateAiApiInput,
): Promise<Result<Gw.ValidateAiApiResult>> => Gw.validateAiApi(i);
export const listSettingsAiModels = (
  i: Gw.ListAiModelsInput,
): Promise<Result<Gw.ListAiModelsResult>> => Gw.listAiModels(i);
export const checkAiBalance = Gw.checkAiBalance;
export const validateSettingsSketchEngine = (
  i: Sketch.ValidateSketchEngineInput,
): Promise<Result<Sketch.ValidateSketchEngineResult>> => Sketch.validateSketchEngine(i);
