import { loadEnvironment } from '../environment.js';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type {
  BrowserProviderProfile,
  EvalConfig,
  ExecutableEvalConfig,
  LlmMessage,
  ResultsJson,
  ToolDef
} from '@inspectr/mcplab-core';
import {
  chatWithAgent,
  getEvaluationTracingSettings,
  expandConfigForAgents,
  loadConfig,
  readLibraryAgentsAndServers,
  resolveEvaluationJudge,
  resolveWorkspaceEvaluation,
  McpClientManager,
  validateBrowserProviderProfile,
  runAll
} from '@inspectr/mcplab-core';
import { renderReport } from '@inspectr/mcplab-reporting';
import type { AppServerOptions, AppSettings, DevMcpServerRuntime } from './types.js';
import type { AppRouteDeps } from './app-context.js';
import { asHtml, asJson, asText, parseBody } from './http.js';
import { createLangChainAssistantRuntimeFactory } from './langchain-assistant-runtime.js';
import { handleConnectionTestRoutes } from './connection-test-routes.js';
import { applyRequestOriginPolicy } from './request-origin.js';
import { addJobEvent, sendSseEvent } from './jobs.js';
import { maybeStartDevMcpServer } from './dev-mcp.js';
import {
  applySettingsOverrides,
  applyEvaluationSettingsPatch,
  normalizeQueueWorkerCount,
  persistSettingsOverrides
} from './settings-store.js';
import { proxyToVite, serveStatic } from './static-serving.js';
import { readConfigRecord, readConfigRecordOrInvalid, listConfigs } from './config-store.js';
import {
  readLibraries,
  writeBrowserProviderAndAgent,
  writeBrowserProviderProfiles,
  writeBrowserProviderLearningArtifact,
  writeLibraries
} from './libraries-store.js';
import {
  listRuns,
  getRunResults,
  selectScenarioIds,
  getScenarioRunTraceRecords
} from './runs-store.js';
import { decodeEvalId, ensureInsideRoot, safeFileName } from './store-utils.js';
import { handleToolAnalysisRoutes } from './tool-analysis.js';
import { handleMarkdownReportsRoutes } from './markdown-reports.js';
import { handleOAuthDebuggerRoutes } from './oauth-debugger.js';
import { handleOAuthRuntimeRoutes } from './oauth-runtime-routes.js';
import { formatCliStartupLine } from '../cli-branding.js';
import { handleScenarioAssistantRoutes } from './scenario-assistant.js';
import { handleResultAssistantRoutes } from './result-assistant.js';
import { handleEvalsRoutes } from './evals-routes.js';
import { handleRunsRoutes } from './runs-routes.js';
import { handleInspectrRoutes } from './inspectr-routes.js';
import {
  createRunQueueService,
  type RoverAssignmentWorker,
  type RunQueueService
} from './run-queue-domain.js';
import { createRunQueueState, type RunJob, type RunQueueState } from './run-queue-state.js';
import { fetchProviderModels } from './provider-models.js';
import { type ScenarioAssistantSession } from './scenario-assistant-domain.js';
import {
  resolveAssistantAgentFromConfig,
  resolveAssistantAgentFromLibraries,
  pickDefaultAssistantAgentName
} from './assistant-agent.js';
import { type ResultAssistantSession } from './result-assistant-domain.js';
import {
  discoverMcpToolsForServers,
  runToolAnalysisJob,
  type ToolAnalysisJob
} from './tool-analysis-domain.js';
import {
  cleanupOAuthDebuggerSessions,
  oauthDebuggerSessionView,
  createOAuthDebuggerSession,
  startOrResumeOAuthDebuggerSession,
  submitManualCallbackToSession,
  submitBrowserCallbackToSession,
  stopOAuthDebuggerSession,
  oauthDebuggerExportMarkdown,
  oauthDebuggerExportRawTrace,
  type OAuthDebuggerSession
} from './oauth-debugger-domain.js';
import type { OAuthRuntimeSession } from './oauth-runtime-domain.js';
import { OAuthSessionManager } from './oauth-session-manager.js';
import { resolveLoadedRunAgents } from '@inspectr/mcplab-core';
import { resolveAppDist } from './app-dist.js';
import { startBrowser } from './browser-launch.js';
import {
  formatLangfuseStatus,
  formatLangSmithStatus,
  isLangSmithEnabled
} from '../cli-branding.js';
import { getAppServerVersionInfo } from './version-info.js';
import { InspectrSessionManager } from './inspectr-session-manager.js';
import { LiveTestService } from './live-tests.js';
import { handleLiveTestRoutes } from './live-tests-routes.js';
import {
  proposeBrowserProviderProfile,
  sanitizeBrowserProviderLearningTrace,
  sanitizeBrowserProviderProposalDiagnostics
} from './browser-provider-learning.js';
import { persistAppRunArtifacts, recoverJournalSnapshots } from './app-run-artifacts.js';
import { createRoverConnectionService } from './rover-connection.js';
import type { RoverConnection, RoverSocketMessage } from './rover-connection.js';

function roverAssignmentWorker(connection: RoverConnection): RoverAssignmentWorker {
  return {
    connectionId: connection.connectionId,
    registrationVersion: connection.registrationVersion,
    provider: connection.registration.provider,
    providerRevision: connection.registration.providerRevision,
    capabilities: connection.registration.capabilities
  };
}

export function assignRegisteredRoverJob(
  queue: Pick<RunQueueService, 'assignRoverJob'>,
  connection: RoverConnection | null,
  send: (message: RoverSocketMessage) => boolean
): RunJob | null {
  if (!connection) return null;
  return queue.assignRoverJob(
    connection.registration.provider,
    send,
    roverAssignmentWorker(connection)
  );
}

export function roverCompletionReleasedJob(job: RunJob | undefined): boolean {
  return job !== undefined && ['completed', 'stopped', 'error'].includes(job.status);
}

export function releaseRegisteredRoverJob(
  queue: Pick<RunQueueService, 'assignRoverJob'>,
  connection: RoverConnection | null,
  send: (message: RoverSocketMessage) => boolean,
  activeJobId: string | null,
  releasedJobId: string
): string | null {
  // Cancelling waiting work must not release another job's running slot.
  if (activeJobId && activeJobId !== releasedJobId) return activeJobId;
  return assignRegisteredRoverJob(queue, connection, send)?.id ?? null;
}

const { cliVersion: pkgVersion, mcpServerPackageVersion: mcpServerPkgVersion } =
  getAppServerVersionInfo();

export async function startAppServer(options: AppServerOptions) {
  const workspaceRoot = process.cwd();
  const settings: AppSettings = {
    workspaceRoot,
    evalsDir: resolve(options.evalsDir),
    runsDir: resolve(options.runsDir),
    toolAnalysisResultsDir: resolve(options.toolAnalysisResultsDir),
    librariesDir: resolve(options.librariesDir),
    defaultQueueWorkers: 1
  };
  loadEnvironment(settings.librariesDir, workspaceRoot);
  // Refresh missing variables before each connection without overriding existing values.
  McpClientManager.onBeforeConnect = () => loadEnvironment(settings.librariesDir, workspaceRoot);
  mkdirSync(settings.evalsDir, { recursive: true });
  mkdirSync(settings.runsDir, { recursive: true });
  const recoveredRuns = recoverJournalSnapshots(settings.runsDir);
  if (recoveredRuns > 0)
    console.log(
      `[mcplab-app] Recovered ${recoveredRuns} result projection(s) from execution journals`
    );
  mkdirSync(settings.toolAnalysisResultsDir, { recursive: true });
  mkdirSync(settings.librariesDir, { recursive: true });
  mkdirSync(join(settings.librariesDir, 'test-cases'), { recursive: true });
  applySettingsOverrides(settings);

  const appDist = resolveAppDist(workspaceRoot);
  const viteDevTarget = 'http://127.0.0.1:8685';
  const devMcp = await maybeStartDevMcpServer(workspaceRoot, options.dev);
  const jobs = new Map<string, RunJob>();
  const toolAnalysisJobs = new Map<string, ToolAnalysisJob>();
  const oauthDebuggerSessions = new Map<string, OAuthDebuggerSession>();
  const oauthRuntimeSessions = new Map<string, OAuthRuntimeSession>();
  const oauthSessionManager = new OAuthSessionManager({
    librariesDir: settings.librariesDir,
    runtimeSessions: oauthRuntimeSessions,
    oauthDebuggerSessions
  });
  const inspectrSessionManager = new InspectrSessionManager({
    storageRoot: join(settings.librariesDir, '.inspectr-sessions')
  });
  // Inspectr runs as child processes; stop them when the app server process goes away, not only on
  // a graceful HTTP close. Signals are re-raised so the default termination still happens.
  const stopInspectr = () => inspectrSessionManager.stopAll();
  const stopInspectrOnSignal = (signal: NodeJS.Signals) => {
    stopInspectr();
    process.kill(process.pid, signal);
  };
  process.once('exit', stopInspectr);
  process.once('SIGINT', stopInspectrOnSignal);
  process.once('SIGTERM', stopInspectrOnSignal);
  const assistantSessions = new Map<string, ScenarioAssistantSession>();
  const resultAssistantSessions = new Map<string, ResultAssistantSession>();
  const liveTestService = new LiveTestService({
    runsDir: settings.runsDir,
    evalsDir: settings.evalsDir,
    cliVersion: pkgVersion,
    readScenarios: () => readLibraries(settings.librariesDir).scenarios,
    resolveExecution: (input) => {
      if (!input.evaluationRunId) return undefined;
      for (const job of jobs.values()) {
        const run = job.runParams;
        if (
          job.status === 'running' &&
          run.executionType === 'rover' &&
          run.evaluationRunId === input.evaluationRunId &&
          run.roverAgent.provider === input.client &&
          run.roverAgent.name === input.agentName
        ) {
          return { scenarios: run.roverScenarios ?? [], serverVariant: run.serverVariant };
        }
      }
      return { scenarios: [] };
    },
    persist: persistAppRunArtifacts,
    getWorkspaceEvaluation: (scenario) => {
      return resolveWorkspaceEvaluation({
        agents: readLibraryAgentsAndServers(settings.librariesDir).agents,
        scenarios: [scenario],
        settings
      });
    }
  });
  const runQueueState: RunQueueState = createRunQueueState(settings.defaultQueueWorkers);
  const assistantRuntimeFactory = createLangChainAssistantRuntimeFactory();
  const routeDeps: AppRouteDeps = {
    assistantRuntimeFactory,
    parseBody,
    asHtml,
    asJson,
    asText,
    addJobEvent,
    sendSseEvent,
    readLibraries,
    discoverMcpToolsForServers,
    runToolAnalysisJob,
    cleanupOAuthDebuggerSessions,
    oauthDebuggerSessionView,
    createOAuthDebuggerSession,
    startOrResumeOAuthDebuggerSession,
    submitManualCallbackToSession,
    submitBrowserCallbackToSession,
    stopOAuthDebuggerSession,
    oauthDebuggerExportMarkdown,
    oauthDebuggerExportRawTrace,
    ensureInsideRoot,
    pickDefaultAssistantAgentName,
    resolveAssistantAgentFromConfig,
    resolveAssistantAgentFromLibraries,
    getRunResults,
    decodeEvalId,
    readConfigRecord,
    listConfigs,
    safeFileName,
    readConfigRecordOrInvalid,
    listRuns,
    getScenarioRunTraceRecords,
    selectScenarioIds,
    expandConfigForAgents,
    resolveLoadedRunAgents,
    chatWithAgent,
    pkgVersion
  };
  const runQueueService = createRunQueueService({
    settings,
    oauthSessionManager,
    inspectrSessionManager,
    deps: routeDeps,
    jobs: jobs as any,
    state: runQueueState,
    sendRoverMessage: (message) => roverConnection.send(message),
    assignRoverJob: (provider, worker) => {
      const connection = roverConnection.connection();
      const effectiveWorker =
        worker ?? (connection ? roverAssignmentWorker(connection) : undefined);
      const assigned = runQueueService.assignRoverJob(
        provider,
        (message: RoverSocketMessage) => roverConnection.send(message),
        effectiveWorker
      );
      if (assigned) activeRoverJobId = assigned.id;
      return assigned;
    },
    onRoverJobReleased: (_provider, jobId) => {
      activeRoverJobId = releaseRegisteredRoverJob(
        runQueueService,
        roverConnection.connection(),
        (message: RoverSocketMessage) => roverConnection.send(message),
        activeRoverJobId,
        jobId
      );
    }
  });
  let activeRoverJobId: string | null = null;
  const roverConnection = createRoverConnectionService({
    log: (message) => console.log(message),
    onRegister: (connection) => {
      const worker = roverAssignmentWorker(connection);
      runQueueService.rebindRoverLeases(connection.registration.provider, worker);
      const assigned = runQueueService.assignRoverJob(
        connection.registration.provider,
        (message: RoverSocketMessage) => roverConnection.send(message),
        worker
      );
      roverConnection.send({
        type: 'queue_waiting',
        provider: connection.registration.provider,
        jobs: runQueueService.getWaitingRoverJobs(connection.registration.provider)
      });
      activeRoverJobId = assigned?.id ?? null;
    },
    onMessage: (connection, message) => {
      if (message.type === 'register_update' && !activeRoverJobId) {
        const worker = roverAssignmentWorker(connection);
        const assigned = runQueueService.assignRoverJob(
          connection.registration.provider,
          (payload: RoverSocketMessage) => roverConnection.send(payload),
          worker
        );
        activeRoverJobId = assigned?.id ?? null;
        roverConnection.send({
          type: 'queue_waiting',
          provider: connection.registration.provider,
          jobs: runQueueService.getWaitingRoverJobs(connection.registration.provider)
        });
      }
      if (
        message.type === 'progress' ||
        message.type === 'complete' ||
        message.type === 'stage' ||
        message.type === 'scenario_status' ||
        message.type === 'assignment_accept' ||
        message.type === 'assignment_reject' ||
        message.type === 'lease_renew' ||
        message.type === 'lease_release'
      ) {
        const nextJobId = runQueueService.handleRoverMessage(
          message,
          connection.registration.provider,
          (payload: RoverSocketMessage) => roverConnection.send(payload),
          roverAssignmentWorker(connection)
        );
        if (
          message.type === 'complete' &&
          typeof message.jobId === 'string' &&
          activeRoverJobId === message.jobId &&
          roverCompletionReleasedJob(runQueueService.jobs.get(message.jobId))
        ) {
          // A stale lease can complete after this job was reassigned. Only a
          // completion accepted by the queue domain releases the tracked slot.
          activeRoverJobId = nextJobId;
        }
      }
    },
    onDisconnect: (connection) => {
      if (activeRoverJobId) {
        const activeJob = runQueueService.jobs.get(activeRoverJobId);
        const lease = activeJob?.roverLease;
        if (!lease) {
          runQueueService.pauseRoverJob(activeRoverJobId, connection.connectionId);
          activeRoverJobId = null;
        } else if (lease.connectionId === connection.connectionId) {
          // Lease-capable workers use the lease expiry as the disconnect grace period.
          activeRoverJobId = null;
        }
      }
    }
  });

  const server = createServer(async (req, res) => {
    try {
      if (!applyRequestOriginPolicy(req, res)) {
        asJson(res, 403, { error: 'Cross-origin request rejected.' });
        return;
      }
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      const pathname = url.pathname;
      const method = req.method ?? 'GET';

      if (
        devMcp &&
        pathname === devMcp.path &&
        (method === 'GET' || method === 'POST' || method === 'DELETE')
      ) {
        await proxyToVite(req, res, devMcp.targetBaseUrl, pathname, url.search);
        return;
      }

      if (pathname === '/api/health' && method === 'GET') {
        asJson(res, 200, {
          ok: true,
          version: pkgVersion,
          mcp: devMcp
            ? {
                enabled: true,
                transport: 'streamable-http',
                host: devMcp.host,
                port: devMcp.port,
                path: devMcp.path,
                proxyUrl: `http://${options.host}:${options.port}${devMcp.path}`,
                directUrl: `${devMcp.targetBaseUrl}${devMcp.path}`,
                serverPackageVersion: mcpServerPkgVersion,
                environment: {
                  MCP_HOST: devMcp.host,
                  MCP_PORT: String(devMcp.port),
                  MCP_PATH: devMcp.path
                }
              }
            : { enabled: false }
        });
        return;
      }

      if (pathname === '/api/providers/models' && method === 'GET') {
        const provider = String(url.searchParams.get('provider') ?? '').trim();
        if (!provider) {
          asJson(res, 400, {
            error: 'provider is required (anthropic|openai|azure|azure_foundry)'
          });
          return;
        }
        try {
          asJson(res, 200, await fetchProviderModels(provider));
        } catch (error: unknown) {
          asJson(res, 400, {
            error: error instanceof Error ? error.message : String(error)
          });
        }
        return;
      }

      if (pathname === '/api/settings' && method === 'GET') {
        asJson(res, 200, { ...settings, ...getEvaluationTracingSettings() });
        return;
      }

      if (
        await handleInspectrRoutes({
          req,
          res,
          pathname,
          method,
          runsDir: settings.runsDir,
          inspectrSessionManager,
          parseBody,
          asJson
        })
      ) {
        return;
      }
      if (pathname === '/api/rover/status' && method === 'GET') {
        const connection = roverConnection.connection();
        asJson(res, 200, {
          connected: Boolean(connection),
          ...(connection
            ? {
                provider: connection.registration.provider,
                pageUrl: connection.registration.pageUrl,
                connectedAt: connection.connectedAt,
                lastSeenAt: connection.lastSeenAt,
                activeJobId: activeRoverJobId
              }
            : {})
        });
        return;
      }

      if (pathname === '/api/rover/open' && method === 'POST') {
        const body = await parseBody(req);
        const jobId = String(body.jobId ?? '').trim();
        const job = runQueueService.jobs.get(jobId);
        if (!job || job.runParams.executionType !== 'rover' || !job.runParams.roverAgent) {
          asJson(res, 404, { error: 'Rover job not found.' });
          return;
        }
        startBrowser(job.runParams.roverAgent.url);
        asJson(res, 200, { ok: true, url: job.runParams.roverAgent.url });
        return;
      }

      const roverResumeMatch = pathname.match(/^\/api\/rover\/jobs\/([^/]+)\/resume$/);
      if (roverResumeMatch && method === 'POST') {
        const resumed = runQueueService.resumeRoverJob(decodeURIComponent(roverResumeMatch[1]!));
        asJson(res, resumed ? 200 : 404, { ok: resumed });
        return;
      }

      if (await handleConnectionTestRoutes({ req, res, pathname, method })) return;

      if (pathname === '/api/settings' && method === 'PUT') {
        const body = await parseBody(req);
        let candidate = { ...settings };
        if (body.evalsDir) candidate.evalsDir = resolve(String(body.evalsDir));
        if (body.runsDir) candidate.runsDir = resolve(String(body.runsDir));
        if (body.librariesDir) {
          candidate.librariesDir = resolve(String(body.librariesDir));
          applySettingsOverrides(candidate);
        }
        try {
          candidate = applyEvaluationSettingsPatch(
            candidate,
            body,
            () => readLibraryAgentsAndServers(candidate.librariesDir).agents
          );
        } catch (error: unknown) {
          asJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
          return;
        }
        if (Object.prototype.hasOwnProperty.call(body, 'defaultQueueWorkers')) {
          candidate.defaultQueueWorkers = normalizeQueueWorkerCount(body.defaultQueueWorkers);
        }
        if (body.evalsDir) mkdirSync(candidate.evalsDir, { recursive: true });
        if (body.runsDir) mkdirSync(candidate.runsDir, { recursive: true });
        if (body.librariesDir) {
          mkdirSync(candidate.librariesDir, { recursive: true });
          mkdirSync(join(candidate.librariesDir, 'test-cases'), { recursive: true });
        }
        const settingsChanged = [
          'defaultEvaluationAgentName',
          'assistantAgentName',
          'scenarioAssistantAgentName',
          'evaluationJudgeAgentName',
          'evaluationDecision',
          'defaultQueueWorkers'
        ].some((key) => Object.prototype.hasOwnProperty.call(body, key));
        if (settingsChanged) persistSettingsOverrides(candidate);
        Object.assign(settings, candidate);
        if (
          body.librariesDir ||
          Object.prototype.hasOwnProperty.call(body, 'defaultQueueWorkers')
        ) {
          runQueueService.setWorkerCount(settings.defaultQueueWorkers, {
            hostHeader: req.headers.host
          });
        }
        if (body.librariesDir) {
          loadEnvironment(settings.librariesDir, workspaceRoot);
          oauthSessionManager.setLibrariesDir(settings.librariesDir);
        }
        asJson(res, 200, { ...settings, ...getEvaluationTracingSettings() });
        return;
      }

      if (pathname === '/api/libraries' && method === 'GET') {
        asJson(res, 200, readLibraries(settings.librariesDir));
        return;
      }

      if (pathname === '/api/rover/providers' && method === 'GET') {
        asJson(res, 200, {
          providers: Object.values(readLibraries(settings.librariesDir).browserProviders)
        });
        return;
      }

      if (pathname === '/api/browser-providers/learned' && method === 'POST') {
        const body = await parseBody(req);
        const rawProfile = body.profile ?? body;
        try {
          const profile = validateBrowserProviderProfile(rawProfile);
          const existing = readLibraries(settings.librariesDir).browserProviders;
          const wasExisting = existing[profile.id]?.source === 'workspace';
          const agentBody = body.agent as
            | { id?: unknown; name?: unknown; url?: unknown }
            | undefined;
          const agent =
            agentBody?.id && agentBody.name && agentBody.url
              ? {
                  id: String(agentBody.id),
                  name: String(agentBody.name),
                  provider: profile.id,
                  url: String(agentBody.url)
                }
              : undefined;
          const learningArtifact = {
            trace: sanitizeBrowserProviderLearningTrace(body.trace ?? {}),
            proposalDiagnostics: sanitizeBrowserProviderProposalDiagnostics(
              body.proposalDiagnostics
            ),
            savedAt: new Date().toISOString()
          };
          let storedProfile: BrowserProviderProfile;
          let responseBody: Record<string, unknown>;
          if (agent) {
            const created = writeBrowserProviderAndAgent(settings.librariesDir, profile, agent);
            storedProfile = created.profile;
            roverConnection.send({ type: 'provider_updated', provider: created.profile });
            responseBody = {
              provider: created.profile,
              agent: created.agent,
              revision: created.profile.learned.updatedAt,
              operation: wasExisting ? 'updated' : 'created'
            };
          } else {
            const persistedProfiles = writeBrowserProviderProfiles(settings.librariesDir, {
              ...existing,
              [profile.id]: profile
            });
            storedProfile = persistedProfiles[profile.id]!;
            roverConnection.send({ type: 'provider_updated', provider: storedProfile });
            responseBody = {
              provider: storedProfile,
              revision: storedProfile.learned.updatedAt,
              operation: wasExisting ? 'updated' : 'created'
            };
          }
          try {
            writeBrowserProviderLearningArtifact(
              settings.librariesDir,
              storedProfile.id,
              learningArtifact
            );
          } catch (artifactError: unknown) {
            console.warn(
              `[mcplab] Failed to persist learning diagnostics for '${storedProfile.id}':`,
              artifactError
            );
          }
          asJson(res, wasExisting ? 200 : 201, responseBody);
        } catch (error: unknown) {
          asJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
        }
        return;
      }

      if (pathname === '/api/browser-providers/propose' && method === 'POST') {
        const body = await parseBody(req);
        try {
          const libraries = readLibraries(settings.librariesDir);
          const judge = resolveEvaluationJudge({
            agents: libraries.agents,
            evaluationJudgeAgentName:
              typeof body.agentName === 'string'
                ? body.agentName
                : settings.evaluationJudgeAgentName
          });
          if (!judge) {
            asJson(res, 400, {
              error: 'Configure an LLM evaluation judge before requesting a provider proposal.'
            });
            return;
          }
          const profile = validateBrowserProviderProfile(body.profile);
          const proposal = await proposeBrowserProviderProfile({
            agent: judge.agent,
            profile,
            trace: (body.trace ?? {}) as { events?: unknown; observedGeneration?: unknown }
          });
          asJson(res, 200, proposal);
        } catch (error: unknown) {
          asJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
        }
        return;
      }

      const browserProviderUpdate = pathname.match(/^\/api\/browser-providers\/([^/]+)$/);
      if (browserProviderUpdate && method === 'PUT') {
        const providerId = decodeURIComponent(browserProviderUpdate[1]!);
        const body = await parseBody(req);
        try {
          const existing = readLibraries(settings.librariesDir).browserProviders;
          if (!existing[providerId]) {
            asJson(res, 404, { error: 'Browser provider not found.' });
            return;
          }
          if (body.revision && body.revision !== existing[providerId].learned.updatedAt) {
            asJson(res, 409, { error: 'Browser provider was changed by another client.' });
            return;
          }
          const profile = validateBrowserProviderProfile({
            ...(body.profile ?? body),
            id: providerId
          });
          const persistedProfiles = writeBrowserProviderProfiles(settings.librariesDir, {
            ...existing,
            [providerId]: profile
          });
          const storedProfile = persistedProfiles[providerId]!;
          roverConnection.send({ type: 'provider_updated', provider: storedProfile });
          asJson(res, 200, { provider: storedProfile, revision: storedProfile.learned.updatedAt });
        } catch (error: unknown) {
          asJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
        }
        return;
      }

      if (pathname === '/api/libraries' && method === 'PUT') {
        const body = await parseBody(req);
        try {
          writeLibraries(settings.librariesDir, {
            servers: (body.servers as EvalConfig['servers']) ?? {},
            agents: (body.agents as EvalConfig['agents']) ?? {},
            scenarios: (body.scenarios as EvalConfig['scenarios']) ?? [],
            browserProviders: body.browserProviders
          });
          asJson(res, 200, { ok: true });
        } catch (error: unknown) {
          asJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
        }
        return;
      }

      if (
        await handleOAuthRuntimeRoutes({
          req,
          res,
          pathname,
          method,
          settings,
          runtimeSessions: oauthRuntimeSessions,
          oauthDebuggerSessions,
          oauthSessionManager,
          deps: routeDeps
        })
      ) {
        return;
      }

      if (
        await handleOAuthDebuggerRoutes({
          req,
          res,
          pathname,
          method,
          settings,
          oauthDebuggerSessions,
          deps: routeDeps
        })
      ) {
        return;
      }

      if (
        await handleMarkdownReportsRoutes({
          req,
          res,
          pathname,
          method,
          settings,
          deps: routeDeps
        })
      ) {
        return;
      }

      if (
        await handleToolAnalysisRoutes({
          req,
          res,
          pathname,
          method,
          settings,
          toolAnalysisJobs,
          oauthSessionManager,
          deps: routeDeps
        })
      ) {
        return;
      }

      if (
        await handleResultAssistantRoutes({
          req,
          res,
          pathname,
          method,
          settings,
          resultAssistantSessions,
          deps: routeDeps
        })
      ) {
        return;
      }

      if (
        await handleScenarioAssistantRoutes({
          req,
          res,
          pathname,
          method,
          settings,
          assistantSessions,
          oauthSessionManager,
          deps: routeDeps
        })
      ) {
        return;
      }

      if (
        await handleEvalsRoutes({
          req,
          res,
          pathname,
          method,
          settings,
          deps: routeDeps
        })
      ) {
        return;
      }

      if (
        await handleLiveTestRoutes({
          req,
          res,
          pathname,
          method,
          service: liveTestService,
          deps: routeDeps
        })
      ) {
        return;
      }

      if (
        await handleRunsRoutes({
          req,
          res,
          pathname,
          method,
          settings,
          runQueueService,
          oauthSessionManager,
          deps: routeDeps
        })
      ) {
        return;
      }

      if (pathname.startsWith('/api/')) {
        asJson(res, 404, { error: 'Not found' });
        return;
      }

      if (options.dev) {
        await proxyToVite(req, res, viteDevTarget, pathname, url.search);
        return;
      }

      serveStatic({
        appDist,
        pathname,
        res,
        ensureInsideRoot,
        asText
      });
    } catch (error: unknown) {
      const statusCode =
        error &&
        typeof error === 'object' &&
        'statusCode' in error &&
        typeof error.statusCode === 'number'
          ? error.statusCode
          : 500;
      asJson(res, statusCode, {
        error: error instanceof Error ? error.message : String(error)
      });
    }
  });

  server.on('upgrade', (req, socket, head) => {
    if (!roverConnection.upgrade(req, socket, head)) socket.destroy();
  });

  await new Promise<void>((resolveReady) => {
    server.listen(options.port, options.host, () => resolveReady());
  });

  server.on('close', () => {
    runQueueService.closeSubscribers();
    roverConnection.close();
    devMcp?.stop();
    process.off('exit', stopInspectr);
    process.off('SIGINT', stopInspectrOnSignal);
    process.off('SIGTERM', stopInspectrOnSignal);
    void inspectrSessionManager.closeAll();
  });

  const url = `http://${options.host}:${options.port}`;
  const logPrefix = '[mcplab-app]';
  const logPath = (label: string, value: string) => {
    // Keep startup paths visually aligned in terminal output.
    console.log(formatCliStartupLine(label, value));
  };
  // eslint-disable-next-line no-console
  console.log(`${logPrefix} App running at ${url}`);
  logPath('evals:', settings.evalsDir);
  logPath('runs:', settings.runsDir);
  logPath('analysis:', settings.toolAnalysisResultsDir);
  logPath('libs:', settings.librariesDir);
  if (isLangSmithEnabled()) {
    logPath('langsmith:', formatLangSmithStatus());
  }
  if (process.env.LANGFUSE_TRACING?.trim().toLowerCase() === 'true') {
    logPath('langfuse:', formatLangfuseStatus());
  }
  if (devMcp) {
    logPath('mcp:', `${url}${devMcp.path} -> ${devMcp.targetBaseUrl}${devMcp.path}`);
  }

  if (options.open) {
    startBrowser(url);
  }
}
