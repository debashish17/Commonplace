import { useEffect, useState } from 'react'
import { connectorReturnAllowed, inDemoCopy } from '@office/shared'
import Door from '../entry/Door'
import { link } from '../entry/route'
import SignInScreen from './SignInScreen'
import { supabase, useAuth } from './store'

type Asked = { id: string; app: string; office: boolean }
type Step = { at: 'loading' } | { at: 'ask'; asked: Asked } | { at: 'refused'; why: string } | { at: 'going'; to: string }

/**
 * M12: "/oauth/consent", where Supabase's OAuth server sends somebody whose Claude or ChatGPT asks
 * to use Commonplace as them (QUESTIONNAIRE Q60). They sign in first if they are not, see what
 * the app may do, and allow it or not. Only the connectors this was made for are offered.
 */
export default function Consent() {
  const phase = useAuth((s) => s.phase)
  const me = useAuth((s) => s.me)
  const [step, setStep] = useState<Step>({ at: 'loading' })
  const id = new URLSearchParams(window.location.search).get('authorization_id')

  useEffect(() => {
    if (phase !== 'signedIn' || !supabase || !id || !me) return
    let gone = false
    void (async () => {
      const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id)
      if (gone) return
      if (error || !data) return setStep({ at: 'refused', why: 'This request has expired or was already answered. Start connecting again from the app.' })
      // Allowed before: Supabase sends them straight back.
      if (!('authorization_id' in data)) return setStep({ at: 'going', to: data.redirect_url })
      if (!connectorReturnAllowed(data.redirect_uri, import.meta.env.DEV)) {
        await supabase.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true })
        return setStep({ at: 'refused', why: `Commonplace works with Claude and ChatGPT. "${data.client.name}" is not one of them, so it was refused.` })
      }
      if (me.role === 'guest') return setStep({ at: 'refused', why: 'Guests do not connect apps to Commonplace. Ask the team you work with.' })
      if (inDemoCopy(me.email)) return setStep({ at: 'refused', why: 'The demo office takes no connectors. Your own office can, once an admin turns them on.' })
      const { data: settings } = await supabase.from('office_settings').select('connectors').maybeSingle()
      setStep({ at: 'ask', asked: { id, app: data.client.name || 'An app', office: Boolean(settings?.connectors) } })
    })()
    return () => { gone = true }
  }, [phase, id, me])

  useEffect(() => {
    if (step.at === 'going') window.location.assign(step.to)
  }, [step])

  if (!id) return <Door place="entrance" title="Connect an app"><h1>Nothing to connect</h1><p>This page opens when Claude or ChatGPT asks to connect to Commonplace.</p><p><a {...link('/office')}>Go to the office</a></p></Door>
  if (phase !== 'signedIn') return <SignInScreen />

  const answer = async (allow: boolean) => {
    if (step.at !== 'ask' || !supabase) return
    setStep({ at: 'loading' })
    const done = allow ? await supabase.auth.oauth.approveAuthorization(step.asked.id, { skipBrowserRedirect: true }) : await supabase.auth.oauth.denyAuthorization(step.asked.id, { skipBrowserRedirect: true })
    if (done.data?.redirect_url) setStep({ at: 'going', to: done.data.redirect_url })
    else setStep({ at: 'refused', why: 'That did not go through. Start connecting again from the app.' })
  }

  return (
    <Door place="entrance" title="Connect an app">
      {step.at === 'ask' ? (
        <div className="consent">
          <h1>Connect {step.asked.app} to Commonplace?</h1>
          <p>{step.asked.app} will work as you, {me?.name}, and see only what you see.</p>
          <ul>
            <li>Read your clients, records, meeting notes and transcripts, documents and the company brain</li>
            <li>Follow a business meeting you are in, while it runs</li>
            <li>Propose changes, and approve everyday ones you may approve</li>
            <li>Write in the office chat as you, marked “via {step.asked.app}”</li>
          </ul>
          <p className="small">It cannot approve important changes, act as an admin or join a call. What it reads goes to {step.asked.app}, under your account there. You can disconnect it at any time, in {step.asked.app}.</p>
          {!step.asked.office && <p><strong>Connectors are off for your office.</strong> It will work once an admin turns them on, under Admin, Office.</p>}
          <div className="entry-go">
            <button className="btn-dark" onClick={() => void answer(true)}>Allow</button>
            <button className="btn-plain" onClick={() => void answer(false)}>Deny</button>
          </div>
        </div>
      ) : step.at === 'refused' ? (
        <><h1>Not connected</h1><p role="alert">{step.why}</p><p><a {...link('/office')}>Go to the office</a></p></>
      ) : (
        <p className="mut" role="status">{step.at === 'going' ? 'Taking you back…' : 'One moment…'}</p>
      )}
    </Door>
  )
}
