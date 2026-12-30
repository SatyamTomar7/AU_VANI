// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { configureStore } from "@reduxjs/toolkit";
import { cleanup, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import callReducer from "../../store/callSlice";
import supervisorReducer from "../../store/supervisorSlice";
import type { SupervisorContextCard } from "../../types/supervisor.types";
import { AuditLogDrawer } from "./AuditLogDrawer";
import { ContextCard } from "./ContextCard";
import { FrictionAnalytics } from "./FrictionAnalytics";
import { SupervisorPage } from "../../pages/SupervisorPage";

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const managerListeners = new Map<string, Set<(payload: unknown) => void>>();
  const addListener = (
    registry: Map<string, Set<(payload: unknown) => void>>,
    event: string,
    callback: (payload: unknown) => void,
  ) => {
    const callbacks = registry.get(event) ?? new Set();
    callbacks.add(callback);
    registry.set(event, callbacks);
  };
  const removeListener = (
    registry: Map<string, Set<(payload: unknown) => void>>,
    event: string,
    callback: (payload: unknown) => void,
  ) => registry.get(event)?.delete(callback);
  return {
    listeners,
    managerListeners,
    socket: {
      connected: false,
      on: (event: string, callback: (payload: unknown) => void) =>
        addListener(listeners, event, callback),
      off: (event: string, callback: (payload: unknown) => void) =>
        removeListener(listeners, event, callback),
      connect: vi.fn(),
      disconnect: vi.fn(),
      removeAllListeners: vi.fn(),
      io: {
        on: (event: string, callback: (payload: unknown) => void) =>
          addListener(managerListeners, event, callback),
        off: (event: string, callback: (payload: unknown) => void) =>
          removeListener(managerListeners, event, callback),
        removeAllListeners: vi.fn(),
      },
    },
  };
});

vi.mock("../../services/socket.service", () => ({
  createSupervisorSocket: () => mocks.socket,
  releaseSupervisorSocket: vi.fn(),
}));

vi.mock("../../services/api.service", () => ({
  fetchAuditLog: vi.fn(),
  fetchAuditLogs: vi.fn(),
  fetchFrictionAnalytics: vi.fn(),
}));

import {
  fetchAuditLog,
  fetchAuditLogs,
  fetchFrictionAnalytics,
} from "../../services/api.service";

const card: SupervisorContextCard = {
  interaction_id: "9d45df70-2bac-4b04-a4fa-77d9a0614354",
  department: "Fraud Desk",
  priority: "HIGH",
  customer_name: null,
  masked_cif: null,
  masked_mobile: null,
  detected_language: "en",
  sentiment: "DISTRESSED",
  auth_status: "UNVERIFIED",
  intent_summary: "Report unauthorized debit",
  actions_taken: ["Dispute reference: REF-104"],
  escalation_reason: "Caller requested assistance",
  masked_transcript: "Caller: I need help",
  timestamp: "2026-12-29T00:00:00.000Z",
  integration_mode: "SIMULATED_BANK_INTEGRATION",
};

function renderWithStore(ui: ReactNode) {
  const store = configureStore({
    reducer: { call: callReducer, supervisor: supervisorReducer },
  });
  return render(<Provider store={store}>{ui}</Provider>);
}

beforeEach(() => {
  mocks.listeners.clear();
  mocks.managerListeners.clear();
  vi.mocked(fetchFrictionAnalytics).mockResolvedValue({
    top_unresolved_intents: [],
    escalation_by_department: [],
    high_friction_journeys: [],
    avg_latency_ms: {
      ttfa_ms: null,
      turn_latency_ms: null,
      backend_lookup_ms: null,
    },
    provider_usage: [],
  });
  vi.mocked(fetchAuditLogs).mockResolvedValue({
    items: [],
    total: 0,
    limit: 20,
    offset: 0,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("supervisor components", () => {
  it("adds a live handoff, increments its unread badge, and clears it when selected", async () => {
    renderWithStore(<SupervisorPage />);

    for (const listener of mocks.listeners.get("handoff:incoming") ?? []) {
      listener(card);
    }

    expect(await screen.findByText("Report unauthorized debit")).toBeInTheDocument();
    expect(screen.getAllByLabelText("1 unread")).toHaveLength(2);
    await userEvent.setup().click(screen.getByRole("tab", { name: /Fraud Desk/ }));
    expect(screen.queryByLabelText("1 unread")).not.toBeInTheDocument();
  });

  it("shows not-authenticated placeholders for null customer fields", () => {
    render(<ContextCard card={card} />);

    expect(screen.getByText("Not authenticated")).toBeInTheDocument();
    expect(screen.getByText("CIF: Not authenticated · Mobile: Not authenticated")).toBeInTheDocument();
    expect(screen.getByText("Dispute reference: REF-104")).toBeInTheDocument();
  });

  it("zero-fills departments and labels null latency as no data yet", async () => {
    render(<FrictionAnalytics />);

    expect(await screen.findByText("Fraud Desk")).toBeInTheDocument();
    expect(screen.getByText("Cards Team")).toBeInTheDocument();
    expect(screen.getByText("Loans Team")).toBeInTheDocument();
    expect(screen.getByText("General Support")).toBeInTheDocument();
    expect(screen.getAllByText("0")).toHaveLength(4);
    expect(screen.getAllByText("No data yet")).toHaveLength(3);
  });

  it("shows the analytics-token help when audit logs return 401", async () => {
    vi.mocked(fetchAuditLogs).mockRejectedValueOnce(
      new Error("ANALYTICS_REQUEST_FAILED_401"),
    );
    render(<AuditLogDrawer open onClose={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Check VITE_ANALYTICS_TOKEN",
    );
    expect(fetchAuditLog).not.toHaveBeenCalled();
  });
});
