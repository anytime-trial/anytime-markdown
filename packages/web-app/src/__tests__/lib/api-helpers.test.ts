import { extractErrorMessage } from '../../lib/api-helpers';

describe('extractErrorMessage', () => {
  it('returns message from Error instance', () => {
    expect(extractErrorMessage(new Error('boom'))).toBe('boom');
  });

  it('returns "Unknown error" for non-Error values', () => {
    expect(extractErrorMessage('string error')).toBe('Unknown error');
    expect(extractErrorMessage(42)).toBe('Unknown error');
    expect(extractErrorMessage(null)).toBe('Unknown error');
    expect(extractErrorMessage(undefined)).toBe('Unknown error');
    expect(extractErrorMessage({ message: 'obj' })).toBe('Unknown error');
  });
});
