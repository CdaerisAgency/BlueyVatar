import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Wordmark from '../components/Wordmark'

describe('Wordmark', () => {
  it('shows BlueyVa’tar and names it BlueyVatar for assistive technology', () => {
    const html = renderToStaticMarkup(createElement(Wordmark))
    expect(html).toContain('aria-label="BlueyVatar"')
    expect(html).toContain('<span aria-hidden="true">BlueyVa’tar</span>')
  })
})
