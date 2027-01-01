import { normalizeSecureRelayUrl } from "@aterus/shared/relayUrl";

declare const __ATERUS_BUILD_RELAY_URL__: string | undefined;
declare const __ATERUS_BUILD_CLERK_PUBLISHABLE_KEY__: string | undefined;
declare const __ATERUS_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__: string | undefined;

export function readBuildTimeValue(value: string | undefined): string {
  return typeof value === "undefined" ? "" : value.trim();
}

export const buildTimeRelayUrl =
  typeof __ATERUS_BUILD_RELAY_URL__ === "undefined"
    ? ""
    : (normalizeSecureRelayUrl(__ATERUS_BUILD_RELAY_URL__) ?? "");

export const buildTimeClerkPublishableKey = readBuildTimeValue(
  typeof __ATERUS_BUILD_CLERK_PUBLISHABLE_KEY__ === "undefined"
    ? undefined
    : __ATERUS_BUILD_CLERK_PUBLISHABLE_KEY__,
);

export const buildTimeClerkCliOAuthClientId = readBuildTimeValue(
  typeof __ATERUS_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__ === "undefined"
    ? undefined
    : __ATERUS_BUILD_CLERK_CLI_OAUTH_CLIENT_ID__,
);

export const hasCloudPublicConfig = Boolean(
  (normalizeSecureRelayUrl(process.env.ATERUS_RELAY_URL ?? "") ?? buildTimeRelayUrl) &&
  (process.env.ATERUS_CLERK_PUBLISHABLE_KEY?.trim() || buildTimeClerkPublishableKey) &&
  (process.env.ATERUS_CLERK_CLI_OAUTH_CLIENT_ID?.trim() || buildTimeClerkCliOAuthClientId),
);
