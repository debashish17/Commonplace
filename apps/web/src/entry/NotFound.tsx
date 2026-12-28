import { useEffect } from 'react'
import Pal from '../pals/Pal'
import { link } from './route'
import Site from './Site'

/** An address that is no page (2026-12-28; it used to quietly show the front page): the pals melt down, and the ways on. */
export default function NotFound() {
  useEffect(() => {
    // the server answers every address with the page, so tell search engines this one is not one
    const robots = Object.assign(document.createElement('meta'), { name: 'robots', content: 'noindex' })
    document.head.append(robots)
    return () => robots.remove()
  }, [])
  return (
    <Site title="No such page · Commonplace" className="doc not-found">
      <Pal size={120} play="meltdown" className="not-found-pal" />
      <h1>There is no page here</h1>
      <p>The address may be mistyped, or the page has moved. Everything else is where it was.</p>
      <p className="not-found-ways"><a className="btn-dark" {...link('/')}>Go to the front page</a> <a className="btn-plain" {...link('/demo')}>Try the demo</a></p>
    </Site>
  )
}
