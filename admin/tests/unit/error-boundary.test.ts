import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { render, screen } from '@testing-library/react'
import ErrorBoundary from '../../src/components/ui/ErrorBoundary'

function Broken(): never { throw new Error('boom on the bookings page') }

describe('crash screen', () => {
  it('shows instead of a blank page, with the problem for the admin', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(createElement(ErrorBoundary, { resetKey: '/bookings' }, createElement(Broken)))
    expect(screen.getByText('Something went wrong on this page')).toBeTruthy()
    expect(screen.getByText('boom on the bookings page')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Reload/ })).toBeTruthy()
    quiet.mockRestore()
  })
  it('shows the page when nothing is wrong', () => {
    render(createElement(ErrorBoundary, null, createElement('p', null, 'all good')))
    expect(screen.getByText('all good')).toBeTruthy()
  })
})
