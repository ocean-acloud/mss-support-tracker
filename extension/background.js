const EXTENSION_VERSION = '1.2.0'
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

function companyFieldPriorityScore(nameLower) {
  if (nameLower === 'company' || nameLower === 'companies' || nameLower === 'company name') return 0
  if (nameLower === 'client' || nameLower === 'clients' || nameLower === 'client name') return 1
  if (
    nameLower === 'customer' ||
    nameLower === 'customers' ||
    nameLower === 'customer name' ||
    nameLower === 'end customer' ||
    nameLower === 'end client'
  ) {
    return 2
  }
  if (nameLower === 'account' || nameLower === 'account name') return 3
  if (nameLower === 'organization' || nameLower === 'organisation' || nameLower === 'organization name') {
    return 4
  }
  return 10
}

const EXCLUDED_COMPANY_NAME_TOKENS = [
  'request',
  'type',
  'portal',
  'satisfaction',
  'feedback',
  'impact',
  'sentiment',
  'tier',
  'contact',
  'email',
  'phone',
  'url',
  'id',
  'code',
  'number',
  'date',
  'manager',
  'lead',
  'owner',
  'engineer',
]

async function discoverCustomFields(baseUrl) {
  if (fieldDiscoveryCache.has(baseUrl)) {
    return fieldDiscoveryCache.get(baseUrl)
  }

  const fallback = {
    companyFieldIds: ['customfield_10002'],
    customCompanyFieldIds: [],
    jsmOrgFieldIds: ['customfield_10002'],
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

    const jsmOrgFieldIds = []
    const customCompanyFields = []
    const serviceTypeFieldIds = []
    const cascadingEntries = []
    const categoryEntries = []
    const subCategoryFieldIds = []
    let hasJsmOrgField = false

    for (const f of fields) {
      if (!f || !f.id) continue
      const schemaType = f.schema && f.schema.type ? String(f.schema.type).toLowerCase() : ''
      const schemaItems = f.schema && f.schema.items ? String(f.schema.items).toLowerCase() : ''
      const customSchema = f.schema && f.schema.custom ? String(f.schema.custom) : ''
      const nameTrimmed = typeof f.name === 'string' ? f.name.trim() : ''
      const nameLower = nameTrimmed.toLowerCase()
      const isCustomField = Boolean(f.custom) || String(f.id).startsWith('customfield_')

      const isJsmOrg = customSchema === 'com.atlassian.servicedesk:sd-customer-organizations'
      if (isJsmOrg) {
        hasJsmOrgField = true
        jsmOrgFieldIds.push(f.id)
        continue
      }

      if (isCustomField) {
        const isNonCompanyType =
          schemaType === 'user' ||
          schemaType === 'number' ||
          schemaType === 'date' ||
          schemaType === 'datetime' ||
          schemaItems === 'user'
        const hasExcludedToken = EXCLUDED_COMPANY_NAME_TOKENS.some((tok) =>
          nameLower.includes(tok),
        )
        const score = companyFieldPriorityScore(nameLower)

        if (!isNonCompanyType && !hasExcludedToken && score < 10 && typeof f.id === 'string') {
          const numId = f.id.startsWith('customfield_')
            ? f.id.slice('customfield_'.length)
            : ''
          customCompanyFields.push({
            id: f.id,
            numId: /^\d+$/.test(numId) ? numId : '',
            name: nameTrimmed || f.id,
            isText: customSchema.includes(':textfield'),
            customSchema,
            score,
          })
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

    customCompanyFields.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
    cascadingEntries.sort((a, b) => a.score - b.score)
    categoryEntries.sort((a, b) => a.score - b.score)

    const customCompanyFieldIds = Array.from(new Set(customCompanyFields.map((c) => c.id)))
    const uniqueJsmOrgFieldIds = Array.from(new Set(jsmOrgFieldIds))
    const companyFieldIds =
      customCompanyFieldIds.length > 0
        ? customCompanyFieldIds
        : uniqueJsmOrgFieldIds.length > 0
          ? uniqueJsmOrgFieldIds
          : fallback.companyFieldIds
    const companyFieldNames =
      customCompanyFields.length > 0
        ? Array.from(new Set(customCompanyFields.map((c) => c.name)))
        : fallback.companyFieldNames

    const discovered = {
      companyFieldIds,
      customCompanyFieldIds,
      jsmOrgFieldIds: uniqueJsmOrgFieldIds,
      companyFieldNames,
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
    if (typeof val.title === 'string' && val.title.trim()) return val.title.trim()
  }
  return ''
}

function extractAllTextsFromField(val, renderedVal) {
  const results = []
  const collect = (node) => {
    if (!node) return
    if (typeof node === 'string') {
      const cleaned = stripHtmlTags(node)
      if (cleaned) results.push(cleaned)
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) collect(item)
      return
    }
    if (typeof node === 'object') {
      const text = extractTextFromField(node)
      if (text) results.push(text)
    }
  }
  collect(val)
  if (results.length === 0 && renderedVal) {
    if (typeof renderedVal === 'string') {
      const parts = stripHtmlTags(renderedVal)
        .split(/\s*,\s*/)
        .map((p) => p.trim())
        .filter(Boolean)
      for (const p of parts) results.push(p)
    } else {
      collect(renderedVal)
    }
  }
  return results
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
      extensionVersion: EXTENSION_VERSION,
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
        extensionVersion: EXTENSION_VERSION,
        message: 'Your Jira browser session is expired or not signed in. Sign in to Jira and retry.',
      }
    }

    if (!res.ok) {
      return {
        status: 'error',
        siteUrl: baseUrl,
        extensionVersion: EXTENSION_VERSION,
        message: `Jira returned HTTP ${res.status} while checking session.`,
      }
    }

    const user = await res.json()
    return {
      status: 'connected',
      userDisplayName: user.displayName || user.name || 'Jira User',
      userEmail: user.emailAddress || '',
      siteUrl: baseUrl,
      extensionVersion: EXTENSION_VERSION,
    }
  } catch (err) {
    return {
      status: 'error',
      siteUrl: baseUrl,
      extensionVersion: EXTENSION_VERSION,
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

async function fetchCreateMetaCompanyOptions(baseUrl, targetFields, projectKeys, companies) {
  const unresolvedIds = new Set(targetFields.map((f) => f.id))
  const candidates = projectKeys.slice(0, 4)

  for (const pKey of candidates) {
    if (unresolvedIds.size === 0) break
    try {
      const typesRes = await fetch(
        `${baseUrl}/rest/api/3/issue/createmeta/${encodeURIComponent(pKey)}/issuetypes?maxResults=10`,
        {
          method: 'GET',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        },
      )
      if (!typesRes.ok) continue
      const typesData = await typesRes.json()
      const issueTypes = Array.isArray(typesData.issueTypes)
        ? typesData.issueTypes
        : Array.isArray(typesData.values)
          ? typesData.values
          : []
      const sampleTypes = issueTypes.slice(0, 2)

      for (const it of sampleTypes) {
        if (unresolvedIds.size === 0) break
        const typeId = it && (it.id || it.issueTypeId)
        if (!typeId) continue
        try {
          const fieldsRes = await fetch(
            `${baseUrl}/rest/api/3/issue/createmeta/${encodeURIComponent(pKey)}/issuetypes/${encodeURIComponent(String(typeId))}?maxResults=200`,
            {
              method: 'GET',
              credentials: 'include',
              headers: { Accept: 'application/json' },
            },
          )
          if (!fieldsRes.ok) continue
          const fieldsData = await fieldsRes.json()
          const fieldList = Array.isArray(fieldsData.fields)
            ? fieldsData.fields
            : Array.isArray(fieldsData.values)
              ? fieldsData.values
              : []
          for (const field of fieldList) {
            const fid = field && (field.fieldId || field.key)
            if (!fid || !unresolvedIds.has(fid)) continue
            const allowed = Array.isArray(field.allowedValues) ? field.allowedValues : []
            if (allowed.length === 0) continue
            for (const opt of allowed) {
              const label = extractTextFromField(opt)
              if (label) companies.add(label)
            }
            unresolvedIds.delete(fid)
          }
        } catch {
          // Ignore issue type createmeta failure
        }
      }
    } catch {
      // Ignore project createmeta failure
    }
  }

  return unresolvedIds
}

function parseAutocompleteSuggestions(data, companies) {
  const results = Array.isArray(data && data.results) ? data.results : []
  for (const item of results) {
    const rawVal = stripHtmlTags(item?.value || '').replace(/^"|"$/g, '').trim()
    const rawDisplay = stripHtmlTags(item?.displayName || '')
      .replace(/\s+-\s+\(cf\[\d+\]\)$/i, '')
      .replace(/^"|"$/g, '')
      .trim()
    const candidate = rawVal && !/^\d+$/.test(rawVal) ? rawVal : rawDisplay
    const lower = candidate.toLowerCase()
    if (candidate && lower !== 'empty' && lower !== 'null') {
      companies.add(candidate)
    }
  }
  return results.length
}

async function fetchJqlAutocompleteCompanies(baseUrl, unresolvedFields, companies) {
  const prefixes = [
    'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm',
    'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z',
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  ]
  const chunkSize = 6

  for (const cf of unresolvedFields) {
    let initialCount = 0
    try {
      const probeUrl = `${baseUrl}/rest/api/3/jql/autocompletedata/suggestions?fieldName=${encodeURIComponent(cf.name)}&fieldValue=`
      const probeRes = await fetch(probeUrl, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      })
      if (!probeRes.ok) continue
      const probeData = await probeRes.json()
      initialCount = parseAutocompleteSuggestions(probeData, companies)
    } catch {
      continue
    }

    // Stop immediately if Jira already returned all options or field has no suggestions
    if (initialCount < 15) continue
    // If a higher-priority field already populated companies, skip fanning out lower-priority fields
    if (companies.size > 0 && cf.score > 0) continue

    for (let i = 0; i < prefixes.length; i += chunkSize) {
      const chunk = prefixes.slice(i, i + chunkSize)
      await Promise.all(
        chunk.map(async (prefix) => {
          try {
            const url = `${baseUrl}/rest/api/3/jql/autocompletedata/suggestions?fieldName=${encodeURIComponent(cf.name)}&fieldValue=${encodeURIComponent(prefix)}`
            const res = await fetch(url, {
              method: 'GET',
              credentials: 'include',
              headers: { Accept: 'application/json' },
            })
            if (!res.ok) return
            const data = await res.json()
            parseAutocompleteSuggestions(data, companies)
          } catch {
            // Ignore autocomplete chunk failure
          }
        }),
      )
    }
  }
}

async function fetchExactCompanies(baseUrl, discovered, spaces, spaceKey) {
  const companies = new Set()

  // Strictly pull from custom Company/Client/Customer ticket fields when present.
  // Never mix in JSM built-in Organizations portal records (which often hold full legal entity names).
  if (discovered && Array.isArray(discovered.customCompanyFields) && discovered.customCompanyFields.length > 0) {
    const projectKeys =
      spaceKey && spaceKey !== 'ALL'
        ? [spaceKey]
        : (Array.isArray(spaces) ? spaces : []).map((s) => s.key).filter(Boolean).slice(0, 4)

    const unresolvedIds = await fetchCreateMetaCompanyOptions(
      baseUrl,
      discovered.customCompanyFields,
      projectKeys,
      companies,
    )
    if (unresolvedIds.size > 0) {
      const unresolvedFields = discovered.customCompanyFields.filter((cf) =>
        unresolvedIds.has(cf.id),
      )
      await fetchJqlAutocompleteCompanies(baseUrl, unresolvedFields, companies)
    }

    return Array.from(companies).sort((a, b) => a.localeCompare(b))
  }

  // Fallback ONLY for pure JSM sites that have no custom Company/Client/Customer field
  await paginateJsmOrganizations(`${baseUrl}/rest/servicedeskapi/organization`, companies)
  const sdIds = await fetchServiceDeskIds(baseUrl)
  await Promise.all(
    sdIds.slice(0, 15).map((sdId) =>
      paginateJsmOrganizations(
        `${baseUrl}/rest/servicedeskapi/servicedesk/${encodeURIComponent(sdId)}/organization`,
        companies,
      ),
    ),
  )

  return Array.from(companies).sort((a, b) => a.localeCompare(b))
}

async function getJiraMetadata(payload) {
  const baseUrl = await resolveJiraBaseUrl()
  if (!baseUrl) {
    return { spaces: [], companies: [] }
  }

  const forceRefresh = Boolean(payload && payload.forceRefresh)
  const spaceKey =
    payload && typeof payload.spaceKey === 'string' && payload.spaceKey.trim() && payload.spaceKey !== 'ALL'
      ? payload.spaceKey.trim()
      : ''
  const cacheKey = `${baseUrl}::${spaceKey || 'ALL'}`
  const cached = metadataCache.get(cacheKey)
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return { spaces: cached.spaces, companies: cached.companies }
  }

  const [discovered, spaces] = await Promise.all([
    discoverCustomFields(baseUrl),
    fetchSpaces(baseUrl),
  ])
  const companies = await fetchExactCompanies(baseUrl, discovered, spaces, spaceKey)

  const orgSetLower = new Set(companies.map((c) => c.toLowerCase()))
  metadataCache.set(cacheKey, {
    spaces,
    companies,
    orgSetLower,
    expiresAt: Date.now() + METADATA_CACHE_TTL_MS,
  })

  return { spaces, companies }
}

async function getCachedOrgSetLower(baseUrl, discovered, spaces) {
  const cacheKey = `${baseUrl}::ALL`
  const cached = metadataCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now() && cached.orgSetLower) {
    return cached.orgSetLower
  }
  const companies = await fetchExactCompanies(baseUrl, discovered, spaces || [], '')
  const orgSetLower = new Set(companies.map((c) => c.toLowerCase()))
  metadataCache.set(cacheKey, {
    spaces: cached ? cached.spaces : [],
    companies,
    orgSetLower,
    expiresAt: Date.now() + METADATA_CACHE_TTL_MS,
  })
  return orgSetLower
}

function mapJiraIssue(issue, discovered, baseUrl) {
  const fields = issue.fields || {}
  const renderedFields = issue.renderedFields || {}
  const spaceName = fields.project && fields.project.name ? String(fields.project.name) : ''
  const spaceKey = fields.project && fields.project.key ? String(fields.project.key) : ''

  // Extract ALL Company names strictly from custom Company/Client/Customer ticket fields when present.
  // Only fall back to JSM Organizations when no custom company field exists on the Jira instance.
  const activeCompanyFieldIds =
    Array.isArray(discovered.customCompanyFieldIds) && discovered.customCompanyFieldIds.length > 0
      ? discovered.customCompanyFieldIds
      : Array.isArray(discovered.jsmOrgFieldIds) && discovered.jsmOrgFieldIds.length > 0
        ? discovered.jsmOrgFieldIds
        : discovered.companyFieldIds

  const companySet = new Set()
  for (const fieldId of activeCompanyFieldIds) {
    const vals = extractAllTextsFromField(fields[fieldId], renderedFields[fieldId])
    for (const v of vals) {
      if (v) companySet.add(v)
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
    createdAt: fields.created || '',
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
    'created',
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

  const hasNonStandardCompanyField =
    Array.isArray(discovered.customCompanyFields) &&
    discovered.customCompanyFields.some((cf) => {
      const s = (cf.customSchema || '').toLowerCase()
      return s && !s.includes(':select') && !s.includes(':multiselect') && !s.includes(':textfield')
    })
  const expandPart = hasNonStandardCompanyField ? '&expand=renderedFields' : ''

  const candidateQueries = []
  if (pageMode && payload && typeof payload.activeJql === 'string' && payload.activeJql.trim()) {
    const active = payload.activeJql.trim()
    candidateQueries.push({
      jql: active,
      companyScoped: active.includes('Organizations =') || active.includes('cf['),
    })
  } else {
    const spaceClause = spaceKey ? `project = "${spaceKey}"` : ''

    if (company) {
      const escapedCompany = escapeJqlValue(company)
      const dateClause = buildDateClause(dateRange, true)
      if (Array.isArray(discovered.customCompanyFields) && discovered.customCompanyFields.length > 0) {
        const cfClauses = discovered.customCompanyFields
          .filter((cf) => cf.numId)
          .map((cf) => `cf[${cf.numId}] ${cf.isText ? '~' : '='} "${escapedCompany}"`)
        if (cfClauses.length === 1) {
          candidateQueries.push({
            jql: buildJql([spaceClause, cfClauses[0], dateClause]),
            companyScoped: true,
          })
        } else if (cfClauses.length > 1) {
          candidateQueries.push({
            jql: buildJql([spaceClause, `(${cfClauses.join(' OR ')})`, dateClause]),
            companyScoped: true,
          })
        }
      } else if (discovered.hasJsmOrgField) {
        const orgSetLower = await getCachedOrgSetLower(baseUrl, discovered)
        if (orgSetLower.has(company.toLowerCase())) {
          candidateQueries.push({
            jql: buildJql([spaceClause, `Organizations = "${escapedCompany}"`, dateClause]),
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
      const url = `${baseUrl}/rest/api/3/search/jql?jql=${encodeURIComponent(candidate.jql)}&maxResults=100&fields=${encodeURIComponent(fieldsParam)}${expandPart}${tokenPart}`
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
      const url = `${baseUrl}/rest/api/3/search/jql?jql=${encodeURIComponent(candidate.jql)}&maxResults=100&fields=${encodeURIComponent(fieldsParam)}${expandPart}${tokenPart}`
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
