"use client";

import { useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { useAuth } from "@/components/AuthProvider";
import { ActionButton, PageTitle, Panel } from "@/components/ui";
import { apiRequest } from "@/lib/api";

function AccountContent() {
  const { user, setUnauthenticated } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function logout() {
    setBusy(true);
    setError("");
    try {
      await apiRequest<{ logged_out: boolean }>("/auth/logout", { method: "POST" });
      setUnauthenticated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to sign out. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const createdAt = user ? new Date(user.created_at) : null;
  const memberSince = createdAt && !Number.isNaN(createdAt.getTime())
    ? createdAt.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })
    : "—";

  return (
    <div className="max-w-2xl space-y-5">
      <Panel title="Profile" subtitle="Your account information">
        {user && (
          <dl className="divide-y divide-slate-100">
            <div className="grid gap-1 py-3 sm:grid-cols-[150px_1fr] sm:gap-4">
              <dt className="text-xs font-medium text-slate-500">Name</dt>
              <dd className="text-sm font-medium text-slate-800">{user.name}</dd>
            </div>
            <div className="grid gap-1 py-3 sm:grid-cols-[150px_1fr] sm:gap-4">
              <dt className="text-xs font-medium text-slate-500">Email</dt>
              <dd className="break-all text-sm font-medium text-slate-800">{user.email}</dd>
            </div>
            <div className="grid gap-1 py-3 sm:grid-cols-[150px_1fr] sm:gap-4">
              <dt className="text-xs font-medium text-slate-500">Member since</dt>
              <dd className="text-sm text-slate-700">{memberSince}</dd>
            </div>
          </dl>
        )}
      </Panel>

      <Panel title="Sign out" subtitle="This will end your current session on this device.">
        {error && <p role="alert" className="mb-4 rounded-lg border border-rose-100 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">{error}</p>}
        <ActionButton variant="danger" disabled={busy} onClick={() => void logout()}>
          {busy ? "Signing out…" : "Sign out"}
        </ActionButton>
      </Panel>
    </div>
  );
}

export default function AccountPage() {
  return (
    <DashboardShell>
      <PageTitle eyebrow="Profile" title="My account" />
      <AccountContent />
    </DashboardShell>
  );
}
