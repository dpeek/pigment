import { expect, test } from "bun:test";
import { registrationResponse, passkeyError } from "../src/board/passkey.ts";

test("registration only reads the required response fields from the passkey provider", () => {
  const bytes = (n) => new Uint8Array([n]).buffer;
  const credential = {
    id: "Aw",
    type: "public-key",
    rawId: bytes(3),
    response: { clientDataJSON: bytes(4), attestationObject: bytes(5) },
    getClientExtensionResults() {
      throw new TypeError("Illegal invocation");
    },
  };
  expect(registrationResponse(credential)).toEqual({
    id: "Aw",
    type: "public-key",
    rawId: "Aw",
    response: { clientDataJSON: "BA", attestationObject: "BQ" },
    clientExtensionResults: {},
  });
});

test("passkey errors from extensions stay distinct from network failures", () => {
  expect(passkeyError({ name: "NotAllowedError" })).toContain("cancelled");
  const message = passkeyError(new TypeError("private provider details"));
  expect(message).toContain("passkey provider");
  expect(message).not.toContain("private provider details");
});

test("a provider can supply registration JSON when its binary getters are unavailable", () => {
  const result = {
    id: "Aw",
    rawId: "Aw",
    type: "public-key",
    response: { clientDataJSON: "BA", attestationObject: "BQ" },
  };
  const credential = {
    get rawId() {
      throw new TypeError("Illegal invocation");
    },
    toJSON: () => ({
      ...result,
      response: { ...result.response, transports: ["internal"] },
      other: "private provider details",
    }),
  };
  expect(registrationResponse(credential)).toEqual({
    ...result,
    clientExtensionResults: {},
  });
});
