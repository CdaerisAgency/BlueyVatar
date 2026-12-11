import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import NavAccount from '../components/NavAccount'
import FooterLinks from '../components/FooterLinks'

// #424: the server render (the HTML a signed-in person gets first) must not contain a Sign in link.
describe('header and footer server render', () => {
  it('NavAccount renders a non-interactive placeholder, not Sign in', () => {
    const html = renderToString(createElement(NavAccount))
    expect(html).not.toContain('Sign in')
    expect(html).not.toContain('<a')
    expect(html).not.toContain('<button')
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('data-viewer="unknown"')
    // The same 44 px height and Sign in pill width in every state, so the swap does not move the header.
    expect(html).toContain('min-h-11')
    expect(html).toContain('min-w-26')
  })

  it('FooterLinks leaves out Sign in until the state is known', () => {
    const html = renderToString(createElement(FooterLinks))
    expect(html).not.toContain('Sign in')
    expect(html).not.toContain('href="/login"')
  })
})
