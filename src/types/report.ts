export const REPORT_COLUMNS = [
  'No.',
  'Service Type',
  'Category',
  'Sub-Category',
  'Task Description',
  'Item / Application',
  'Engineer',
  'Time Spent (h:mm)',
  'Ticket No',
  'Created',
] as const

export type ReportColumn = (typeof REPORT_COLUMNS)[number]

export const DEFAULT_CATEGORIES = [
  'Incident',
  'Service Request',
  'Change Request',
  'Problem',
  'Maintenance',
  'Consultation',
] as const

export interface SupportRecord {
  id: string
  serviceType: string
  category: string
  subCategory: string
  taskDescription: string
  itemApplication: string
  engineer: string
  minutes: number
  remainderSeconds?: number
  previousMinutes?: number
  previousRemainderSeconds?: number
  ticketNo: string
  ticketUrl?: string
  /** Jira ticket creation time (ISO). Manual records fall back to createdAt. */
  ticketCreatedAt?: string
  timerStartedAt: number | null
  createdAt: string
  updatedAt: string
}

export interface SupportRecordDraft {
  serviceType: string
  category: string
  subCategory: string
  taskDescription: string
  itemApplication: string
  engineer: string
  minutes: number
  ticketNo: string
  ticketCreatedAt?: string
}

export interface ReportDocument {
  id: string
  clientName: string
  reportPeriod: string
  title: string
  records: SupportRecord[]
  updatedAt: string
  sheetViewUrl?: string
}

export type JiraSessionStatus =
  | 'idle'
  | 'checking'
  | 'connected'
  | 'missing'
  | 'expired'
  | 'error'

export interface JiraSessionInfo {
  status: JiraSessionStatus
  userDisplayName?: string
  userEmail?: string
  siteUrl?: string
  expiresAt?: string
  extensionVersion?: string
  fromExtension?: boolean
  message?: string
}

export type JiraDateRange = '30d' | '90d' | '365d' | 'all'

export const JIRA_DATE_RANGE_OPTIONS: ReadonlyArray<{ value: JiraDateRange; label: string }> = [
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: '365d', label: 'Last 12 months' },
  { value: 'all', label: 'All time' },
]

export interface JiraSpace {
  key: string
  name: string
}

export interface JiraMetadata {
  spaces: JiraSpace[]
  companies: string[]
}

export interface JiraTicket {
  key: string
  url?: string
  summary: string
  space: string
  spaceKey: string
  company: string
  companies?: string[]
  reporter: string
  assignee: string
  status: string
  serviceType?: string
  category: string
  subCategory?: string
  application: string
  priority: string
  updatedAt: string
  /** Jira ticket creation time (ISO). */
  createdAt?: string
  loggedMinutes?: number
}

export interface JiraFilterState {
  space: string
  company: string
  reporter: string
  assignee: string
  status: string
  serviceType: string
  category: string
  search: string
  /** `YYYY-MM` of ticket creation, or `ALL`. */
  month: string
  hideImported: boolean
}

export interface OneDriveConfig {
  enabled: boolean
  flowUrl: string
  folderPath: string
  fileNamePrefix: string
}

export interface LockState {
  editingRecordId: string | null
  isExporting: boolean
  isSyncingOneDrive: boolean
  isFetchingJira: boolean
  isImportingJira: boolean
  isSyncingShare?: boolean
}

export interface ToastMessage {
  id: string
  type: 'info' | 'success' | 'warning' | 'error'
  title: string
  detail?: string
}
