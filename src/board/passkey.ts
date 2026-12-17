import {
  bufferToBase64URLString as encode,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON as RegistrationOptions,
} from "@simplewebauthn/browser";

export async function registerPasskey(
  optionsJSON: PublicKeyCredentialCreationOptionsJSON & RegistrationOptions,
  signal: AbortSignal,
) {
  if (!PublicKeyCredential.parseCreationOptionsFromJSON)
    return startRegistration({ optionsJSON });

  const publicKey =
    PublicKeyCredential.parseCreationOptionsFromJSON(optionsJSON);
  const credential = (await navigator.credentials.create({
    publicKey,
    signal,
  })) as PublicKeyCredential | null;
  if (!credential)
    throw new DOMException("No passkey returned", "NotAllowedError");
  return registrationResponse(credential);
}

export function registrationResponse(credential: PublicKeyCredential) {
  // Some password managers can serialize a credential even when its native
  // binary getters fail. Reuse that credential without a second prompt.
  function fields(
    id: string,
    rawId: string,
    type: string,
    clientDataJSON: string,
    attestationObject: string,
  ) {
    if (
      ![id, rawId, clientDataJSON, attestationObject].every(
        (value) => typeof value === "string" && value.length,
      ) ||
      type !== "public-key"
    )
      throw new TypeError();
    return {
      id,
      rawId,
      type,
      response: { clientDataJSON, attestationObject },
      clientExtensionResults: {},
    };
  }
  try {
    const response = credential.response as AuthenticatorAttestationResponse;
    return fields(
      credential.id,
      encode(credential.rawId),
      credential.type,
      encode(response.clientDataJSON),
      encode(response.attestationObject),
    );
  } catch (error) {
    if (typeof credential.toJSON !== "function") throw error;
    const { id, rawId, type, response } =
      credential.toJSON() as RegistrationResponseJSON;
    return fields(
      id,
      rawId,
      type,
      response.clientDataJSON,
      response.attestationObject,
    );
  }
}

export function passkeyError(error: unknown) {
  // Extensions can reject with a plain object instead of a DOMException.
  const name =
    error && typeof error === "object" && "name" in error
      ? error.name
      : undefined;
  switch (name) {
    case "NotAllowedError":
    case "AbortError":
      return "Passkey cancelled or unavailable. Try again.";
    case "SecurityError":
      return "Passkeys need a supported domain. For local testing use localhost.";
    case "InvalidStateError":
      return "Your provider already has a passkey. Try another provider.";
    case "ConstraintError":
    case "NotSupportedError":
      return "This provider can’t meet GPUI’s passkey requirements. Try another provider.";
    default:
      return "GPUI couldn’t get a response from your passkey provider. Try again or choose your device instead.";
  }
}
