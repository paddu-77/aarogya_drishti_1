import { useCallback, useEffect, useRef, useState } from "react";
import { JitsiMeeting } from "@jitsi/react-sdk";
import api, { errorMessage } from "../services/api";
import { useAuth } from "../services/AuthContext";
import { useLang } from "../translations/LanguageContext";
import Icon from "./Icon";
import "./VideoCall.css";

function VideoCall(props) {
  const { t } = useLang();
  const { user } = useAuth();
  const [access, setAccess] = useState(null);
  const [phase, setPhase] = useState("starting");
  const [error, setError] = useState(null);
  const [sessionSeconds, setSessionSeconds] = useState(null);
  const [callSeconds, setCallSeconds] = useState(0);
  const [meetingKey, setMeetingKey] = useState(0);
  const meetingApi = useRef(null);
  const stateRef = useRef(null);
  const onConnectedRef = useRef(props.onConnected);
  const onLeaveRef = useRef(props.onLeave);
  onConnectedRef.current = props.onConnected;
  onLeaveRef.current = props.onLeave;

  const finishCall = useCallback(function (notify) {
    const state = stateRef.current;
    if (!state || state.left) return;
    state.left = true;
    if (state.pollTimer) clearInterval(state.pollTimer);
    if (state.clockTimer) clearInterval(state.clockTimer);
    if (state.expiryTimer) clearTimeout(state.expiryTimer);
    if (state.sdkTimer) clearTimeout(state.sdkTimer);
    if (meetingApi.current) {
      try { meetingApi.current.executeCommand("hangup"); } catch (e) { /* iframe may already be closing */ }
    }
    if (state.joined && !state.leaveSent) {
      state.leaveSent = true;
      api.post("/video/" + props.appointmentId + "/signal", { type: "leave", payload: null }, {
        headers: { "X-Video-Meeting-Token": state.meetingToken },
      }).catch(function () {});
    }
    meetingApi.current = null;
    setPhase("left");
    if (notify && onLeaveRef.current) onLeaveRef.current();
  }, [props.appointmentId]);

  useEffect(function () {
    let disposed = false;
    const timer = { pollTimer: null, clockTimer: null, expiryTimer: null };
    async function start() {
      try {
        const response = await api.post("/video/" + props.appointmentId + "/session");
        if (disposed) return;
        const data = response.data;
        const current = Object.assign(timer, {
          meetingToken: data.meeting_token,
          tokenExpires: new Date(data.token_expires_at).getTime(),
          expiresAt: new Date(data.session_expires_at).getTime(),
          lastSignalId: 0,
          localJoined: false,
          remoteAuthorized: false,
          remoteParticipants: new Set(),
          connected: false,
          apiReady: false,
          left: false,
          joined: false,
          leaveSent: false,
          connectedAt: 0,
        });
        stateRef.current = current;
        setAccess(data);
        setPhase("waiting");
        current.sdkTimer = setTimeout(function () {
          if (!current.apiReady && !current.left) {
            setError("wf.vc.sdkUnavailable");
            finishCall(false);
            setPhase("ended");
          }
        }, 30000);

        async function pollSignals() {
          if (current.left || !current.localJoined) return;
          try {
            const result = await api.get("/video/" + props.appointmentId + "/signal", {
              params: { after: current.lastSignalId },
              headers: { "X-Video-Meeting-Token": current.meetingToken },
            });
            result.data.forEach(function (message) {
              current.lastSignalId = Math.max(current.lastSignalId, message.id);
              if (message.type === "join") current.remoteAuthorized = true;
              if (message.type === "leave") current.remoteAuthorized = false;
            });
            const connected = current.remoteAuthorized && current.remoteParticipants.size > 0;
            if (connected && !current.connected) {
              current.connected = true;
              current.connectedAt = Date.now();
              setPhase("connected");
              if (onConnectedRef.current) onConnectedRef.current();
            } else if (!connected && current.connected) {
              current.connected = false;
              setPhase("disconnected");
            }
          } catch (err) {
            if (err.response && err.response.status >= 400 && err.response.status < 500) {
              setError(err);
              finishCall(false);
              setPhase("ended");
            } else if (!current.left) {
              setError(err);
            }
          }
        }

        current.onConferenceJoined = async function () {
          if (current.left || current.localJoined) return;
          current.localJoined = true;
          try {
            await api.post("/video/" + props.appointmentId + "/signal", { type: "join", payload: null }, {
              headers: { "X-Video-Meeting-Token": current.meetingToken },
            });
            if (current.left) return;
            current.joined = true;
            setPhase("waiting");
            current.pollTimer = setInterval(pollSignals, 1500);
            pollSignals();
          } catch (err) {
            setError(err);
            finishCall(false);
            setPhase("ended");
          }
        };
        current.onParticipantJoined = function (participant) {
          if (participant && participant.id) current.remoteParticipants.add(String(participant.id));
          else current.remoteParticipants.add("remote");
          pollSignals();
        };
        current.onParticipantLeft = function (participant) {
          if (participant && participant.id) current.remoteParticipants.delete(String(participant.id));
          else current.remoteParticipants.clear();
          if (!current.remoteParticipants.size && current.connected) {
            current.connected = false;
            setPhase("disconnected");
          }
        };
        current.onConferenceLeft = function () { finishCall(true); };
        current.onError = function (detail) {
          const message = detail && detail.message;
          setError(message ? String(message).slice(0, 300) : "Jitsi meeting error");
          finishCall(false);
          setPhase("ended");
        };
        current.clockTimer = setInterval(function () {
          const remaining = Math.max(0, Math.ceil((current.expiresAt - Date.now()) / 1000));
          setSessionSeconds(remaining);
          if (current.connectedAt) setCallSeconds(Math.floor((Date.now() - current.connectedAt) / 1000));
          if (!remaining) {
            setError("wf.vc.sessionExpired");
            finishCall(false);
            setPhase("ended");
          } else if (current.tokenExpires - Date.now() < 90000 && !current.renewing) {
            current.renewing = true;
            api.post("/video/" + props.appointmentId + "/session").then(function (renewed) {
              if (!current.left) {
                current.meetingToken = renewed.data.meeting_token;
                current.tokenExpires = new Date(renewed.data.token_expires_at).getTime();
              }
            }).catch(function (err) {
              if (!current.left) {
                setError(err);
                finishCall(false);
                setPhase("ended");
              }
            }).finally(function () { current.renewing = false; });
          }
        }, 1000);
        setSessionSeconds(Math.max(0, Math.ceil((current.expiresAt - Date.now()) / 1000)));
        current.expiryTimer = setTimeout(function () {
          if (!current.left) {
            setError("wf.vc.sessionExpired");
            finishCall(false);
            setPhase("ended");
          }
        }, Math.max(0, current.expiresAt - Date.now()));
      } catch (err) {
        if (!disposed) {
          setError(err);
          setPhase("ended");
        }
      }
    }
    start();
    return function () {
      disposed = true;
      if (timer.pollTimer) clearInterval(timer.pollTimer);
      if (timer.clockTimer) clearInterval(timer.clockTimer);
      if (timer.expiryTimer) clearTimeout(timer.expiryTimer);
      if (stateRef.current === timer) {
        const current = stateRef.current;
        if (current && !current.left) {
          current.left = true;
          if (current.sdkTimer) clearTimeout(current.sdkTimer);
          if (meetingApi.current) {
            try { meetingApi.current.executeCommand("hangup"); } catch (e) { /* iframe may already be closing */ }
          }
          if (current.joined && !current.leaveSent) {
            current.leaveSent = true;
            api.post("/video/" + props.appointmentId + "/signal", { type: "leave", payload: null }, {
              headers: { "X-Video-Meeting-Token": current.meetingToken },
            }).catch(function () {});
          }
        }
        stateRef.current = null;
      }
    };
  }, [props.appointmentId, meetingKey, finishCall]);

  const attachJitsiEvents = useCallback(function (externalApi) {
    meetingApi.current = externalApi;
    const current = stateRef.current;
    if (!current || !externalApi) return;
    current.apiReady = true;
    if (current.sdkTimer) clearTimeout(current.sdkTimer);
    externalApi.addListener("videoConferenceJoined", current.onConferenceJoined);
    externalApi.addListener("participantJoined", current.onParticipantJoined);
    externalApi.addListener("participantLeft", current.onParticipantLeft);
    externalApi.addListener("videoConferenceLeft", current.onConferenceLeft);
    externalApi.addListener("errorOccurred", current.onError);
  }, []);

  const ended = phase === "ended" || phase === "left";
  const errorText = !error ? "" : typeof error === "string" ? t(error) : errorMessage(error, t);
  function duration(seconds) { return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0"); }

  return (
    <div className="video-call">
      <div className={"vc-state vc-" + phase} role="status" aria-live="polite">
        <span className="vc-dot"></span>{t("wf.vc.state." + phase)}
      </div>
      {sessionSeconds !== null && <div className="vc-meta"><span>{t("wf.vc.duration")}: {duration(callSeconds)}</span><span>{t("wf.vc.sessionExpiry")}: {duration(sessionSeconds)}</span></div>}
      {sessionSeconds !== null && sessionSeconds <= 300 && sessionSeconds > 0 && <div className="alert alert-warn" role="status"><Icon name="alert" size={18} /><p>{t("wf.vc.sessionExpiring")}</p></div>}
      {access && access.public_instance && <div className="alert alert-warn" role="note"><Icon name="alert" size={18} /><p>{t("wf.vc.publicWarning")}</p></div>}
      {error && <div className="alert alert-error" role="alert"><Icon name="alert" size={18} /><p>{errorText}</p></div>}
      {!ended && access && (
        <div className="vc-stage">
          <JitsiMeeting
            key={meetingKey}
            domain={access.domain}
            roomName={access.room_name}
            jwt={access.jitsi_jwt || undefined}
            userInfo={{ displayName: user.full_name || user.name || user.email || t("wf.vc.participant") }}
            configOverwrite={{
              prejoinConfig: { enabled: true },
              startWithAudioMuted: false,
              startWithVideoMuted: false,
              fileRecordingsEnabled: false,
              liveStreamingEnabled: false,
              transcriptionEnabled: false,
              disableDeepLinking: true,
              toolbarButtons: ["microphone", "camera", "hangup", "chat", "tileview", "settings"],
            }}
            interfaceConfigOverwrite={{ MOBILE_APP_PROMO: false }}
            onApiReady={attachJitsiEvents}
            onReadyToClose={function () { finishCall(true); }}
            getIFrameRef={function (container) {
              container.style.width = "100%";
              container.style.height = "100%";
              container.style.border = "0";
            }}
          />
        </div>
      )}
      {!access && phase === "starting" && <div className="vc-loading" role="status">{t("wf.vc.loading")}</div>}
      <div className="call-controls">
        {!ended && access && <button type="button" className="btn btn-danger" onClick={function () { finishCall(true); }}>{t("tele.leave")}</button>}
        {ended && phase === "ended" && <button type="button" className="btn btn-outline" onClick={function () { setError(null); setAccess(null); setPhase("starting"); setSessionSeconds(null); setCallSeconds(0); setMeetingKey(function (value) { return value + 1; }); }}>{t("retry")}</button>}
        {ended && props.onLeave && phase === "ended" && <button type="button" className="btn btn-ghost" onClick={function () { props.onLeave(); }}>{t("close")}</button>}
      </div>
      <p className="muted vc-note"><Icon name="lock" size={14} /> {t("wf.vc.note")}</p>
    </div>
  );
}

export default VideoCall;
