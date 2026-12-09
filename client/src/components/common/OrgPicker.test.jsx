import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'jest-axe';
import OrgPicker from './OrgPicker';

const ORGS = [
  { name: 'United States International University', slug: 'usiu-africa', profile: 'UNIVERSITY' },
  { name: 'USIU Staff Shuttle', slug: 'usiu-staff', profile: 'COMPANY' },
];

function Example({ search }) {
  const [org, setOrg] = useState(null);
  return <OrgPicker id="org" label="Your organisation" search={search} value={org} onChange={setOrg} />;
}

describe('OrgPicker', () => {
  it('searches after 3 letters and lets you choose with the keyboard', async () => {
    const search = vi.fn().mockResolvedValue(ORGS);
    const { container } = render(<Example search={search} />);
    const user = userEvent.setup();
    const box = screen.getByRole('combobox', { name: 'Your organisation' });
    await user.type(box, 'us');
    expect(search).not.toHaveBeenCalled();
    await user.type(box, 'i');
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    expect(search).toHaveBeenCalledWith('usi');
    expect(await axe(container)).toHaveNoViolations();

    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByText('USIU Staff Shuttle')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Change organisation/ }));
    expect(screen.getByRole('combobox')).toHaveValue('');
  });

  it('says when nothing matches', async () => {
    render(<Example search={vi.fn().mockResolvedValue([])} />);
    await userEvent.setup().type(screen.getByRole('combobox'), 'zzz');
    expect(await screen.findByText(/No organisation matches “zzz”/)).toBeInTheDocument();
  });
});

describe('OrgPicker limits', () => {
  it('explains when searching too fast', async () => {
    render(<Example search={vi.fn().mockRejectedValue({ response: { status: 429 } })} />);
    await userEvent.setup().type(screen.getByRole('combobox'), 'abc');
    expect(await screen.findByText(/Too many searches/)).toBeInTheDocument();
  });
});
