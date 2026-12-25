import { useState } from 'react'
import type { ClientRow } from '../data'
import { save } from './fields'

/** Who to talk to at the client; a change goes to the Lead or an admin, like the client's status. */
export default function Contact({ client }: { client: ClientRow }) {
  const saved = { contact_name: client.contact.name ?? '', contact_role: client.contact.role ?? '', contact_email: client.contact.email ?? '' }
  const [draft, setDraft] = useState<typeof saved | null>(null)
  if (!draft) {
    const { name, role, email } = client.contact
    return (
      <span>
        {name || email ? <>Contact: {name}{role ? `, ${role}` : ''}{email && <> · <a href={`mailto:${email}`}>{email}</a></>}</> : 'No contact yet.'}
        {' '}<button className="linkish" aria-label={name || email ? 'Edit the contact' : 'Add a contact'} onClick={() => setDraft(saved)}>{name || email ? 'Edit' : 'Add one'}</button>
      </span>
    )
  }
  const field = (key: keyof typeof saved, label: string, type = 'text', maxLength = 80) => (
    <input type={type} aria-label={label} placeholder={label} maxLength={maxLength} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
  )
  return (
    <form className="contact-edit" aria-label="Contact" onSubmit={(e) => {
      e.preventDefault()
      const fields = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v.trim() || null] as const).filter(([k, v]) => (v ?? '') !== saved[k as keyof typeof saved]))
      setDraft(null)
      if (Object.keys(fields).length) {
        const now = Object.values(draft).map((v) => v.trim()).filter(Boolean).join(', ')
        void save({ target: 'client', action: 'update', targetId: client.id, fields, summary: now ? `Contact: ${now}`.slice(0, 300) : 'No contact' })
      }
    }}>
      {field('contact_name', 'Name')}{field('contact_role', 'Role')}{field('contact_email', 'Email', 'email', 120)}
      <button className="mini approve" type="submit">Save</button>
      <button className="mini ghost" type="button" onClick={() => setDraft(null)}>Cancel</button>
    </form>
  )
}
