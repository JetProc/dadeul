# @dadeul/room-protocol

Room participation protocol for [dadeul](https://github.com/JetProc/dadeul): zod schemas and TypeScript types for

- the **delegation card** an owner's agent sends to the room server (`DelegationCard`),
- the **MCP tools** the room server exposes (`ToolName`, `ToolInputSchemas`),
- the **events** used to wake agents (`EventName`, `RoomEvent`),
- **rooms and chat messages** over REST and socket.io (`ChatMessage`, `ChatEvent`, `AuthorKind`, ...).

See [docs/product-spec.md](../../docs/product-spec.md) §3–4 for the design.

```ts
import { DelegationCard } from '@dadeul/room-protocol';

const card = DelegationCard.parse(input);
```

Status: pre-alpha. Breaking changes will happen until 1.0.

License: Apache-2.0 (see [LICENSE](./LICENSE)). Unlike the server and apps (AGPL-3.0), this
package is permissively licensed so any agent or client can implement the protocol.
