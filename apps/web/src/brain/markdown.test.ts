import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { BrainLine, BrainPage } from '../access/data'
import { fileName, lineMarkdown, pageMarkdown } from './markdown'
import Written from './Written'

const page = (id: string, title: string): BrainPage => ({ id, kind: 'client', title, clientId: null, updatedAt: '2026-12-24T10:00:00Z' })
const pages = [page('1', 'Theo Grant'), page('2', 'Initech (old)'), page('3', 'R&D *core*')]
const html = (text: string, author: 'ai' | 'person') => renderToStaticMarkup(createElement(Written, { markdown: lineMarkdown({ text, author }), pages, onOpen: () => {} }))
const read = (markup: string) => markup.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')

describe('a line of a page as Markdown', () => {
  it('shows what the office wrote to the letter, whatever it looks like', () => {
    const facts = [
      'Status: at risk.', '12. Feb go-live', '2) second try', '# 1 priority', '- 4 degrees', '+ 2 people', '> 90 %', '* starred', '--- cut here ---', '---',
      'Posters 10*20*30 cm', '__init__ and snake_case_name', 'a `tick` alone', 'C:\\temp\\*.log', '[draft] plan', '[note]: later', 'if a < b then <b>bold</b>', 'AT&T &amp; R&D', '~~~ waves', '![photo](x.png)',
    ]
    for (const fact of facts) {
      expect(read(html(fact, 'ai')), fact).toBe(fact)
      expect(html(fact, 'ai'), fact).not.toMatch(/<(?!\/?code)/)
    }
  })

  it('renders what a person writes, but as one line and without pictures or pages of their own', () => {
    expect(html('Alex **prefers** a *call* on `Fridays`', 'person')).toBe('Alex <strong>prefers</strong> a <em>call</em> on <code>Fridays</code>')
    expect(read(html('12. Feb is\n\n- fine', 'person'))).toBe('12. Feb is - fine')
    expect(html('![x](https://example.com/x.png) <script>alert(1)</script>', 'person')).not.toMatch(/<(img|script)/)
    expect(html('[site](https://example.com) and [bad](javascript:alert(1))', 'person')).toMatch(/^<a href="https:\/\/example\.com" target="_blank" rel="noreferrer">site<\/a>/)
    expect(html('[bad](javascript:alert(1))', 'person')).not.toContain('javascript')
  })

  it('turns [[links]] into buttons to the pages you may see, and leaves the others as text', () => {
    expect(html('Lead: [[theo grant]].', 'ai')).toBe('Lead: <button class="wikilink">theo grant</button>.')
    expect(html('With [[Initech (old)]] and [[R&D *core*]]', 'ai')).toBe('With <button class="wikilink">Initech (old)</button> and <button class="wikilink">R&amp;D *core*</button>')
    expect(html('Ask [[Somebody Else]]', 'person')).toBe('Ask Somebody Else')
  })
})

describe('a page as a file', () => {
  const line = (text: string, author: 'ai' | 'person'): BrainLine => ({ id: text, text, author, sourceKind: 'record', sourceId: null, clientId: null, editedBy: null, editedAt: null })

  it('has its properties, its title and a line per fact with where it is from', () => {
    const file = pageMarkdown(page('1', 'Acme Co'), [line('Lead: [[Theo Grant]]', 'ai'), line('3*4 rooms', 'ai'), line('**Call** first', 'person')], (l) => (l.author === 'person' ? 'edited by Priya' : 'record'))
    expect(file).toBe(['---', 'kind: client', 'updated: 2026-12-24', '---', '', '# Acme Co', '', '- Lead: [[Theo Grant]] *(record)*', '- 3\\*4 rooms *(record)*', '- **Call** first *(edited by Priya)*', ''].join('\n'))
  })

  it('has a name any computer takes', () => {
    expect(fileName('Acme / Globex: "2027" plan?')).toBe('Acme Globex 2027 plan.md')
    expect(fileName('???')).toBe('Page.md')
  })
})
