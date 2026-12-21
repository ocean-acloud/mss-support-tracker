import { describe, expect, it } from 'vitest'
import {
  accumulateElapsedTime,
  computeElapsedMinutes,
  formatElapsedSeconds,
  formatMinutes,
  parseTimeInput,
  sumMinutes,
} from '../utils/time'

describe('time utilities', () => {
  it('formats minutes into h:mm with proper hour rollover', () => {
    expect(formatMinutes(0)).toBe('0:00')
    expect(formatMinutes(5)).toBe('0:05')
    expect(formatMinutes(60)).toBe('1:00')
    expect(formatMinutes(90)).toBe('1:30')
    expect(formatMinutes(125)).toBe('2:05')
    expect(formatMinutes(605)).toBe('10:05')
    expect(formatMinutes(-15)).toBe('0:00')
  })

  it('parses h:mm, integer minutes, and shorthand formats', () => {
    expect(parseTimeInput('1:30')).toBe(90)
    expect(parseTimeInput('0:05')).toBe(5)
    expect(parseTimeInput('1:90')).toBe(150)
    expect(parseTimeInput('90')).toBe(90)
    expect(parseTimeInput('0')).toBe(0)
    expect(parseTimeInput('1h 30m')).toBe(90)
    expect(parseTimeInput('2h')).toBe(120)
    expect(parseTimeInput('45m')).toBe(45)

    expect(parseTimeInput('')).toBeNull()
    expect(parseTimeInput('abc')).toBeNull()
    expect(parseTimeInput('-10')).toBeNull()
    expect(parseTimeInput('1:2:3')).toBeNull()
  })

  it('computes completed elapsed minutes without inflating short runs', () => {
    expect(computeElapsedMinutes(1000, 1000)).toBe(0)
    expect(computeElapsedMinutes(1000, 4000)).toBe(0)
    expect(computeElapsedMinutes(0, 90_000)).toBe(1)
    expect(computeElapsedMinutes(0, 5_400_000)).toBe(90)
  })

  it('accumulates remainder seconds accurately and rolls over every 60 seconds', () => {
    // Four 3-second runs should stay 0:00 with 12 remainder seconds, never 4 minutes
    let mins = 0
    let rem = 0
    for (let i = 0; i < 4; i++) {
      const next = accumulateElapsedTime(mins, rem, 0, 3_000)
      mins = next.minutes
      rem = next.remainderSeconds
    }
    expect(mins).toBe(0)
    expect(rem).toBe(12)

    // Adding 50 more seconds (total 62s) rolls over to 1 minute + 2 remainder seconds
    const rolled = accumulateElapsedTime(mins, rem, 0, 50_000)
    expect(rolled.minutes).toBe(1)
    expect(rolled.remainderSeconds).toBe(2)
    expect(rolled.addedMinutes).toBe(1)
  })

  it('formats live elapsed seconds as h:mm:ss', () => {
    expect(formatElapsedSeconds(0, 0)).toBe('0:00:00')
    expect(formatElapsedSeconds(0, 65_000)).toBe('0:01:05')
    expect(formatElapsedSeconds(0, 3_661_000)).toBe('1:01:01')
  })

  it('sums minutes safely across records', () => {
    expect(sumMinutes([{ minutes: 45 }, { minutes: 45 }, { minutes: 30 }])).toBe(120)
    expect(sumMinutes([{ minutes: -5 }, { minutes: 20 }])).toBe(20)
  })
})
