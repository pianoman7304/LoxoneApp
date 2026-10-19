import { describe, expect, it } from 'vitest';
import { isEdgeSwipeBack } from '../../src/lib/swipe';

describe('edge swipe back decision', () => {
  it('accepts a rightward swipe that starts at the left edge', () => {
    expect(isEdgeSwipeBack({ x: 4, y: 300 }, { x: 140, y: 320 })).toBe(true);
  });
  it('ignores swipes that start away from the edge, are too short, or are mostly vertical', () => {
    expect(isEdgeSwipeBack({ x: 60, y: 300 }, { x: 220, y: 300 })).toBe(false);
    expect(isEdgeSwipeBack({ x: 4, y: 300 }, { x: 50, y: 300 })).toBe(false);
    expect(isEdgeSwipeBack({ x: 4, y: 300 }, { x: 100, y: 500 })).toBe(false);
    expect(isEdgeSwipeBack({ x: 4, y: 300 }, { x: -50, y: 300 })).toBe(false);
  });
});
