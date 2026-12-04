import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { weekLockMode, isWeekLocked, WEEK_LOCKS } from './weekLocks.js';

// Pin "now" between week 5 kickoff and week 6 kickoff.
const NOW = new Date(new Date(WEEK_LOCKS[5]).getTime() + 60_000);

describe('weekLockMode', () => {
  it('defaults to auto when config or the week entry is missing', () => {
    expect(weekLockMode(null, 3)).toBe('auto');
    expect(weekLockMode({ weekLocks: {} }, 3)).toBe('auto');
  });

  it('returns explicit modes as-is', () => {
    const config = { weekLocks: { 1: 'open', 2: 'locked', 3: 'auto' } };
    expect(weekLockMode(config, 1)).toBe('open');
    expect(weekLockMode(config, 2)).toBe('locked');
    expect(weekLockMode(config, 3)).toBe('auto');
  });

  it('maps legacy booleans: true → locked, false → auto', () => {
    const config = { weekLocks: { 4: true, 5: false } };
    expect(weekLockMode(config, 4)).toBe('locked');
    expect(weekLockMode(config, 5)).toBe('auto');
  });
});

describe('isWeekLocked', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => { vi.useRealTimers(); });

  it('auto follows the kickoff deadline', () => {
    expect(isWeekLocked({}, 5)).toBe(true);  // kickoff passed
    expect(isWeekLocked({}, 6)).toBe(false); // kickoff upcoming
  });

  it('open reopens a week whose kickoff has passed', () => {
    expect(isWeekLocked({ weekLocks: { 5: 'open' } }, 5)).toBe(false);
  });

  it('locked shuts a week before its kickoff', () => {
    expect(isWeekLocked({ weekLocks: { 6: 'locked' } }, 6)).toBe(true);
  });

  it('honours a legacy boolean lock', () => {
    expect(isWeekLocked({ weekLocks: { 6: true } }, 6)).toBe(true);
  });
});
