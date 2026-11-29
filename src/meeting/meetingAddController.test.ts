import { describe, expect, it, vi } from 'vitest';
import { createMeetingAddController, createMemoryAddLedger } from './meetingAddController';

function setup() {
  let allowed = true;
  const ledger = createMemoryAddLedger();
  const commit = vi.fn(async () => ({ status: 'applied' as const, elementIds: ['new-1'], materialIds: [] }));
  const rollback = vi.fn(async () => undefined);
  const prepare = vi.fn(async () => ({ commit, rollback }));
  const save = vi.fn(async () => 'saved-snapshot');
  const controller = createMeetingAddController<{ operationId: string; items: string[] }>({ ledger, prepare, save, authorize: () => allowed,
    validate: async () => () => allowed, now: () => 1000, digest: async value => JSON.stringify(value),
    exclusive: async operation => operation(), maxRecords: 2 });
  const input = { operationId: 'op-1', items: ['synthetic'] };
  return { controller, ledger, prepare, commit, rollback, save, input, revoke: () => { allowed = false; } };
}

describe('addition transaction controller', () => {
  it('acknowledges persistence and replays a completed ID without applying twice', async () => {
    const env = setup();
    const first = await env.controller.execute(env.input);
    expect(first).toMatchObject({ status: 'saved', snapshotId: 'saved-snapshot' });
    expect(await env.controller.execute(env.input)).toEqual(first);
    expect(env.commit).toHaveBeenCalledTimes(1);
  });
  it('rejects a reused ID with a different payload', async () => {
    const env = setup(); await env.controller.execute(env.input);
    expect(await env.controller.execute({ ...env.input, items: ['different'] })).toMatchObject({ status: 'rejected', reason: 'operation-id-conflict' });
    expect(env.commit).toHaveBeenCalledTimes(1);
  });
  it('does not repeat an uncertain commit', async () => {
    const env = setup(); env.commit.mockRejectedValueOnce(new Error('ack lost'));
    expect(await env.controller.execute(env.input)).toMatchObject({ status: 'unknown' });
    expect(await env.controller.execute(env.input)).toMatchObject({ status: 'unknown' });
    expect(env.commit).toHaveBeenCalledTimes(1);
    expect(env.rollback).not.toHaveBeenCalled();
  });
  it('reads a prepared write-ahead receipt after controller recreation without preparing or committing again', async () => {
    const env = setup();
    const digest = JSON.stringify(env.input);
    env.ledger.write([{ operationId: env.input.operationId, digest, eventTime: 1000, writtenTime: 1000, status: 'prepared' }]);
    const replacement = createMeetingAddController<typeof env.input>({ ledger: env.ledger, prepare: env.prepare, save: env.save,
      authorize: () => true, validate: async () => () => true, now: () => 2000, digest: async value => JSON.stringify(value),
      exclusive: async operation => operation(), maxRecords: 2 });
    expect(await replacement.execute(env.input)).toMatchObject({ status: 'unknown', reason: 'interrupted-operation' });
    expect(env.prepare).not.toHaveBeenCalled(); expect(env.commit).not.toHaveBeenCalled();
  });
  it('does not mutate when the durable write-ahead receipt cannot be stored', async () => {
    const env = setup();
    vi.spyOn(env.ledger, 'write').mockImplementation(() => { throw new Error('quota'); });
    expect(await env.controller.execute(env.input)).toMatchObject({ status: 'rejected', reason: 'validation-or-ledger-failed' });
    expect(env.commit).not.toHaveBeenCalled(); expect(env.rollback).toHaveBeenCalledTimes(1);
  });
  it('keeps an applied scene on persistence failure and never reapplies it', async () => {
    const env = setup(); env.save.mockRejectedValue(new Error('quota'));
    expect(await env.controller.execute(env.input)).toMatchObject({ status: 'applied-unsaved' });
    expect(await env.controller.execute(env.input)).toMatchObject({ status: 'applied-unsaved' });
    expect(env.commit).toHaveBeenCalledTimes(1); expect(env.rollback).not.toHaveBeenCalled();
  });
  it('rechecks consent after async preparation and compensates only prepared resources', async () => {
    const env = setup(); env.prepare.mockImplementationOnce(async () => { env.revoke(); return { commit: env.commit, rollback: env.rollback }; });
    expect(await env.controller.execute(env.input)).toMatchObject({ status: 'rejected', reason: 'not-authorized' });
    expect(env.commit).not.toHaveBeenCalled(); expect(env.rollback).toHaveBeenCalledTimes(1);
  });
  it('fails closed on ledger capacity without evicting retry evidence', async () => {
    const env = setup(); await env.controller.execute(env.input);
    await env.controller.execute({ ...env.input, operationId: 'op-2' });
    expect(await env.controller.execute({ ...env.input, operationId: 'op-3' })).toMatchObject({ status: 'rejected', reason: 'ledger-capacity' });
    expect(env.commit).toHaveBeenCalledTimes(2);
  });
});
