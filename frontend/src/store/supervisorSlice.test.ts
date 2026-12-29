import { describe, expect, it } from "vitest";
import supervisorReducer, {
  receiveHandoff,
  setDepartmentFilter,
} from "./supervisorSlice";
import type { SupervisorContextCard } from "../types/supervisor.types";

const card: SupervisorContextCard = {
  interaction_id: "call-id",
  department: "Fraud Desk",
  priority: "HIGH",
  customer_name: null,
  masked_cif: null,
  masked_mobile: null,
  detected_language: "en",
  sentiment: "DISTRESSED",
  auth_status: "UNVERIFIED",
  intent_summary: "Report unauthorized debit",
  actions_taken: [],
  escalation_reason: "Caller requested assistance",
  masked_transcript: "Caller: I need help",
  timestamp: "2026-12-29T00:00:00.000Z",
  integration_mode: "SIMULATED_BANK_INTEGRATION",
};

describe("supervisorSlice", () => {
  it("queues a new handoff, tracks unread department counts, and filters", () => {
    let state = supervisorReducer(undefined, receiveHandoff(card));
    state = supervisorReducer(state, receiveHandoff(card));
    state = supervisorReducer(state, setDepartmentFilter("Fraud Desk"));

    expect(state.handoffQueue).toHaveLength(1);
    expect(state.handoffQueue[0]).toEqual(card);
    expect(state.unreadByDepartment["Fraud Desk"]).toBe(2);
    expect(state.departmentFilter).toBe("Fraud Desk");
  });
});
