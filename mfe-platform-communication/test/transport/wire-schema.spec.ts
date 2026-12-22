import { describe, expect, it } from 'vitest';
import { MFE_BRIDGE_PROTOCOL_VERSION, tokensEqual } from '../../src/core/host-bridge.js';
import { WireEnvelopeSchema } from '../../src/transport/wire-schema.js';

function isoNow(): string {
  return new Date().toISOString();
}

function validMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    messageName: 'orders:filters-changed',
    messageVersion: 1,
    messageId: '11111111-1111-4111-8111-111111111111',
    correlationId: '22222222-2222-4222-8222-222222222222',
    source: 'remote-orders',
    occurredAtUtc: isoNow(),
    kind: 'event',
    eventKind: 'orders.filters-changed',
    sensitivity: 'public',
    payload: { filter: 'open' },
    ...overrides,
  };
}

function validEnvelope(
  kind: 'publish' | 'ack' | 'response',
  messageOverrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    protocolVersion: MFE_BRIDGE_PROTOCOL_VERSION,
    kind,
    message: validMessage(messageOverrides),
  };
}

describe('WireEnvelopeSchema', () => {
  it('accepts a valid publish envelope', () => {
    const parsed = WireEnvelopeSchema.safeParse(validEnvelope('publish'));
    expect(parsed.success).toBe(true);
  });

  it('accepts a valid ack envelope', () => {
    const parsed = WireEnvelopeSchema.safeParse(
      validEnvelope('ack', {
        kind: 'command',
        commandKind: 'orders.submit',
        causationId: '33333333-3333-4333-8333-333333333333',
      }),
    );
    expect(parsed.success).toBe(true);
  });

  it('accepts a valid response envelope', () => {
    const parsed = WireEnvelopeSchema.safeParse(
      validEnvelope('response', {
        kind: 'query',
        queryKind: 'orders.lookup',
        expectedResult: 'orders.lookup-result',
        causationId: '33333333-3333-4333-8333-333333333333',
      }),
    );
    expect(parsed.success).toBe(true);
  });

  it('rejects an envelope missing protocolVersion', () => {
    const envelope = validEnvelope('publish');
    delete envelope.protocolVersion;
    const parsed = WireEnvelopeSchema.safeParse(envelope);
    expect(parsed.success).toBe(false);
  });

  it('rejects an envelope with an unknown kind', () => {
    const parsed = WireEnvelopeSchema.safeParse({
      ...validEnvelope('publish'),
      kind: 'broadcast',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects an envelope whose messageId is not a UUID', () => {
    const parsed = WireEnvelopeSchema.safeParse(
      validEnvelope('publish', { messageId: 'not-a-uuid' }),
    );
    expect(parsed.success).toBe(false);
  });

  it('rejects extra fields on the wire envelope', () => {
    const parsed = WireEnvelopeSchema.safeParse({
      ...validEnvelope('publish'),
      extra: true,
    });
    expect(parsed.success).toBe(false);
  });

  it('keeps message payload fields after parse', () => {
    const parsed = WireEnvelopeSchema.safeParse(validEnvelope('publish'));
    expect(parsed.success).toBe(true);
    if (!parsed.success) {
      throw new Error('expected valid envelope');
    }
    expect(parsed.data.message).toMatchObject({
      eventKind: 'orders.filters-changed',
      payload: { filter: 'open' },
    });
  });
});

describe('tokensEqual', () => {
  it('returns true for identical tokens', () => {
    expect(tokensEqual('abc123', 'abc123')).toBe(true);
  });

  it('returns false for tokens of different length', () => {
    expect(tokensEqual('abc123', 'abc12')).toBe(false);
  });

  it('returns false for tokens of the same length but different value', () => {
    expect(tokensEqual('abc123', 'abc124')).toBe(false);
  });

  it('returns false when the provided token is undefined', () => {
    expect(tokensEqual('abc123', undefined)).toBe(false);
  });
});
