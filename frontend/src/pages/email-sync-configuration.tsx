import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Mail, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PageHeader } from '@/components/page-header'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { accounts, emailSyncRules, googleAuth } from '@/lib/api'
import { extractApiError } from '@/lib/api-errors'
import type { EmailSyncRule } from '@/types'

type RuleForm = Pick<EmailSyncRule, 'account_id' | 'sender' | 'subject'>

const emptyForm: RuleForm = { account_id: '', sender: '', subject: '' }

export default function EmailSyncConfigurationPage() {
  const queryClient = useQueryClient()
  const [form, setForm] = useState<RuleForm>(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [googleAuthUrl, setGoogleAuthUrl] = useState('')
  const [googleAuthenticated, setGoogleAuthenticated] = useState(false)
  const authPopup = useRef<Window | null>(null)

  const { data: rules = [], isLoading: rulesLoading } = useQuery({
    queryKey: ['email-sync-rules'],
    queryFn: emailSyncRules.list,
  })
  const { data: accountList = [] } = useQuery({ queryKey: ['accounts'], queryFn: () => accounts.list() })

  const refreshGoogleAuth = async () => {
    const result = await googleAuth.validateAuth()
    setGoogleAuthenticated(result.isAuth)
    setGoogleAuthUrl(result.isAuth ? '' : result.redirect_uri?.trim() ?? '')
  }

  useEffect(() => {
    refreshGoogleAuth().catch((error) => toast.error(extractApiError(error)))
  }, [])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== authPopup.current) return
      const message = event.data as { type?: string; message?: string } | null
      if (message?.type === 'google-auth-success') {
        authPopup.current = null
        refreshGoogleAuth().catch((error) => toast.error(extractApiError(error)))
      } else if (message?.type === 'google-auth-error') {
        toast.error(message.message || 'Google authentication failed')
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  const saveMutation = useMutation({
    mutationFn: (data: RuleForm) => editingId ? emailSyncRules.update(editingId, data) : emailSyncRules.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['email-sync-rules'] })
      setForm(emptyForm)
      setEditingId(null)
      toast.success(editingId ? 'Email sync rule updated' : 'Email sync rule created')
    },
    onError: (error) => toast.error(extractApiError(error)),
  })
  const deleteMutation = useMutation({
    mutationFn: (id: string) => emailSyncRules.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['email-sync-rules'] })
      toast.success('Email sync rule deleted')
    },
    onError: (error) => toast.error(extractApiError(error)),
  })

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!form.account_id || !form.sender.trim() || !form.subject.trim()) {
      toast.error('Select an account and enter a sender and subject')
      return
    }
    saveMutation.mutate({ ...form, sender: form.sender.trim(), subject: form.subject.trim() })
  }
  const editRule = (rule: EmailSyncRule) => {
    setEditingId(rule.id)
    setForm({ account_id: rule.account_id, sender: rule.sender, subject: rule.subject })
  }
  const accountName = (id: string) => accountList.find((account) => account.id === id)?.display_name
    || accountList.find((account) => account.id === id)?.name || 'Unknown account'

  const openGoogleAuth = () => {
    if (!googleAuthUrl) return
    const popup = window.open(googleAuthUrl, 'google-auth', 'width=500,height=600')
    if (!popup) {
      toast.error('Allow pop-ups to sign in with Google.')
      return
    }
    authPopup.current = popup
  }

  return (
    <div className="space-y-8 max-w-4xl">
      <PageHeader
        section="Email Sync Configuration"
        title="Email Sync Configuration"
      />

      <section className="rounded-lg border bg-card p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-semibold">Gmail connection</h2>
          <p className="text-sm text-muted-foreground">
            {googleAuthenticated ? 'Gmail is connected.' : 'Connect Gmail before synchronizing transaction emails.'}
          </p>
        </div>
        {!googleAuthenticated && (
          <Button onClick={openGoogleAuth} disabled={!googleAuthUrl}>
            <Mail className="mr-2 h-4 w-4" /> Authenticate Gmail
          </Button>
        )}
      </section>

      <section className="rounded-lg border bg-card p-5 space-y-5">
        <div>
          <h2 className="font-semibold">Transaction Sync Rules</h2>
          <p className="text-sm text-muted-foreground">Match a sender and subject, then save the transaction in the selected account.</p>
        </div>
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-3">
          <div className="space-y-2">
            <Label>Account</Label>
            <Select value={form.account_id} onValueChange={(account_id) => setForm((current) => ({ ...current, account_id }))}>
              <SelectTrigger><SelectValue placeholder="Select an account" /></SelectTrigger>
              <SelectContent>
                {accountList.map((account) => <SelectItem key={account.id} value={account.id}>{account.display_name || account.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2"><Label>Sender</Label><Input value={form.sender} onChange={(event) => setForm((current) => ({ ...current, sender: event.target.value }))} placeholder="alerts@bank.com" /></div>
          <div className="space-y-2"><Label>Subject</Label><Input value={form.subject} onChange={(event) => setForm((current) => ({ ...current, subject: event.target.value }))} placeholder="Transaction notification" /></div>
          <div className="md:col-span-3 flex gap-2">
            <Button type="submit" disabled={saveMutation.isPending}><Plus className="mr-2 h-4 w-4" />{editingId ? 'Save changes' : 'Add rule'}</Button>
            {editingId && <Button type="button" variant="outline" onClick={() => { setEditingId(null); setForm(emptyForm) }}>Cancel</Button>}
          </div>
        </form>

        <div className="divide-y rounded-md border">
          {rulesLoading ? <p className="p-4 text-sm text-muted-foreground">Loading rules…</p> : rules.length === 0 ? <p className="p-4 text-sm text-muted-foreground">No transaction sync rules yet.</p> : rules.map((rule) => (
            <div key={rule.id} className="flex items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium truncate">{rule.subject}</p>
                <p className="text-sm text-muted-foreground truncate">{rule.sender} · {accountName(rule.account_id)}</p>
              </div>
              <Button variant="ghost" size="icon" aria-label="Edit rule" onClick={() => editRule(rule)}><Pencil className="h-4 w-4" /></Button>
              <Button variant="ghost" size="icon" aria-label="Delete rule" disabled={deleteMutation.isPending} onClick={() => { if (confirm(`Delete the rule for ${rule.subject}?`)) deleteMutation.mutate(rule.id) }}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
