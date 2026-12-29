import { emailSender } from '@blueyvatar/core/verification'
import { reportError } from '../obs'

/**
 * Sends one admin email. Returns false on failure so the caller can show the link on screen instead.
 * The error report never carries the address or the link.
 */
export async function sendAdminMail(to: string, subject: string, text: string): Promise<boolean> {
  try {
    await emailSender().send({ to, subject, text })
    return true
  } catch (err) {
    reportError('admin email failed', err)
    return false
  }
}
