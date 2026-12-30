import { useEffect, useMemo, useState } from "react";
import { Activity, ClipboardList } from "lucide-react";
import { IntegrationBadge } from "../components/common/IntegrationBadge";
import { AuditLogDrawer } from "../components/supervisor/AuditLogDrawer";
import { ContextCard } from "../components/supervisor/ContextCard";
import { DepartmentQueue } from "../components/supervisor/DepartmentQueue";
import { FrictionAnalytics } from "../components/supervisor/FrictionAnalytics";
import {
  createSupervisorSocket,
  releaseSupervisorSocket,
} from "../services/socket.service";
import {
  clearAllDepartmentUnread,
  clearDepartmentUnread,
  receiveHandoff,
  selectInteraction,
  setDepartmentFilter,
  setHandoffQueue,
} from "../store/supervisorSlice";
import { useAppDispatch, useAppSelector } from "../store";
import type { DepartmentFilter } from "../store/supervisorSlice";
import type { Department } from "../types/call.types";
import type { SupervisorContextCard } from "../types/supervisor.types";

export interface SupervisorPageProps {
  compact?: boolean;
}

type SupervisorConnectionState = "connected" | "reconnecting" | "rejected";

export function SupervisorPage({ compact = false }: SupervisorPageProps) {
  const dispatch = useAppDispatch();
  const supervisor = useAppSelector((state) => state.supervisor);
  const [connectionState, setConnectionState] =
    useState<SupervisorConnectionState>("reconnecting");
  const [auditOpen, setAuditOpen] = useState(false);

  useEffect(() => {
    const socket = createSupervisorSocket();
    const onConnect = () => setConnectionState("connected");
    const onDisconnect = () => setConnectionState("reconnecting");
    const onConnectError = (error: Error) => {
      setConnectionState(error.message === "UNAUTHORIZED" ? "rejected" : "reconnecting");
    };
    const onReconnectAttempt = () => setConnectionState("reconnecting");
    const onBacklog = (cards: SupervisorContextCard[]) => {
      dispatch(setHandoffQueue(cards));
    };
    const onIncoming = (card: SupervisorContextCard) => {
      dispatch(receiveHandoff(card));
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.io.on("reconnect_attempt", onReconnectAttempt);
    socket.on("handoff:backlog", onBacklog);
    socket.on("handoff:incoming", onIncoming);
    if (socket.connected) {
      onConnect();
    } else {
      socket.connect();
    }

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.io.off("reconnect_attempt", onReconnectAttempt);
      socket.off("handoff:backlog", onBacklog);
      socket.off("handoff:incoming", onIncoming);
      releaseSupervisorSocket(socket);
    };
  }, [dispatch]);

  const visibleCards = useMemo(
    () => supervisor.handoffQueue.filter(
      (card) =>
        supervisor.departmentFilter === "ALL" ||
        card.department === supervisor.departmentFilter,
    ),
    [supervisor.departmentFilter, supervisor.handoffQueue],
  );
  const selectedCard = supervisor.handoffQueue.find(
    (card) => card.interaction_id === supervisor.selectedInteractionId,
  );

  const selectDepartment = (filter: DepartmentFilter) => {
    dispatch(setDepartmentFilter(filter));
    if (filter === "ALL") {
      dispatch(clearAllDepartmentUnread());
    } else {
      dispatch(clearDepartmentUnread(filter as Department));
    }
  };

  return (
    <main className={`mx-auto w-full ${compact ? "max-w-none px-0" : "max-w-6xl px-4 sm:px-7"} pb-8 pt-6`}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <IntegrationBadge />
          <p className="eyebrow mt-5">Operations console</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Supervisor queue
          </h1>
          <div
            aria-live="polite"
            className={`mt-3 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs ${
              connectionState === "connected"
                ? "bg-emerald-300/10 text-emerald-200"
                : connectionState === "rejected"
                  ? "bg-rose-300/10 text-rose-200"
                  : "bg-amber-300/10 text-amber-100"
            }`}
            role="status"
          >
            <span className="size-1.5 rounded-full bg-current" />
            {connectionState === "connected"
              ? "Connected"
              : connectionState === "rejected"
                ? "Connection rejected — check VITE_ANALYTICS_TOKEN"
                : "Reconnecting"}
          </div>
        </div>
        <button
          className="secondary-button"
          onClick={() => setAuditOpen(true)}
          type="button"
        >
          <ClipboardList size={16} />
          Audit logs
        </button>
      </div>

      <div className={`mt-6 grid items-start gap-4 ${compact ? "grid-cols-1" : "lg:grid-cols-[0.9fr_1.1fr]"}`}>
        <DepartmentQueue
          cards={visibleCards}
          filter={supervisor.departmentFilter}
          onSelectDepartment={selectDepartment}
          onSelectInteraction={(id) => dispatch(selectInteraction(id))}
          selectedInteractionId={supervisor.selectedInteractionId}
          unreadByDepartment={supervisor.unreadByDepartment}
        />
        {selectedCard ? (
          <ContextCard card={selectedCard} />
        ) : (
          <section className="glass-panel grid min-h-72 place-items-center p-6 text-center">
            <div className="max-w-xs">
              <span className="icon-tile mx-auto size-12"><Activity size={19} /></span>
              <h2 className="mt-4 text-sm font-semibold text-white">Select a handoff</h2>
              <p className="mt-2 text-xs leading-5 text-slate-500">
                Context and masked transcript details appear here.
              </p>
            </div>
          </section>
        )}
      </div>

      <div className="mt-5">
        <FrictionAnalytics />
      </div>
      <AuditLogDrawer open={auditOpen} onClose={() => setAuditOpen(false)} />
    </main>
  );
}
