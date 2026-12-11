use std::{ffi::OsStr, process::Command};

/// Builds a subprocess whose stdio is controlled by the caller and which never opens a Windows console.
pub(crate) fn command(program: impl AsRef<OsStr>) -> Command {
    let mut command = Command::new(program);
    crate::platform::configure_background_command(&mut command);
    command
}

/// Modified from herdr 0.9.5 (Apache-2.0).
///
/// Upstream routed every outbound HTTP request through `curl` here: the update
/// manifest, the Homebrew version probe, binary downloads, the remote
/// agent-detection catalogue, and the remote-host release asset. Aterus makes
/// no outbound requests from the runtime, so this is the one chokepoint where
/// that is enforced: the program named does not exist, every call fails with
/// `NotFound`, and each caller already treats that as "could not fetch".
///
/// Do not point this back at `curl`. If Aterus ever needs to fetch something,
/// add a named, user-initiated code path instead of reviving a blanket one.
pub(crate) fn curl_command() -> Command {
    command("aterus-outbound-http-is-disabled")
}
