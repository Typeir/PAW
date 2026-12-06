/**
 * PAW Core — public API
 *
 * @fileoverview Pure library. `cli`, `tui`, `gui`, `daemon` all import from
 * this package. Re-export domain, app use-cases, and ports. Import nothing
 * outside `node:*` and own modules. Only surface consumers allowed to depend
 * on.
 *
 * @module @paw/core
 * @version 0.0.0
 * @author Typeir
 * @since 5.0.0
 */

export { decidePreToolUse } from './domain/enforcement.js';
export type { Decision, PreToolInput } from './domain/enforcement.js';

export { isEnvFile } from './domain/envFile.js';

export { chainCommand, mergeHookCommand } from './domain/hookMerge.js';
export type {
  HookMerge,
  HookMergeSpec,
  HookShell,
  MergeAction,
} from './domain/hookMerge.js';

export {
  RPC_ERROR,
  RPC_PROTOCOL_VERSION,
  encodeFrame,
  parseFrame,
  rpcFailure,
  rpcNotification,
  rpcRequest,
  rpcSuccess,
  splitFrames,
} from './domain/rpcWire.js';
export type {
  RpcErrorBody,
  RpcFailure,
  RpcFrame,
  RpcNotification,
  RpcRequest,
  RpcSuccess,
} from './domain/rpcWire.js';

export { PAW_EVENT_TYPES } from './domain/event.js';
export type {
  PawEvent,
  PawEventType,
  PawResponse,
  PromptSubmittedEvent,
  SessionEndEvent,
  SessionStartEvent,
  ToolPostEvent,
  ToolPreEvent,
} from './domain/event.js';

export type {
  GateContext,
  GateFinding,
  GatePort,
  GateResult,
  GateStats,
  HealthReport,
  QualityGate,
} from './domain/gate.js';
export { GATE_ERROR_RULE, GATE_FILE, SECRETS_GATE_ID, countGateFiles } from './domain/gate.js';

export { createCommitApprovals } from './application/commitApprovals.js';
export type { ApprovalView, CommitApprovals, CommitSettlement } from './application/commitApprovals.js';
export {
  APPROVALS_FILE,
  APPROVAL_MINUTES,
  approvalState,
  describeApproval,
  withApproval,
} from './domain/commitApproval.js';
export type { ApprovalState, CommitApproval, StagedContent } from './domain/commitApproval.js';
export type { ApprovalFilePort, StagedContentPort } from './ports/commitApproval.js';

export { readEscalation, validateConfig } from './domain/config.js';
export type { ConfigDocument, ConfigProblem, PawConfig } from './domain/config.js';

export {
  RECENT_ROUTES_CAP,
  isAbsoluteRoute,
  promoteRoute,
  removeRoute,
  sameRoute,
} from './domain/recentRoutes.js';

export { toProjectRelative } from './domain/projectPath.js';

export { handleEvent } from './application/handleEvent.js';
export type { HandleDeps } from './application/handleEvent.js';

export { checkEdit } from './application/checkEdit.js';
export type { CheckEditDeps } from './application/checkEdit.js';

export { dispatchHook } from './application/dispatchHook.js';
export type { DispatchHookDeps, HookDispatch } from './application/dispatchHook.js';

export {
  allIndirect,
  directlyViolatedFiles,
  formatIndirectNudge,
  formatOutstanding,
  truncate,
} from './domain/violation.js';
export type { Violation } from './domain/violation.js';

export {
  isSuppressed,
  parseIgnoreDirectives,
} from './domain/gateIgnore.js';
export type { IgnoreDirectives } from './domain/gateIgnore.js';
export { PAW_IGNORE_FILE, pawIgnoreMatcher } from './domain/pawIgnore.js';
export { protectedPathMatcher, readProtectedPaths } from './domain/protectedPaths.js';
export type { ProtectedPathGlobs } from './domain/protectedPaths.js';
export { applyIgnores } from './application/applyIgnores.js';
export type { IgnoreDeps } from './application/applyIgnores.js';

export {
  composeSystemSections,
  contextOf,
  doctorPlan,
  memberCount,
  modelOf,
  planKey,
  renderBrief,
  targetsOf,
  toolsOf,
} from './domain/swarm.js';
export type { DoctorFinding, SwarmPlan } from './domain/swarm.js';

export {
  judgeViolations,
  parentDir,
  proofFailures,
  proveMember,
  proveTarget,
  unprovedMembers,
} from './domain/targetProof.js';
export type {
  MemberProof,
  MemberProofState,
  TargetProof,
  TargetState,
} from './domain/targetProof.js';

export { openTargetLedger } from './application/targetLedger.js';
export type { TargetLedger } from './application/targetLedger.js';

export {
  AUTH_TIMEOUT_MS,
  BACKPRESSURE_CLOSE_BYTES,
  BACKPRESSURE_RESUME_BYTES,
  BACKPRESSURE_SKIP_BYTES,
  BACKPRESSURE_STALE_MS,
  CLIENT_SILENCE_MS,
  CLOSE_AUTH,
  CLOSE_BACKPRESSURE,
  CLOSE_CAPACITY,
  CLOSE_MALFORMED,
  CLOSE_ORIGIN,
  CLOSE_SHUTDOWN,
  LIVE_SUBPROTOCOL,
  LIVE_TOPICS,
  LIVE_VERSION,
  MAX_AUTH_FAILURES,
  MAX_FRAME_BYTES,
  MAX_MESSAGES_PER_WINDOW,
  MAX_PREAUTH_SESSIONS,
  MAX_SESSIONS,
  MESSAGE_WINDOW_MS,
  PING_MS,
  PONG_TIMEOUT_MS,
  TOPIC_CODES,
  ATTACH_CODE,
  SCOPE_CODE,
  RELEASE_CODE,
  authFrame,
  encodeAttach,
  encodeEnvelope,
  encodeScope,
  encodeRelease,
  isLiveTopic,
  parseClientMessage,
  parseEnvelope,
  topicOfCode,
  watchFrame,
} from './domain/liveWire.js';

export { satisfies } from './domain/role.js';
export type {
  CostClass,
  LatencyClass,
  ModelCapabilities,
  RoleDeclaration,
  RoleRequirements,
  Satisfaction,
} from './domain/role.js';

export {
  doctorRoles,
  judgeRole,
  resolveModel,
} from './application/roleRegistry.js';
export type {
  ModelBinding,
  ModelHandle,
  RoleDoctorRow,
  RoleRegistry,
} from './application/roleRegistry.js';

export { BUILTIN_ROLES } from './application/builtinRoles.js';

export { buildRegistry, doctorConfigRoles } from './application/buildRegistry.js';
export type { RegistryConfig } from './application/buildRegistry.js';

export { checkRoleBinding, doctorPlanWithBinding } from './application/planDoctor.js';
export type { PlanBinding } from './application/planDoctor.js';

export {
  clearBinding,
  declareModel,
  disableConnector,
  disableModule,
  enableConnector,
  enableModule,
  parseCapabilities,
  removeModel,
  setBinding,
} from './application/configBinding.js';
export type { ConfigEdit } from './application/configBinding.js';

export {
  VENDOR_CONNECTORS,
  connectorRoster,
  enabledConnectorIds,
  knownConnector,
} from './domain/connectors.js';
export type {
  ConnectorEntry,
  ConnectorKind,
  ConnectorRosterRow,
} from './domain/connectors.js';

export { emptyWorkGraph, listRow } from './domain/workModel.js';
export type {
  WorkEdge,
  WorkGraphView,
  WorkTaskDetail,
  WorkTaskRow,
  TaskListRow,
} from './domain/workModel.js';

export {
  VENDOR_MODULES,
  dependentConnectors,
  enabledModuleIds,
  knownModule,
  moduleRoster,
} from './domain/modules.js';
export type { ModuleEntry, ModuleRosterRow } from './domain/modules.js';

export {
  BACKEND_SYNC,
  SYNC_LOG_FILE,
  backendFreshness,
  freshnessText,
  backendSyncPlan,
  parseSyncLog,
  recordSyncs,
} from './domain/backendSync.js';
export type {
  BackendFreshness,
  BackendRoute,
  BackendSyncReport,
  BackendSyncStep,
  LastSync,
  SyncLogParse,
} from './domain/backendSync.js';

export { repoTaskView } from './application/repoTasks.js';
export type { RepoTaskInput, RepoTaskView } from './application/repoTasks.js';

export { resolveModules } from './application/moduleStatus.js';
export type { ModuleStatus } from './application/moduleStatus.js';

export { MODULES_DIR, planInstall, planUninstall, runInstall } from './application/moduleInstall.js';
export type { InstallPlan, InstallResult, UninstallPlan } from './application/moduleInstall.js';

export {
  SKILLS_DIR,
  SKILL_MARKER,
  excludeWith,
  excludeWithout,
  planSkillPlacement,
  skillsOwnedBy,
} from './application/moduleSkills.js';
export type { SkillPlacement, SkillPlan } from './application/moduleSkills.js';

export {
  linterCommandFor,
  lintViolation,
  parseEslintJson,
  parseTscOutput,
} from './domain/linters.js';
export type { LintFinding, LinterCommand } from './domain/linters.js';

export { CONTEXT_HEADING, composeBrief } from './application/composeBrief.js';

export { checkTool } from './application/checkTool.js';
export type { CheckToolDeps, CheckToolRequest } from './application/checkTool.js';

export { RESOLVED_RETENTION_DAYS, endSession } from './application/endSession.js';
export type { EndSessionDeps } from './application/endSession.js';

export { runDoctor } from './application/doctor.js';
export type { DoctorReport } from './application/doctor.js';

export { dispatchSwarm } from './application/dispatchSwarm.js';
export type {
  DispatchDeps,
  DispatchEvent,
  DispatchResult,
  MemberOutcome,
} from './application/dispatchSwarm.js';

export { withinRoot } from './domain/scope.js';
export { binDir, pawHome } from './domain/pawHome.js';
export type { HomeEnv } from './domain/pawHome.js';

export { applyInit, readInitPlan } from './application/applyInit.js';
export { configPathFor, ignorePathFor, pawIgnoreText, planInit } from './domain/initScaffold.js';
export type { FileWrite, InitPlan } from './domain/initScaffold.js';
export { applyPrune, readPrunePlan } from './application/pruneLegacy.js';
export type { KeptFile, PrunePlan } from './domain/legacyLayout.js';

export {
  PAW_CONFIG_VERSION,
  PAW_STAMP_KEY,
  hashConfig,
  inspectConfig,
  mergeConfig,
  resolveInit,
  stampConfig,
} from './domain/initConfig.js';
export type {
  InitConflict,
  InitMode,
  InitOutcome,
  PawStamp,
} from './domain/initConfig.js';

export type {
  ClockPort,
  ConfigDocumentPort,
  ConfigPort,
  FileReaderPort,
  FileSystemPort,
  FileTreePort,
  GateRunner,
  HostConnector,
  LinterRunner,
  ModelPort,
  ModelRequest,
  ModelResponse,
  ModuleResolverPort,
  PresenterPort,
  ProcessPort,
  ProcessResult,
  ProcessRunOptions,
  RecentRoutesPort,
  SecretPort,
  StorePort,
  WorkModelPort,
  BackendFetch,
  BackendModulePort,
  BackendSyncInput,
  BackendSyncResult,
} from './ports/index.js';

export type {
  AttachState,
  BudgetSummary,
  EnforcementSlice,
  ClientMessage,
  RunSettings,
  DaemonStatus,
  HostInfo,
  HostProcess,
  LiveEnvelope,
  LiveError,
  LiveTopic,
  LiveTopicMap,
  LogEntry,
  MemberView,
  MemberViewState,
  PawSnapshot,
  PlanSlice,
  PlansSlice,
  RailChrome,
  RunProgress,
  TreeNode,
} from './contracts.js';
