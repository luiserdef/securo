import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Mail, Pencil, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PageHeader } from '@/components/page-header'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useWorkspace } from '@/contexts/workspace-context'
import { accounts, emailSyncRules, googleAuth } from '@/lib/api'
import { extractApiError } from '@/lib/api-errors'
import type { EmailSyncRule } from '@/types'

type RuleForm = Pick<EmailSyncRule, 'account_id' | 'sender' | 'subject'>

const emptyForm: RuleForm = { account_id: '', sender: '', subject: '' }

export default function EmailSyncConfigurationPage() {
  const { current } = useWorkspace()

  // Keying by workspace drops the form and editing state when the workspace
  // changes: those rule ids belong to the previous workspace and a PATCH
  // against them would 404.
  return <EmailSyncConfigurationView key={current?.id ?? 'no-workspace'} />
}

function EmailSyncConfigurationView() {
  const { t, i18n } = useTranslation()
  const { canWrite } = useWorkspace()
  const queryClient = useQueryClient()
  const [form, setForm] = useState<RuleForm>(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [ruleToDelete, setRuleToDelete] = useState<EmailSyncRule | null>(null)
  const authPopup = useRef<Window | null>(null)

  const rulesQuery = useQuery({
    queryKey: ['email-sync-rules'],
    queryFn: emailSyncRules.list,
  })
  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: () => accounts.list(),
  })
  const googleAuthQuery = useQuery({
    queryKey: ['google-auth'],
    queryFn: googleAuth.validateAuth,
    // The status check is a writable endpoint on the API, so a viewer must
    // not call it. The read-only banner explains why the section is hidden.
    enabled: canWrite,
  })

  const rules = rulesQuery.data ?? []
  const accountList = accountsQuery.data ?? []
  const accountsById = useMemo(
    () =>
      new Map(
        (accountsQuery.data ?? []).map((account) => [account.id, account.display_name || account.name]),
      ),
    [accountsQuery.data],
  )
  const googleAuthenticated = googleAuthQuery.data?.isAuth ?? false
  const googleAuthUrl = googleAuthenticated ? '' : googleAuthQuery.data?.redirect_uri?.trim() ?? ''

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== authPopup.current) return
      const message = event.data as { type?: string; message?: string } | null
      if (message?.type === 'google-auth-success') {
        authPopup.current = null
        void queryClient.invalidateQueries({ queryKey: ['google-auth'] })
      } else if (message?.type === 'google-auth-error') {
        authPopup.current = null
        toast.error(message.message || t('emailSync.gmail.failed'))
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [queryClient, t])

  const saveMutation = useMutation({
    mutationFn: ({ id, data }: { id: string | null; data: RuleForm }) =>
      id ? emailSyncRules.update(id, data) : emailSyncRules.create(data),
    onSuccess: (_rule, { id }) => {
      queryClient.invalidateQueries({ queryKey: ['email-sync-rules'] })
      setForm(emptyForm)
      setEditingId(null)
      toast.success(id ? t('emailSync.rules.updated') : t('emailSync.rules.created'))
    },
    onError: (error) => toast.error(extractApiError(error)),
  })
  const deleteMutation = useMutation({
    mutationFn: (id: string) => emailSyncRules.delete(id),
    onSuccess: (_result, id) => {
      queryClient.invalidateQueries({ queryKey: ['email-sync-rules'] })
      setRuleToDelete(null)
      // Deleting the rule being edited must not leave a form pointing at a
      // row that no longer exists.
      if (editingId === id) {
        setEditingId(null)
        setForm(emptyForm)
        setFormError(null)
      }
      toast.success(t('emailSync.rules.deleted'))
    },
    onError: (error) => toast.error(extractApiError(error)),
  })

  const updateForm = (patch: Partial<RuleForm>) => {
    setForm((current) => ({ ...current, ...patch }))
    if (formError) setFormError(null)
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!form.account_id || !form.sender.trim() || !form.subject.trim()) {
      setFormError(t('emailSync.rules.incomplete'))
      return
    }
    setFormError(null)
    saveMutation.mutate({
      id: editingId,
      data: { ...form, sender: form.sender.trim(), subject: form.subject.trim() },
    })
  }
  const editRule = (rule: EmailSyncRule) => {
    setEditingId(rule.id)
    setForm({ account_id: rule.account_id, sender: rule.sender, subject: rule.subject })
    setFormError(null)
  }
  const cancelEdit = () => {
    setEditingId(null)
    setForm(emptyForm)
    setFormError(null)
  }
  const accountName = (id: string) => {
    const name = accountsById.get(id)
    if (name) return name
    return accountsQuery.isLoading ? '…' : t('emailSync.rules.unknownAccount')
  }
  const lastSyncDate = googleAuthQuery.data?.last_sync_date
  const lastSyncLabel = lastSyncDate
    ? t('emailSync.gmail.lastSync', {
        date: new Date(lastSyncDate).toLocaleString(i18n.language),
      })
    : t('emailSync.gmail.neverSynced')

  const openGoogleAuth = () => {
    if (!googleAuthUrl) return
    // No noopener/noreferrer: the callback page must keep window.opener so it
    // can postMessage this page when authentication finishes. Matching
    // `event.source` is what identifies that popup.
    const popup = window.open(googleAuthUrl, 'google-auth', 'width=500,height=600')
    if (!popup) {
      toast.error(t('emailSync.gmail.popupBlocked'))
      return
    }
    authPopup.current = popup
  }

  const showGoogleAuthButton =
    canWrite && !googleAuthQuery.isLoading && !googleAuthQuery.isError && !googleAuthenticated && !!googleAuthUrl

  return (
    <div className="space-y-8 max-w-4xl">
      <PageHeader section={t('emailSync.section')} title={t('emailSync.title')} />

      {!canWrite && (
        <div role="status" className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
          {t('emailSync.readOnly')}
        </div>
      )}

      {canWrite && (
        <section className="rounded-lg border bg-card p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold">{t('emailSync.gmail.title')}</h2>
            {googleAuthQuery.isLoading ? (
              <p className="text-sm text-muted-foreground">{t('emailSync.gmail.checking')}</p>
            ) : googleAuthQuery.isError ? (
              <div className="mt-1 space-y-2">
                <p className="text-sm text-destructive">{t('emailSync.errors.loadGoogleAuth')}</p>
                <Button variant="outline" size="sm" onClick={() => googleAuthQuery.refetch()}>
                  {t('common.retry')}
                </Button>
              </div>
            ) : googleAuthenticated ? (
              <div>
                <p className="text-sm text-muted-foreground">{t('emailSync.gmail.connected')}</p>
                <p className="text-xs text-muted-foreground">{lastSyncLabel}</p>
              </div>
            ) : googleAuthUrl ? (
              <p className="text-sm text-muted-foreground">{t('emailSync.gmail.disconnected')}</p>
            ) : (
              <div className="mt-1 space-y-2">
                <p className="text-sm text-destructive">{t('emailSync.gmail.unavailable')}</p>
                <Button variant="outline" size="sm" onClick={() => googleAuthQuery.refetch()}>
                  {t('common.retry')}
                </Button>
              </div>
            )}
          </div>
          {showGoogleAuthButton && (
            <Button onClick={openGoogleAuth}>
              <Mail className="mr-2 h-4 w-4" /> {t('emailSync.gmail.authenticate')}
            </Button>
          )}
        </section>
      )}

      <section className="rounded-lg border bg-card p-5 space-y-5">
        <div>
          <h2 className="font-semibold">{t('emailSync.rules.title')}</h2>
          <p className="text-sm text-muted-foreground">{t('emailSync.rules.description')}</p>
        </div>

        {accountsQuery.isError && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
          >
            <span className="text-destructive">{t('emailSync.errors.loadAccounts')}</span>
            <Button variant="outline" size="sm" className="self-start" onClick={() => accountsQuery.refetch()}>
              {t('common.retry')}
            </Button>
          </div>
        )}

        {canWrite && (
          <form onSubmit={submit} className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="email-sync-account">{t('emailSync.rules.account')}</Label>
              <Select
                value={form.account_id}
                onValueChange={(account_id) => updateForm({ account_id })}
                disabled={accountsQuery.isLoading || accountsQuery.isError}
              >
                <SelectTrigger id="email-sync-account" aria-label={t('emailSync.rules.account')}>
                  <SelectValue placeholder={t('emailSync.rules.selectAccount')} />
                </SelectTrigger>
                <SelectContent>
                  {accountList.map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      {account.display_name || account.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="email-sync-sender">{t('emailSync.rules.sender')}</Label>
              <Input
                id="email-sync-sender"
                value={form.sender}
                onChange={(event) => updateForm({ sender: event.target.value })}
                placeholder={t('emailSync.rules.senderPlaceholder')}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="email-sync-subject">{t('emailSync.rules.subject')}</Label>
              <Input
                id="email-sync-subject"
                value={form.subject}
                onChange={(event) => updateForm({ subject: event.target.value })}
                placeholder={t('emailSync.rules.subjectPlaceholder')}
              />
            </div>
            {formError && (
              <p role="alert" className="text-sm text-destructive md:col-span-3">
                {formError}
              </p>
            )}
            <div className="md:col-span-3 flex gap-2">
              <Button type="submit" disabled={saveMutation.isPending || accountsQuery.isLoading || accountsQuery.isError}>
                <Plus className="mr-2 h-4 w-4" />
                {editingId ? t('emailSync.rules.save') : t('emailSync.rules.add')}
              </Button>
              {editingId && (
                <Button type="button" variant="outline" onClick={cancelEdit}>
                  {t('common.cancel')}
                </Button>
              )}
            </div>
          </form>
        )}

        <div className="divide-y rounded-md border">
          {rulesQuery.isError ? (
            <div role="alert" className="flex flex-col gap-2 p-4 text-sm">
              <span className="text-destructive">{t('emailSync.errors.loadRules')}</span>
              <Button variant="outline" size="sm" className="self-start" onClick={() => rulesQuery.refetch()}>
                {t('common.retry')}
              </Button>
            </div>
          ) : rulesQuery.isLoading ? (
            <p className="p-4 text-sm text-muted-foreground">{t('emailSync.rules.loading')}</p>
          ) : rules.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t('emailSync.rules.empty')}</p>
          ) : (
            rules.map((rule) => (
              <div key={rule.id} className="flex items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="font-medium truncate">{rule.subject}</p>
                  <p className="text-sm text-muted-foreground truncate">
                    {rule.sender} · {accountName(rule.account_id)}
                  </p>
                </div>
                {canWrite && (
                  <>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('emailSync.rules.edit')}
                      onClick={() => editRule(rule)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('emailSync.rules.delete')}
                      onClick={() => setRuleToDelete(rule)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      <Dialog
        open={ruleToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setRuleToDelete(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('emailSync.rules.deleteTitle')}</DialogTitle>
            <DialogDescription>
              {t('emailSync.rules.deleteDescription', { subject: ruleToDelete?.subject ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRuleToDelete(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (ruleToDelete) deleteMutation.mutate(ruleToDelete.id)
              }}
            >
              {t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
