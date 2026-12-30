import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { Department } from "../types/call.types";
import type {
  AuditLogRecord,
  AuditLogSummary,
  FrictionAnalytics,
  SupervisorContextCard,
} from "../types/supervisor.types";

export type DepartmentFilter = "ALL" | Department;

export interface SupervisorState {
  handoffQueue: SupervisorContextCard[];
  selectedInteractionId: string | null;
  auditLogs: AuditLogSummary[];
  selectedAuditRecord: AuditLogRecord | null;
  frictionAnalytics: FrictionAnalytics | null;
  departmentFilter: DepartmentFilter;
  unreadByDepartment: Record<Department, number>;
}

const initialState: SupervisorState = {
  handoffQueue: [],
  selectedInteractionId: null,
  auditLogs: [],
  selectedAuditRecord: null,
  frictionAnalytics: null,
  departmentFilter: "ALL",
  unreadByDepartment: {
    "Fraud Desk": 0,
    "Cards Team": 0,
    "Loans Team": 0,
    "General Support": 0,
  },
};

const supervisorSlice = createSlice({
  name: "supervisor",
  initialState,
  reducers: {
    setHandoffQueue(state, action: PayloadAction<SupervisorContextCard[]>) {
      state.handoffQueue = [...action.payload].sort(
        (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp),
      );
    },
    receiveHandoff(state, action: PayloadAction<SupervisorContextCard>) {
      const card = action.payload;
      state.handoffQueue = [
        card,
        ...state.handoffQueue.filter(
          (existing) => existing.interaction_id !== card.interaction_id,
        ),
      ]
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
        .slice(0, 50);
      state.unreadByDepartment[card.department] += 1;
    },
    selectInteraction(state, action: PayloadAction<string | null>) {
      state.selectedInteractionId = action.payload;
    },
    setAuditLogs(state, action: PayloadAction<AuditLogSummary[]>) {
      state.auditLogs = action.payload;
    },
    setSelectedAuditRecord(state, action: PayloadAction<AuditLogRecord | null>) {
      state.selectedAuditRecord = action.payload;
    },
    setFrictionAnalytics(state, action: PayloadAction<FrictionAnalytics | null>) {
      state.frictionAnalytics = action.payload;
    },
    setDepartmentFilter(state, action: PayloadAction<DepartmentFilter>) {
      state.departmentFilter = action.payload;
    },
    clearDepartmentUnread(state, action: PayloadAction<Department>) {
      state.unreadByDepartment[action.payload] = 0;
    },
    clearAllDepartmentUnread(state) {
      state.unreadByDepartment = {
        "Fraud Desk": 0,
        "Cards Team": 0,
        "Loans Team": 0,
        "General Support": 0,
      };
    },
  },
});

export const {
  setHandoffQueue,
  receiveHandoff,
  selectInteraction,
  setAuditLogs,
  setSelectedAuditRecord,
  setFrictionAnalytics,
  setDepartmentFilter,
  clearDepartmentUnread,
  clearAllDepartmentUnread,
} = supervisorSlice.actions;
export default supervisorSlice.reducer;
