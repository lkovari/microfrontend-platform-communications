import type { MessageBase } from '../contracts/message-base.js';
import type { Unsubscribe } from '../core/bus.js';
import type { MFE_BRIDGE_PROTOCOL_VERSION } from '../core/host-bridge.js';

export type TransportMode = 'SameOrigin' | 'CrossOrigin';

export type WireEnvelopeKind = 'publish' | 'ack' | 'response';

export interface WireEnvelope {
  readonly protocolVersion: typeof MFE_BRIDGE_PROTOCOL_VERSION;
  readonly kind: WireEnvelopeKind;
  readonly message: MessageBase;
}

export interface MessageTransport {
  readonly mode: TransportMode;
  send(envelope: WireEnvelope): void;
  onReceive(handler: (envelope: WireEnvelope) => void): Unsubscribe;
  dispose(): void;
}
