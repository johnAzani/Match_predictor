import { describe, expect, it, vi } from 'vitest'
import { withRetry } from '../scripts/lib/retry.js'

const noSleep = () => Promise.resolve()

describe('provider retry', () => {
  it('returns the first success without waiting', async () => {
    const sleep = vi.fn(noSleep)
    const task = vi.fn().mockResolvedValue('snapshot')
    await expect(withRetry(task, { sleep, log: () => {} })).resolves.toBe('snapshot')
    expect(task).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('retries a transient failure and succeeds', async () => {
    const sleep = vi.fn(noSleep)
    const task = vi.fn()
      .mockRejectedValueOnce(new Error('502 Bad Gateway'))
      .mockResolvedValue('snapshot')
    await expect(withRetry(task, { sleep, log: () => {} })).resolves.toBe('snapshot')
    expect(task).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledTimes(1)
  })

  it('backs off further on each attempt, within the jitter', async () => {
    const waits = []
    const task = vi.fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue('snapshot')
    await withRetry(task, { baseMs: 1000, jitterMs: 0, sleep: async (ms) => waits.push(ms), log: () => {} })
    expect(waits).toEqual([1000, 2000, 4000])
  })

  it('gives up after the last attempt and rethrows the real error', async () => {
    const task = vi.fn().mockRejectedValue(new Error('provider offline'))
    const sleep = vi.fn(noSleep)
    await expect(withRetry(task, { attempts: 3, sleep, log: () => {} })).rejects.toThrow('provider offline')
    expect(task).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledTimes(2)
  })

  it('says what failed, so the run log explains itself', async () => {
    const lines = []
    const task = vi.fn().mockRejectedValueOnce(new Error('503 Service Unavailable')).mockResolvedValue('ok')
    await withRetry(task, { sleep: noSleep, log: (line) => lines.push(line) })
    expect(lines[0]).toContain('503 Service Unavailable')
    expect(lines[0]).toContain('retrying')
  })
})
