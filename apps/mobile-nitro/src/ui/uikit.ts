import { type ImageViewerItem, AterusUIKit } from "app-t3uikit";
import * as Base64 from "effect/encoding/Base64";
import { msg } from "gt-i18n";
import { Platform } from "nitro-ui-core";

import { m } from "../i18n/messages.ts";
import { copyText as copyPlatformText, aterusPlatform } from "../platform/native.ts";

let native: AterusUIKit | undefined;

export function dismissKeyboard(): void {
  native ??= new AterusUIKit();
  native.dismiss();
}

/** See AterusUIKit.bottomBarLine. */
export function bottomBarLine(): number | undefined {
  native ??= new AterusUIKit();
  return native.bottomBarLine();
}

export function isListScrolling(): boolean {
  native ??= new AterusUIKit();
  return native.isListScrolling();
}

export function waitForScrollIdle(): Promise<void> {
  native ??= new AterusUIKit();
  return native.waitForScrollIdle();
}

/** A native action sheet; resolves the chosen index, or -1. */
export function chooseOption(
  title: string,
  options: ReadonlyArray<{ readonly title: string; readonly selected: boolean }>,
): Promise<number> {
  native ??= new AterusUIKit();
  return native.chooseOption(title, [...options]);
}

/** See AterusUIKit.setAlertButtonTitles. */
export function setAlertButtonTitles(cancel: string, ok: string): void {
  native ??= new AterusUIKit();
  native.setAlertButtonTitles(cancel, ok);
}

/** See AterusUIKit.installComposeTab: the compose button that floats beside the tab bar. */
export function installComposeTab(
  title: string,
  systemImage: string,
  selectedSystemImages: ReadonlyArray<string>,
  onPress: () => void,
): void {
  native ??= new AterusUIKit();
  native.installComposeTab(title, systemImage, [...selectedSystemImages], onPress);
}

/** See AterusUIKit.rasterizeSvg: PNG bytes for SVG source, which Nitro's Image cannot decode. */
export function rasterizeSvg(svg: string, pixelSize: number): Promise<ArrayBuffer> {
  native ??= new AterusUIKit();
  return native.rasterizeSvg(svg, pixelSize);
}

/** apps/mobile's native image gallery (iOS); `onDismiss` fires once it is gone. */
export function presentImageViewer(
  items: ImageViewerItem[],
  selectedIndex: number,
  onDismiss: () => void,
): void {
  native ??= new AterusUIKit();
  const position = "{position}";
  const total = "{total}";
  native.presentImageViewer(
    items,
    selectedIndex,
    {
      loadFailed: m(msg("This image could not be loaded.")),
      tryAgain: m(msg("Try Again")),
      save: m(msg("Save image")),
      saved: m(msg("Saved to Photos")),
      saveFailed: m(msg("Could not save image")),
      saveFailedDetail: m(msg("Try again.")),
      photosDenied: m(msg("Allow Aterus to add photos in Settings.")),
      ok: m(msg("OK")),
      counter: m(msg`${{ position }} of ${{ total }}`),
    },
    onDismiss,
  );
}

/** Delivers the open gallery a URL that was still resolving; an empty one marks the page failed. */
export function updateImageViewer(index: number, url: string): void {
  native ??= new AterusUIKit();
  native.updateImageViewer(index, url);
}

/** A video's first frame as JPEG bytes, for an inline player's poster. */
export function videoPoster(url: string, maxEdge: number): Promise<ArrayBuffer> {
  native ??= new AterusUIKit();
  return native.videoPoster(url, maxEdge);
}

export interface AlertAction {
  readonly title: string;
  readonly style?: "default" | "cancel" | "destructive";
}

/** A native alert, like apps/mobile's Dialog.alert; resolves the tapped action's index, or -1. */
export function showAlert(
  title: string,
  message: string,
  actions: ReadonlyArray<AlertAction> = [],
): Promise<number> {
  native ??= new AterusUIKit();
  return native.alert(
    title,
    message,
    actions.map((action) => ({ title: action.title, style: action.style ?? "default" })),
  );
}

/** A Cancel/confirm alert, like apps/mobile's Dialog.confirm; resolves whether it was confirmed. */
export async function confirmAlert(input: {
  readonly title: string;
  readonly message: string;
  readonly confirmTitle: string;
  readonly destructive?: boolean;
}): Promise<boolean> {
  const index = await showAlert(input.title, input.message, [
    { title: m(msg("Cancel")), style: "cancel" },
    { title: input.confirmTitle, style: input.destructive === true ? "destructive" : "default" },
  ]);
  return index === 1;
}

export async function showCameraError(title: string, error: unknown): Promise<void> {
  native ??= new AterusUIKit();
  const microphoneDenied = String(error).includes("Microphone access was denied.");
  if (microphoneDenied || (Platform.OS === "ios" && native.cameraPermission() === "denied")) {
    const open = await confirmAlert({
      title: microphoneDenied ? m(msg("Microphone access")) : m(msg("Camera access needed")),
      message: microphoneDenied
        ? m(msg("Allow microphone access in Settings to record video with sound."))
        : m(msg("Camera access was denied for this app. Open Settings to enable it.")),
      confirmTitle: m(msg("Open Settings")),
    });
    if (open) aterusPlatform().openAppSettings();
    return;
  }
  alert(title, m(msg("Could not open the camera.")));
}

/** An alert with only OK. */
export function alert(title: string, message: string): void {
  void showAlert(title, message);
}

/** Resolves whether the user confirmed. */
export function confirm(input: {
  readonly title: string;
  readonly message: string;
  readonly confirmText: string;
  readonly destructive?: boolean;
}): Promise<boolean> {
  native ??= new AterusUIKit();
  return native.confirm(input.title, input.message, input.confirmText, input.destructive ?? false);
}

/** Resolves the entered text, or undefined when cancelled. */
export function prompt(input: {
  readonly title: string;
  readonly message?: string;
  readonly placeholder?: string;
  readonly initialValue: string;
  readonly confirmText: string;
}): Promise<string | undefined> {
  native ??= new AterusUIKit();
  return native.prompt(
    input.title,
    input.message ?? "",
    input.placeholder ?? "",
    input.initialValue,
    input.confirmText,
  );
}

/**
 * See AterusUIKit.promptSecrets: masked fields kept out of autofill and password saving. Resolves the
 * values in field order, or undefined when cancelled. Send them on and drop them; never store them.
 */
export async function promptSecrets(input: {
  readonly title: string;
  readonly message: string;
  readonly fields: ReadonlyArray<{
    readonly label: string;
    readonly placeholder: string;
    readonly secure: boolean;
  }>;
  readonly confirmText: string;
}): Promise<ReadonlyArray<string> | undefined> {
  native ??= new AterusUIKit();
  return native.promptSecrets(input.title, input.message, [...input.fields], input.confirmText);
}

/**
 * One secure field for a token or password, like apps/mobile's SecretTextInput; resolves the
 * entered text, or undefined when cancelled. Never log the result.
 */
export async function promptSecret(input: {
  readonly title: string;
  readonly message?: string;
  readonly placeholder: string;
  readonly confirmText: string;
}): Promise<string | undefined> {
  const values = await promptSecrets({
    title: input.title,
    message: input.message ?? "",
    fields: [{ label: input.placeholder, placeholder: input.placeholder, secure: true }],
    confirmText: input.confirmText,
  });
  return values?.[0];
}

/** A date and time picker sheet; resolves the chosen ISO time, or undefined when cancelled. */
export function pickDate(input: {
  readonly title: string;
  readonly confirmText: string;
  readonly initial: Date;
  readonly minimum: Date;
}): Promise<string | undefined> {
  native ??= new AterusUIKit();
  return native.pickDate(
    input.title,
    input.confirmText,
    input.initial.toISOString(),
    input.minimum.toISOString(),
  );
}

let toastToken = 0;

/** See AterusUIKit.showToast. Returns a disposer that hides the toast only if it is still current. */
export function showToast(input: {
  readonly message: string;
  readonly actionTitle: string;
  readonly inSidebar?: boolean;
  readonly onAction: () => void;
  readonly onDismiss: () => void;
}): () => void {
  native ??= new AterusUIKit();
  const token = ++toastToken;
  native.showToast(
    input.message,
    input.actionTitle,
    input.inSidebar ?? false,
    () => {
      if (toastToken === token) toastToken += 1;
      input.onAction();
    },
    () => {
      if (toastToken === token) toastToken += 1;
      input.onDismiss();
    },
  );
  return () => {
    if (toastToken === token) hideToast();
  };
}

export function hideToast(): void {
  toastToken += 1;
  native ??= new AterusUIKit();
  native.hideToast();
}

/** See AterusUIKit.preloadSymbols. */
export function preloadSymbols(
  symbols: ReadonlyArray<{ readonly name: string; readonly size: number; readonly color: string }>,
): void {
  native ??= new AterusUIKit();
  native.preloadSymbols([...symbols]);
}

/** See AterusUIKit's frame hitch recording: dropped frames and the list binds inside them. */
export const hitchRecorder = {
  isOn: (): boolean => (native ??= new AterusUIKit()).isHitchRecording(),
  set: (enabled: boolean): void => (native ??= new AterusUIKit()).setHitchRecording(enabled),
  report: (): string => (native ??= new AterusUIKit()).hitchReport(),
  clear: (): void => (native ??= new AterusUIKit()).clearHitches(),
};

export function impactHaptic(): void {
  native ??= new AterusUIKit();
  native.impactHaptic();
}

/** See AterusUIKit.setFocusedTextSelection: places the focused input's caret after a `setText`. */
export function setFocusedTextSelection(start: number, end: number = start): void {
  native ??= new AterusUIKit();
  native.setFocusedTextSelection(start, end);
}

/**
 * See AterusUIKit.setComposeTabHidden and setComposeFabShown: hides the tab bar while a tab has a
 * screen pushed, and shows Android's compose FAB on every tab, like apps/mobile and iOS.
 */
export function setComposeTabHidden(hidden: boolean): void {
  native ??= new AterusUIKit();
  native.setComposeTabHidden(hidden);
  native.setComposeFabShown(true);
}

/** See AterusUIKit.setAndroidNavigationStyle: syncs the native chrome palette. */
export function setAndroidNavigationStyle(style: string): void {
  native ??= new AterusUIKit();
  native.setAndroidNavigationStyle(style);
}

/** See AterusUIKit.chromePosture. */
export function getChromePosture(): string {
  native ??= new AterusUIKit();
  return native.chromePosture();
}

/** See AterusUIKit.setOnChromePostureChanged. */
export function setOnChromePostureChanged(listener: ((posture: string) => void) | undefined): void {
  native ??= new AterusUIKit();
  native.setOnChromePostureChanged(listener);
}

/** A native alert with Cancel and `actionTitle`; resolves whether the action was chosen. */
export function confirmAction(input: {
  readonly title: string;
  readonly message?: string;
  readonly actionTitle: string;
  readonly destructive?: boolean;
}): Promise<boolean> {
  native ??= new AterusUIKit();
  return native.confirm(
    input.title,
    input.message ?? "",
    input.actionTitle,
    input.destructive === true,
  );
}

/** Puts `text` on the clipboard with apps/mobile's success haptic. */
export function copyText(text: string): void {
  copyPlatformText(text);
}

/** The system share sheet for a link. */
export function shareUrl(url: string): void {
  native ??= new AterusUIKit();
  native.shareURL(url);
}

/** The system share sheet for bytes as a file; resolves whether the user shared or saved it. */
export function shareFile(bytes: Uint8Array, fileName: string): Promise<boolean> {
  return shareBase64File(Base64.encode(bytes), fileName);
}

/** {@link shareFile} for bytes that already arrive as base64, such as a page's data URL. */
export function shareBase64File(base64: string, fileName: string): Promise<boolean> {
  native ??= new AterusUIKit();
  return native.shareFile(base64, fileName);
}

/** The system viewer over one cache file: Quick Look on iOS, an app the user picks on Android. */
export function previewCacheFile(path: string, name: string): void {
  native ??= new AterusUIKit();
  native.previewCacheFiles([path], [name], 0);
}

const LIBRARY_IMAGE_MIME_TYPE = /^image\/(png|jpe?g|gif|webp|heic|heif)$/i;
// Photos only takes the containers AVFoundation reads; Android's MediaStore takes any of these.
const LIBRARY_VIDEO_MIME_TYPE =
  Platform.OS === "ios"
    ? /^video\/(mp4|quicktime|x-m4v)$/i
    : /^video\/(mp4|quicktime|3gpp|webm|x-matroska)$/i;

function baseMimeType(mimeType: string): string {
  return mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

/** Whether `mimeType` can be saved straight to Photos (iOS) or Gallery (Android). */
export function mediaLibraryKind(mimeType: string): "image" | "video" | null {
  const type = baseMimeType(mimeType);
  if (LIBRARY_IMAGE_MIME_TYPE.test(type)) return "image";
  if (LIBRARY_VIDEO_MIME_TYPE.test(type)) return "video";
  return null;
}

/** Saves an image or video URL to Photos on iOS, or Pictures/Movies/Aterus on Android. */
export function saveToMediaLibrary(
  url: string,
  mimeType: string,
  name: string,
  toastMessage = "",
): Promise<void> {
  native ??= new AterusUIKit();
  return native.saveToMediaLibrary(url, baseMimeType(mimeType), name, toastMessage);
}

/** See AterusUIKit.setHardwareKeyboardCommands. */
export function setHardwareKeyboardCommands(
  enabledCommands: ReadonlyArray<string>,
  onCommand: ((command: string) => void) | undefined,
): void {
  native ??= new AterusUIKit();
  native.setHardwareKeyboardCommands([...enabledCommands], onCommand);
}

/** See AterusUIKit.showVoicePill. */
export function showVoicePill(input: {
  readonly phase: string;
  readonly label: string;
  readonly statusLabel: string;
  readonly elapsedText: string;
  readonly retryable: boolean;
  readonly onCancel: () => void;
  readonly onStop: () => void;
  readonly onRetry: () => void;
}): void {
  native ??= new AterusUIKit();
  native.showVoicePill(
    input.phase,
    input.label,
    input.statusLabel,
    input.elapsedText,
    input.retryable,
    input.onCancel,
    input.onStop,
    input.onRetry,
  );
}

/** See AterusUIKit.hideVoicePill. */
export function hideVoicePill(): void {
  native ??= new AterusUIKit();
  native.hideVoicePill();
}
