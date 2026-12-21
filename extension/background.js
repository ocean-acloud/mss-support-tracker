const fieldDiscoveryCache = new Map()
const metadataCache = new Map()
const METADATA_CACHE_TTL_MS = 5 * 60 * 1000

function escapeJqlValue(raw) {
  return String(raw).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

async function resolveJiraBaseUrl() {
  const stored = await chrome.storage.local.get(['jiraBaseUrl'])
  if (stored.jiraBaseUrl && typeof stored.jiraBaseUrl === 'string' && stored.jiraBaseUrl.trim()) {
    return stored.jiraBaseUrl.trim().replace(/\/+$/, '')
  }

  const tabs = await chrome.tabs.query({ url: ['https://*.atlassian.net/*'] })
  for (const tab of tabs) {
    if (tab.url) {
      try {
        const parsed = new URL(tab.url)
        return parsed.origin
      } catch {
        // Ignore malformed URL
      }
    }
  }

  return null
}

function fieldPriorityScore(nameLower) {
  if (nameLower === 'category' || nameLower === 'category / sub-category') return 0
  if (nameLower.includes('product') && nameLower.includes('categor')) return 1
  if (nameLower.includes('service') && nameLower.includes('categor')) return 2
  if (nameLower.includes('sub') && nameLower.includes('categor')) return 3
  if (nameLower.includes('categor') && !nameLower.includes('work') && !nameLower.includes('operational')) return 4
  return 10
}

async function discoverCustomFields(baseUrl) {
  if (fieldDiscoveryCache.has(baseUrl)) {
    return fieldDiscoveryCache.get(baseUrl)
  }

  const fallback = {
    companyFieldIds: ['customfield_10002'],
    companyFieldNames: ['Organizations'],
    hasJsmOrgField: false,
    customCompanyFields: [],
    serviceTypeFieldIds: [],
    cascadingFieldIds: [],
    categoryFieldIds: [],
    subCategoryFieldIds: [],
  }

  try {
    const res = await fetch(`${baseUrl}/rest/api/3/field`, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) {
      fieldDiscoveryCache.set(baseUrl, fallback)
      return fallback
    }

    const fields = await res.json()
    if (!Array.isArray(fields)) {
      fieldDiscoveryCache.set(baseUrl, fallback)
      return fallback
    }

    const companyFieldIds = []
    const companyFieldNames = []
    let hasJsmOrgField = false
    const customCompanyFields = []
    const serviceTypeFieldIds = []
    const cascadingEntries = []
    const categoryEntries = []
    const subCategoryFieldIds = []

    for (const f of fields) {
      if (!f || !f.id) continue
      const customSchema = f.schema && f.schema.custom ? String(f.schema.custom) : ''
      const nameLower = typeof f.name === 'string' ? f.name.trim().toLowerCase() : ''
      const isCustomField = Boolean(f.custom) || String(f.id).startsWith('customfield_')

      const isJsmOrg = customSchema === 'com.atlassian.servicedesk:sd-customer-organizations'
      const isCompanyNamed =
        nameLower === 'organization' ||
        nameLower === 'organizations' ||
        nameLower === 'company' ||
        nameLower === 'companies' ||
        nameLower === 'client' ||
        nameLower === 'customer'

      if (isJsmOrg || isCompanyNamed) {
        companyFieldIds.push(f.id)
        if (typeof f.name === 'string' && f.name.trim()) {
          companyFieldNames.push(f.name.trim())
        }
        if (isJsmOrg) {
          hasJsmOrgField = true
        } else if (typeof f.id === 'string' && f.id.startsWith('customfield_')) {
          const numId = f.id.slice('customfield_'.length)
          if (/^\d+$/.test(numId)) {
            customCompanyFields.push({
              id: f.id,
              numId,
              isText: customSchema.includes(':textfield'),
            })
          }
        }
      }

      if (!isCustomField) continue

      // Match Service Type custom fields (e.g. Work category, Service Type, Request category, Ticket type, Operational categorization)
      const isServiceTypeNamed =
        nameLower.includes('work category') ||
        nameLower.includes('service type') ||
        nameLower.includes('request category') ||
        nameLower.includes('ticket type') ||
        nameLower.includes('operational categor')

      if (isServiceTypeNamed) {
        serviceTypeFieldIds.push(f.id)
        continue
      }

      const isExcludedCategoryName =
        nameLower.includes('status category') ||
        nameLower.includes('project category') ||
        nameLower.includes('request type')

      if (isExcludedCategoryName) continue

      // Check cascading select BEFORE sub-category name check so a cascading field
      // named e.g. "Category / Sub-Category" populates BOTH parent Category and child Sub-Category.
      const isCascadingSelect =
        customSchema === 'com.atlassian.jira.plugin.system.customfieldtypes:cascadingselect' ||
        customSchema.includes('cascadingselect')

      if (isCascadingSelect) {
        cascadingEntries.push({ id: f.id, score: fieldPriorityScore(nameLower) })
        continue
      }

      // Non-cascading Sub-Category custom fields
      const isSubCategoryNamed =
        nameLower.includes('sub') &&
        (nameLower.includes('categor') || nameLower.includes('cate') || nameLower.includes('cat'))

      if (isSubCategoryNamed) {
        subCategoryFieldIds.push(f.id)
        continue
      }

      // Non-cascading Category custom fields
      const isCategoryNamed =
        nameLower === 'cate' ||
        nameLower.includes('categor') ||
        /\bcate\b/.test(nameLower)

      if (isCategoryNamed) {
        categoryEntries.push({ id: f.id, score: fieldPriorityScore(nameLower) })
      }
    }

    cascadingEntries.sort((a, b) => a.score - b.score)
    categoryEntries.sort((a, b) => a.score - b.score)

    const discovered = {
      companyFieldIds:
        companyFieldIds.length > 0 ? Array.from(new Set(companyFieldIds)) : fallback.companyFieldIds,
      companyFieldNames:
        companyFieldNames.length > 0
          ? Array.from(new Set(companyFieldNames))
          : fallback.companyFieldNames,
      hasJsmOrgField,
      customCompanyFields,
      serviceTypeFieldIds: Array.from(new Set(serviceTypeFieldIds)),
      cascadingFieldIds: Array.from(new Set(cascadingEntries.map((e) => e.id))),
      categoryFieldIds: Array.from(new Set(categoryEntries.map((e) => e.id))),
      subCategoryFieldIds: Array.from(new Set(subCategoryFieldIds)),
    }

    fieldDiscoveryCache.set(baseUrl, discovered)
    return discovered
  } catch {
    return fallback
  }
}

function extractTextFromField(val) {
  if (!val) return ''
  if (typeof val === 'string') return val.trim()
  if (Array.isArray(val)) {
    for (const item of val) {
      const extracted = extractTextFromField(item)
      if (extracted) return extracted
    }
    return ''
  }
  if (typeof val === 'object') {
    if (typeof val.value === 'string' && val.value.trim()) return val.value.trim()
    if (typeof val.name === 'string' && val.name.trim()) return val.name.trim()
    if (typeof val.label === 'string' && val.label.trim()) return val.label.trim()
  }
  return ''
}

function extractCategoryPair(fields, discovered) {
  let category = ''
  let subCategory = ''

  // Pass 1 (highest priority): Cascading select fields with parent + child
  // (e.g. { value: "M365", child: { value: "Exchange Online" } })
  const allPossibleCascading = [
    ...discovered.cascadingFieldIds,
    ...discovered.categoryFieldIds,
    ...discovered.subCategoryFieldIds,
  ]
  for (const fieldId of allPossibleCascading) {
    const raw = fields[fieldId]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.child) continue
    const parentVal = extractTextFromField(raw)
    const childVal = extractTextFromField(raw.child)
    if (parentVal) {
      category = parentVal
      if (childVal) subCategory = childVal
      break
    }
  }

  // Pass 2: Any populated cascading field (without child) or dedicated Category field
  if (!category) {
    for (const fieldId of [...discovered.cascadingFieldIds, ...discovered.categoryFieldIds]) {
      const raw = fields[fieldId]
      if (!raw) continue
      const text = extractTextFromField(raw)
      if (!text) continue
      const sepIdx = text.indexOf(' - ')
      if (sepIdx > 0) {
        category = text.slice(0, sepIdx).trim()
        if (!subCategory) subCategory = text.slice(sepIdx + 3).trim()
      } else {
        category = text
      }
      break
    }
  }

  // Pass 3: Dedicated Sub-Category field(s) if not already populated from cascading child
  if (!subCategory) {
    for (const fieldId of discovered.subCategoryFieldIds) {
      const raw = fields[fieldId]
      if (!raw) continue
      if (typeof raw === 'object' && !Array.isArray(raw) && raw.child) {
        const childVal = extractTextFromField(raw.child)
        if (childVal) {
          subCategory = childVal
          break
        }
      }
      const text = extractTextFromField(raw)
      if (text) {
        subCategory = text
        break
      }
    }
  }

  return { category, subCategory }
}

async function getJiraSession() {
  const baseUrl = await resolveJiraBaseUrl()
  if (!baseUrl) {
    return {
      status: 'missing',
      message:
        'Open a Jira Cloud tab (*.atlassian.net) and sign in, or set your Jira URL in the extension popup.',
    }
  }

  try {
    const res = await fetch(`${baseUrl}/rest/api/3/myself`, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })

    if (res.status === 401 || res.status === 403) {
      return {
        status: 'expired',
        siteUrl: baseUrl,
        message: 'Your Jira browser session is expired or not signed in. Sign in to Jira and retry.',
      }
    }

    if (!res.ok) {
      return {
        status: 'error',
        siteUrl: baseUrl,
        message: `Jira returned HTTP ${res.status} while checking session.`,
      }
    }

    const user = await res.json()
    return {
      status: 'connected',
      userDisplayName: user.displayName || user.name || 'Jira User',
      userEmail: user.emailAddress || '',
      siteUrl: baseUrl,
    }
  } catch (err) {
    return {
      status: 'error',
      siteUrl: baseUrl,
      message: err instanceof Error ? err.message : 'Unable to reach Jira site.',
    }
  }
}

async function fetchSpaces(baseUrl) {
  const byKey = new Map()
  const maxResults = 50

  try {
    for (let page = 0; page < 20; page++) {
      const startAt = page * maxResults
      const res = await fetch(
        `${baseUrl}/rest/api/3/project/search?startAt=${startAt}&maxResults=${maxResults}`,
        {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        },
      )
      if (!res.ok) break
      const data = await res.json()
      const items = Array.isArray(data.values) ? data.values : []
      for (const p of items) {
        if (p && p.key && p.name) {
          byKey.set(String(p.key), { key: String(p.key), name: String(p.name) })
        }
      }
      if (data.isLast === true || items.length === 0) break
    }
  } catch {
    // Fallback below
  }

  if (byKey.size > 0) {
    return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name))
  }

  try {
    const res = await fetch(`${baseUrl}/rest/api/3/project`, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return []
    const items = await res.json()
    if (!Array.isArray(items)) return []
    return items
      .filter((p) => p && p.key && p.name)
      .map((p) => ({ key: String(p.key), name: String(p.name) }))
      .sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    return []
  }
}

function stripHtmlTags(raw) {
  return String(raw).replace(/<[^>]*>/g, '').trim()
}

async function paginateJsmOrganizations(urlPrefix, companies) {
  // JSM Cloud caps responses at 50 per page even when limit=100 is requested.
  // Advance strictly by values.length and stop only on isLastPage === true or empty page.
  const limit = 50
  let start = 0
  for (let page = 0; page < 60; page++) {
    try {
      const sep = urlPrefix.includes('?') ? '&' : '?'
      const res = await fetch(`${urlPrefix}${sep}start=${start}&limit=${limit}`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          'X-ExperimentalApi': 'opt-in',
        },
      })
      if (!res.ok) break
      const data = await res.json()
      const values = Array.isArray(data.values) ? data.values : []
      for (const org of values) {
        if (org && typeof org.name === 'string' && org.name.trim()) {
          companies.add(org.name.trim())
        }
      }
      if (data.isLastPage === true || values.length === 0) break
      start += values.length
    } catch {
      break
    }
  }
}

async function fetchServiceDeskIds(baseUrl) {
  const ids = []
  const limit = 50
  let start = 0
  for (let page = 0; page < 5; page++) {
    try {
      const res = await fetch(
        `${baseUrl}/rest/servicedeskapi/servicedesk?start=${start}&limit=${limit}`,
        {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        },
      )
      if (!res.ok) break
      const data = await res.json()
      const values = Array.isArray(data.values) ? data.values : []
      for (const sd of values) {
        if (sd && sd.id !== undefined && sd.id !== null) {
          ids.push(String(sd.id))
        }
      }
      if (data.isLastPage === true || values.length === 0) break
      start += values.length
    } catch {
      break
    }
  }
  return ids
}

async function fetchOrganizations(baseUrl, discovered) {
  const companies = new Set()

  // Source 1: Global JSM Organizations (fixed pagination across all pages)
  await paginateJsmOrganizations(`${baseUrl}/rest/servicedeskapi/organization`, companies)

  // Source 2: Per-Service-Desk JSM Organizations (catches project-scoped orgs)
  const sdIds = await fetchServiceDeskIds(baseUrl)
  await Promise.all(
    sdIds.slice(0, 15).map((sdId) =>
      paginateJsmOrganizations(
        `${baseUrl}/rest/servicedeskapi/servicedesk/${encodeURIComponent(sdId)}/organization`,
        companies,
      ),
    ),
  )

  // Source 3: JQL Autocomplete Suggestions for custom Company/Organization fields
  const fieldNames = new Set(['Organizations', ...((discovered && discovered.companyFieldNames) || [])])
  await Promise.all(
    Array.from(fieldNames).map(async (fieldName) => {
      try {
        const res = await fetch(
          `${baseUrl}/rest/api/3/jql/autocompletedata/suggestions?fieldName=${encodeURIComponent(fieldName)}`,
          {
            method: 'GET',
            credentials: 'include',
            headers: { Accept: 'application/json' },
          },
        )
        if (!res.ok) return
        const data = await res.json()
        const results = Array.isArray(data.results) ? data.results : []
        for (const item of results) {
          const candidate = stripHtmlTags(item?.displayName || item?.value || '')
          if (candidate && candidate.toLowerCase() !== 'empty' && candidate.toLowerCase() !== 'null') {
            companies.add(candidate.replace(/^"|"$/g, ''))
          }
        }
      } catch {
        // Ignore autocomplete failure
      }
    }),
  )

  return Array.from(companies).sort((a, b) => a.localeCompare(b))
}

async function getJiraMetadata(payload) {
  const baseUrl = await resolveJiraBaseUrl()
  if (!baseUrl) {
    return { spaces: [], companies: [] }
  }

  const forceRefresh = Boolean(payload && payload.forceRefresh)
  const cached = metadataCache.get(baseUrl)
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return { spaces: cached.spaces, companies: cached.companies }
  }

  const discovered = await discoverCustomFields(baseUrl)
  const [spaces, companies] = await Promise.all([
    fetchSpaces(baseUrl),
    fetchOrganizations(baseUrl, discovered),
  ])

  const orgSetLower = new Set(companies.map((c) => c.toLowerCase()))
  metadataCache.set(baseUrl, {
    spaces,
    companies,
    orgSetLower,
    expiresAt: Date.now() + METADATA_CACHE_TTL_MS,
  })

  return { spaces, companies }
}

async function getCachedOrgSetLower(baseUrl, discovered) {
  const cached = metadataCache.get(baseUrl)
  if (cached && cached.expiresAt > Date.now() && cached.orgSetLower) {
    return cached.orgSetLower
  }
  const companies = await fetchOrganizations(baseUrl, discovered)
  const orgSetLower = new Set(companies.map((c) => c.toLowerCase()))
  metadataCache.set(baseUrl, {
    spaces: cached ? cached.spaces : [],
    companies,
    orgSetLower,
    expiresAt: Date.now() + METADATA_CACHE_TTL_MS,
  })
  return orgSetLower
}

function mapJiraIssue(issue, discovered, baseUrl) {
  const fields = issue.fields || {}
  const spaceName = fields.project && fields.project.name ? String(fields.project.name) : ''
  const spaceKey = fields.project && fields.project.key ? String(fields.project.key) : ''

  // Extract ALL Company names strictly from Organization / Company custom fields — never fall back to Space (project.name)
  const companySet = new Set()
  for (const fieldId of discovered.companyFieldIds) {
    const raw = fields[fieldId]
    if (Array.isArray(raw)) {
      for (const item of raw) {
        const extracted = extractTextFromField(item)
        if (extracted) companySet.add(extracted)
      }
    } else {
      const extracted = extractTextFromField(raw)
      if (extracted) companySet.add(extracted)
    }
  }
  const companies = Array.from(companySet)
  const company = companies[0] || ''

  let serviceType = ''
  for (const fieldId of discovered.serviceTypeFieldIds) {
    const extracted = extractTextFromField(fields[fieldId])
    if (extracted) {
      serviceType = extracted
      break
    }
  }
  if (!serviceType && fields.issuetype && typeof fields.issuetype.name === 'string') {
    serviceType = fields.issuetype.name.trim()
  }

  const { category, subCategory } = extractCategoryPair(fields, discovered)
  const timeSpentSeconds = typeof fields.timespent === 'number' ? fields.timespent : 0

  return {
    key: issue.key || '',
    url: issue.key && baseUrl ? `${baseUrl}/browse/${issue.key}` : '',
    summary: fields.summary || '',
    space: spaceName,
    spaceKey,
    company,
    companies,
    reporter: fields.reporter && fields.reporter.displayName ? fields.reporter.displayName : 'Unknown',
    assignee: fields.assignee && fields.assignee.displayName ? fields.assignee.displayName : 'Unassigned',
    status: fields.status && fields.status.name ? fields.status.name : 'Open',
    serviceType,
    category,
    subCategory,
    // Item / Application is intentionally not pulled from Jira; engineers type and save it directly
    application: '',
    priority: fields.priority && fields.priority.name ? fields.priority.name : 'Medium',
    updatedAt: fields.updated || new Date().toISOString(),
    loggedMinutes: timeSpentSeconds > 0 ? Math.round(timeSpentSeconds / 60) : 0,
  }
}

function buildDateClause(dateRange, hasOtherBound) {
  if (dateRange === '30d') return 'updated >= -30d'
  if (dateRange === '90d') return 'updated >= -90d'
  if (dateRange === '365d') return 'updated >= -365d'
  if (dateRange === 'all') {
    // Jira Cloud /rest/api/3/search/jql rejects fully unbounded JQL
    return hasOtherBound ? '' : 'updated >= -1825d'
  }
  return 'updated >= -90d'
}

function buildJql(clauses) {
  const filtered = clauses.filter(Boolean)
  if (filtered.length === 0) return 'updated >= -90d ORDER BY updated DESC'
  return `${filtered.join(' AND ')} ORDER BY updated DESC`
}

async function fetchJiraTickets(payload) {
  const baseUrl = await resolveJiraBaseUrl()
  if (!baseUrl) {
    return { tickets: [], nextPageToken: null, isLast: true, error: 'No Jira site URL found.' }
  }

  const discovered = await discoverCustomFields(baseUrl)
  const fieldsList = [
    'summary',
    'project',
    'reporter',
    'assignee',
    'status',
    'issuetype',
    'priority',
    'updated',
    'timespent',
    ...discovered.companyFieldIds,
    ...discovered.serviceTypeFieldIds,
    ...discovered.cascadingFieldIds,
    ...discovered.categoryFieldIds,
    ...discovered.subCategoryFieldIds,
  ]
  const fieldsParam = Array.from(new Set(fieldsList)).join(',')

  const pageMode = Boolean(payload && payload.pageMode)
  const spaceKey =
    payload && typeof payload.spaceKey === 'string' && payload.spaceKey.trim() && payload.spaceKey !== 'ALL'
      ? escapeJqlValue(payload.spaceKey.trim())
      : ''
  const company =
    payload && typeof payload.company === 'string' && payload.company.trim() && payload.company !== 'ALL'
      ? payload.company.trim()
      : ''
  const rawDateRange = payload && typeof payload.dateRange === 'string' ? payload.dateRange.trim() : ''
  const dateRange =
    rawDateRange === '30d' || rawDateRange === '90d' || rawDateRange === '365d' || rawDateRange === 'all'
      ? rawDateRange
      : pageMode
        ? '90d'
        : spaceKey
          ? 'all'
          : '365d'

  const candidateQueries = []
  if (pageMode && payload && typeof payload.activeJql === 'string' && payload.activeJql.trim()) {
    candidateQueries.push({ jql: payload.activeJql.trim(), companyScoped: payload.activeJql.includes('Organizations =') })
  } else {
    const spaceClause = spaceKey ? `project = "${spaceKey}"` : ''

    if (company) {
      const escapedCompany = escapeJqlValue(company)
      let isKnownOrg = false
      if (discovered.hasJsmOrgField) {
        const orgSetLower = await getCachedOrgSetLower(baseUrl, discovered)
        isKnownOrg = orgSetLower.has(company.toLowerCase())
      }

      if (isKnownOrg) {
        const dateClause = buildDateClause(dateRange, true)
        candidateQueries.push({
          jql: buildJql([spaceClause, `Organizations = "${escapedCompany}"`, dateClause]),
          companyScoped: true,
        })
      } else if (Array.isArray(discovered.customCompanyFields) && discovered.customCompanyFields.length > 0) {
        const dateClause = buildDateClause(dateRange, true)
        for (const cf of discovered.customCompanyFields) {
          const op = cf.isText ? '~' : '='
          candidateQueries.push({
            jql: buildJql([spaceClause, `cf[${cf.numId}] ${op} "${escapedCompany}"`, dateClause]),
            companyScoped: true,
          })
        }
      }
    }

    // Base fallback query (used when no company-scoped query exists or earlier ones fail with HTTP error)
    const baseDateClause = buildDateClause(dateRange, Boolean(spaceClause))
    candidateQueries.push({
      jql: buildJql([spaceClause, baseDateClause]),
      companyScoped: false,
    })
  }

  let lastError = null

  if (pageMode) {
    const pageToken =
      payload && typeof payload.nextPageToken === 'string' && payload.nextPageToken.trim()
        ? payload.nextPageToken.trim()
        : null
    const tokenPart = pageToken ? `&nextPageToken=${encodeURIComponent(pageToken)}` : ''

    for (const candidate of candidateQueries) {
      const url = `${baseUrl}/rest/api/3/search/jql?jql=${encodeURIComponent(candidate.jql)}&maxResults=100&fields=${encodeURIComponent(fieldsParam)}${tokenPart}`
      try {
        const res = await fetch(url, {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        })

        if (!res.ok) {
          const bodyText = await res.text().catch(() => '')
          lastError = `Jira search HTTP ${res.status}${bodyText ? `: ${bodyText.slice(0, 160)}` : ''}`
          continue
        }

        const data = await res.json()
        const issues = Array.isArray(data.issues) ? data.issues : []
        const mapped = issues.map((issue) => mapJiraIssue(issue, discovered, baseUrl))
        const nextPageToken =
          typeof data.nextPageToken === 'string' && data.nextPageToken.trim()
            ? data.nextPageToken
            : null
        const isLast = Boolean(data.isLast || !nextPageToken || issues.length === 0)

        return {
          tickets: mapped,
          nextPageToken: isLast ? null : nextPageToken,
          isLast,
          activeJql: candidate.jql,
          companyScoped: candidate.companyScoped,
          error: null,
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Failed to fetch Jira issues.'
      }
    }

    return {
      tickets: [],
      nextPageToken: null,
      isLast: true,
      activeJql: null,
      companyScoped: false,
      error: lastError,
    }
  }

  for (const candidate of candidateQueries) {
    const collectedTickets = []
    let nextPageToken = null
    let queryFailed = false

    for (let page = 0; page < 30; page++) {
      const tokenPart = nextPageToken ? `&nextPageToken=${encodeURIComponent(nextPageToken)}` : ''
      const url = `${baseUrl}/rest/api/3/search/jql?jql=${encodeURIComponent(candidate.jql)}&maxResults=100&fields=${encodeURIComponent(fieldsParam)}${tokenPart}`
      try {
        const res = await fetch(url, {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        })

        if (!res.ok) {
          const bodyText = await res.text().catch(() => '')
          lastError = `Jira search HTTP ${res.status}${bodyText ? `: ${bodyText.slice(0, 160)}` : ''}`
          queryFailed = true
          break
        }

        const data = await res.json()
        const issues = Array.isArray(data.issues) ? data.issues : []
        for (const issue of issues) {
          collectedTickets.push(mapJiraIssue(issue, discovered, baseUrl))
        }

        if (data.isLast || !data.nextPageToken || issues.length === 0) {
          break
        }
        nextPageToken = data.nextPageToken
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Failed to fetch Jira issues.'
        queryFailed = true
        break
      }
    }

    if (!queryFailed) {
      return { tickets: collectedTickets, error: null }
    }
  }

  return { tickets: [], error: lastError }
}

async function pushTeamsWebhook(payload) {
  if (!payload || !payload.url || !payload.body) {
    return { ok: false, status: 400, error: 'Missing webhook URL or payload.' }
  }

  try {
    const res = await fetch(payload.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload.body,
    })
    const text = await res.text().catch(() => '')
    return { ok: res.ok, status: res.status, text }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Extension webhook request failed.',
    }
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false

  if (message.type === 'JIRA_GET_SESSION') {
    getJiraSession().then(sendResponse)
    return true
  }

  if (message.type === 'JIRA_GET_METADATA') {
    getJiraMetadata(message.payload).then(sendResponse)
    return true
  }

  if (message.type === 'JIRA_FETCH_TICKETS') {
    fetchJiraTickets(message.payload).then(sendResponse)
    return true
  }

  if (message.type === 'TEAMS_WEBHOOK_PUSH') {
    pushTeamsWebhook(message.payload).then(sendResponse)
    return true
  }

  return false
})
