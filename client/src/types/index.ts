export type UserRole = 'admin' | 'operator' | 'viewer'

export interface User {
  id: string
  email: string
  name: string
  role: UserRole
  createdAt: string
}

export type MachineStatus = 'available' | 'in_use' | 'maintenance' | 'offline'
export type MachineCondition = 'functional' | 'degraded' | 'broken'
export type MachineCategory = 'robot' | 'printer' | 'server' | 'computer' | 'cnc' | 'electronics' | 'networking' | 'display' | 'vehicle'

export interface MachineType {
  id: string
  name: string
  category: MachineCategory
  icon: string | null
  fieldsSchema: Record<string, FieldSchema>
}

export interface FieldSchema {
  type: 'string' | 'number' | 'boolean' | 'select'
  label: string
  options?: string[]
  required?: boolean
}

export interface Site {
  id: string
  name: string
  address: string | null
  timezone: string | null
  notes: string | null
  createdAt: string
  /** Present on list/detail responses. */
  machineCount?: number
}

export interface MachineIP {
  id: string
  machineId: string
  label: string
  ipAddress: string
}

export interface MachineCustomField {
  id: string
  machineId: string
  fieldName: string
  fieldValue: string
}

export interface Machine {
  id: string
  name: string
  typeId: string
  type?: MachineType
  model: string
  location: string
  status: MachineStatus
  condition: MachineCondition
  conditionNote: string | null
  hourMeter: number
  buildDate: string | null
  icon: string | null
  notes: string | null
  statusNote: string | null
  autoHourTracking: boolean
  lastPingAt: string | null
  monitorUptime: boolean
  isOnline: boolean | null
  lastOnlineAt: string | null
  lastOfflineAt: string | null
  checkIntervalMinutes: number
  offlineThreshold: number
  alertOnOffline: boolean
  alertEmails: string | null
  alertAdmins: boolean
  alertClaimer: boolean
  claimedById: string | null
  claimedBy?: { id: string; name: string } | null
  claimedAt: string | null
  claimExpiresAt: string | null
  siteId: string | null
  site?: { id: string; name: string } | null
  /** Telemetry: only the key prefix is ever exposed. */
  telemetryKeyPrefix?: string | null
  lastTelemetryAt?: string | null
  telemetry?: Record<string, unknown> | null
  telemetryAgent?: string | null
  telemetryTimeoutMinutes?: number
  autoTicketOnFailure?: boolean
  createdAt: string
  ips?: MachineIP[]
  customFields?: MachineCustomField[]
}

/** One entry of GET /machines/ping/all (and its /public variant). */
export interface PingStatus {
  machineId: string
  reachable: boolean | null
  hostnameReachable: boolean | null
  resolvedIP: string | null
  resolvedHostname: string | null
}

export interface UptimeEvent {
  id: string
  machineId: string
  status: 'online' | 'offline'
  timestamp: string
  durationSeconds: number | null
}

export interface UptimeData {
  isOnline: boolean | null
  monitorUptime: boolean
  lastOnlineAt: string | null
  lastOfflineAt: string | null
  checkIntervalMinutes: number
  lastUptimeCheckAt: string | null
  windowDays: number
  uptimePercent: number | null
  onlineSeconds: number
  offlineSeconds: number
  events: UptimeEvent[]
}

export type ReservationStatus = 'pending' | 'confirmed' | 'cancelled' | 'completed'

export interface Reservation {
  id: string
  machineId: string
  machine?: Machine
  userId: string
  user?: User
  startTime: string
  endTime: string
  purpose: string
  status: ReservationStatus
  createdAt: string
}

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export interface Job {
  id: string
  machineId: string
  machine?: Machine
  userId: string
  user?: User
  name: string
  startTime: string | null
  endTime: string | null
  status: JobStatus
  notes: string | null
}

export interface ActivityLog {
  id: string
  machineId: string
  machine?: Machine
  userId: string
  user?: User
  action: string
  details: string | null
  timestamp: string
}

export type MaintenancePriority = 'low' | 'medium' | 'high' | 'critical'
export type MaintenanceType = 'damage' | 'repair' | 'upgrade' | 'checkout' | 'failure'
export type MaintenanceStatus = 'submitted' | 'in_progress' | 'resolved'

export interface MaintenanceUpdate {
  id: string
  maintenanceRequestId: string
  userId: string
  user?: { id: string; name: string }
  content: string
  photos: string[]
  createdAt: string
}

export interface MaintenanceRequest {
  id: string
  machineId: string
  machine?: Machine
  userId: string
  user?: User
  type: MaintenanceType
  priority: MaintenancePriority
  description: string
  status: MaintenanceStatus
  photos?: string[]
  updates?: MaintenanceUpdate[]
  createdAt: string
  resolvedAt: string | null
}

export type ServiceType = 'repair' | 'upgrade' | 'modification' | 'calibration'

export interface ServiceRecordAttachment {
  filename: string
  originalName: string
  fileType: string
}

export interface ServiceRecord {
  id: string
  machineId: string
  machine?: Machine
  userId: string
  user?: User
  type: ServiceType
  description: string
  partsUsed: string | null
  cost: number | null
  performedBy: string
  performedAt: string
  notes: string | null
  photos: string[]
  attachments?: ServiceRecordAttachment[]
}

export interface HourEntry {
  id: string
  machineId: string
  machine?: Machine
  userId: string
  user?: User
  hours: number
  date: string
  notes: string | null
}

export interface MachineStatusLog {
  id: string
  machineId: string
  userId?: string | null
  user?: { id: string; name: string } | null
  status: string
  condition?: string | null
  source: string
  timestamp: string
}

export type EventLevel = 'info' | 'warning' | 'error' | 'critical'
export type EventSource = 'telemetry' | 'manual' | 'system'

export interface MachineEvent {
  id: string
  machineId: string
  machine?: { id: string; name: string; siteId: string | null }
  level: EventLevel
  code: string | null
  message: string
  source: EventSource
  data: unknown
  userId: string | null
  user?: { id: string; name: string } | null
  maintenanceRequestId: string | null
  maintenanceRequest?: { id: string; status: string; priority: string } | null
  createdAt: string
}

export interface TelemetryKeyIssued {
  key: string
  prefix: string
  machineId: string
  machineName: string
}

export interface Notification {
  id: string
  userId: string
  type: string
  title: string
  message: string
  read: boolean
  createdAt: string
}

export interface MachineAttachment {
  id: string
  machineId: string
  userId: string
  user?: { id: string; name: string }
  filename: string
  originalName: string
  fileType: string
  description: string | null
  createdAt: string
}

export interface LoginCredentials {
  email: string
  password: string
}

export interface RegisterData {
  email: string
  password: string
  name: string
}

// --- System / updates -------------------------------------------------------

export interface VersionInfo {
  version: string
  commit: string | null
  shortCommit: string | null
  branch: string | null
  commitDate: string | null
  nodeVersion: string
  platform: string
  startedAt: string
}

export interface UpstreamCommit {
  hash: string
  subject: string
  date: string
}

export interface UpdateCheck {
  supported: boolean
  branch: string | null
  currentCommit: string | null
  latestCommit: string | null
  behind: number
  commits: UpstreamCommit[]
  checkedAt: string
  error: string | null
}

export type UpdateRunStatus = 'running' | 'restarting' | 'success' | 'failed'

export interface UpdateState {
  status: UpdateRunStatus
  step: string
  pid: number | null
  triggeredBy: string
  startedAt: string
  finishedAt: string | null
  fromCommit: string | null
  toCommit: string | null
  backupFile: string | null
  restarted: boolean
  error: string | null
  inferred?: boolean
}

export interface UpdateCapability {
  available: boolean
  reasons: string[]
  warnings: string[]
  hasService: boolean
  canRestart: boolean
}

export interface UpdateStatusResponse {
  version: VersionInfo
  capability: UpdateCapability
  state: UpdateState | null
  log: string
}

// --- Feedback ---------------------------------------------------------------

export type FeedbackType = 'feature' | 'bug'
export type FeedbackStatus = 'open' | 'under_review' | 'planned' | 'forwarded' | 'done' | 'declined'

export interface FeedbackContext {
  page?: string
  userAgent?: string
  version?: string
  commit?: string
}

export interface Feedback {
  id: string
  userId: string | null
  user?: { id: string; name: string } | null
  type: FeedbackType
  title: string
  description: string
  status: FeedbackStatus
  /** Present for admins only. */
  adminNote?: string | null
  context: FeedbackContext
  upstreamUrl: string | null
  forwardedAt: string | null
  forwardedById: string | null
  forwardedBy?: { id: string; name: string } | null
  createdAt: string
  updatedAt: string
}

export interface ForwardPreview {
  repo: string
  mode: 'api' | 'manual'
  labels: string[]
  title: string
  body: string
  newIssueUrl: string
}

export interface ForwardResult {
  mode: 'api' | 'manual'
  repo: string
  url: string
  feedback?: Feedback
}

// --- Personal access tokens ---------------------------------------------------

export interface ApiToken {
  id: string
  name: string
  prefix: string
  readOnly: boolean
  lastUsedAt: string | null
  expiresAt: string | null
  createdAt: string
}

/** Returned once on creation: the plaintext token is never shown again. */
export interface ApiTokenCreated extends ApiToken {
  token: string
}

// --- Instance settings ------------------------------------------------------

export type FeedbackDestinationMode = 'upstream' | 'custom' | 'local'

export interface FeedbackDestinationSettings {
  mode: FeedbackDestinationMode
  repo: string
  defaultRepo: string
  envRepo?: string | null
  tokenConfigured: boolean
}

// --- Fleet sharing (reporter) -------------------------------------------------

export interface FleetSharingStatus {
  lastAttemptAt: string | null
  lastSuccessAt: string | null
  lastError: string | null
  lastStatusCode: number | null
}

export interface FleetSharingSettings {
  enabled: boolean
  hubUrl: string
  instanceName: string
  includeMachines: boolean
  intervalMinutes: number
  tokenSet: boolean
  tokenPreview: string
  status: FleetSharingStatus
}

export interface FleetReportMachine {
  id: string
  name: string
  type: string | null
  category: string | null
  model: string
  site: string | null
  status: string
  condition: string
  isOnline: boolean | null
  hourMeter: number
  lastOnlineAt: string | null
  lastTelemetryAt: string | null
  openMaintenance: number
}

export interface FleetReportSummary {
  machines: number
  byStatus: Record<string, number>
  byCondition: Record<string, number>
  online: number
  offline: number
  unknown: number
  openMaintenance: { total: number; byPriority: Record<string, number> }
  failuresLast7Days: number
}

export interface FleetReport {
  schema: number
  instance: { name: string; version: string; commit: string | null; reportedAt: string; sites: Array<{ id: string; name: string }> }
  summary: FleetReportSummary
  machines?: FleetReportMachine[]
}

export interface FleetSendResult {
  ok: boolean
  statusCode: number | null
  error: string | null
  sentAt: string
}

// --- Hub (receiving) ----------------------------------------------------------

export interface FleetInstance {
  id: string
  name: string
  tokenPrefix: string
  enabled: boolean
  notes: string | null
  reportedName: string | null
  lastSeenAt: string | null
  lastReportVersion: string | null
  createdAt: string
  createdBy?: { id: string; name: string } | null
  summary: FleetReportSummary | null
  sites: Array<{ id: string; name: string }> | null
  machineCount: number | null
}

export interface FleetInstanceDetail extends Omit<FleetInstance, 'summary' | 'sites' | 'machineCount'> {
  report: FleetReport | null
}

/** Returned on registration and token rotation: the plaintext token, shown once. */
export interface FleetInstanceWithToken extends FleetInstance {
  token: string
}
