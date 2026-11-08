import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'

import EmailSyncConfigurationPage from '@/pages/email-sync-configuration'
import { renderWithProviders } from '@/test/utils'
import type { Account, EmailSyncRule } from '@/types'

const api = vi.hoisted(() => ({
  emailSyncRules: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  accounts: { list: vi.fn() },
  googleAuth: { validateAuth: vi.fn() },
}))

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('@/lib/api', () => api)
vi.mock('sonner', () => ({ toast }))

const accounts = [
  { id: 'acc-1', name: 'Checking', display_name: 'Main Checking' },
  { id: 'acc-2', name: 'Savings', display_name: '' },
] as unknown as Account[]

function rule(overrides: Partial<EmailSyncRule> = {}): EmailSyncRule {
  return {
    id: 'rule-1',
    user_id: 'user-1',
    workspace_id: 'workspace-1',
    account_id: 'acc-1',
    sender: 'alerts@bank.com',
    subject: 'Transaction notification',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function googleAuthResponse(overrides: Partial<{ isAuth: boolean; redirect_uri: string; last_sync_date: string | null }> = {}) {
  return {
    isAuth: false,
    redirect_uri: 'https://accounts.google.com/o/oauth2/auth',
    last_sync_date: null,
    ...overrides,
  }
}

function dispatchGoogleMessage(source: Window, data: unknown) {
  const event = new MessageEvent('message', { data })
  Object.defineProperty(event, 'source', { value: source })
  window.dispatchEvent(event)
}

beforeEach(() => {
  vi.clearAllMocks()
  api.emailSyncRules.list.mockResolvedValue([])
  api.accounts.list.mockResolvedValue(accounts)
  api.googleAuth.validateAuth.mockResolvedValue(googleAuthResponse())
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('EmailSyncConfigurationPage rules', () => {
  it('renders configured rules with their account name', async () => {
    api.emailSyncRules.list.mockResolvedValue([rule()])

    renderWithProviders(<EmailSyncConfigurationPage />)

    expect(await screen.findByText('Transaction notification')).toBeInTheDocument()
    expect(screen.getByText('alerts@bank.com · Main Checking')).toBeInTheDocument()
  })

  it('falls back to the account name when there is no display name', async () => {
    api.emailSyncRules.list.mockResolvedValue([rule({ account_id: 'acc-2' })])

    renderWithProviders(<EmailSyncConfigurationPage />)

    expect(await screen.findByText('alerts@bank.com · Savings')).toBeInTheDocument()
  })

  it('shows the empty state when there are no rules', async () => {
    renderWithProviders(<EmailSyncConfigurationPage />)

    expect(await screen.findByText('No transaction sync rules yet.')).toBeInTheDocument()
  })

  it('does not submit an incomplete rule', async () => {
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)

    await user.click(screen.getByRole('button', { name: /Add rule/i }))

    expect(api.emailSyncRules.create).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Select an account and enter a sender and subject')
  })

  it('creates a trimmed rule and refreshes the list', async () => {
    api.emailSyncRules.create.mockResolvedValue(
      rule({ id: 'new-rule', sender: 'sender@bank.com', subject: 'New rule' }),
    )
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)
    await screen.findByText('No transaction sync rules yet.')

    await user.click(screen.getByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: 'Main Checking' }))
    await user.type(screen.getByPlaceholderText('alerts@bank.com'), '  sender@bank.com  ')
    await user.type(screen.getByPlaceholderText('Transaction notification'), '  New rule  ')
    await user.click(screen.getByRole('button', { name: /Add rule/i }))

    await waitFor(() => expect(api.emailSyncRules.create).toHaveBeenCalledWith({
      account_id: 'acc-1',
      sender: 'sender@bank.com',
      subject: 'New rule',
    }))
    await waitFor(() => expect(api.emailSyncRules.list).toHaveBeenCalledTimes(2))
    expect(toast.success).toHaveBeenCalledWith('Email sync rule created')
  })

  it('edits a rule and resets the form on success', async () => {
    api.emailSyncRules.list.mockResolvedValue([rule()])
    api.emailSyncRules.update.mockResolvedValue(rule({ subject: 'Updated subject' }))
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)
    await screen.findByText('Transaction notification')

    await user.click(screen.getByRole('button', { name: 'Edit rule' }))
    expect(screen.getByPlaceholderText('alerts@bank.com')).toHaveValue('alerts@bank.com')
    expect(screen.getByPlaceholderText('Transaction notification')).toHaveValue('Transaction notification')

    const subject = screen.getByPlaceholderText('Transaction notification')
    await user.clear(subject)
    await user.type(subject, ' Updated subject ')
    await user.click(screen.getByRole('button', { name: /Save changes/i }))

    await waitFor(() => expect(api.emailSyncRules.update).toHaveBeenCalledWith('rule-1', {
      account_id: 'acc-1',
      sender: 'alerts@bank.com',
      subject: 'Updated subject',
    }))
    expect(await screen.findByRole('button', { name: /Add rule/i })).toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith('Email sync rule updated')
  })

  it('deletes a rule only after confirmation', async () => {
    api.emailSyncRules.list.mockResolvedValue([rule()])
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)
    await screen.findByText('Transaction notification')

    await user.click(screen.getByRole('button', { name: 'Delete rule' }))
    expect(api.emailSyncRules.delete).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: 'Delete rule' }))

    await waitFor(() => expect(api.emailSyncRules.delete).toHaveBeenCalledWith('rule-1'))
    expect(toast.success).toHaveBeenCalledWith('Email sync rule deleted')
  })

  it('shows an API error when saving fails', async () => {
    api.emailSyncRules.create.mockRejectedValue({
      response: { data: { detail: 'An identical email sync rule already exists' } },
    })
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)
    await screen.findByText('No transaction sync rules yet.')

    await user.click(screen.getByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: 'Main Checking' }))
    await user.type(screen.getByPlaceholderText('alerts@bank.com'), 'alerts@bank.com')
    await user.type(screen.getByPlaceholderText('Transaction notification'), 'Transaction notification')
    await user.click(screen.getByRole('button', { name: /Add rule/i }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      'An identical email sync rule already exists',
    ))
  })
})

describe('EmailSyncConfigurationPage Google connection', () => {
  it('shows the connected state when Gmail is authenticated', async () => {
    api.googleAuth.validateAuth.mockResolvedValue(googleAuthResponse({ isAuth: true, redirect_uri: '' }))

    renderWithProviders(<EmailSyncConfigurationPage />)

    expect(await screen.findByText('Gmail is connected.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Authenticate Gmail/i })).not.toBeInTheDocument()
  })

  it('opens the Google auth popup with the redirect URL', async () => {
    const popup = { location: { href: '' } } as unknown as Window
    const open = vi.spyOn(window, 'open').mockReturnValue(popup)
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)

    const button = await screen.findByRole('button', { name: /Authenticate Gmail/i })
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)

    expect(open).toHaveBeenCalledWith(
      'https://accounts.google.com/o/oauth2/auth',
      'google-auth',
      'width=500,height=600',
    )
  })

  it('refreshes the connection after a successful popup message', async () => {
    api.googleAuth.validateAuth
      .mockResolvedValueOnce(googleAuthResponse())
      .mockResolvedValueOnce(googleAuthResponse({ isAuth: true, redirect_uri: '' }))
    const popup = { location: { href: '' } } as unknown as Window
    vi.spyOn(window, 'open').mockReturnValue(popup)
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)

    const button = await screen.findByRole('button', { name: /Authenticate Gmail/i })
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)

    await act(async () => {
      dispatchGoogleMessage(popup, { type: 'google-auth-success' })
    })

    expect(await screen.findByText('Gmail is connected.')).toBeInTheDocument()
    expect(api.googleAuth.validateAuth).toHaveBeenCalledTimes(2)
  })

  it('shows the error message sent by the popup', async () => {
    const popup = { location: { href: '' } } as unknown as Window
    vi.spyOn(window, 'open').mockReturnValue(popup)
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)

    const button = await screen.findByRole('button', { name: /Authenticate Gmail/i })
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)

    await act(async () => {
      dispatchGoogleMessage(popup, { type: 'google-auth-error', message: 'Access denied' })
    })

    expect(toast.error).toHaveBeenCalledWith('Access denied')
  })

  it('shows an error when the initial validation fails', async () => {
    api.googleAuth.validateAuth.mockRejectedValue(new Error('network down'))

    renderWithProviders(<EmailSyncConfigurationPage />)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('An unexpected error occurred'))
  })
})
