import { makeSecretProviderDefinitionRegistry } from "@aterus/secret-provider-core/shared/definition";
import * as OnePassword from "@aterus/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
