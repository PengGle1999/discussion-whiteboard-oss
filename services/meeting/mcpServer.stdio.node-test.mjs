import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const NODE = process.execPath
const REPO = fileURLToPath(new URL('../../', import.meta.url))
const ENTRY = fileURLToPath(new URL('../../.runtime/meeting-build/mcpServer.bundle.mjs', import.meta.url))

const waitFor = async (predicate, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('wait-timeout')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

const health = async port => fetch(`http://127.0.0.1:${port}/v1/meeting/health`, {
  method: 'POST', headers: {
    host: `127.0.0.1:${port}`, origin: 'http://localhost:4173', 'content-type': 'application/json',
  }, body: '{}',
})

test('production bundle speaks official MCP stdio, fails closed, and closes its loopback listener on stdin end', { timeout: 15_000 }, async () => {
  const transport = new StdioClientTransport({
    command: NODE, args: ['--max-old-space-size=2048', ENTRY], cwd: REPO, stderr: 'pipe',
    env: { CI: '1' }, maxBufferSize: 256 * 1024,
  })
  const client = new Client({ name: 'stdio-acceptance', version: '1' })
  try {
    await client.connect(transport)
    const listed = await client.listTools()
    assert.equal(listed.tools.length, 13)
    assert.equal(listed.tools.find(tool => tool.name === 'board_add').annotations.readOnlyHint, false)
    const opened = await client.callTool({ name: 'meeting_open', arguments: { workspaceId: 'stdio-workspace' } })
    const url = new URL(opened.structuredContent.openUrl)
    const port = Number(url.searchParams.get('brokerPort'))
    assert.equal((await health(port)).status, 200)
    await client.close()
    await waitFor(() => transport.pid === null)
    await assert.rejects(health(port), /fetch failed|ECONNREFUSED/u)
  } finally {
    await transport.close()
  }
})

test('production stdio buffer cap terminates an oversized frame and closes the owned listener', { timeout: 15_000 }, async () => {
  const transport = new StdioClientTransport({
    command: NODE, args: ['--max-old-space-size=2048', ENTRY], cwd: REPO, stderr: 'pipe',
    env: { CI: '1' }, maxBufferSize: 256 * 1024,
  })
  const client = new Client({ name: 'stdio-oversize', version: '1' })
  try {
    await client.connect(transport)
    const opened = await client.callTool({ name: 'meeting_open', arguments: { workspaceId: 'stdio-overflow' } })
    const port = Number(new URL(opened.structuredContent.openUrl).searchParams.get('brokerPort'))
    assert.equal((await health(port)).status, 200)
    await transport.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: {
      requestId: 'oversize', reason: 'x'.repeat(300 * 1024),
    } })
    await waitFor(() => transport.pid === null)
    await assert.rejects(health(port), /fetch failed|ECONNREFUSED/u)
  } finally {
    await transport.close()
  }
})
