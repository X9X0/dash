/**
 * OpenAPI 3.1 description of the Dash API, served at GET /api/openapi.json.
 *
 * Written as a compact table of operations rather than per-route decorators
 * so it stays readable; test/openapi.test.ts cross-checks it against the
 * Express routers and fails when a route is added without a description.
 */

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete'
type Auth = 'public' | 'user' | 'operator' | 'admin' | 'session' | 'adminSession' | 'machineKey' | 'hubToken' | 'media'

interface Op {
  method: Method
  path: string
  summary: string
  auth: Auth
  tag: string
  query?: Record<string, string>
  body?: Record<string, unknown>
  response?: Record<string, unknown>
  description?: string
}

const str = { type: 'string' }
const num = { type: 'number' }
const int = { type: 'integer' }
const bool = { type: 'boolean' }
const nullable = (t: Record<string, unknown>) => ({ ...t, nullable: true })
const arr = (items: Record<string, unknown>) => ({ type: 'array', items })
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}) })
const en = (...values: string[]) => ({ type: 'string', enum: values })
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })

const schemas: Record<string, unknown> = {
  Error: obj({ error: str }, ['error']),
  User: obj({ id: str, email: str, name: str, role: en('admin', 'operator', 'viewer'), createdAt: str }),
  AuthResponse: obj({ user: ref('User'), token: str }),
  Site: obj({ id: str, name: str, address: nullable(str), timezone: nullable(str), notes: nullable(str), createdAt: str, machineCount: int }),
  MachineType: obj({ id: str, name: str, category: str, icon: nullable(str), fieldsSchema: nullable(str) }),
  Machine: obj({
    id: str, name: str, typeId: str, type: ref('MachineType'), model: str, location: str,
    status: en('available', 'in_use', 'maintenance', 'offline'), condition: en('functional', 'degraded', 'broken'),
    conditionNote: nullable(str), hourMeter: num, statusNote: nullable(str), isOnline: nullable(bool),
    lastOnlineAt: nullable(str), lastOfflineAt: nullable(str), siteId: nullable(str), site: nullable(obj({ id: str, name: str })),
    claimedById: nullable(str), claimedBy: nullable(obj({ id: str, name: str })), claimExpiresAt: nullable(str),
    telemetryKeyPrefix: nullable(str), lastTelemetryAt: nullable(str), telemetry: nullable({ type: 'object' }), telemetryAgent: nullable(str),
    telemetryTimeoutMinutes: int, autoTicketOnFailure: bool, monitorUptime: bool, createdAt: str,
  }),
  MachineInput: obj({
    name: str, typeId: str, model: str, location: str, siteId: nullable(str), status: en('available', 'in_use', 'maintenance', 'offline'),
    condition: en('functional', 'degraded', 'broken'), conditionNote: nullable(str), hourMeter: num, buildDate: nullable(str), notes: nullable(str),
    statusNote: nullable(str), autoHourTracking: bool, monitorUptime: bool, checkIntervalMinutes: int, offlineThreshold: int,
    alertOnOffline: bool, alertEmails: nullable(str), alertAdmins: bool, alertClaimer: bool, telemetryTimeoutMinutes: int, autoTicketOnFailure: bool,
  }, ['name', 'typeId', 'model', 'location']),
  MaintenanceRequest: obj({
    id: str, machineId: str, userId: nullable(str), type: en('damage', 'repair', 'upgrade', 'checkout', 'failure'),
    priority: en('low', 'medium', 'high', 'critical'), description: str, status: en('submitted', 'in_progress', 'resolved'),
    photos: arr(str), createdAt: str, resolvedAt: nullable(str),
  }),
  MachineEvent: obj({
    id: str, machineId: str, level: en('info', 'warning', 'error', 'critical'), code: nullable(str), message: str,
    source: en('telemetry', 'manual', 'system'), data: {}, userId: nullable(str), maintenanceRequestId: nullable(str), createdAt: str,
  }),
  TelemetryReport: obj({
    status: en('available', 'in_use', 'maintenance', 'offline'),
    hoursDelta: { ...num, minimum: 0, maximum: 24, description: 'Hours of operation since the previous report' },
    hourMeter: { ...num, description: 'Absolute meter; only ever moves the meter forward' },
    metrics: { type: 'object', additionalProperties: true, description: 'Free-form, max 16 KB' },
    events: { ...arr(obj({ level: en('info', 'warning', 'error', 'critical'), code: str, message: str, data: {} }, ['level', 'message'])), maxItems: 50 },
    agent: obj({ name: str, version: str }, ['name']),
    timestamp: str,
  }),
  Feedback: obj({
    id: str, userId: nullable(str), type: en('feature', 'bug'), title: str, description: str,
    status: en('open', 'under_review', 'planned', 'forwarded', 'done', 'declined'), adminNote: nullable(str),
    context: obj({ page: str, userAgent: str, version: str, commit: str }), upstreamUrl: nullable(str), forwardedAt: nullable(str), createdAt: str, updatedAt: str,
  }),
  Notification: obj({ id: str, userId: str, type: str, title: str, message: str, read: bool, createdAt: str }),
  Reservation: obj({ id: str, machineId: str, userId: str, startTime: str, endTime: str, purpose: str, status: en('pending', 'confirmed', 'cancelled', 'completed'), createdAt: str }),
  Job: obj({ id: str, machineId: str, userId: str, name: str, startTime: nullable(str), endTime: nullable(str), status: en('queued', 'running', 'completed', 'failed', 'cancelled'), notes: nullable(str) }),
  ServiceRecord: obj({ id: str, machineId: str, type: en('repair', 'upgrade', 'modification', 'calibration'), description: str, partsUsed: nullable(str), cost: nullable(num), performedBy: str, performedAt: str, notes: nullable(str), photos: arr(str) }),
  ActivityLog: obj({ id: str, machineId: str, userId: str, action: str, details: nullable(str), timestamp: str }),
  ApiToken: obj({ id: str, name: str, prefix: str, readOnly: bool, lastUsedAt: nullable(str), expiresAt: nullable(str), createdAt: str }),
  VersionInfo: obj({ version: str, commit: nullable(str), shortCommit: nullable(str), branch: nullable(str), commitDate: nullable(str), nodeVersion: str, platform: str, startedAt: str }),
  UpdateCheck: obj({ supported: bool, branch: nullable(str), currentCommit: nullable(str), latestCommit: nullable(str), behind: int, commits: arr(obj({ hash: str, subject: str, date: str })), checkedAt: str, error: nullable(str) }),
  UpdateState: obj({ status: en('running', 'restarting', 'success', 'failed'), step: str, pid: nullable(int), triggeredBy: str, startedAt: str, finishedAt: nullable(str), fromCommit: nullable(str), toCommit: nullable(str), backupFile: nullable(str), restarted: bool, error: nullable(str), inferred: bool }),
  FleetReport: obj({
    schema: int,
    instance: obj({ name: str, version: str, commit: nullable(str), reportedAt: str, sites: arr(obj({ id: str, name: str })) }),
    summary: obj({ machines: int, byStatus: { type: 'object' }, byCondition: { type: 'object' }, online: int, offline: int, unknown: int, openMaintenance: obj({ total: int, byPriority: { type: 'object' } }), failuresLast7Days: int }),
    machines: arr(obj({ id: str, name: str, type: nullable(str), category: nullable(str), model: str, site: nullable(str), status: str, condition: str, isOnline: nullable(bool), hourMeter: num, lastOnlineAt: nullable(str), lastTelemetryAt: nullable(str), openMaintenance: int })),
  }),
  FleetSharingSettings: obj({ enabled: bool, hubUrl: str, instanceName: str, includeMachines: bool, intervalMinutes: int, tokenSet: bool, tokenPreview: str, status: obj({ lastAttemptAt: nullable(str), lastSuccessAt: nullable(str), lastError: nullable(str), lastStatusCode: nullable(int) }) }),
  FleetInstance: obj({ id: str, name: str, tokenPrefix: str, enabled: bool, notes: nullable(str), reportedName: nullable(str), lastSeenAt: nullable(str), lastReportVersion: nullable(str), createdAt: str, summary: nullable({ type: 'object' }), sites: nullable(arr(obj({ id: str, name: str }))), machineCount: nullable(int) }),
  FeedbackDestination: obj({ mode: en('upstream', 'custom', 'local'), repo: str, defaultRepo: str, tokenConfigured: bool }),
}

const machineBody = ref('MachineInput')
const partial = (schema: Record<string, unknown>) => ({ allOf: [schema], description: 'Any subset of the fields' })

const ops: Op[] = [
  // Meta
  { method: 'get', path: '/api/health', summary: 'Liveness check', auth: 'public', tag: 'Meta', response: obj({ status: str, timestamp: str }) },
  { method: 'get', path: '/api/openapi.json', summary: 'This document', auth: 'public', tag: 'Meta' },
  { method: 'get', path: '/api/docs', summary: 'API guide as Markdown (text/markdown)', auth: 'public', tag: 'Meta' },

  // Auth
  { method: 'post', path: '/api/auth/register', summary: 'Register. The first account becomes admin; later ones get REGISTRATION_ROLE (default viewer). Disabled by ALLOW_REGISTRATION=false.', auth: 'public', tag: 'Auth', body: obj({ email: str, password: { ...str, minLength: 6 }, name: str }, ['email', 'password', 'name']), response: ref('AuthResponse') },
  { method: 'post', path: '/api/auth/login', summary: 'Log in; returns a 7-day session token', auth: 'public', tag: 'Auth', body: obj({ email: str, password: str }, ['email', 'password']), response: ref('AuthResponse') },
  { method: 'get', path: '/api/auth/media-token', summary: 'Short-lived token for <img>-loaded media (15 min, URL-safe)', auth: 'user', tag: 'Auth', response: obj({ token: str, expiresIn: int }) },
  { method: 'get', path: '/api/auth/tokens', summary: 'List my personal access tokens (prefix only)', auth: 'user', tag: 'Auth', response: arr(ref('ApiToken')) },
  { method: 'post', path: '/api/auth/tokens', summary: 'Create a personal access token; the plaintext is returned once', auth: 'session', tag: 'Auth', body: obj({ name: str, readOnly: bool, expiresInDays: nullable(int) }, ['name']), response: { allOf: [ref('ApiToken'), obj({ token: str })] } },
  { method: 'delete', path: '/api/auth/tokens/{id}', summary: 'Revoke one of my tokens', auth: 'session', tag: 'Auth' },

  // Users
  { method: 'get', path: '/api/users/me', summary: 'The current user', auth: 'user', tag: 'Users', response: ref('User') },
  { method: 'get', path: '/api/users', summary: 'List users', auth: 'admin', tag: 'Users', response: arr(ref('User')) },
  { method: 'post', path: '/api/users', summary: 'Create a user', auth: 'admin', tag: 'Users', body: obj({ name: str, email: str, role: en('admin', 'operator', 'viewer'), password: str }, ['name', 'email', 'role', 'password']), response: ref('User') },
  { method: 'patch', path: '/api/users/{id}', summary: 'Update a user (self: name/email/password with currentPassword; admin: also role, no current password needed)', auth: 'user', tag: 'Users', body: obj({ name: str, email: str, role: en('admin', 'operator', 'viewer'), password: str, currentPassword: str }), response: ref('User') },
  { method: 'delete', path: '/api/users/{id}', summary: 'Delete a user (not yourself)', auth: 'admin', tag: 'Users' },

  // Sites
  { method: 'get', path: '/api/sites/public', summary: 'Site ids and names for the kiosk', auth: 'public', tag: 'Sites', response: arr(obj({ id: str, name: str })) },
  { method: 'get', path: '/api/sites', summary: 'List sites with machine counts', auth: 'user', tag: 'Sites', response: arr(ref('Site')) },
  { method: 'get', path: '/api/sites/{id}', summary: 'One site', auth: 'user', tag: 'Sites', response: ref('Site') },
  { method: 'post', path: '/api/sites', summary: 'Create a site', auth: 'admin', tag: 'Sites', body: obj({ name: str, address: nullable(str), timezone: nullable(str), notes: nullable(str) }, ['name']), response: ref('Site') },
  { method: 'patch', path: '/api/sites/{id}', summary: 'Update a site', auth: 'admin', tag: 'Sites', body: obj({ name: str, address: nullable(str), timezone: nullable(str), notes: nullable(str) }), response: ref('Site') },
  { method: 'delete', path: '/api/sites/{id}', summary: 'Delete a site; its machines stay, unassigned', auth: 'admin', tag: 'Sites' },

  // Machine types
  { method: 'get', path: '/api/machine-types', summary: 'List machine types', auth: 'user', tag: 'Machine types', response: arr(ref('MachineType')) },
  { method: 'post', path: '/api/machine-types', summary: 'Create a machine type', auth: 'admin', tag: 'Machine types', body: obj({ name: str, category: str, icon: nullable(str), fieldsSchema: { type: 'object' } }, ['name', 'category']), response: ref('MachineType') },
  { method: 'patch', path: '/api/machine-types/{id}', summary: 'Update a machine type', auth: 'admin', tag: 'Machine types', response: ref('MachineType') },
  { method: 'delete', path: '/api/machine-types/{id}', summary: 'Delete a machine type', auth: 'admin', tag: 'Machine types' },

  // Machines
  { method: 'get', path: '/api/machines/public', summary: 'Machines for the public kiosk (limited fields)', auth: 'public', tag: 'Machines', query: { siteId: 'Only machines at this site' }, response: arr(ref('Machine')) },
  { method: 'get', path: '/api/machines', summary: 'List machines', auth: 'user', tag: 'Machines', query: { siteId: 'Only machines at this site' }, response: arr(ref('Machine')) },
  { method: 'get', path: '/api/machines/{id}', summary: 'One machine, with type, site, IPs, custom fields, claim and latest telemetry', auth: 'user', tag: 'Machines', response: ref('Machine') },
  { method: 'post', path: '/api/machines', summary: 'Create a machine', auth: 'admin', tag: 'Machines', body: machineBody, response: ref('Machine') },
  { method: 'patch', path: '/api/machines/{id}', summary: 'Update a machine (a changed siteId is logged as a move)', auth: 'admin', tag: 'Machines', body: partial(machineBody), response: ref('Machine') },
  { method: 'delete', path: '/api/machines/{id}', summary: 'Delete a machine', auth: 'admin', tag: 'Machines' },
  { method: 'patch', path: '/api/machines/{id}/site', summary: 'Move a machine to a site (or none); recorded in the activity log', auth: 'operator', tag: 'Machines', body: obj({ siteId: nullable(str), note: str }, ['siteId']), response: ref('Machine') },
  { method: 'patch', path: '/api/machines/{id}/status', summary: 'Set status (and optionally condition)', auth: 'operator', tag: 'Machines', body: obj({ status: en('available', 'in_use', 'maintenance', 'offline'), condition: en('functional', 'degraded', 'broken') }, ['status']), response: ref('Machine') },
  { method: 'patch', path: '/api/machines/{id}/condition', summary: 'Set condition and note', auth: 'operator', tag: 'Machines', body: obj({ condition: en('functional', 'degraded', 'broken'), conditionNote: nullable(str) }, ['condition']), response: ref('Machine') },
  { method: 'patch', path: '/api/machines/{id}/status-note', summary: 'Set the status note shown on cards and the kiosk', auth: 'operator', tag: 'Machines', body: obj({ statusNote: nullable(str) }), response: ref('Machine') },
  { method: 'post', path: '/api/machines/{id}/hours', summary: 'Log hours on the meter', auth: 'operator', tag: 'Machines', body: obj({ hours: num, date: str, notes: nullable(str) }, ['hours']) },
  { method: 'patch', path: '/api/machines/{id}/claim', summary: 'Claim a machine for a duration (admins may claim for another user)', auth: 'operator', tag: 'Machines', body: obj({ duration: { ...int, description: 'minutes' }, userId: str }), response: ref('Machine') },
  { method: 'patch', path: '/api/machines/{id}/release', summary: 'Release a claim', auth: 'operator', tag: 'Machines', response: ref('Machine') },
  { method: 'get', path: '/api/machines/{id}/timeline', summary: 'Service records, maintenance requests and status history', auth: 'user', tag: 'Machines' },
  { method: 'get', path: '/api/machines/{id}/uptime', summary: 'Uptime summary and events', auth: 'user', tag: 'Machines', query: { days: 'Window in days (default 30)' } },
  { method: 'get', path: '/api/machines/{id}/ping', summary: 'Ping the machine now', auth: 'user', tag: 'Machines' },
  { method: 'get', path: '/api/machines/ping/all', summary: 'Cached reachability of every machine', auth: 'user', tag: 'Machines' },
  { method: 'get', path: '/api/machines/ping/all/public', summary: 'Reachability for the kiosk', auth: 'public', tag: 'Machines' },
  { method: 'get', path: '/api/machines/{id}/service-history', summary: 'Service records for a machine', auth: 'user', tag: 'Service records', response: arr(ref('ServiceRecord')) },
  { method: 'post', path: '/api/machines/{id}/service-history', summary: 'Add a service record (multipart: photos, attachments)', auth: 'operator', tag: 'Service records', response: ref('ServiceRecord') },
  { method: 'get', path: '/api/machines/{id}/attachments', summary: 'List attachments', auth: 'user', tag: 'Machines' },
  { method: 'post', path: '/api/machines/{id}/attachments', summary: 'Upload an attachment (multipart "file")', auth: 'operator', tag: 'Machines' },
  { method: 'delete', path: '/api/machines/{id}/attachments/{attachmentId}', summary: 'Delete an attachment', auth: 'operator', tag: 'Machines' },
  { method: 'post', path: '/api/machines/{id}/ips', summary: 'Add an IP or hostname', auth: 'admin', tag: 'Machines', body: obj({ label: str, ipAddress: str }, ['label', 'ipAddress']) },
  { method: 'patch', path: '/api/machines/{id}/ips/{ipId}', summary: 'Edit an IP entry', auth: 'admin', tag: 'Machines' },
  { method: 'delete', path: '/api/machines/{id}/ips/{ipId}', summary: 'Remove an IP entry', auth: 'admin', tag: 'Machines' },
  { method: 'get', path: '/api/machines/{id}/custom-fields', summary: 'Custom field values', auth: 'user', tag: 'Machines' },
  { method: 'put', path: '/api/machines/{id}/custom-fields', summary: 'Replace custom field values', auth: 'admin', tag: 'Machines' },

  // Telemetry & events
  { method: 'post', path: '/api/machines/{id}/telemetry-key', summary: 'Issue or rotate the machine telemetry key; plaintext returned once', auth: 'admin', tag: 'Telemetry', response: obj({ key: str, prefix: str, machineId: str, machineName: str }) },
  { method: 'delete', path: '/api/machines/{id}/telemetry-key', summary: 'Revoke the telemetry key', auth: 'admin', tag: 'Telemetry' },
  { method: 'get', path: '/api/telemetry/me', summary: 'Which machine does this key belong to', auth: 'machineKey', tag: 'Telemetry' },
  { method: 'post', path: '/api/telemetry', summary: 'Report heartbeat, status, hours, metrics and events (see docs/TELEMETRY.md)', auth: 'machineKey', tag: 'Telemetry', body: ref('TelemetryReport'), response: obj({ ok: bool, machine: { type: 'object' }, received: obj({ metrics: bool, events: int, hoursAdded: num, ticketsOpened: arr(str) }), serverTime: str }) },
  { method: 'get', path: '/api/machines/{id}/events', summary: 'Events for a machine, newest first', auth: 'user', tag: 'Events', query: { level: 'info|warning|error|critical', limit: 'max 500' }, response: arr(ref('MachineEvent')) },
  { method: 'post', path: '/api/machines/{id}/events', summary: 'Log an event by hand; error/critical follow the failure policy', auth: 'operator', tag: 'Events', body: obj({ level: en('info', 'warning', 'error', 'critical'), code: nullable(str), message: str }, ['level', 'message']), response: ref('MachineEvent') },
  { method: 'get', path: '/api/events', summary: 'Recent events across all machines', auth: 'user', tag: 'Events', query: { level: 'info|warning|error|critical', siteId: 'Only machines at this site', limit: 'max 500' }, response: arr(ref('MachineEvent')) },

  // Reservations, jobs, maintenance, service records, activity
  { method: 'get', path: '/api/reservations', summary: 'List reservations', auth: 'user', tag: 'Reservations', response: arr(ref('Reservation')) },
  { method: 'get', path: '/api/reservations/{id}', summary: 'One reservation', auth: 'user', tag: 'Reservations', response: ref('Reservation') },
  { method: 'post', path: '/api/reservations', summary: 'Create a reservation', auth: 'operator', tag: 'Reservations', body: obj({ machineId: str, startTime: str, endTime: str, purpose: str }, ['machineId', 'startTime', 'endTime', 'purpose']), response: ref('Reservation') },
  { method: 'patch', path: '/api/reservations/{id}', summary: 'Update a reservation', auth: 'operator', tag: 'Reservations', response: ref('Reservation') },
  { method: 'delete', path: '/api/reservations/{id}', summary: 'Delete a reservation', auth: 'operator', tag: 'Reservations' },
  { method: 'get', path: '/api/jobs', summary: 'List jobs', auth: 'user', tag: 'Jobs', response: arr(ref('Job')) },
  { method: 'get', path: '/api/jobs/{id}', summary: 'One job', auth: 'user', tag: 'Jobs', response: ref('Job') },
  { method: 'post', path: '/api/jobs', summary: 'Create a job', auth: 'operator', tag: 'Jobs', body: obj({ machineId: str, name: str, status: str, startTime: nullable(str), endTime: nullable(str), notes: nullable(str) }, ['machineId', 'name']), response: ref('Job') },
  { method: 'patch', path: '/api/jobs/{id}', summary: 'Update a job', auth: 'operator', tag: 'Jobs', response: ref('Job') },
  { method: 'delete', path: '/api/jobs/{id}', summary: 'Delete a job', auth: 'operator', tag: 'Jobs' },
  { method: 'get', path: '/api/maintenance', summary: 'List maintenance requests, most urgent first', auth: 'user', tag: 'Maintenance', query: { machineId: '', status: 'submitted|in_progress|resolved', priority: 'low|medium|high|critical' }, response: arr(ref('MaintenanceRequest')) },
  { method: 'get', path: '/api/maintenance/{id}', summary: 'One request with its updates', auth: 'user', tag: 'Maintenance', response: ref('MaintenanceRequest') },
  { method: 'post', path: '/api/maintenance', summary: 'Submit a request (multipart with photos allowed). Critical ones notify admins.', auth: 'operator', tag: 'Maintenance', body: obj({ machineId: str, type: en('damage', 'repair', 'upgrade', 'checkout', 'failure'), priority: en('low', 'medium', 'high', 'critical'), description: str }, ['machineId', 'type', 'description']), response: ref('MaintenanceRequest') },
  { method: 'patch', path: '/api/maintenance/{id}', summary: 'Update a request; status resolved sets resolvedAt', auth: 'operator', tag: 'Maintenance', body: obj({ type: str, priority: str, description: str, status: en('submitted', 'in_progress', 'resolved') }), response: ref('MaintenanceRequest') },
  { method: 'delete', path: '/api/maintenance/{id}', summary: 'Delete a request', auth: 'admin', tag: 'Maintenance' },
  { method: 'get', path: '/api/maintenance/{id}/updates', summary: 'Work-log entries', auth: 'user', tag: 'Maintenance' },
  { method: 'post', path: '/api/maintenance/{id}/updates', summary: 'Add a work-log entry (multipart with photos allowed)', auth: 'operator', tag: 'Maintenance', body: obj({ content: str }, ['content']) },
  { method: 'get', path: '/api/service-records', summary: 'List service records', auth: 'user', tag: 'Service records', response: arr(ref('ServiceRecord')) },
  { method: 'get', path: '/api/service-records/{id}', summary: 'One service record', auth: 'user', tag: 'Service records', response: ref('ServiceRecord') },
  { method: 'patch', path: '/api/service-records/{id}', summary: 'Update a service record', auth: 'operator', tag: 'Service records', response: ref('ServiceRecord') },
  { method: 'delete', path: '/api/service-records/{id}', summary: 'Delete a service record', auth: 'operator', tag: 'Service records' },
  { method: 'get', path: '/api/activity-logs', summary: 'Activity log, newest first', auth: 'user', tag: 'Activity', response: arr(ref('ActivityLog')) },
  { method: 'get', path: '/api/activity-logs/{id}', summary: 'One activity entry', auth: 'user', tag: 'Activity', response: ref('ActivityLog') },

  // Notifications
  { method: 'get', path: '/api/notifications', summary: 'My notifications', auth: 'user', tag: 'Notifications', query: { unread: 'true for unread only', limit: 'default 50' }, response: arr(ref('Notification')) },
  { method: 'get', path: '/api/notifications/unread-count', summary: 'Unread count', auth: 'user', tag: 'Notifications', response: obj({ count: int }) },
  { method: 'patch', path: '/api/notifications/{id}/read', summary: 'Mark one as read', auth: 'user', tag: 'Notifications', response: ref('Notification') },
  { method: 'patch', path: '/api/notifications/mark-all-read', summary: 'Mark all as read', auth: 'user', tag: 'Notifications' },
  { method: 'delete', path: '/api/notifications/{id}', summary: 'Delete a notification', auth: 'user', tag: 'Notifications' },

  // Feedback
  { method: 'get', path: '/api/feedback', summary: 'Feedback items: mine, or all for admins', auth: 'user', tag: 'Feedback', query: { status: '', type: 'feature|bug' }, response: arr(ref('Feedback')) },
  { method: 'post', path: '/api/feedback', summary: 'Submit a feature request or bug report; admins are notified', auth: 'user', tag: 'Feedback', body: obj({ type: en('feature', 'bug'), title: str, description: str, context: obj({ page: str, userAgent: str, version: str, commit: str }) }, ['type', 'title', 'description']), response: ref('Feedback') },
  { method: 'get', path: '/api/feedback/{id}', summary: 'One item (owner or admin)', auth: 'user', tag: 'Feedback', response: ref('Feedback') },
  { method: 'patch', path: '/api/feedback/{id}', summary: 'Edit (owner while open) or triage (admin: status, adminNote, upstreamUrl)', auth: 'user', tag: 'Feedback', body: obj({ title: str, description: str, status: str, adminNote: nullable(str), upstreamUrl: nullable(str) }), response: ref('Feedback') },
  { method: 'delete', path: '/api/feedback/{id}', summary: 'Withdraw (owner while open) or delete (admin)', auth: 'user', tag: 'Feedback' },
  { method: 'get', path: '/api/feedback/{id}/forward-preview', summary: 'The issue text that forwarding would send, and where', auth: 'admin', tag: 'Feedback', response: obj({ repo: str, destination: en('upstream', 'custom'), mode: en('api', 'manual'), labels: arr(str), title: str, body: str, newIssueUrl: str }) },
  { method: 'post', path: '/api/feedback/{id}/forward', summary: 'Forward upstream: creates the issue (GITHUB_TOKEN) or returns a pre-filled GitHub URL', auth: 'admin', tag: 'Feedback', body: obj({ title: str, body: str }), response: obj({ mode: en('api', 'manual'), repo: str, url: str, feedback: ref('Feedback') }) },
  { method: 'get', path: '/api/settings/feedback', summary: 'Where forwarded feedback goes', auth: 'admin', tag: 'Settings', response: ref('FeedbackDestination') },
  { method: 'put', path: '/api/settings/feedback', summary: 'Choose upstream (Dash project), custom (a fork) or local (no forwarding)', auth: 'adminSession', tag: 'Settings', body: obj({ mode: en('upstream', 'custom', 'local'), repo: str }, ['mode']), response: ref('FeedbackDestination') },

  // System
  { method: 'get', path: '/api/system/version', summary: 'Running version, commit and branch', auth: 'user', tag: 'System', response: ref('VersionInfo') },
  { method: 'get', path: '/api/system/update-check', summary: 'Compare with origin/<branch> (cached 10 min)', auth: 'admin', tag: 'System', query: { refresh: 'true to fetch now' }, response: ref('UpdateCheck') },
  { method: 'get', path: '/api/system/update/status', summary: 'Capability, last/current update state and log', auth: 'admin', tag: 'System', response: obj({ version: ref('VersionInfo'), capability: obj({ available: bool, reasons: arr(str), warnings: arr(str), hasService: bool, canRestart: bool }), state: nullable(ref('UpdateState')), log: str }) },
  { method: 'post', path: '/api/system/update', summary: 'Run scripts/update.sh --unattended (backup, pull, build, restart)', auth: 'admin', tag: 'System', response: ref('UpdateState') },

  // Fleet sharing & hub
  { method: 'get', path: '/api/fleet/settings', summary: 'Fleet sharing settings (token masked) and last-send status', auth: 'admin', tag: 'Fleet sharing', response: ref('FleetSharingSettings') },
  { method: 'put', path: '/api/fleet/settings', summary: 'Change fleet sharing settings; omit token to keep it', auth: 'adminSession', tag: 'Fleet sharing', body: obj({ enabled: bool, hubUrl: str, token: str, instanceName: str, includeMachines: bool, intervalMinutes: int }), response: ref('FleetSharingSettings') },
  { method: 'get', path: '/api/fleet/preview', summary: 'Exactly what a fleet report would contain', auth: 'admin', tag: 'Fleet sharing', response: ref('FleetReport') },
  { method: 'post', path: '/api/fleet/send', summary: 'Send a report now; 502 with details if the hub refused', auth: 'adminSession', tag: 'Fleet sharing', response: obj({ ok: bool, statusCode: nullable(int), error: nullable(str), sentAt: str }) },
  { method: 'post', path: '/api/hub/report', summary: 'Deliver a fleet report to this hub', auth: 'hubToken', tag: 'Hub', body: ref('FleetReport'), response: obj({ ok: bool, receivedAt: str, hubSchema: int }) },
  { method: 'get', path: '/api/hub/instances', summary: 'Remote instances with their latest summary', auth: 'admin', tag: 'Hub', response: arr(ref('FleetInstance')) },
  { method: 'get', path: '/api/hub/instances/{id}', summary: 'One instance with its full latest report', auth: 'admin', tag: 'Hub' },
  { method: 'post', path: '/api/hub/instances', summary: 'Register a remote instance; token returned once', auth: 'adminSession', tag: 'Hub', body: obj({ name: str, notes: nullable(str), enabled: bool }, ['name']), response: { allOf: [ref('FleetInstance'), obj({ token: str })] } },
  { method: 'patch', path: '/api/hub/instances/{id}', summary: 'Rename, annotate, enable or disable', auth: 'adminSession', tag: 'Hub', body: obj({ name: str, notes: nullable(str), enabled: bool }), response: ref('FleetInstance') },
  { method: 'post', path: '/api/hub/instances/{id}/rotate-token', summary: 'Issue a new token; the old one stops working', auth: 'adminSession', tag: 'Hub', response: { allOf: [ref('FleetInstance'), obj({ token: str })] } },
  { method: 'delete', path: '/api/hub/instances/{id}', summary: 'Remove an instance and its report', auth: 'adminSession', tag: 'Hub' },

  // BamBuddy (optional integration)
  { method: 'get', path: '/api/bambuddy/config', summary: 'Whether BamBuddy is configured and its public URL', auth: 'user', tag: 'BamBuddy' },
  { method: 'get', path: '/api/bambuddy/status/all', summary: 'Printer statuses', auth: 'user', tag: 'BamBuddy' },
  { method: 'get', path: '/api/bambuddy/status/all/public', summary: 'Printer statuses for the kiosk', auth: 'public', tag: 'BamBuddy' },
  { method: 'get', path: '/api/bambuddy/status/{machineId}', summary: 'One printer status', auth: 'user', tag: 'BamBuddy' },
  { method: 'get', path: '/api/bambuddy/queue', summary: 'Print queue', auth: 'user', tag: 'BamBuddy' },
  { method: 'get', path: '/api/bambuddy/print-log/all', summary: 'Print log for all printers', auth: 'user', tag: 'BamBuddy' },
  { method: 'get', path: '/api/bambuddy/print-log/{machineId}', summary: 'Print log for one printer', auth: 'user', tag: 'BamBuddy' },
  { method: 'get', path: '/api/bambuddy/print-log/{machineId}/thumbnail/{entryId}', summary: 'Print thumbnail (media token allowed)', auth: 'media', tag: 'BamBuddy' },
  { method: 'get', path: '/api/bambuddy/camera/{machineId}/snapshot', summary: 'Camera snapshot (media token allowed)', auth: 'media', tag: 'BamBuddy' },
  { method: 'get', path: '/api/bambuddy/camera/{machineId}/stream', summary: 'MJPEG camera stream (media token allowed)', auth: 'media', tag: 'BamBuddy' },
  { method: 'post', path: '/api/bambuddy/control/{machineId}/{action}', summary: 'Pause, resume or stop a print', auth: 'operator', tag: 'BamBuddy' },
  { method: 'get', path: '/api/bambuddy/maintenance/all', summary: 'Printer maintenance schedules', auth: 'user', tag: 'BamBuddy' },
  { method: 'get', path: '/api/bambuddy/maintenance/{machineId}', summary: 'Maintenance schedule for one printer', auth: 'user', tag: 'BamBuddy' },
  { method: 'post', path: '/api/bambuddy/sync', summary: 'Sync print hours into hour meters now', auth: 'admin', tag: 'BamBuddy' },
]

const AUTH_DESCRIPTION: Record<Auth, string> = {
  public: 'No authentication.',
  user: 'Any signed-in user (session token or personal access token).',
  operator: 'Operator or admin.',
  admin: 'Admin.',
  session: 'Any signed-in user with a login session; personal access tokens are refused.',
  adminSession: 'Admin with a login session; personal access tokens are refused.',
  machineKey: 'Machine telemetry key (dtk_…).',
  hubToken: 'Hub token issued to a remote instance (dhub_…).',
  media: 'Session/personal token in the header, or a short-lived media token in ?token=.',
}

function securityFor(auth: Auth): Array<Record<string, string[]>> {
  switch (auth) {
    case 'public':
      return []
    case 'machineKey':
      return [{ machineKey: [] }]
    case 'hubToken':
      return [{ hubToken: [] }]
    case 'media':
      return [{ bearerAuth: [] }, { mediaToken: [] }]
    default:
      return [{ bearerAuth: [] }]
  }
}

export function allOperations(): Array<{ method: string; path: string }> {
  return ops.map((o) => ({ method: o.method.toUpperCase(), path: o.path }))
}

export function buildOpenApi(serverUrl: string, version: string): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const op of ops) {
    const params = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: str }))
    const query = Object.entries(op.query ?? {}).map(([name, description]) => ({ name, in: 'query', required: false, schema: str, description: description || undefined }))
    const operation: Record<string, unknown> = {
      summary: op.summary,
      description: `${op.description ? op.description + '\n\n' : ''}Access: ${AUTH_DESCRIPTION[op.auth]}`,
      tags: [op.tag],
      'x-access': op.auth,
      parameters: [...params, ...query],
      responses: {
        '200': { description: 'OK', ...(op.response ? { content: { 'application/json': { schema: op.response } } } : {}) },
        '400': { description: 'Validation error', content: { 'application/json': { schema: ref('Error') } } },
        '401': { description: 'Not authenticated', content: { 'application/json': { schema: ref('Error') } } },
        '403': { description: 'Not allowed', content: { 'application/json': { schema: ref('Error') } } },
        '404': { description: 'Not found', content: { 'application/json': { schema: ref('Error') } } },
      },
    }
    if (op.body) operation.requestBody = { required: true, content: { 'application/json': { schema: op.body } } }
    if (op.auth !== 'public') operation.security = securityFor(op.auth)
    paths[op.path] ??= {}
    paths[op.path][op.method] = operation
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Dash API',
      version,
      description:
        'Robot & 3D printer fleet dashboard. Send `Authorization: Bearer <token>` with a session token (POST /api/auth/login), a personal access token (Settings → API tokens), a machine telemetry key (telemetry endpoints) or a hub token (hub report). Read /api/docs for a guided tour.',
      license: { name: 'See repository', url: 'https://github.com/X9X0/dash' },
    },
    servers: [{ url: serverUrl }],
    tags: [...new Set(ops.map((o) => o.tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', description: 'Session JWT or personal access token (dpat_…)' },
        machineKey: { type: 'http', scheme: 'bearer', description: 'Machine telemetry key (dtk_…)' },
        hubToken: { type: 'http', scheme: 'bearer', description: 'Hub token for a remote instance (dhub_…)' },
        mediaToken: { type: 'apiKey', in: 'query', name: 'token', description: 'Short-lived media token from GET /api/auth/media-token' },
      },
      schemas,
    },
  }
}
