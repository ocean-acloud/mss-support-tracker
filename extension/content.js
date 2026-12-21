const PAGE_SOURCE = 'mss-support-tracking'
const EXTENSION_SOURCE = 'jira-session-extension'

window.addEventListener('message', (event) => {
  if (event.source !== window) return
  const msg = event.data
  if (!msg || msg.source !== PAGE_SOURCE || !msg.type || !msg.requestId) {
    return
  }

  if (
    msg.type !== 'JIRA_GET_SESSION' &&
    msg.type !== 'JIRA_GET_METADATA' &&
    msg.type !== 'JIRA_FETCH_TICKETS' &&
    msg.type !== 'TEAMS_WEBHOOK_PUSH'
  ) {
    return
  }

  chrome.runtime.sendMessage(
    {
      type: msg.type,
      payload: msg.payload || null,
    },
    (response) => {
      const runtimeError = chrome.runtime.lastError
      window.postMessage(
        {
          source: EXTENSION_SOURCE,
          requestId: msg.requestId,
          payload: runtimeError
            ? { status: 'error', ok: false, error: runtimeError.message }
            : response,
        },
        '*',
      )
    },
  )
})
