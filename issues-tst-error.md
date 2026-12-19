pnpm run release> tsc --noEmit

test/host-bridge.spec.ts:98:7 - error TS2353: Object literal may only specify known properties, and 'eventKind' does not exist in type '{ messageName: string; messageVersion: number; messageId: string; correlationId: string; source: string; occurredAtUtc: string; kind: "event" | "command" | "query" | "state" | "user-context"; sensitivity: "public" | ... 1 more ... | "restricted"; causationId?: string | undefined; target?: string | undefined; validat...'.

98       eventKind: 'orders.filters-changed',
         ~~~~~~~~~


Found 1 error in test/host-bridge.spec.ts:98

 ELIFECYCLE  Command failed with exit code 2.
 ELIFECYCLE  Command failed with exit code 2.
 ELIFECYCLE  Command failed with exit code 2.
[2026-04-27 02:22:15]                                                                                                                                                      
kovarilaszlo@LKs-MacBook-Pro mfe-platform-communication % 