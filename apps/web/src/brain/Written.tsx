import { useMemo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import type { BrainPage } from '../access/data'
import { TO_PAGE, withLinks } from './markdown'

const INLINE = ['a', 'strong', 'em', 'code']

/** One line of a page, its Markdown rendered: [[links]] are buttons to their pages, or plain text when you can see no such page. */
export default function Written({ markdown, pages, onOpen }: { markdown: string; pages: BrainPage[]; onOpen: (id: string) => void }) {
  const components = useMemo<Components>(() => ({
    a: ({ href, children }) => {
      if (!href?.startsWith(TO_PAGE)) return <a href={href} target="_blank" rel="noreferrer">{children}</a>
      const title = decodeURIComponent(href.slice(TO_PAGE.length)).toLowerCase()
      const page = pages.find((p) => p.title.toLowerCase() === title)
      return page ? <button className="wikilink" onClick={() => onOpen(page.id)}>{children}</button> : <>{children}</>
    },
  }), [pages, onOpen])
  return <Markdown allowedElements={INLINE} unwrapDisallowed components={components}>{withLinks(markdown)}</Markdown>
}
