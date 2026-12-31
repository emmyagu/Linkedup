"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { Pointer, Video } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import InstallApp from "@/components/InstallApp";
import { Button } from "@/components/ui/button";
import styles from "./mydashbaord.module.css";

type ActiveEvent = {
  id: string;
  event_code: string;
  location: string | null;
  show_name: string | null;
};

type LobbyState = "unconfigured" | "countdown" | "open" | "closed" | "crown_rush" | "wiped";

type ActiveLobby = {
  configured: boolean;
  title: string;
  day: string;
  scheduleText: string;
  accessLabel: string;
  doorsOpenAt: string;
  doorsCloseAt: string;
  wipeAt: string;
  override: "auto" | "open" | "closed" | "crown_rush" | "wiped";
  state: LobbyState;
  linkUrl: string;
  source: "manual" | "instant" | "scheduled" | null;
  countdownTargetAt: string | null;
  nextTransitionAt: string | null;
  serverNow: string;
};

const emptyLobby: ActiveLobby = {
  configured: false,
  title: "GirlsHostel",
  day: "FRIDAYS",
  scheduleText: "(request invite link from a friend inside)",
  accessLabel: "Swap. Meet. Sell\nFor FREE!",
  doorsOpenAt: "",
  doorsCloseAt: "",
  wipeAt: "",
  override: "auto",
  state: "unconfigured",
  linkUrl: "",
  source: null,
  countdownTargetAt: null,
  nextTransitionAt: null,
  serverNow: "",
};

// ── Component ────────────────────────────────────────────────────
export default function MyDashboard() {
  const [hasEvent, setHasEvent] = useState<boolean>(false);
  const [isCheckingEvent, setIsCheckingEvent] = useState<boolean>(true);
  const [toastMessage, setToastMessage] = useState<string>("");
  const [activeEvent, setActiveEvent] = useState<ActiveEvent | null>(null);
  const [isInviteOpen, setIsInviteOpen] = useState<boolean>(false);
  const [joinLink, setJoinLink] = useState<string>("");
  const [copyLabel, setCopyLabel] = useState<string>("Copy link");
  const [lobby, setLobby] = useState<ActiveLobby>(emptyLobby);
  const [lobbyLoadError, setLobbyLoadError] = useState<string | null>(null);
  const [serverClockOffset, setServerClockOffset] = useState(0);
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const intervalId = window.setInterval(() => setCurrentTime(Date.now()), 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  const serverCurrentTime = currentTime + serverClockOffset;
  const countdownTarget = lobby.countdownTargetAt ? Date.parse(lobby.countdownTargetAt) : null;
  const stageCountdown = countdownTarget === null
    ? 0
    : Math.max(0, Math.ceil((countdownTarget - serverCurrentTime) / 1000));
  const countdownDays = Math.floor(stageCountdown / (24 * 60 * 60));
  const countdownHours = Math.floor((stageCountdown % (24 * 60 * 60)) / (60 * 60));
  const countdownMinutes = Math.floor((stageCountdown % (60 * 60)) / 60);
  const countdownSeconds = stageCountdown % 60;
  const canOpenLobby = Boolean(
    lobby.linkUrl && (lobby.state === "open" || lobby.state === "crown_rush"),
  );
  const stageButtonClassName = [
    styles.stageButton,
    lobby.state === "open" ? styles.stageButtonActive : "",
    lobby.state === "closed" ? styles.stageButtonLocked : "",
    lobby.state === "crown_rush" ? styles.stageButtonRush : "",
    lobby.state === "wiped" ? styles.stageButtonWiped : "",
  ].filter(Boolean).join(" ");
  const stageStateLabel = {
    unconfigured: "DOOR CLOSED!",
    countdown: "DOORS OPEN IN",
    open: lobby.source === "manual" ? "DOORS OPEN" : "DOORS CLOSE IN",
    closed: "DOOR CLOSED!",
    crown_rush: "CROWN RUSH",
    wiped: "DOOR CLOSED!",
  }[lobby.state];
  const useClosedFallback = lobby.state === "wiped"
    || lobby.state === "unconfigured"
    || (lobby.state === "closed" && !lobby.configured);
  const fallbackDay = useClosedFallback ? "FRIDAYS" : lobby.day;
  const fallbackTitle = useClosedFallback ? "GirlsHostel" : lobby.title;
  const fallbackSchedule = useClosedFallback
    ? "(request invite link from a friend inside)"
    : lobby.scheduleText;
  const fallbackAccess = useClosedFallback
    ? "Swap. Meet. Sell\nFor FREE!"
    : lobby.accessLabel;
  const stageHint = lobby.state === "unconfigured"
    ? null
    : lobby.state === "closed"
      ? null
      : lobby.state === "wiped"
        ? null
        : (lobby.state === "open" || lobby.state === "crown_rush") && !lobby.linkUrl
          ? "Destination link not set"
          : null;

  useEffect(() => {
    let ignore = false;
    let requestSequence = 0;
    let transitionTimeout: number | undefined;
    const loadLobby = async () => {
      const sequence = ++requestSequence;
      try {
        const response = await fetch("/events/active-lobby", { cache: "no-store" });
        const result: ActiveLobby & { error?: string } = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load the lobby screen.");
        const serverTime = Date.parse(result.serverNow);
        if (!Number.isFinite(serverTime)) throw new Error("The lobby response has an invalid server time.");
        if (!ignore && sequence === requestSequence) {
          setLobby(result);
          setServerClockOffset(serverTime - Date.now());
          setLobbyLoadError(null);
          if (transitionTimeout !== undefined) window.clearTimeout(transitionTimeout);
          const transitionAt = result.nextTransitionAt ? Date.parse(result.nextTransitionAt) : Number.NaN;
          if (Number.isFinite(transitionAt)) {
            transitionTimeout = window.setTimeout(
              loadLobby,
              Math.max(100, transitionAt - serverTime + 100),
            );
          }
        }
      } catch (loadError) {
        if (!ignore && sequence === requestSequence) {
          setLobbyLoadError(
            loadError instanceof Error ? loadError.message : "Could not load the lobby screen.",
          );
        }
      }
    };

    void loadLobby();
    const pollInterval = window.setInterval(loadLobby, 5_000);
    window.addEventListener("focus", loadLobby);

    return () => {
      ignore = true;
      window.clearInterval(pollInterval);
      if (transitionTimeout !== undefined) window.clearTimeout(transitionTimeout);
      window.removeEventListener("focus", loadLobby);
    };
  }, []);

  // ── check for existing event ──────────────────────────────────
  useEffect(() => {
    let ignore = false;

    async function checkEvent() {
      try {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();

        if (!user || ignore) {
          if (!ignore) {
            setHasEvent(false);
            setIsCheckingEvent(false);
          }
          return;
        }

        const { data, error } = await supabase
          .from("events")
          .select("id, event_code, location, show_name")
          .eq("host_id", user.id)
          .in("status", ["live", "upcoming"])
          .order("created_at", { ascending: false })
          .limit(1);

        if (!ignore) {
          const event = !error && Array.isArray(data) && data.length > 0 ? data[0] : null;
          setHasEvent(Boolean(event));
          setActiveEvent(event);
          setIsCheckingEvent(false);
        }
      } catch {
        if (!ignore) {
          setHasEvent(false);
          setIsCheckingEvent(false);
        }
      }
    }

    checkEvent();

    return () => {
      ignore = true;
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // ── handlers ──────────────────────────────────────────────────
  const handleClockClick = useCallback(() => {
    if (canOpenLobby) window.location.assign(lobby.linkUrl);
  }, [canOpenLobby, lobby.linkUrl]);

  const closeInvite = useCallback(() => {
    setIsInviteOpen(false);
    setCopyLabel("Copy link");
  }, []);

  const copyInviteLink = useCallback(async () => {
    if (!joinLink) return;
    try {
      await navigator.clipboard.writeText(joinLink);
      setCopyLabel("Copied!");
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopyLabel("Copy link"), 1600);
    } catch {
      setCopyLabel("Copy failed");
    }
  }, [joinLink]);

  // ── render ────────────────────────────────────────────────────
  return (
    <div className={styles.page}>
      {toastMessage ? <div className={styles.toast}>{toastMessage}</div> : null}
      <div className={styles.gridGlow} aria-hidden="true" />

      {/* Invite modal */}
      {isInviteOpen && (
        <div className={styles.inviteOverlay} onClick={closeInvite}>
          <div className={styles.inviteCard} onClick={(e) => e.stopPropagation()}>
            <button className={styles.inviteClose} onClick={closeInvite} type="button" aria-label="Close invite">&times;</button>
            <div className={styles.inviteBadge}>Live invite</div>
            <h3 className={styles.inviteTitle}>Share this event</h3>
            <p className={styles.inviteSubtitle}>Send a polished invite so people can join instantly.</p>
            <div className={styles.inviteField}>
              <span className={styles.inviteLabel}>Location</span>
              <div className={styles.inviteValue}>{activeEvent?.location || "Location coming soon"}</div>
            </div>
            <div className={styles.inviteField}>
              <span className={styles.inviteLabel}>Join link</span>
              <div className={styles.inviteLinkBox}>
                <span className={styles.inviteLinkText}>{joinLink || "Preparing link..."}</span>
              </div>
            </div>
            <button className={styles.copyButton} onClick={copyInviteLink} type="button">{copyLabel}</button>
          </div>
        </div>
      )}

      <div className={styles.dashboardStack}>
        <main className={styles.stageCard} aria-label="Candy Swap Dashboard">
          <header className={styles.stageHeader}>
            <h1>CANDYSWAP</h1>
            <p>PROOF OF NOW</p>
          </header>

          <div className={styles.stageButtonWrap}>
            {canOpenLobby && <Pointer className={styles.liveHand} aria-hidden="true" />}
            <button
              className={stageButtonClassName}
              onClick={handleClockClick}
              type="button"
              disabled={!canOpenLobby}
              aria-label={canOpenLobby ? `Open ${lobby.title}` : stageStateLabel}
            >
              <span className={styles.ringArc} aria-hidden="true" />
              <span className={styles.stageContent}>
                <span className={styles.stageEyebrow}>{fallbackDay}</span>
                <strong>{fallbackTitle}</strong>
                <span className={styles.stageDay}>{stageStateLabel}</span>
                {countdownTarget !== null && (
                  <span className={styles.countdownGrid} aria-label={`${countdownDays} days, ${countdownHours} hours, ${countdownMinutes} minutes, ${countdownSeconds} seconds`}>
                    <span className={styles.countdownUnit}>
                      <b>{String(countdownDays).padStart(2, "0")}</b>
                      <small>Days</small>
                    </span>
                    <span className={styles.countdownUnit}>
                      <b>{String(countdownHours).padStart(2, "0")}</b>
                      <small>Hours</small>
                    </span>
                    <span className={styles.countdownUnit}>
                      <b>{String(countdownMinutes).padStart(2, "0")}</b>
                      <small>Mins</small>
                    </span>
                    <span className={styles.countdownUnit}>
                      <b>{String(countdownSeconds).padStart(2, "0")}</b>
                      <small>Sec</small>
                    </span>
                  </span>
                )}
                <span className={styles.stageInfo}>
                  {fallbackSchedule}
                </span>
                <span className={styles.stageAudience}>
                  {fallbackAccess}
                </span>
                {stageHint ? <small>{stageHint}</small> : null}
                {lobbyLoadError ? <small role="alert">{lobbyLoadError}</small> : null}
              </span>
            </button>
          </div>

          <div className={styles.buttonRow}>
            <button
              className={styles.actionButtonShowup}
              onClick={() => window.location.assign("/proof-it")}
              type="button"
              title="Open PROOF IT"
            >
              <Video className="h-3.5 w-3.5" aria-hidden="true" />
              PROOF IT
            </button>
            <span className={styles.proofTagline}>...make me believe you</span>
          </div>
        </main>
        <div className={styles.installButtonRow}>
          <InstallApp />
        </div>
      </div>

    </div>
  );
}
