import type { Unsubscribe } from '../core/bus.js';
import { tokensEqual } from '../core/host-bridge.js';
import type { MessageTransport, WireEnvelope } from './transport.js';
import { CrossOriginWirePayloadSchema, WireEnvelopeSchema } from './wire-schema.js';

export interface CrossOriginPeer {
  postMessage(message: unknown, targetOrigin: string): void;
}

export interface CrossOriginLocalWindow {
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

export interface CreateCrossOriginTransportOptions {
  readonly peer: CrossOriginPeer;
  readonly peerOrigin: string;
  readonly token: string;
  readonly localWindow?: CrossOriginLocalWindow;
}

function requirePeerOrigin(peerOrigin: string): string {
  if (peerOrigin.length === 0 || peerOrigin === '*') {
    throw new Error('CrossOrigin transport requires a precise peerOrigin');
  }
  return peerOrigin;
}

function resolveLocalWindow(
  localWindow: CrossOriginLocalWindow | undefined,
): CrossOriginLocalWindow {
  if (localWindow !== undefined) {
    return localWindow;
  }
  if (typeof window === 'undefined') {
    throw new Error('CrossOrigin transport requires a local window');
  }
  return window;
}

export function createCrossOriginTransport(
  options: CreateCrossOriginTransportOptions,
): MessageTransport {
  const peerOrigin = requirePeerOrigin(options.peerOrigin);
  const localWindow = resolveLocalWindow(options.localWindow);
  const handlers = new Set<(envelope: WireEnvelope) => void>();
  let disposed = false;

  const onMessage = (event: MessageEvent): void => {
    if (disposed) {
      return;
    }
    if (event.origin !== peerOrigin) {
      return;
    }
    const peerSource: unknown = options.peer;
    if (event.source !== peerSource) {
      return;
    }
    const parsed = CrossOriginWirePayloadSchema.safeParse(event.data);
    if (!parsed.success) {
      return;
    }
    if (!tokensEqual(options.token, parsed.data.token)) {
      return;
    }
    const envelope = parsed.data.env;
    for (const handler of handlers) {
      handler(envelope);
    }
  };

  localWindow.addEventListener('message', onMessage);

  return {
    mode: 'CrossOrigin',
    send(envelope: WireEnvelope): void {
      if (disposed) {
        throw new Error('CrossOrigin transport is disposed');
      }
      const parsed = WireEnvelopeSchema.safeParse(envelope);
      if (!parsed.success) {
        throw new Error('CrossOrigin transport send rejected an invalid WireEnvelope');
      }
      options.peer.postMessage(
        {
          token: options.token,
          env: parsed.data,
        },
        peerOrigin,
      );
    },
    onReceive(handler: (envelope: WireEnvelope) => void): Unsubscribe {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      localWindow.removeEventListener('message', onMessage);
      handlers.clear();
    },
  };
}
