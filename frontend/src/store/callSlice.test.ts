import { describe, expect, it } from "vitest";
import callReducer, {
  appendTranscript,
  callStarted,
  setAuthStatus,
} from "./callSlice";

describe("callSlice", () => {
  it("starts a call and stores masked transcript and verified auth status", () => {
    let state = callReducer(undefined, callStarted("call-id"));
    state = callReducer(state, appendTranscript({
      role: "user",
      text: "My card ending 1234",
    }));
    state = callReducer(state, setAuthStatus("VERIFIED"));

    expect(state.status).toBe("listening");
    expect(state.interactionId).toBe("call-id");
    expect(state.transcript).toEqual([
      { role: "user", text: "My card ending 1234" },
    ]);
    expect(state.authStatus).toBe("VERIFIED");
  });
});
