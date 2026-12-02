import { describe, expect, it } from 'vitest'

import { t } from '../renderer/src/shared/copy'
import { pickLine } from '../renderer/src/shared/voice'

describe('Satya varies his quips', () => {
  it('never says the same quip twice in a row', () => {
    let previous = ''
    for (let i = 0; i < 40; i += 1) {
      const line = pickLine('quip.watching', 'en', undefined, new Date(), () => 0.5)
      expect(line).not.toBe(previous)
      previous = line
    }
  })

  it('greets by the time of day', () => {
    expect(pickLine('quip.hello', 'en', undefined, new Date(2026, 0, 1, 9))).toMatch(/morning/)
    expect(pickLine('quip.hello', 'en', undefined, new Date(2026, 0, 1, 20))).toMatch(/evening/)
  })

  it('keeps safety copy canonical (only quips vary)', () => {
    expect(pickLine('quip.pause', 'en')).toBe(t('quip.pause', 'en'))
    expect(pickLine('alert.title', 'hi')).toBe(t('alert.title', 'hi'))
  })
})
