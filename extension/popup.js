const urlInput = document.getElementById('jira-url')
const saveBtn = document.getElementById('save-btn')
const testBtn = document.getElementById('test-btn')
const statusEl = document.getElementById('status')

chrome.storage.local.get(['jiraBaseUrl'], (data) => {
  if (data.jiraBaseUrl) {
    urlInput.value = data.jiraBaseUrl
  }
})

saveBtn.addEventListener('click', () => {
  const value = urlInput.value.trim().replace(/\/+$/, '')
  chrome.storage.local.set({ jiraBaseUrl: value }, () => {
    statusEl.textContent = value
      ? `Saved Jira site: ${value}`
      : 'Cleared saved URL. Will auto-detect open *.atlassian.net tabs.'
  })
})

testBtn.addEventListener('click', () => {
  statusEl.textContent = 'Checking active Jira session...'
  chrome.runtime.sendMessage({ type: 'JIRA_GET_SESSION' }, (res) => {
    if (chrome.runtime.lastError) {
      statusEl.textContent = `Error: ${chrome.runtime.lastError.message}`
      return
    }
    if (!res) {
      statusEl.textContent = 'No response from background worker.'
      return
    }
    if (res.status !== 'connected') {
      statusEl.textContent = `${res.status}: ${res.message || 'Not connected'}`
      return
    }

    statusEl.textContent = `Connected as ${res.userDisplayName} (${res.siteUrl}). Checking tickets...`
    chrome.runtime.sendMessage(
      { type: 'JIRA_FETCH_TICKETS', payload: { pageMode: true, dateRange: '30d' } },
      (ticketRes) => {
        if (chrome.runtime.lastError) {
          statusEl.textContent = `Connected as ${res.userDisplayName}, ticket fetch error: ${chrome.runtime.lastError.message}`
          return
        }
        const tickets = Array.isArray(ticketRes)
          ? ticketRes
          : ticketRes && Array.isArray(ticketRes.tickets)
            ? ticketRes.tickets
            : []
        const fetchErr = ticketRes && ticketRes.error ? ` (${ticketRes.error})` : ''
        statusEl.textContent = `Connected as ${res.userDisplayName} (${res.siteUrl}) - ${tickets.length} recent ticket(s) verified${fetchErr}`
      },
    )
  })
})
