import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { axe } from 'jest-axe';
import Login from './Login';
import { ThemeProvider } from '../context/ThemeContext';

const auth = { session: null, loading: false, loginWithEmail: vi.fn(), signInWithGoogle: vi.fn(), demoLogin: vi.fn(), loginWithPassword: vi.fn() };
vi.mock('../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../services/auth.service', () => ({
  getAuthConfig: vi.fn().mockResolvedValue({ googleClientId: '', demoLogin: true, legacyPasswordLogin: false }),
  getDemoAccounts: vi.fn().mockResolvedValue({ accounts: [] }),
}));

const renderLogin = () => render(<ThemeProvider><MemoryRouter><Login /></MemoryRouter></ThemeProvider>);

describe('Login', () => {
  beforeEach(() => { auth.loading = false; auth.session = null; auth.loginWithEmail.mockReset(); });

  it('keeps extra sign-in methods tucked away and passes axe', async () => {
    const { container } = renderLogin();
    expect(await screen.findByText('Other ways to sign in')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows a wrong password next to the form and empties the password', async () => {
    auth.loginWithEmail.mockRejectedValue({ response: { data: { error: 'Email or password is incorrect.' } } });
    renderLogin();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Email'), 'amina@x.test');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Email or password is incorrect.')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Password')).toHaveFocus();
    expect(screen.getByLabelText('Email')).toHaveValue('amina@x.test');
  });

  it('shows a spinner, not the form, while the session is being checked', () => {
    auth.loading = true;
    renderLogin();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Signing you in');
  });
});
