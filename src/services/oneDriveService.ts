import type { OneDriveConfig } from '../types/report'

export interface OneDriveUploadPayload {
  fileName: string
  base64: string
  clientName: string
  reportPeriod: string
  recordCount: number
  totalTime: string
}

export interface OneDriveUploadResult {
  status: number
  message: string
}

const REQUEST_TIMEOUT_MS = 15_000
const POST_MESSAGE_SOURCE = 'mss-support-tracking'
const EXTENSION_RESPONSE_SOURCE = 'jira-session-extension'

/**
 * Validates the optional OneDrive / Power Automate Teams Webhook configuration.
 * Uses the non-premium "When a Teams webhook request is received" trigger.
 * Returns a human-readable error message when invalid, or null when ready.
 */
export function validateOneDriveConfig(config: OneDriveConfig): string | null {
  if (!config.enabled) {
    return 'OneDrive sync is disabled. Enable it in OneDrive Settings to push reports.'
  }

  const trimmedUrl = config.flowUrl.trim()
  if (!trimmedUrl) {
    return 'Power Automate Teams Webhook URL is required.'
  }

  let parsed: URL
  try {
    parsed = new URL(trimmedUrl)
  } catch {
    return 'Teams Webhook URL is not a valid URL.'
  }

  if (parsed.protocol !== 'https:') {
    return 'Teams Webhook URL must use HTTPS.'
  }

  return null
}

export function buildTeamsWebhookBody(
  config: OneDriveConfig,
  payload: OneDriveUploadPayload,
): Record<string, unknown> {
  const folderPath = config.folderPath.trim() || '/MSS-Reports'

  return {
    type: 'message',
    action: 'upsert',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body: [
            {
              type: 'TextBlock',
              text: 'MSS Support Report Uploaded',
              weight: 'Bolder',
              size: 'Medium',
            },
            {
              type: 'FactSet',
              facts: [
                { title: 'Client', value: payload.clientName },
                { title: 'Period', value: payload.reportPeriod },
                { title: 'Total Time', value: payload.totalTime },
                { title: 'Records', value: String(payload.recordCount) },
                { title: 'File Name', value: payload.fileName },
                { title: 'Target Folder', value: folderPath },
              ],
            },
          ],
        },
      },
    ],
    fileName: payload.fileName,
    folderPath,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    contentBase64: payload.base64,
    metadata: {
      clientName: payload.clientName,
      reportPeriod: payload.reportPeriod,
      recordCount: payload.recordCount,
      totalTime: payload.totalTime,
      uploadedAt: new Date().toISOString(),
    },
  }
}

interface ExtensionWebhookResponse {
  ok?: boolean
  status?: number
  text?: string
  error?: string
}

function relayTeamsWebhookViaExtension(
  url: string,
  bodyString: string,
  timeoutMs: number,
): Promise<ExtensionWebhookResponse | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null)
  }

  const requestId = `teams-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

  return new Promise((resolve) => {
    let settled = false

    const cleanup = () => {
      window.clearTimeout(timer)
      window.removeEventListener('message', handleMessage)
    }

    const handleMessage = (event: MessageEvent) => {
      if (event.source !== window) return
      const data = event.data as
        | { source?: string; requestId?: string; payload?: ExtensionWebhookResponse }
        | null
      if (!data || data.source !== EXTENSION_RESPONSE_SOURCE || data.requestId !== requestId) {
        return
      }
      if (settled) return
      settled = true
      cleanup()
      resolve(data.payload ?? null)
    }

    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      resolve(null)
    }, timeoutMs)

    window.addEventListener('message', handleMessage)
    window.postMessage(
      {
        source: POST_MESSAGE_SOURCE,
        type: 'TEAMS_WEBHOOK_PUSH',
        requestId,
        payload: {
          url,
          body: bodyString,
        },
      },
      '*',
    )
  })
}

/**
 * Optional integration that pushes a generated .xlsx report to OneDrive via a
 * non-premium Power Automate Teams Webhook flow ("When a Teams webhook request is received").
 * Falls back to the installed browser extension relay if browser CORS blocks direct fetch.
 */
export async function pushReportToOneDrive(
  config: OneDriveConfig,
  payload: OneDriveUploadPayload,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<OneDriveUploadResult> {
  const validationError = validateOneDriveConfig(config)
  if (validationError) {
    throw new Error(validationError)
  }

  const targetUrl = config.flowUrl.trim()
  const folderPath = config.folderPath.trim() || '/MSS-Reports'
  const bodyString = JSON.stringify(buildTeamsWebhookBody(config, payload))

  const controller = new AbortController()
  const timer = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const response = await fetchFn(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: bodyString,
      signal: controller.signal,
    })

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(
        `Teams webhook returned HTTP ${response.status}${text ? `: ${text.slice(0, 160)}` : ''}`,
      )
    }

    return {
      status: response.status,
      message: `Sent ${payload.fileName} to Teams Webhook flow for OneDrive (${folderPath}).`,
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Teams webhook upload timed out after 15 seconds.')
    }

    // If direct browser fetch failed due to CORS/network error, try the browser extension relay
    if (err instanceof TypeError && typeof window !== 'undefined') {
      const relayed = await relayTeamsWebhookViaExtension(targetUrl, bodyString, 4000)
      if (relayed) {
        if (relayed.ok) {
          return {
            status: relayed.status ?? 202,
            message: `Sent ${payload.fileName} to Teams Webhook flow via extension relay (${folderPath}).`,
          }
        }
        throw new Error(
          relayed.error ||
            `Teams webhook returned HTTP ${relayed.status ?? 500}${relayed.text ? `: ${relayed.text.slice(0, 160)}` : ''}`,
        )
      }
    }

    throw err instanceof Error ? err : new Error('Failed to push report to OneDrive.')
  } finally {
    globalThis.clearTimeout(timer)
  }
}
