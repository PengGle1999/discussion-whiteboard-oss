import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RequestReviewButton } from './RequestReviewButton';

afterEach(cleanup);
it('requires current readiness, prevents concurrent sends, and reports only queued notification', async () => {
  let complete!: () => void;
  const send = vi.fn(() => new Promise<void>(resolve => { complete = resolve; }));
  const view = render(<RequestReviewButton ready={false} onRequest={send} />);
  expect(screen.getByRole('button')).toBeDisabled();
  view.rerender(<RequestReviewButton ready onRequest={send} />);
  fireEvent.click(screen.getByRole('button'));
  fireEvent.click(screen.getByRole('button'));
  expect(send).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button')).toBeDisabled();
  complete();
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('不代表 AI 已讀取'));
  view.rerender(<RequestReviewButton ready={false} onRequest={send} />);
  expect(screen.getByRole('button')).toBeDisabled();
  expect(screen.queryByRole('status')).toBeNull();
});
it('does not automatically retry a rejected notification', async () => {
  const send = vi.fn().mockRejectedValue(new Error('denied'));
  render(<RequestReviewButton ready onRequest={send} />);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('未能送出'));
  expect(send).toHaveBeenCalledTimes(1);
});
