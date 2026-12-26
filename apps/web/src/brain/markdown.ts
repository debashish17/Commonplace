import { dayIn } from '@office/shared'
import type { BrainLine, BrainPage } from '../access/data'

/**
 * A page of the brain as a Markdown file, the way Obsidian keeps them: properties on top, the title, a
 * line for each fact, [[links]] to other pages. The page you read is this text, rendered (Written.tsx).
 */
const LINK = /\[\[([^[\]]{1,120})\]\]/g

/** Plain text, kept from being read as Markdown. */
const plain = (text: string) => text.replace(/[\\`*[\]]|<(?=[a-z/!?])|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|&(?=#?\w+;)/giu, '\\$&')

/** One line. The office writes plain text; what a person writes is Markdown already. */
export function lineMarkdown({ text, author }: Pick<BrainLine, 'text' | 'author'>): string {
  const flat = text.trim().replace(/\s+/g, ' ')
  const body = author === 'person' ? flat : flat.split(/(\[\[[^[\]]{1,120}\]\])/).map((part, i) => (i % 2 ? part : plain(part))).join('')
  // A fact is a line, never a heading, a list, a quote or a rule of its own.
  return body.replace(/^(?:#{1,6}(?=\s|$)|[-+*](?=\s|$)|-(?=[-\s]*$)|>|~{3}|`{3}|\[(?=[^\]]*\]:))/, '\\$&').replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
}

/** What an address in the rendered page begins with when it means another page. */
export const TO_PAGE = '#page:'

/** The same Markdown with [[links]] as ordinary ones, for a renderer that does not know them. */
export function withLinks(markdown: string): string {
  return markdown.replace(LINK, (_, title: string) => {
    const address = encodeURIComponent(title.trim()).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))
    return `[${plain(title.trim())}](${TO_PAGE}${address})`
  })
}

/** The whole file; `sourceOf` says where a line comes from. */
export function pageMarkdown(page: BrainPage, lines: readonly BrainLine[], sourceOf: (line: BrainLine) => string): string {
  return [
    '---', `kind: ${page.kind}`, `updated: ${dayIn(Intl.DateTimeFormat().resolvedOptions().timeZone, new Date(page.updatedAt))}`, '---', '',
    `# ${plain(page.title)}`, '',
    ...lines.map((l) => `- ${lineMarkdown(l)} *(${plain(sourceOf(l))})*`), '',
  ].join('\n')
}

/** A name every computer accepts, and that Obsidian can link to. */
export const fileName = (title: string): string => `${title.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Page'}.md`
