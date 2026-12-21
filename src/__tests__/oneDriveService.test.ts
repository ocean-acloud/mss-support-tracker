import { describe, expect, it, vi } from 'vitest'
import { pushReportToOneDrive, validateOneDriveConfig } from '../services/oneDriveService'
import type { OneDriveConfig } from '../types/report'

describe('oneDriveService', () => {
  it('validates disabled and invalid Teams Webhook URL configurations', () => {
    expect(
      validateOneDriveConfig({
        enabled: false,
        flowUrl: '',
        folderPath: '/MSS-Reports',
        fileNamePrefix: 'MSS-Report',
      }),
    ).toMatch(/disabled/i)

    expect(
      validateOneDriveConfig({
        enabled: true,
        flowUrl: 'http://insecure.example.com/flow',
        folderPath: '/MSS-Reports',
        fileNamePrefix: 'MSS-Report',
      }),
    ).toMatch(/HTTPS/i)

    expect(
      validateOneDriveConfig({
        enabled: true,
        flowUrl: 'https://prod-01.westus.logic.azure.com:443/workflows/abc/triggers/When_a_Teams_webhook_request_is_received/paths/invoke',
        folderPath: '/MSS-Reports',
        fileNamePrefix: 'MSS-Report',
      }),
    ).toBeNull()
  })

  it('posts a Teams Webhook Adaptive Card + file payload and handles HTTP errors', async () => {
    const config: OneDriveConfig = {
      enabled: true,
      flowUrl: 'https://prod-01.westus.logic.azure.com:443/workflows/abc/triggers/When_a_Teams_webhook_request_is_received/paths/invoke',
      folderPath: '/Clients/Acme',
      fileNamePrefix: 'MSS-Report',
    }

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 202,
      text: async () => '',
    }) as unknown as typeof fetch

    const result = await pushReportToOneDrive(
      config,
      {
        fileName: 'MSS-Report_Acme_2026-12.xlsx',
        base64: 'AAAA',
        clientName: 'Acme',
        reportPeriod: '2026-12',
        recordCount: 2,
        totalTime: '1:30',
      },
      mockFetch,
    )

    expect(result.status).toBe(202)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = (mockFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toBe(config.flowUrl)
    expect(init.method).toBe('POST')

    const parsedBody = JSON.parse(init.body as string)
    expect(parsedBody.type).toBe('message')
    expect(parsedBody.attachments).toHaveLength(1)
    expect(parsedBody.attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive')
    expect(parsedBody.fileName).toBe('MSS-Report_Acme_2026-12.xlsx')
    expect(parsedBody.folderPath).toBe('/Clients/Acme')
    expect(parsedBody.contentBase64).toBe('AAAA')

    const failingFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      text: async () => 'Bad Gateway',
    }) as unknown as typeof fetch

    await expect(
      pushReportToOneDrive(
        config,
        {
          fileName: 'test.xlsx',
          base64: 'AAAA',
          clientName: 'Acme',
          reportPeriod: '2026-12',
          recordCount: 1,
          totalTime: '0:30',
        },
        failingFetch,
      ),
    ).rejects.toThrow(/HTTP 502/)
  })
})
