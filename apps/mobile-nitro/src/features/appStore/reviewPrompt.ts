import { createReviewPrompt } from "@aterus/client-runtime/app-store";

import { aterusPlatform } from "../../platform/native.ts";
import {
  preferencesLoadedAtom,
  readPreferences,
  savePreferences,
} from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";

export const reviewPrompt = createReviewPrompt({
  load: () =>
    appAtomRegistry.get(preferencesLoadedAtom) ? readPreferences().reviewPrompt : undefined,
  save: (history) => void savePreferences({ reviewPrompt: history }),
  requestReview: () => aterusPlatform().requestReview(),
});
