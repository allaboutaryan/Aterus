import type { ProviderDriverKind, ProviderInstanceId } from "@aterus/contracts/providerInstance";
import type { ServerProvider } from "@aterus/contracts/server";
import type * as Stream from "effect/Stream";
import type { ManagedServerProvider } from "@aterus/provider-core/server/snapshot";

export type ProviderSnapshotSource = {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly getSnapshot: ManagedServerProvider["getSnapshot"];
  readonly refresh: ManagedServerProvider["refresh"];
  readonly streamChanges: Stream.Stream<ServerProvider>;
};
