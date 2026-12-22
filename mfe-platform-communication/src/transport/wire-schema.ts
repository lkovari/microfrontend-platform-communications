import { z } from 'zod';
import { MFE_BRIDGE_PROTOCOL_VERSION } from '../core/host-bridge.js';
import { MessageBaseSchema } from '../schemas/message-base.schema.js';

export const WireEnvelopeKindSchema = z.enum(['publish', 'ack', 'response']);

export const WireEnvelopeSchema = z
  .object({
    protocolVersion: z.literal(MFE_BRIDGE_PROTOCOL_VERSION),
    kind: WireEnvelopeKindSchema,
    message: MessageBaseSchema.passthrough(),
  })
  .strict();

export const CrossOriginWirePayloadSchema = z
  .object({
    token: z.string().min(1),
    env: WireEnvelopeSchema,
  })
  .strict();
