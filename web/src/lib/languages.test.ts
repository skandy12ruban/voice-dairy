import { describe, expect, it } from 'vitest';
import { pickDetected } from './languages';

describe('pickDetected', () => {
  it('switches to the language heard', () => expect(pickDetected('kn', [])).toBe('kn'));
  it('never picks a language the person turned down', () => {
    expect(pickDetected('te', ['te'])).toBeNull();
    expect(pickDetected(null, ['en'])).toBeNull(); // unknown falls back to English, unless English was turned down
  });
  it('an unknown language means English', () => expect(pickDetected('xx', ['te'])).toBe('en'));
});
