import { expect, it, vi } from 'vitest';
vi.mock('./meetingReadRenderer', () => ({ createMeetingReadRenderer: () => ({ render: vi.fn() }) }));
import { createMeetingReadHost, type MeetingAdditionHandler } from './meetingReadHost';

async function setup() {
  let id = 0;
  let current = true;
  let generation = 'generation-a';
  const draft = { boardState: { elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] },
    elements: [], files: {}, appState: { viewBackgroundColor: '#fff', gridSize: null, gridStep: 5, gridModeEnabled: false,
      zenModeEnabled: false, viewModeEnabled: false, scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light' } };
  const host = createMeetingReadHost({ workspaceId: 'synthetic-add', meetingId: 'meeting-a', generationId: () => generation,
    ownerInstanceId: 'page-a', now: () => 1000, createId: () => `nonce-${++id}`,
    captureCommitted: () => ({ draft, elementBounds: {} }) });
  host.grant({ actorId: 'actor-a', ttlMs: 10_000 });
  const committed = vi.fn();
  let beforeValidate = () => {};
  let afterValidate = () => {};
  const handler: MeetingAdditionHandler = {
    setEnabled: () => true, status: () => ({}), captureGuard: () => () => true,
    execute: async (_input, context) => {
      beforeValidate();
      const guard = await context.validate();
      afterValidate();
      if (!guard() || !context.authorize()) return { status: 'rejected' };
      committed(); return { status: 'saved' };
    },
  };
  host.registerAddition(handler);
  const overview: any[] = [];
  await host.handleBoardRequest({ tool: 'board_overview', input: { meetingId: 'meeting-a' }, actorId: 'actor-a' }, value => overview.push(value));
  const input = { meetingId: 'meeting-a', operationId: 'op-a', snapshotId: overview[0].snapshotId,
    dependencySetIds: [overview[0].value.dependencySetId], items: [{ key: 'a', type: 'text', x: 0, y: 0, text: 'synthetic' }] };
  const run = async (payload = input) => {
    const result: unknown[] = [];
    await host.handleBoardRequest({ tool: 'board_add', input: payload, actorId: 'actor-a', isCurrent: () => current }, value => result.push(value));
    return result;
  };
  return { host, input, run, committed, cancel: () => { current = false; }, changeGeneration: () => { generation = 'generation-b'; },
    before: (fn: () => void) => { beforeValidate = fn; }, after: (fn: () => void) => { afterValidate = fn; } };
}

it('never upgrades read consent, but accepts a fresh dependency after explicit addition consent', async () => {
  const env = await setup();
  expect(await env.run()).toEqual([{ status: 'error', error: 'needs-consent' }]);
  expect(env.committed).not.toHaveBeenCalled();
  expect(env.host.setAdditionEnabled(true)).toBe(true);
  expect(await env.run()).toEqual([{ status: 'success', value: { status: 'saved' } }]);
  expect(env.committed).toHaveBeenCalledTimes(1);
  env.host.dispose();
});

it.each(['cancel', 'pause', 'generation', 'revoke'] as const)('blocks %s after asynchronous dependency validation before mutation', async action => {
  const env = await setup(); env.host.setAdditionEnabled(true);
  env.after(() => { if (action === 'cancel') env.cancel(); else if (action === 'generation') env.changeGeneration();
    else if (action === 'pause') env.host.pause(); else env.host.revoke(); });
  await env.run();
  expect(env.committed).not.toHaveBeenCalled();
  env.host.dispose();
});

it('rejects a dependency that does not belong to the supplied snapshot', async () => {
  const env = await setup(); env.host.setAdditionEnabled(true);
  expect(await env.run({ ...env.input, dependencySetIds: ['unknown-dependency'] })).toEqual([{ status: 'error', error: 'unsupported' }]);
  expect(env.committed).not.toHaveBeenCalled(); env.host.dispose();
});
