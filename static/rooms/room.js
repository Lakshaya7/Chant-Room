const body = document.body;
const roomCode = body.dataset.roomCode;
const overlay = document.querySelector("#reactionOverlay");
const statusEl = document.querySelector("#connectionStatus");
const copyButton = document.querySelector("#copyLink");
const hostMicToggle = document.querySelector("#hostMicToggle");
const micButton = document.querySelector("#micButton");
const voiceStatus = document.querySelector("#voiceStatus");
const screenShareButton = document.querySelector("#screenShareButton");
const screenVideo = document.querySelector("#screenVideo");
const streamStatus = document.querySelector("#streamStatus");
const reactionButtons = Array.from(document.querySelectorAll("[data-reaction]"));

const reactions = {
  cheer: { text: "Cheer", emoji: "👏", tone: [392, 523, 659], duration: 0.28 },
  boo: { text: "Boo", emoji: "👎", tone: [146, 110], duration: 0.34 },
  whistle: { text: "Whistle", emoji: "📣", tone: [1800, 2350], duration: 0.18 },
  chant: { text: "Chant", emoji: "🎶", tone: [220, 277, 330, 277], duration: 0.42 },
  goal: { text: "Goal", emoji: "⚽", tone: [523, 784, 1046], duration: 0.34 },
  laugh: { text: "Laugh", emoji: "😂", tone: [330, 392, 330], duration: 0.3 },
  shock: { text: "Shock", emoji: "😮", tone: [196, 392], duration: 0.36 },
  fire: { text: "Fire", emoji: "🔥", tone: [294, 440, 587], duration: 0.32 },
};

let socket;
let audioContext;
let mediaRecorder;
let micStream;
let recordedChunks = [];
let micOpen = false;
let isHost = body.dataset.isHost === "true";
let peerId;
let hostPeerId;
let screenStream;
const peers = new Map();
const viewerPeers = new Set();

const rtcConfig = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

function websocketUrl() {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${window.location.host}/ws/rooms/${roomCode}/`;
}

function setConnected(isConnected) {
  statusEl.textContent = isConnected ? "Connected" : "Reconnecting";
  body.classList.toggle("socket-connected", isConnected);
  reactionButtons.forEach((button) => {
    button.disabled = !isConnected;
  });
  updateVoiceUi();
}

function updateVoiceUi() {
  const canTalk = micOpen || isHost;
  body.classList.toggle("mics-open", micOpen);
  body.classList.toggle("is-host", isHost);
  micButton.disabled = !canTalk || !socket || socket.readyState !== WebSocket.OPEN;
  voiceStatus.textContent = micOpen
    ? "Mics are open. Hold the mic button for a short voice pop."
    : isHost
      ? "You can speak anytime. Open mics when the room should join."
      : "Host has voice closed.";

  if (hostMicToggle) {
    hostMicToggle.textContent = micOpen ? "Close mics" : "Open mics";
    hostMicToggle.setAttribute("aria-pressed", String(micOpen));
  }
}

function connect() {
  socket = new WebSocket(websocketUrl());

  socket.addEventListener("open", () => setConnected(true));

  socket.addEventListener("message", (event) => {
    const payload = JSON.parse(event.data);
    if (payload.type === "room_state") {
      isHost = payload.isHost;
      micOpen = payload.micOpen;
      peerId = payload.peerId;
      hostPeerId = payload.hostPeerId;
      updateVoiceUi();
      return;
    }
    if (payload.type === "mic_policy") {
      micOpen = payload.enabled;
      updateVoiceUi();
      return;
    }
    if (payload.type === "voice") {
      playVoice(payload.audio);
      return;
    }
    if (payload.type === "peer_joined") {
      handlePeerJoined(payload);
      return;
    }
    if (payload.type === "screen_status") {
      updateStreamStatus(payload.active);
      return;
    }
    if (payload.type === "signal") {
      handleSignal(payload.sender, payload.signal);
      return;
    }
    playReaction(payload.reaction, payload.emoji, payload.label);
  });

  socket.addEventListener("close", () => {
    setConnected(false);
    window.setTimeout(connect, 900);
  });
}

function sendMessage(payload) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return;
  }

  socket.send(JSON.stringify(payload));
}

function getAudioContext() {
  if (!audioContext) {
    audioContext = new AudioContext();
  }
  return audioContext;
}

function playTone(reaction) {
  const config = reactions[reaction];
  const context = getAudioContext();
  const now = context.currentTime;
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + config.duration);
  gain.connect(context.destination);

  config.tone.forEach((frequency, index) => {
    const oscillator = context.createOscillator();
    oscillator.type = reaction === "whistle" ? "sine" : "triangle";
    oscillator.frequency.setValueAtTime(frequency, now + index * 0.055);
    oscillator.connect(gain);
    oscillator.start(now + index * 0.055);
    oscillator.stop(now + config.duration);
  });
}

function playReaction(reaction, emoji, label) {
  const config = reactions[reaction];
  if (!config) {
    return;
  }

  playTone(reaction);

  const burst = document.createElement("div");
  burst.className = `burst ${reaction}`;
  burst.innerHTML = `<span><b>${emoji || config.emoji}</b>${label || config.text}</span>`;
  overlay.appendChild(burst);
  burst.addEventListener("animationend", () => burst.remove(), { once: true });
}

function playVoice(audioUrl) {
  const audio = new Audio(audioUrl);
  audio.play();
}

function updateStreamStatus(active) {
  body.classList.toggle("is-streaming", active || Boolean(screenStream));
  if (isHost && screenStream) {
    streamStatus.textContent = "You are sharing your screen.";
    return;
  }
  streamStatus.textContent = active ? "Host is sharing their screen." : "No screen share yet.";
  if (!active && !isHost) {
    screenVideo.srcObject = null;
    screenVideo.classList.remove("active");
  }
}

function createPeerConnection(targetPeerId) {
  const existing = peers.get(targetPeerId);
  if (existing) {
    return existing;
  }

  const connection = new RTCPeerConnection(rtcConfig);
  peers.set(targetPeerId, connection);

  connection.addEventListener("icecandidate", (event) => {
    if (event.candidate) {
      sendMessage({
        type: "signal",
        target: targetPeerId,
        signal: { kind: "ice", candidate: event.candidate },
      });
    }
  });

  connection.addEventListener("track", (event) => {
    screenVideo.srcObject = event.streams[0];
    screenVideo.classList.add("active");
    streamStatus.textContent = "Host stream is live.";
  });

  connection.addEventListener("connectionstatechange", () => {
    if (["closed", "failed", "disconnected"].includes(connection.connectionState)) {
      peers.delete(targetPeerId);
    }
  });

  if (isHost && screenStream) {
    screenStream.getTracks().forEach((track) => {
      connection.addTrack(track, screenStream);
    });
  }

  return connection;
}

async function offerScreenTo(targetPeerId) {
  if (!screenStream || targetPeerId === peerId) {
    return;
  }

  const connection = createPeerConnection(targetPeerId);
  const offer = await connection.createOffer();
  await connection.setLocalDescription(offer);
  sendMessage({
    type: "signal",
    target: targetPeerId,
    signal: { kind: "offer", sdp: connection.localDescription },
  });
}

async function handleOffer(sender, signal) {
  hostPeerId = sender;
  const connection = createPeerConnection(sender);
  await connection.setRemoteDescription(signal.sdp);
  const answer = await connection.createAnswer();
  await connection.setLocalDescription(answer);
  sendMessage({
    type: "signal",
    target: sender,
    signal: { kind: "answer", sdp: connection.localDescription },
  });
}

async function handleSignal(sender, signal) {
  const connection = createPeerConnection(sender);
  if (signal.kind === "offer") {
    await handleOffer(sender, signal);
    return;
  }
  if (signal.kind === "answer") {
    await connection.setRemoteDescription(signal.sdp);
    return;
  }
  if (signal.kind === "ice" && signal.candidate) {
    await connection.addIceCandidate(signal.candidate);
  }
}

function handlePeerJoined(payload) {
  if (payload.isHost) {
    hostPeerId = payload.peerId;
    return;
  }

  if (isHost) {
    viewerPeers.add(payload.peerId);
    offerScreenTo(payload.peerId);
  }
}

async function startScreenShare() {
  if (!isHost) {
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    streamStatus.textContent = "Screen sharing is not supported in this browser.";
    return;
  }

  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 30, max: 60 },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: true,
    });
  } catch (error) {
    streamStatus.textContent = "Screen share was cancelled.";
    return;
  }

  screenVideo.srcObject = screenStream;
  screenVideo.classList.add("active");
  body.classList.add("is-streaming");
  screenShareButton.textContent = "Stop sharing";
  screenShareButton.classList.add("active");
  streamStatus.textContent = "You are sharing your screen.";
  sendMessage({ type: "screen_status", active: true });

  screenStream.getVideoTracks()[0].addEventListener("ended", stopScreenShare, { once: true });
  await Promise.all(Array.from(viewerPeers, offerScreenTo));
}

function stopScreenShare() {
  if (!screenStream) {
    return;
  }

  screenStream.getTracks().forEach((track) => track.stop());
  screenStream = null;
  screenVideo.srcObject = null;
  screenVideo.classList.remove("active");
  body.classList.remove("is-streaming");
  screenShareButton.textContent = "Share screen";
  screenShareButton.classList.remove("active");
  streamStatus.textContent = "No screen share yet.";
  sendMessage({ type: "screen_status", active: false });
  peers.forEach((connection) => connection.close());
  peers.clear();
}

async function startRecording() {
  if (!micOpen && !isHost) {
    return;
  }

  if (!navigator.mediaDevices || !window.MediaRecorder) {
    voiceStatus.textContent = "This browser does not support voice clips.";
    return;
  }

  try {
    if (!micStream) {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }
  } catch (error) {
    voiceStatus.textContent = "Microphone permission was blocked.";
    return;
  }

  recordedChunks = [];
  const recorderOptions = MediaRecorder.isTypeSupported("audio/webm") ? { mimeType: "audio/webm" } : {};
  mediaRecorder = new MediaRecorder(micStream, recorderOptions);
  mediaRecorder.addEventListener("dataavailable", (event) => {
    if (event.data.size > 0) {
      recordedChunks.push(event.data);
    }
  });
  mediaRecorder.addEventListener("stop", sendVoiceClip, { once: true });
  mediaRecorder.start();
  micButton.classList.add("recording");
  micButton.textContent = "Release to send";
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state === "recording") {
    mediaRecorder.stop();
  }
  micButton.classList.remove("recording");
  micButton.textContent = "Hold to talk";
}

function sendVoiceClip() {
  const blob = new Blob(recordedChunks, { type: recordedChunks[0]?.type || "audio/webm" });
  const reader = new FileReader();
  reader.addEventListener("loadend", () => {
    sendMessage({ type: "voice", audio: reader.result });
  });
  reader.readAsDataURL(blob);
}

reactionButtons.forEach((button) => {
  button.addEventListener("click", () => sendMessage({ type: "reaction", reaction: button.dataset.reaction }));
});

if (hostMicToggle) {
  hostMicToggle.addEventListener("click", () => {
    sendMessage({ type: "mic_policy", enabled: !micOpen });
  });
}

if (screenShareButton) {
  screenShareButton.addEventListener("click", () => {
    if (screenStream) {
      stopScreenShare();
      return;
    }
    startScreenShare();
  });
}

micButton.addEventListener("pointerdown", startRecording);
micButton.addEventListener("pointerup", stopRecording);
micButton.addEventListener("pointerleave", stopRecording);
micButton.addEventListener("touchcancel", stopRecording);

copyButton.addEventListener("click", async () => {
  await navigator.clipboard.writeText(window.location.href);
  copyButton.textContent = "Copied";
  window.setTimeout(() => {
    copyButton.textContent = "Copy link";
  }, 1200);
});

setConnected(false);
connect();
