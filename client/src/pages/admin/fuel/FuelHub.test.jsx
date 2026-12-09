import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import FuelHub from './FuelHub';

// The tab pages load data; only the navigation is under test here.
vi.mock('./FuelOverview', () => ({ default: () => <p>overview page</p> }));
vi.mock('./FuelRecords', () => ({ default: () => <p>records page</p> }));
vi.mock('./FuelCards', () => ({ default: () => <p>cards page</p> }));
vi.mock('./FuelInsights', () => ({ default: () => <p>insights page</p> }));

let path = '';
function Where() {
  path = useLocation().pathname;
  return null;
}

// Mounted like the staff area: /admin/* then fuel/* (two splat routes).
function renderAt(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Where />
      <Routes>
        <Route path="/admin/*" element={<Routes><Route path="fuel/*" element={<FuelHub />} /></Routes>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('FuelHub tabs', () => {
  it('opens on the overview', () => {
    renderAt('/admin/fuel');
    expect(path).toBe('/admin/fuel/overview');
    expect(screen.getByText('overview page')).toBeInTheDocument();
  });

  it('keeps the URL at /admin/fuel/<tab> however often the tabs are used', async () => {
    renderAt('/admin/fuel/records');
    const user = userEvent.setup();
    for (const [name, slug] of [['Fuel cards', 'cards'], ['Insights', 'insights'], ['Records', 'records'], ['Fuel cards', 'cards'], ['Overview', 'overview']]) {
      await user.click(screen.getByRole('link', { name }));
      expect(path).toBe(`/admin/fuel/${slug}`);
      expect(screen.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
      expect(screen.getByText(`${slug} page`)).toBeInTheDocument();
    }
  });

  it('sends an unknown sub-path back to the overview', () => {
    renderAt('/admin/fuel/records/cards/records');
    expect(path).toBe('/admin/fuel/overview');
  });
});
