# ⚽ Live Match Reaction Room

A minimal Django Channels app for cozy shared match-watch reactions. Rooms are persisted only as six-digit codes; reactions, voice clips, and WebRTC screen-share signaling are broadcast over WebSockets through Redis and are never stored.

## Run Locally

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
docker compose up -d redis
python manage.py migrate
python manage.py runserver
```

Open http://127.0.0.1:8000/ to start a host room or join with a six-digit code.

If Docker or Redis is not available, you can still run a single-process local demo:

```bash
CHANNEL_LAYER_BACKEND=inmemory python manage.py runserver
```

## Tech Notes

- `Room.code` is the only application data model.
- Django Channels routes `/ws/rooms/<code>/` connections into one group per room.
- Redis backs the channel layer for cross-process websocket fan-out.
- The browser that creates the room is the host; host status is held in the Django session and is not embedded in the copied room link.
- Host-controlled microphone access lets the room send short transient voice clips while mics are open.
- Host screen sharing uses WebRTC for browser-to-browser media. Channels carries only signaling messages, which avoids pushing video frames through Django or Redis.
- Browser Web Audio generates the reaction sounds, so no audio assets are required.
