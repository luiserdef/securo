import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'

import EmailSyncConfigurationPage from '@/pages/email-sync-configuration'
import { i18n, renderWithProviders, t } from '@/test/utils'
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

const workspace = vi.hoisted(() => ({ canWrite: true }))

vi.mock('@/lib/api', () => api)
vi.mock('sonner', () => ({ toast }))
vi.mock('@/contexts/workspace-context', () => ({
  useWorkspace: () => ({
    current: { id: 'workspace-1' },
    canWrite: workspace.canWrite,
  }),
}))

const accountFixtures = [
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

function googleAuthResponse(
  overrides: Partial<{ isAuth: boolean; redirect_uri: string; last_sync_date: string | null }> = {},
) {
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

async function fillCreateForm(user: ReturnType<typeof renderWithProviders>['user']) {
  await user.click(screen.getByRole('combobox', { name: t('emailSync.rules.account') }))
  await user.click(await screen.findByRole('option', { name: 'Main Checking' }))
  await user.type(screen.getByLabelText(t('emailSync.rules.sender')), 'alerts@bank.com')
  await user.type(screen.getByLabelText(t('emailSync.rules.subject')), 'Transaction notification')
}

beforeEach(() => {
  vi.clearAllMocks()
  workspace.canWrite = true
  api.emailSyncRules.list.mockResolvedValue([])
  api.accounts.list.mockResolvedValue(accountFixtures)
  api.googleAuth.validateAuth.mockResolvedValue(googleAuthResponse())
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

    expect(await screen.findByText(t('emailSync.rules.empty'))).toBeInTheDocument()
  })

  it('does not submit an incomplete rule and explains why', async () => {
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)

    await user.click(screen.getByRole('button', { name: t('emailSync.rules.add') }))

    expect(api.emailSyncRules.create).not.toHaveBeenCalled()
    expect(await screen.findByRole('alert')).toHaveTextContent(t('emailSync.rules.incomplete'))
  })

  it('creates a trimmed rule and refreshes the list', async () => {
    api.emailSyncRules.create.mockResolvedValue(
      rule({ id: 'new-rule', sender: 'sender@bank.com', subject: 'New rule' }),
    )
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)
    await screen.findByText(t('emailSync.rules.empty'))

    await user.click(screen.getByRole('combobox', { name: t('emailSync.rules.account') }))
    await user.click(await screen.findByRole('option', { name: 'Main Checking' }))
    await user.type(screen.getByLabelText(t('emailSync.rules.sender')), '  sender@bank.com  ')
    await user.type(screen.getByLabelText(t('emailSync.rules.subject')), '  New rule  ')
    await user.click(screen.getByRole('button', { name: t('emailSync.rules.add') }))

    await waitFor(() =>
      expect(api.emailSyncRules.create).toHaveBeenCalledWith({
        account_id: 'acc-1',
        sender: 'sender@bank.com',
        subject: 'New rule',
      }),
    )
    await waitFor(() => expect(api.emailSyncRules.list).toHaveBeenCalledTimes(2))
    expect(toast.success).toHaveBeenCalledWith(t('emailSync.rules.created'))
  })

  it('edits a rule and resets the form on success', async () => {
    api.emailSyncRules.list.mockResolvedValue([rule()])
    api.emailSyncRules.update.mockResolvedValue(rule({ subject: 'Updated subject' }))
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)
    await screen.findByText('Transaction notification')

    await user.click(screen.getByRole('button', { name: t('emailSync.rules.edit') }))
    expect(screen.getByLabelText(t('emailSync.rules.sender'))).toHaveValue('alerts@bank.com')
    expect(screen.getByLabelText(t('emailSync.rules.subject'))).toHaveValue('Transaction notification')

    const subject = screen.getByLabelText(t('emailSync.rules.subject'))
    await user.clear(subject)
    await user.type(subject, ' Updated subject ')
    await user.click(screen.getByRole('button', { name: t('emailSync.rules.save') }))

    await waitFor(() =>
      expect(api.emailSyncRules.update).toHaveBeenCalledWith('rule-1', {
        account_id: 'acc-1',
        sender: 'alerts@bank.com',
        subject: 'Updated subject',
      }),
    )
    expect(await screen.findByRole('button', { name: t('emailSync.rules.add') })).toBeInTheDocument()
    expect(toast.success).toHaveBeenCalledWith(t('emailSync.rules.updated'))
  })

  it('asks for confirmation before deleting a rule', async () => {
    api.emailSyncRules.list.mockResolvedValue([rule()])
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)
    await screen.findByText('Transaction notification')

    await user.click(screen.getByRole('button', { name: t('emailSync.rules.delete') }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent(t('emailSync.rules.deleteDescription', { subject: 'Transaction notification' }))
    expect(api.emailSyncRules.delete).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: t('common.cancel') }))
    expect(api.emailSyncRules.delete).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: t('emailSync.rules.delete') }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: t('common.delete') }),
    )

    await waitFor(() => expect(api.emailSyncRules.delete).toHaveBeenCalledWith('rule-1'))
    expect(toast.success).toHaveBeenCalledWith(t('emailSync.rules.deleted'))
  })

  it('clears the edit form when the rule being edited is deleted', async () => {
    api.emailSyncRules.list.mockResolvedValue([rule()])
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)
    await screen.findByText('Transaction notification')

    await user.click(screen.getByRole('button', { name: t('emailSync.rules.edit') }))
    expect(screen.getByRole('button', { name: t('emailSync.rules.save') })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: t('emailSync.rules.delete') }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: t('common.delete') }),
    )

    expect(await screen.findByRole('button', { name: t('emailSync.rules.add') })).toBeInTheDocument()
  })

  it('shows an API error when saving fails', async () => {
    api.emailSyncRules.create.mockRejectedValue({
      response: { data: { detail: 'An identical email sync rule already exists' } },
    })
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)
    await screen.findByText(t('emailSync.rules.empty'))

    await fillCreateForm(user)
    await user.click(screen.getByRole('button', { name: t('emailSync.rules.add') }))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('An identical email sync rule already exists'),
    )
  })

  it('shows a retry action when rules fail to load', async () => {
    api.emailSyncRules.list.mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce([rule()])
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)

    expect(await screen.findByText(t('emailSync.errors.loadRules'))).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: t('common.retry') }))

    expect(await screen.findByText('Transaction notification')).toBeInTheDocument()
  })

  it('disables rule creation when accounts fail to load', async () => {
    api.accounts.list.mockRejectedValue(new Error('network down'))
    renderWithProviders(<EmailSyncConfigurationPage />)

    expect(await screen.findByText(t('emailSync.errors.loadAccounts'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: t('emailSync.rules.add') })).toBeDisabled()
  })

  it('renders read-only and hides write controls for viewers', async () => {
    workspace.canWrite = false
    api.emailSyncRules.list.mockResolvedValue([rule()])

    renderWithProviders(<EmailSyncConfigurationPage />)

    expect(await screen.findByText(t('emailSync.readOnly'))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t('emailSync.rules.add') })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t('emailSync.rules.edit') })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t('emailSync.rules.delete') })).not.toBeInTheDocument()
    expect(api.googleAuth.validateAuth).not.toHaveBeenCalled()
  })
})

describe('EmailSyncConfigurationPage Google connection', () => {
  it('shows the connected state and the last sync date when Gmail is authenticated', async () => {
    const lastSync = '2026-11-01T12:00:00Z'
    api.googleAuth.validateAuth.mockResolvedValue(
      googleAuthResponse({ isAuth: true, redirect_uri: '', last_sync_date: lastSync }),
    )

    renderWithProviders(<EmailSyncConfigurationPage />)

    expect(await screen.findByText(t('emailSync.gmail.connected'))).toBeInTheDocument()
    expect(
      screen.getByText(
        t('emailSync.gmail.lastSync', {
          date: new Date(lastSync).toLocaleString(i18n.language),
        }),
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t('emailSync.gmail.authenticate') })).not.toBeInTheDocument()
  })

  it('opens the Google auth popup with the redirect URL', async () => {
    const popup = { location: { href: '' } } as unknown as Window
    const open = vi.spyOn(window, 'open').mockReturnValue(popup)
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)

    const button = await screen.findByRole('button', { name: t('emailSync.gmail.authenticate') })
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

    const button = await screen.findByRole('button', { name: t('emailSync.gmail.authenticate') })
    await user.click(button)

    await act(async () => {
      dispatchGoogleMessage(popup, { type: 'google-auth-success' })
    })

    expect(await screen.findByText(t('emailSync.gmail.connected'))).toBeInTheDocument()
    expect(api.googleAuth.validateAuth).toHaveBeenCalledTimes(2)
  })

  it('shows the error message sent by the popup', async () => {
    const popup = { location: { href: '' } } as unknown as Window
    vi.spyOn(window, 'open').mockReturnValue(popup)
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)

    const button = await screen.findByRole('button', { name: t('emailSync.gmail.authenticate') })
    await user.click(button)

    await act(async () => {
      dispatchGoogleMessage(popup, { type: 'google-auth-error', message: 'Access denied' })
    })

    expect(toast.error).toHaveBeenCalledWith('Access denied')
  })

  it('shows an error with retry when the connection check fails', async () => {
    api.googleAuth.validateAuth
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(googleAuthResponse())
    const { user } = renderWithProviders(<EmailSyncConfigurationPage />)

    expect(await screen.findByText(t('emailSync.errors.loadGoogleAuth'))).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: t('common.retry') }))

    expect(await screen.findByRole('button', { name: t('emailSync.gmail.authenticate') })).toBeEnabled()
  })

  it('explains when Google sign-in is unavailable and offers a retry', async () => {
    api.googleAuth.validateAuth.mockResolvedValue(googleAuthResponse({ redirect_uri: '' }))

    renderWithProviders(<EmailSyncConfigurationPage />)

    expect(await screen.findByText(t('emailSync.gmail.unavailable'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: t('common.retry') })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t('emailSync.gmail.authenticate') })).not.toBeInTheDocument()
  })
})
