const PAGE_SOURCE = 'mss-support-tracking'
const EXTENSION_SOURCE = 'jira-session-extension'
const INVALIDATED_MSG =
  'Extension was updated or reloaded. Press F5 to refresh this browser tab once.'

window.addEventListener('message', (event) => {
  if (event.source !== window) return
  const msg = event.data
  if (!msg || msg.source !== PAGE_SOURCE || !msg.type || !msg.requestId) {
    return
  }

  if (msg.type === 'JIRA_PING') {
    let alive = false
    try {
      alive = Boolean(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id)
    } catch {
      alive = false
    }
    window.postMessage(
      {
        source: EXTENSION_SOURCE,
        requestId: msg.requestId,
        payload: alive ? { ok: true } : { ok: false, invalidated: true, error: INVALIDATED_MSG },
      },
      '*',
    )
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

  try {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) {
      window.postMessage(
        {
          source: EXTENSION_SOURCE,
          requestId: msg.requestId,
          payload: { status: 'error', ok: false, invalidated: true, error: INVALIDATED_MSG },
        },
        '*',
      )
      return
    }

    chrome.runtime.sendMessage(
      {
        type: msg.type,
        payload: msg.payload || null,
      },
      (response) => {
        const runtimeError = chrome.runtime.lastError
        const errMsg = runtimeError?.message || ''
        const invalidated = /invalidated/i.test(errMsg)
        window.postMessage(
          {
            source: EXTENSION_SOURCE,
            requestId: msg.requestId,
            payload: runtimeError
              ? {
                  status: 'error',
                  ok: false,
                  invalidated,
                  error: invalidated ? INVALIDATED_MSG : errMsg,
                }
              : response,
          },
          '*',
        )
      },
    )
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : ''
    const invalidated = !errMsg || /invalidated/i.test(errMsg)
    window.postMessage(
      {
        source: EXTENSION_SOURCE,
        requestId: msg.requestId,
        payload: {
          status: 'error',
          ok: false,
          invalidated,
          error: invalidated ? INVALIDATED_MSG : errMsg,
        },
      },
      '*',
    )
  }
})
