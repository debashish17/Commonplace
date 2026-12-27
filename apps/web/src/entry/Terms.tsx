import { link } from './route'
import Site from './Site'

const MAIL = 'hello@dibyadebashish.com'

/** The terms of using Commonplace in early access, plainly (2026-12-28). */
const PARTS: { id: string; title: string; items: { what: string; how: string }[] }[] = [
  {
    id: 'what', title: 'What this is',
    items: [
      { what: 'Early access', how: 'Commonplace is built and run by one developer, and it is free while in early access. It can change, and parts of it can stop working, without notice. Paid plans may come later; Pricing will say so before anything changes.' },
      { what: 'Who may use it', how: 'Anybody may try the demo. An office of your own is made on request, and the developer may say no, or close an office that breaks these terms.' },
      { what: 'Your account', how: 'You sign in with Google or with a link sent to your email. Keep that account safe: whoever signs in with it is you here.' },
    ],
  },
  {
    id: 'yours', title: 'Your content',
    items: [
      { what: 'It stays yours', how: 'What you and your team put into an office belongs to you. Commonplace keeps it only to run your office, as the privacy page says.' },
      { what: 'What you may not put there', how: 'Nothing unlawful, nothing you have no right to share, no malware, and nothing meant to harm or harass others. Do not try to get into offices that are not yours, or to overload the service.' },
      { what: 'Leaving', how: `Ask at ${MAIL}, and your account or your whole office is deleted. A demo copy deletes itself when it closes.` },
    ],
  },
  {
    id: 'ai', title: 'The AI',
    items: [
      { what: 'It can be wrong', how: 'Meeting notes, answers and drafts are written by an AI model. They can be mistaken or incomplete: check what matters before you act on it.' },
      { what: 'People decide', how: 'The AI can only propose changes to records; a person approves them. What you approve is your decision.' },
      { what: 'Allowances', how: 'Each office has a daily allowance of AI use. When it is used up, simpler rules answer until the next day.' },
    ],
  },
  {
    id: 'limits', title: 'No promises',
    items: [
      { what: 'As it is', how: 'Commonplace is offered as it is, without any warranty. Keep your own copy of anything you cannot afford to lose.' },
      { what: 'Liability', how: 'As far as the law allows, the developer is not liable for losses that come from using Commonplace, or from not being able to.' },
      { what: 'Changes to these terms', how: 'They may change as Commonplace does. This page says when they last did; using it after a change means you accept the new terms.' },
    ],
  },
]

/** "/terms". */
export default function Terms() {
  return (
    <Site title="Terms of service · Commonplace" className="doc">
      <header className="doc-head">
        <h1>Terms of service</h1>
        <p>The rules for using Commonplace, in plain words. By using it, you agree to them. Questions: write to <a href={`mailto:${MAIL}`}>{MAIL}</a>.</p>
      </header>
      {PARTS.map((p) => (
        <section key={p.id} className="doc-group" aria-labelledby={p.id}>
          <div className="doc-group-head"><h2 id={p.id}>{p.title}</h2></div>
          <dl className="doc-list">{p.items.map((it) => <div key={it.what}><dt>{it.what}</dt><dd>{it.how}</dd></div>)}</dl>
        </section>
      ))}
      <p className="doc-foot small">What is kept about you: <a {...link('/privacy')}>Privacy</a>. Last changed 28 December 2026.</p>
    </Site>
  )
}
