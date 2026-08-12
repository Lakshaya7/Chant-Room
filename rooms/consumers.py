import json
from uuid import uuid4

from channels.generic.websocket import AsyncWebsocketConsumer


REACTIONS = {
    "cheer": {"label": "Cheer", "emoji": "👏"},
    "boo": {"label": "Boo", "emoji": "👎"},
    "whistle": {"label": "Whistle", "emoji": "📣"},
    "chant": {"label": "Chant", "emoji": "🎶"},
    "goal": {"label": "Goal", "emoji": "⚽"},
    "laugh": {"label": "Laugh", "emoji": "😂"},
    "shock": {"label": "Shock", "emoji": "😮"},
    "fire": {"label": "Fire", "emoji": "🔥"},
}

MAX_VOICE_BYTES = 420_000
ROOM_MIC_OPEN = {}
ROOM_HOSTS = {}


class RoomConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.code = self.scope["url_route"]["kwargs"]["code"]
        self.group_name = f"reaction_room_{self.code}"
        self.peer_id = uuid4().hex
        self.is_host = self.scope.get("session", {}).get(f"host_room_{self.code}", False)
        if self.is_host:
            ROOM_HOSTS[self.code] = self.peer_id
        await self.channel_layer.group_add(self.group_name, self.channel_name)
        await self.accept()
        await self.send(
            text_data=json.dumps(
                {
                    "type": "room_state",
                    "isHost": self.is_host,
                    "micOpen": ROOM_MIC_OPEN.get(self.code, False),
                    "peerId": self.peer_id,
                    "hostPeerId": ROOM_HOSTS.get(self.code),
                }
            )
        )
        await self.channel_layer.group_send(
            self.group_name,
            {
                "type": "peer.joined",
                "peerId": self.peer_id,
                "isHost": self.is_host,
            },
        )

    async def disconnect(self, close_code):
        if self.is_host and ROOM_HOSTS.get(self.code) == self.peer_id:
            ROOM_HOSTS.pop(self.code, None)
            await self.channel_layer.group_send(
                self.group_name,
                {
                    "type": "screen.status",
                    "active": False,
                },
            )
        await self.channel_layer.group_discard(self.group_name, self.channel_name)

    async def receive(self, text_data):
        try:
            payload = json.loads(text_data)
        except json.JSONDecodeError:
            return

        message_type = payload.get("type", "reaction")

        if message_type == "mic_policy":
            if not self.is_host:
                return
            enabled = bool(payload.get("enabled"))
            ROOM_MIC_OPEN[self.code] = enabled
            await self.channel_layer.group_send(
                self.group_name,
                {
                    "type": "mic.policy",
                    "enabled": enabled,
                },
            )
            return

        if message_type == "voice":
            audio = payload.get("audio", "")
            can_speak = self.is_host or ROOM_MIC_OPEN.get(self.code, False)
            if not can_speak or not audio.startswith("data:audio/") or len(audio) > MAX_VOICE_BYTES:
                return
            await self.channel_layer.group_send(
                self.group_name,
                {
                    "type": "voice.clip",
                    "audio": audio,
                },
            )
            return

        if message_type == "screen_status":
            if not self.is_host:
                return
            await self.channel_layer.group_send(
                self.group_name,
                {
                    "type": "screen.status",
                    "active": bool(payload.get("active")),
                },
            )
            return

        if message_type == "signal":
            target = payload.get("target")
            signal = payload.get("signal")
            if not isinstance(target, str) or not isinstance(signal, dict):
                return
            await self.channel_layer.group_send(
                self.group_name,
                {
                    "type": "signal.message",
                    "sender": self.peer_id,
                    "target": target,
                    "signal": signal,
                },
            )
            return

        reaction = payload.get("reaction")
        if reaction not in REACTIONS:
            return

        await self.channel_layer.group_send(
            self.group_name,
            {
                "type": "reaction.broadcast",
                "reaction": reaction,
                "label": REACTIONS[reaction]["label"],
                "emoji": REACTIONS[reaction]["emoji"],
            },
        )

    async def reaction_broadcast(self, event):
        await self.send(
            text_data=json.dumps(
                {
                    "type": "reaction",
                    "reaction": event["reaction"],
                    "label": event["label"],
                    "emoji": event["emoji"],
                }
            )
        )

    async def mic_policy(self, event):
        await self.send(
            text_data=json.dumps(
                {
                    "type": "mic_policy",
                    "enabled": event["enabled"],
                }
            )
        )

    async def voice_clip(self, event):
        await self.send(
            text_data=json.dumps(
                {
                    "type": "voice",
                    "audio": event["audio"],
                }
            )
        )

    async def peer_joined(self, event):
        if event["peerId"] == self.peer_id:
            return
        await self.send(
            text_data=json.dumps(
                {
                    "type": "peer_joined",
                    "peerId": event["peerId"],
                    "isHost": event["isHost"],
                }
            )
        )

    async def screen_status(self, event):
        await self.send(
            text_data=json.dumps(
                {
                    "type": "screen_status",
                    "active": event["active"],
                }
            )
        )

    async def signal_message(self, event):
        if event["target"] != self.peer_id:
            return
        await self.send(
            text_data=json.dumps(
                {
                    "type": "signal",
                    "sender": event["sender"],
                    "signal": event["signal"],
                }
            )
        )
