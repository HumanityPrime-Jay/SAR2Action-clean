import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LangProvider } from '../i18n';
import { type LaunchCheck, LaunchNote } from '../screens/TaixiMap';

const ok: LaunchCheck = { source: 'road', moved: false, reach: 620, noFly: false, road: 4 };
const note = (check: Partial<LaunchCheck>, onConfirm: () => Promise<'db' | 'local'> = async () => 'db', onReset = vi.fn()) =>
  render(
    <LangProvider>
      <LaunchNote check={{ ...ok, ...check }} onReset={onReset} onConfirm={onConfirm} />
    </LangProvider>,
  );

describe('LaunchNote', () => {
  it('a road-side suggestion in sight has no warning and can be confirmed into the database', async () => {
    const onConfirm = vi.fn(async () => 'db' as const);
    note({}, onConfirm);
    expect(screen.getByText(/系統建議的投放點/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '確認投放點' }));
    expect(await screen.findByRole('status')).toHaveTextContent('已存入資料庫，下次颱風沿用');
    expect(onConfirm).toHaveBeenCalled();
  });

  it('a point confirmed before is reused as is', () => {
    note({ source: 'site' });
    expect(screen.getByText(/沿用已確認的投放點/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '確認投放點' })).not.toBeInTheDocument();
  });

  it('a moved point out of sight, in a no-fly zone and off the road is flagged and cannot be confirmed', () => {
    const onReset = vi.fn();
    note({ moved: true, reach: 2937, noFly: true, road: 120 }, undefined, onReset);
    const alerts = screen.getAllByRole('alert').map((a) => a.textContent);
    expect(alerts).toEqual(['投放點在禁航區內', '最遠的田離投放點 2937 公尺，超過 800 公尺的目視範圍', '離最近的道路 120 公尺']);
    expect(screen.getByRole('button', { name: '確認投放點' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '回到建議點' }));
    expect(onReset).toHaveBeenCalled();
  });

  it('kept in this browser when the server will not take it', async () => {
    note({}, vi.fn(async () => 'local' as const));
    fireEvent.click(screen.getByRole('button', { name: '確認投放點' }));
    expect(await screen.findByRole('status')).toHaveTextContent('已存在這台電腦');
  });
});
