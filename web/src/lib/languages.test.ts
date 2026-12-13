import { describe, expect, it } from 'vitest';
import { pickDetected } from './languages';

describe('pickDetected', () => {
  it('switches to the language heard', () => expect(pickDetected('kn')).toBe('kn'));
  it('a language heard before can be heard again', () => expect(pickDetected('te')).toBe('te'));
  it('an unknown language means English', () => { expect(pickDetected('xx')).toBe('en'); expect(pickDetected(null)).toBe('en'); });
});
