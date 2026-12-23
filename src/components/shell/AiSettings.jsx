import { LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { listModels, PROVIDERS } from '../../lib/ai.js'
import { Button, Dialog, Segmented } from '../ui.jsx'

const blank = (provider) => ({ provider, key: '', model: PROVIDERS[provider].defaultModel, remember: false })

function Field({ label, children }) {
  return (
    <label className="block space-y-1">
      <span className="text-[12px] font-medium text-zinc-300">{label}</span>
      {children}
    </label>
  )
}

const inputClass = 'h-8 w-full rounded-md border bg-raised px-2.5 font-mono text-[12px] text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-line-strong'

export default function AiSettings({ open, settings, onSave, onClose }) {
  const [form, setForm] = useState(() => settings ?? blank('anthropic'))
  const [models, setModels] = useState({ list: [], status: 'idle' })

  useEffect(() => {
    if (open) {
      setForm(settings ?? blank('anthropic'))
      setModels({ list: [], status: 'idle' })
    }
  }, [open, settings])

  const set = (patch) => setForm((current) => ({ ...current, ...patch }))

  async function load() {
    setModels({ list: [], status: 'loading' })
    try {
      const list = await listModels({ provider: form.provider, key: form.key.trim() })
      setModels({ list, status: list.length ? 'done' : 'error', error: list.length ? undefined : 'No models are available to this key.' })
    } catch (error) {
      setModels({ list: [], status: 'error', error: error.message })
    }
  }

  const complete = form.key.trim() && form.model.trim()
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="AI fixes"
      footer={
        <>
          {settings && (
            <Button variant="ghost" onClick={() => onSave(null)} className="!text-rose-300">
              Remove key
            </Button>
          )}
          <Button variant="ghost" onClick={onClose} className="ml-auto">
            Cancel
          </Button>
          <Button variant="primary" disabled={!complete} onClick={() => onSave({ ...form, key: form.key.trim(), model: form.model.trim() })}>
            Save
          </Button>
        </>
      }
    >
      <form className="space-y-3.5 overflow-auto p-4" onSubmit={(e) => e.preventDefault()}>
        <p className="text-[12.5px] leading-5 text-zinc-400">
          Optional. The findings and rule-based fixes work without it. With your own API key, “Generate AI fix” sends that finding, its diff hunk and the affected caller lines straight from this browser to the provider, only when you click it.
        </p>
        <Segmented label="Provider" value={form.provider} onChange={(provider) => setForm({ ...blank(provider), remember: form.remember })} items={Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label }))} />
        <Field label="API key">
          <input type="password" value={form.key} onChange={(e) => set({ key: e.target.value })} placeholder={PROVIDERS[form.provider].keyHint} autoComplete="off" spellCheck="false" className={inputClass} />
        </Field>
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field label="Model">
              <input value={form.model} onChange={(e) => set({ model: e.target.value })} list="ai-models" placeholder="Load the list, or type a model ID" autoComplete="off" spellCheck="false" className={inputClass} />
              <datalist id="ai-models">
                {models.list.map((id) => (
                  <option key={id} value={id} />
                ))}
              </datalist>
            </Field>
          </div>
          <Button onClick={load} disabled={!form.key.trim() || models.status === 'loading'} className="!h-8">
            {models.status === 'loading' && <LoaderCircle className="size-3.5 animate-spin" />}
            Load models
          </Button>
        </div>
        {models.status === 'done' && <p className="text-[11.5px] text-emerald-400">{models.list.length} models available. Pick one in the field above.</p>}
        {models.status === 'error' && (
          <p role="alert" className="text-[11.5px] text-rose-300">
            {models.error}
          </p>
        )}
        <label className="flex items-start gap-2 text-[12px] text-zinc-400">
          <input type="checkbox" checked={form.remember} onChange={(e) => set({ remember: e.target.checked })} className="mt-0.5 accent-zinc-200" />
          <span>
            Remember the key on this device. Without this it is forgotten when the tab closes. Either way it is kept in browser storage, readable by anyone who can use this browser profile.
          </span>
        </label>
      </form>
    </Dialog>
  )
}
