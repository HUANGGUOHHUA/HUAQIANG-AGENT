import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => process.cwd(),
    getPath: () => process.cwd()
  }
}))

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { BuiltinMcpService } from '../app/src/main/mcp-builtin'
import { resetGuardianRuntime } from '../app/src/main/guardian/runtime'

const GUARDIAN_TOOLS = [
  'guardian_report_event',
  'guardian_list_tickets',
  'guardian_ticket_action',
  'guardian_overdue_scan',
  'guardian_match_policies',
  'guardian_resident_brief',
  'guardian_daily_brief'
]

const state: { dir: string; service: BuiltinMcpService | null; client: Client | null } = {
  dir: '',
  service: null,
  client: null
}

beforeAll(async () => {
  state.dir = mkdtempSync(join(tmpdir(), 'hq-guardian-mcp-'))
  process.env.HQ_DATA_DIR = state.dir
  resetGuardianRuntime()
  const service = new BuiltinMcpService({
    workspace: () => state.dir,
    pythonPath: () => '',
    version: '1.0.0'
  })
  const transport = await service.start()
  const client = new Client({ name: 'guardian-test', version: '1.0.0' }, { capabilities: {} })
  await client.connect(transport)
  state.service = service
  state.client = client
})

afterAll(async () => {
  await state.client?.close()
  await state.service?.close()
  resetGuardianRuntime()
  delete process.env.HQ_DATA_DIR
  if (state.dir) rmSync(state.dir, { recursive: true, force: true })
})

describe('guardian tools over MCP', () => {
  it('registers all seven tools and tells the model to trust them', async () => {
    const client = state.client!
    const tools = await client.listTools()
    const names = tools.tools.map((tool) => tool.name)
    expect(names).toEqual(expect.arrayContaining(GUARDIAN_TOOLS))
    expect(client.getInstructions()).toContain('guardian_report_event')
  })

  it('scores an event, opens a ticket and persists JSON on disk', async () => {
    const client = state.client!
    const result = await client.callTool({
      name: 'guardian_report_event',
      arguments: {
        residentId: 'R-1001',
        kind: 'fall',
        summary: '老人在卫生间跌倒',
        source: 'neighbor',
        factors: { symptom: 8, duration: 7, vulnerability: 0.9, history: 3, responded: 0 }
      }
    })
    const text = JSON.stringify(result)
    expect(text).toContain('78 分（橙）')
    expect(text).toContain('grid-1')
    expect(existsSync(join(state.dir, 'guardian', 'events.json'))).toBe(true)
    expect(existsSync(join(state.dir, 'guardian', 'tickets.json'))).toBe(true)
  })

  it('keeps the ticket board and policy matching consistent across calls', async () => {
    const client = state.client!
    const tickets = await client.callTool({ name: 'guardian_list_tickets', arguments: {} })
    expect(JSON.stringify(tickets)).toContain('陈某某')

    const ticketId = /TK-\d{8}-\d{4}/.exec(JSON.stringify(tickets))?.[0] ?? ''
    expect(ticketId).not.toBe('')
    const accepted = await client.callTool({
      name: 'guardian_ticket_action',
      arguments: { ticketId, to: 'accepted', note: '已电话联系' }
    })
    expect(JSON.stringify(accepted)).toContain('已更新为 accepted')

    const illegal = await client.callTool({
      name: 'guardian_ticket_action',
      arguments: { ticketId, to: 'closed' }
    })
    expect(JSON.stringify(illegal)).toContain('非法工单迁移')

    const policies = await client.callTool({
      name: 'guardian_match_policies',
      arguments: { residentId: 'R-1001' }
    })
    expect(JSON.stringify(policies)).toContain('命中 3 条政策')

    const bad = await client.callTool({
      name: 'guardian_match_policies',
      arguments: { residentId: 'R-404' }
    })
    expect(JSON.stringify(bad)).toContain('档案不存在')
  })
})