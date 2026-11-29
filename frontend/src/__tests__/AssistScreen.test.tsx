import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AssistScreen } from '../screens/AssistScreen';
import * as tw05Api from '../api/tw05';
import type { FarmerInfo } from '../data/farmer';

/** Relief schedule (附表二) items and Yunlin announcements, trimmed to what the estimate panel reads. */
const CATALOG: tw05Api.TwAgroReliefCatalog = {
  schedule_version_id: 'MOA-RELIEF-SCHEDULE-1150629-V1',
  regulation_title: '農業天然災害救助辦法',
  min_application_area_ha: 0.01,
  statutory_loss_threshold_fraction: 0.2,
  items: [
    { item_id: 'unknown_crop', display_name: '未知作物／尚未現場勘查確認', statutory_category: '', rate_twd_per_ha: null, unit: '元／公頃', announced_in_yunlin_11510: false },
    { item_id: 'veg_6', display_name: '蔬菜（六）：蘆筍、大蒜、青蒜、洋蔥、甜椒等', statutory_category: '', rate_twd_per_ha: 95000, unit: '元／公頃', announced_in_yunlin_11510: true },
    { item_id: 'unannounced_other_crop', display_name: '其他未列入本次雲林縣公告品項（如水稻）', statutory_category: '', rate_twd_per_ha: null, unit: '元／公頃', announced_in_yunlin_11510: false },
  ],
  announcements: [
    {
      doc_id: 'MOA-1151112527F',
      disaster_event: '115年10月下旬颱風及外圍環流強風豪雨農業天然災害',
      applicable_items_text: '雲林縣全縣農產業現金救助及低利貸款品項：雜糧（一）～（三）、蔬菜（一）～（七）。',
      application_start_iso: '2026-10-27',
      application_end_iso: '2026-11-09',
      expired_as_of_reference_date: true,
      official_url: 'https://www.afa.gov.tw/cht/index.php?code=list&ids=717',
    },
    {
      doc_id: 'MOA-1151112552B',
      disaster_event: '增列洋蔥苗圃',
      applicable_items_text: '增列雲林縣全縣「洋蔥苗圃」為農業天然災害現金救助及低利貸款項目（每公頃 373,000 元，損害率達 20% 以上）。',
      application_start_iso: '2026-10-31',
      application_end_iso: '2026-11-13',
      expired_as_of_reference_date: false,
    },
  ],
};

const farmerWith = (crop: FarmerInfo['crop']): FarmerInfo => ({ cadastral: '', crop, cropOther: '' });

function renderAssist(farmer: FarmerInfo | null) {
  const noop = vi.fn();
  render(<AssistScreen selectedId="YL-CAND-01" go={noop} eventId="champi-2026-yunlin" onEvent={noop} picking={false} onChangeEvent={noop} farmer={farmer} onFarmer={noop} savedFarmers={{}} onSelect={noop} view={farmer ? 'farmer' : 'authority'} />);
}

describe('AssistScreen relief announcements (no money figures)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(tw05Api, 'fetchReliefCatalog').mockResolvedValue(CATALOG);
  });

  it('lists the current announcements with their window, status, items and a link, and no amounts', async () => {
    renderAssist(null);
    expect(await screen.findByText('115年10月下旬颱風及外圍環流強風豪雨農業天然災害')).toBeInTheDocument();
    expect(screen.getByText('已截止')).toBeInTheDocument();
    expect(screen.getByText('受理中')).toBeInTheDocument();
    expect(screen.getByText(/受理 2026-10-27 – 2026-11-09/)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '公告原文' })[0]).toHaveAttribute('href', expect.stringContaining('afa.gov.tw'));
    expect(screen.getByText(/洋蔥苗圃」為農業天然災害現金救助/)).toHaveTextContent('損害率達 20% 以上');
    expect(screen.queryByText(/373,000|NT\$|元／公頃/)).not.toBeInTheDocument();
  });

  it("says whether the farmer's crop is on the announcement", async () => {
    renderAssist(farmerWith('garlic'));
    expect(await screen.findByText('大蒜：有列入公告')).toBeInTheDocument();
    expect(screen.getByText('蔬菜（六）：蘆筍、大蒜、青蒜、洋蔥、甜椒等')).toBeInTheDocument();
  });

  it('says when a crop is not on the announcement', async () => {
    renderAssist(farmerWith('rice'));
    expect(await screen.findByText('水稻：未列入本次公告')).toBeInTheDocument();
  });

  it('says so when the announcements cannot load', async () => {
    vi.spyOn(tw05Api, 'fetchReliefCatalog').mockRejectedValue(new Error('offline'));
    renderAssist(farmerWith('garlic'));
    expect(await screen.findByText('公告資料連不上')).toBeInTheDocument();
  });

  it('has a single field: no demo / TW-05 scope switch', () => {
    renderAssist(null);
    expect(screen.queryByRole('button', { name: /TW-05/ })).not.toBeInTheDocument();
    expect(screen.queryByText('DEMO · TAIXI')).not.toBeInTheDocument();
  });
});
